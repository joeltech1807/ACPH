import {
  env,
  InterruptableStoppingCriteria,
  ModelRegistry,
  pipeline,
  TextStreamer,
} from '@huggingface/transformers';

env.allowRemoteModels = true;
env.allowLocalModels = false;
env.useBrowserCache = true;

// Enable multi-threaded WASM SIMD whenever cross-origin isolation (SharedArrayBuffer) is active
try {
  const wasm = (env.backends as any)?.onnx?.wasm;
  if (wasm) {
    wasm.simd = true;
    wasm.numThreads = self.crossOriginIsolated ? Math.min(navigator.hardwareConcurrency || 4, 8) : 1;
  }
} catch { /* ignore if backend config differs */ }

const DEFAULT_ASR_MODEL = 'onnx-community/whisper-base';
const DEFAULT_CHAT_MODEL = 'onnx-community/SmolLM2-360M-Instruct-ONNX';
type Device = 'webgpu' | 'wasm';
type ChatDtype = 'q4f16' | 'q4' | 'q8' | 'int8';
type Pipe = ((input: any, options?: any) => Promise<any>) & { dispose?: () => Promise<void> };
type ModelDiagnostic = {
  buildId: string;
  sourceRevision: string;
  modelId: string;
  revision: string;
  onnxFile: string;
  transformersVersion: string;
  onnxRuntimeVersion: string;
  errorStack?: string;
  attemptFailures?: string[];
  backend: Device;
  dtype: string;
  downloadStatus: string;
  sessionStatus: string;
  inferenceTestStatus: string;
};

let asr: Pipe | null = null;
let loadedAsrModelId: string | null = null;
let loadedAsrEnglishOnly = false;
let chat: Pipe | null = null;
let loadedChatModelId: string | null = null;
let loading: Promise<void> | null = null;
let asrDiagnostic: ModelDiagnostic | null = null;
let chatDiagnostic: ModelDiagnostic | null = null;
let chatInferenceQueue: Promise<void> = Promise.resolve();
const activeStoppingCriteria = new Map<string, InterruptableStoppingCriteria>();
const cancelledRequests = new Set<string>();

function isQwen3Model(modelId: string | null | undefined): boolean {
  return Boolean(modelId && /qwen3/i.test(modelId));
}

async function webGpuAvailable(requireFp16 = false): Promise<boolean> {
  try {
    const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<any> } }).gpu;
    const adapter = await gpu?.requestAdapter();
    if (!adapter) return false;
    if (requireFp16 && !adapter.features.has('shader-f16')) return false;
    const device = await adapter.requestDevice();
    device.destroy();
    return true;
  } catch { return false; }
}

function generatedText(result: any): string {
  const generated = Array.isArray(result) ? result[0]?.generated_text : result?.generated_text;
  if (typeof generated === 'string') return generated;
  if (Array.isArray(generated)) {
    const content = generated.at(-1)?.content;
    return typeof content === 'string' ? content : '';
  }
  return '';
}

function report(requestId: string, model: 'asr' | 'chat', diagnostic: ModelDiagnostic, message: string, extra?: Record<string, unknown>) {
  self.postMessage({ type: 'status', requestId, model, diagnostic, message, ...extra });
}

function errorDetails(error: unknown) {
  if (error instanceof Error) return { error: error.message, stack: error.stack ?? `${error.name}: ${error.message}` };
  return { error: String(error), stack: String(error) };
}

function onnxFileFor(dtype: ChatDtype) {
  return `onnx/model${({ q4f16: '_q4f16', q4: '_q4', q8: '_quantized', int8: '_int8' } as const)[dtype]}.onnx`;
}

function createDownloadTracker() {
  const startedAt = new Map<string, number>();
  return (info: { file?: string; loaded?: number; total?: number; progress?: number; status?: string }) => {
    const key = info.file || 'model';
    if (!startedAt.has(key)) startedAt.set(key, performance.now());
    const elapsedSec = Math.max(0.1, (performance.now() - (startedAt.get(key) ?? performance.now())) / 1000);
    const loaded = info.loaded ?? 0;
    const total = info.total ?? 0;
    const percent = typeof info.progress === 'number' ? Math.round(info.progress) : (total ? Math.round((loaded * 100) / total) : 0);
    const speedBytesPerSec = loaded > 0 ? Math.round(loaded / elapsedSec) : 0;
    const etaSeconds = speedBytesPerSec > 0 && total > loaded ? Math.ceil((total - loaded) / speedBytesPerSec) : undefined;
    return { percent, loaded, total, speedBytesPerSec, etaSeconds };
  };
}

function runChatInference(
  requestId: string,
  prompt: string,
  maxNewTokens = 110,
  options?: { systemPrompt?: string; stream?: boolean },
) {
  const task = chatInferenceQueue.then(async () => {
    if (cancelledRequests.has(requestId)) {
      cancelledRequests.delete(requestId);
      self.postMessage({ type: 'error', requestId, model: 'chat', error: 'Enhancement cancelled.', cancelled: true });
      return;
    }
    if (!chat) throw new Error('Local conversational model is not ready.');
    const tokenizer = (chat as any).tokenizer;
    const originalCall = tokenizer?._call;
    let tokenizationMs = 0;
    if (typeof originalCall === 'function') {
      tokenizer._call = function (this: unknown, ...args: unknown[]) {
        const started = performance.now();
        try { return originalCall.apply(this, args); }
        finally { tokenizationMs += performance.now() - started; }
      };
    }

    const stopping = new InterruptableStoppingCriteria();
    activeStoppingCriteria.set(requestId, stopping);

    const userContent = isQwen3Model(loadedChatModelId) ? `${prompt}\n/no_think` : prompt;
    const messages = options?.systemPrompt
      ? [{ role: 'system', content: options.systemPrompt }, { role: 'user', content: userContent }]
      : [{ role: 'user', content: userContent }];

    let streamedText = '';
    let ttftMs: number | undefined;
    const started = performance.now();

    const streamer = options?.stream && tokenizer
      ? new TextStreamer(tokenizer, {
          skip_prompt: true,
          skip_special_tokens: true,
          callback_function: (token: string) => {
            if (cancelledRequests.has(requestId)) return;
            streamedText += token;
            if (ttftMs === undefined && token.trim().length > 0) {
              ttftMs = Math.round(performance.now() - started);
            }
            const visible = streamedText
              .replace(/<think>[\s\S]*?(?:<\/think>|$)/gi, '')
              .replace(/^["“]/, '');
            if (visible) {
              self.postMessage({ type: 'token', requestId, text: visible, ttftMs });
            }
          },
        })
      : undefined;

    try {
      const result = await chat(messages, {
        max_new_tokens: maxNewTokens,
        do_sample: false,
        stopping_criteria: [stopping],
        ...(streamer ? { streamer } : {}),
      });
      if (cancelledRequests.has(requestId)) {
        cancelledRequests.delete(requestId);
        self.postMessage({ type: 'error', requestId, model: 'chat', error: 'Enhancement cancelled.', cancelled: true });
        return;
      }
      const modelCallMs = Math.round(performance.now() - started);
      const metrics = {
        tokenizationMs: Math.round(tokenizationMs),
        ttftMs,
        generationMs: Math.max(0, Math.round(modelCallMs - tokenizationMs)),
        modelCallMs,
        backend: chatDiagnostic?.backend,
        modelId: loadedChatModelId ?? undefined,
        dtype: chatDiagnostic?.dtype,
      };
      self.postMessage({ type: 'status', requestId, model: 'chat', metrics, message: 'Processed locally.' });
      self.postMessage({ type: 'result', requestId, text: generatedText(result), metrics });
    } finally {
      activeStoppingCriteria.delete(requestId);
      cancelledRequests.delete(requestId);
      if (typeof originalCall === 'function') tokenizer._call = originalCall;
    }
  });
  chatInferenceQueue = task.then(() => undefined, () => undefined);
  return task;
}

async function load(
  which: 'asr' | 'chat',
  requestId: string,
  requestedModelId?: string,
  fallbackModelId?: string,
  englishOnly?: boolean,
  asrDtype?: { encoder_model: string; decoder_model_merged: string },
) {
  const targetModel = requestedModelId || (which === 'asr' ? DEFAULT_ASR_MODEL : DEFAULT_CHAT_MODEL);
  if (which === 'asr' && asr && loadedAsrModelId === targetModel) {
    self.postMessage({ type: 'ready', requestId, model: which, device: asrDiagnostic?.backend, diagnostic: asrDiagnostic });
    return;
  }
  if (which === 'chat' && chat && (loadedChatModelId === targetModel || loadedChatModelId === fallbackModelId)) {
    self.postMessage({ type: 'ready', requestId, model: which, device: chatDiagnostic?.backend, diagnostic: chatDiagnostic });
    return;
  }
  if (loading) await loading;

  loading = (async () => {
    const trackDownload = createDownloadTracker();
    if (which === 'asr') {
      if (asr && loadedAsrModelId !== targetModel) {
        await asr.dispose?.().catch(() => undefined);
        asr = null;
        loadedAsrModelId = null;
      }
      const isEnglish = Boolean(englishOnly || targetModel.endsWith('.en') || targetModel.includes('moonshine'));
      const dtype = asrDtype ?? { encoder_model: 'q8', decoder_model_merged: 'quantized' };
      const hasWebGpu = await webGpuAvailable();
      const devices: Device[] = hasWebGpu ? ['webgpu', 'wasm'] : ['wasm'];
      let lastError: unknown;

      for (const device of devices) {
        let pipe: Pipe | null = null;
        const diag: ModelDiagnostic = {
          buildId: __ACPH_BUILD_ID__,
          sourceRevision: __ACPH_SOURCE_REVISION__,
          modelId: targetModel,
          revision: 'main',
          onnxFile: `${dtype.encoder_model}/${dtype.decoder_model_merged}`,
          transformersVersion: __TRANSFORMERS_VERSION__,
          onnxRuntimeVersion: __ONNX_RUNTIME_VERSION__,
          backend: device,
          dtype: `${dtype.encoder_model}/${dtype.decoder_model_merged}`,
          downloadStatus: 'loading',
          sessionStatus: 'initializing',
          inferenceTestStatus: 'waiting',
        };
        report(requestId, 'asr', diag, `Loading ${targetModel} on ${device.toUpperCase()}…`);
        try {
          pipe = await pipeline('automatic-speech-recognition', targetModel, {
            device,
            dtype: dtype as any,
            progress_callback: (info: any) => {
              const stats = trackDownload(info);
              diag.downloadStatus = `${stats.percent}%`;
              self.postMessage({ type: 'progress', requestId, model: 'asr', status: info.status, file: info.file ?? '', ...stats, diagnostic: diag });
            },
          }) as unknown as Pipe;
          diag.downloadStatus = 'complete';
          diag.sessionStatus = 'initialized';
          diag.inferenceTestStatus = 'running';
          report(requestId, 'asr', diag, 'Running local speech recognition inference check…');
          await pipe(new Float32Array(8000), {
            ...(isEnglish ? {} : { language: 'english', task: 'transcribe' }),
            return_timestamps: false,
          });
          diag.inferenceTestStatus = 'passed';
          asr = pipe;
          loadedAsrModelId = targetModel;
          loadedAsrEnglishOnly = isEnglish;
          asrDiagnostic = diag;
          self.postMessage({ type: 'ready', requestId, model: 'asr', device, diagnostic: diag });
          return;
        } catch (error) {
          lastError = error;
          diag.sessionStatus = 'failed';
          diag.inferenceTestStatus = 'failed';
          diag.errorStack = error instanceof Error ? (error.stack ?? error.message) : String(error);
          asrDiagnostic = diag;
          if (pipe?.dispose) await pipe.dispose().catch(() => undefined);
        }
      }
      throw lastError instanceof Error ? lastError : new Error(`Could not initialize ${targetModel}.`);
    }

    // Conversational LLM loading
    if (chat && loadedChatModelId !== targetModel) {
      await chat.dispose?.().catch(() => undefined);
      chat = null;
      loadedChatModelId = null;
    }
    const memoryGb = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
    if (memoryGb !== undefined && memoryGb <= 2) {
      throw new Error('This device reports 2 GB of memory or less. Local LLM may not fit safely; manual entry and direct dictation remain available.');
    }

    // Safely prune only incompatible OPT model cache entries; never touch Whisper or verified Qwen3 caches
    if (typeof caches !== 'undefined') {
      try {
        const cache = await caches.open('transformers-cache');
        const keys = await cache.keys();
        await Promise.all(
          keys
            .filter((req) => /Qwen3-0\.6B-ONNX-OPT/i.test(req.url))
            .map((req) => cache.delete(req)),
        );
      } catch { /* advisory only */ }
    }

    const modelsToTry = [targetModel, ...(fallbackModelId && fallbackModelId !== targetModel ? [fallbackModelId] : [])];
    const hasWebGpuFp16 = await webGpuAvailable(true);
    const hasWebGpu = hasWebGpuFp16 || (await webGpuAvailable(false));
    let lastError: unknown;
    const attemptFailures: string[] = [];

    for (const modelId of modelsToTry) {
      let dtypes: string[];
      try { dtypes = await ModelRegistry.get_available_dtypes(modelId); }
      catch (error) {
        attemptFailures.push(`${modelId}: ${error instanceof Error ? error.message : String(error)}`);
        lastError = error;
        continue;
      }

      const candidates: Array<{ device: Device; dtype: ChatDtype }> = [];
      if (hasWebGpuFp16 && dtypes.includes('q4f16')) candidates.push({ device: 'webgpu', dtype: 'q4f16' });
      else if (hasWebGpu && dtypes.includes('q4')) candidates.push({ device: 'webgpu', dtype: 'q4' });
      // On WASM, prefer q8 (smaller than q4 for SmolLM2-360M and well-optimised on CPU) then q4
      for (const dtype of ['q8', 'q4'] as const) if (dtypes.includes(dtype)) candidates.push({ device: 'wasm', dtype });

      for (const candidate of candidates) {
        let pipe: Pipe | null = null;
        const diag: ModelDiagnostic = {
          buildId: __ACPH_BUILD_ID__,
          sourceRevision: __ACPH_SOURCE_REVISION__,
          modelId,
          revision: 'main',
          onnxFile: onnxFileFor(candidate.dtype),
          transformersVersion: __TRANSFORMERS_VERSION__,
          onnxRuntimeVersion: __ONNX_RUNTIME_VERSION__,
          backend: candidate.device,
          dtype: candidate.dtype,
          attemptFailures,
          downloadStatus: 'loading',
          sessionStatus: 'initializing',
          inferenceTestStatus: 'waiting',
        };
        report(requestId, 'chat', diag, `Loading ${modelId} (${candidate.dtype}) on ${candidate.device.toUpperCase()}…`);
        try {
          pipe = await pipeline('text-generation', modelId, {
            device: candidate.device,
            dtype: candidate.dtype,
            progress_callback: (info: any) => {
              const stats = trackDownload(info);
              diag.downloadStatus = info.status === 'progress' || info.status === 'progress_total' ? `${stats.percent}%` : (info.status ?? 'loading');
              if (typeof info.file === 'string' && /\.onnx(?:_data)?(?:$|\?)/i.test(info.file)) diag.onnxFile = info.file.split('/').slice(-2).join('/').split('?')[0];
              report(requestId, 'chat', diag, info.file || `Downloading (${diag.downloadStatus})…`, stats);
            },
          }) as unknown as Pipe;
          diag.downloadStatus = 'complete';
          diag.sessionStatus = 'initialized';
          diag.inferenceTestStatus = 'running';
          report(requestId, 'chat', diag, 'Running quick local inference check…');
          const warmupPrompt = isQwen3Model(modelId) ? 'Reply OK /no_think' : 'Reply OK';
          const result = await pipe([
            { role: 'user', content: warmupPrompt },
          ], { max_new_tokens: 4, do_sample: false });
          const rawOutput = generatedText(result).trim();
          const output = rawOutput.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
          if (!output && !rawOutput) throw new Error('Local LLM inference check returned empty output.');
          diag.inferenceTestStatus = 'passed';
          chatDiagnostic = diag;
          chat = pipe;
          loadedChatModelId = modelId;
          self.postMessage({ type: 'ready', requestId, model: 'chat', device: candidate.device, diagnostic: diag });
          return;
        } catch (error) {
          lastError = error;
          if (pipe?.dispose) await pipe.dispose().catch(() => undefined);
          diag.sessionStatus = 'failed';
          diag.inferenceTestStatus = 'failed';
          const message = error instanceof Error ? error.message : String(error);
          diag.errorStack = error instanceof Error ? (error.stack ?? message) : String(error);
          attemptFailures.push(`${modelId} ${candidate.device}/${candidate.dtype}: ${message}`);
          diag.attemptFailures = [...attemptFailures];
          chatDiagnostic = diag;
          report(requestId, 'chat', diag, 'Variant failed inference check; trying fallback.');
        }
      }
    }
    throw lastError instanceof Error ? lastError : new Error(`Could not initialize ${targetModel}.`);
  })();
  try { await loading; }
  catch (error) { self.postMessage({ type: 'error', requestId, model: which, ...errorDetails(error), diagnostic: which === 'asr' ? asrDiagnostic : chatDiagnostic }); }
  finally { loading = null; }
}

self.addEventListener('message', async (event: MessageEvent) => {
  const message = event.data;
  try {
    if (message.type === 'cancel') {
      const targetId = String(message.requestId ?? '');
      if (targetId) {
        cancelledRequests.add(targetId);
        activeStoppingCriteria.get(targetId)?.interrupt();
      }
      return;
    }
    if (message.type === 'load') {
      await load(message.model, message.requestId, message.modelId, message.fallbackModelId, message.englishOnly, message.asrDtype);
      return;
    }
    if (message.type === 'transcribe') {
      if (!asr) throw new Error('Speech recognition model is not ready.');
      self.postMessage({ type: 'status', requestId: message.requestId, model: 'asr', status: 'processing', message: 'Transcribing locally…' });
      const isLongClip = message.audio && message.audio.length > 28 * 16000;
      const result = await asr(message.audio, {
        ...(loadedAsrEnglishOnly ? {} : { language: 'english', task: 'transcribe' }),
        ...(loadedAsrModelId?.includes('moonshine')
          ? {}
          : {
              ...(isLongClip ? { chunk_length_s: 30, stride_length_s: 5 } : {}),
              do_sample: false,
              num_beams: 1,
              no_repeat_ngram_size: 3,
            }),
        return_timestamps: false,
      });
      self.postMessage({ type: 'result', requestId: message.requestId, text: Array.isArray(result) ? result.map((part: any) => part.text ?? '').join(' ').trim() : result.text ?? '' });
      return;
    }
    if (message.type === 'understand') {
      if (!chat || !chatDiagnostic || chatDiagnostic.inferenceTestStatus !== 'passed') throw new Error('Local conversational model has not passed its inference check.');
      self.postMessage({ type: 'status', requestId: message.requestId, model: 'chat', status: 'processing', diagnostic: chatDiagnostic, message: 'Understanding your answer locally…' });
      await runChatInference(message.requestId, message.prompt, 85);
      return;
    }
    if (message.type === 'enhance') {
      if (!chat || !chatDiagnostic || chatDiagnostic.inferenceTestStatus !== 'passed') throw new Error('Local AI model is not loaded yet.');
      self.postMessage({ type: 'status', requestId: message.requestId, model: 'chat', status: 'processing', diagnostic: chatDiagnostic, message: 'Enhancing text locally…' });
      const maxTokens = typeof message.maxNewTokens === 'number' ? Math.min(220, Math.max(24, message.maxNewTokens)) : 120;
      await runChatInference(message.requestId, message.prompt, maxTokens, {
        systemPrompt: typeof message.systemPrompt === 'string' ? message.systemPrompt : undefined,
        stream: Boolean(message.stream),
      });
    }
  } catch (error) {
    self.postMessage({ type: 'error', requestId: message.requestId, ...errorDetails(error), diagnostic: chatDiagnostic });
  }
});
