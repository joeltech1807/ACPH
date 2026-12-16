import { env, ModelRegistry, pipeline } from '@huggingface/transformers';
import { ASSISTANT_CHAT_MODEL, ASSISTANT_CHAT_REVISION } from '../utils/assistantModelConfig';

env.allowRemoteModels = true;
env.allowLocalModels = false;
env.useBrowserCache = true;

const ASR_MODEL = 'onnx-community/whisper-tiny';
type Device = 'webgpu' | 'wasm';
type ChatDtype = 'q4f16' | 'q4' | 'q8';
type Pipe = ((input: any, options?: any) => Promise<any>) & { dispose?: () => Promise<void> };
type ChatDiagnostic = {
  buildId: string;
  sourceRevision: string;
  modelId: string;
  revision: string;
  onnxFile: string;
  transformersVersion: string;
  onnxRuntimeVersion: string;
  errorStack?: string;
  typeMismatch?: string;
  attemptFailures?: string[];
  backend: Device;
  dtype: string;
  downloadStatus: string;
  sessionStatus: string;
  inferenceTestStatus: string;
};
let asr: Pipe | null = null;
let chat: Pipe | null = null;
let loading: Promise<void> | null = null;
let chatDiagnostic: ChatDiagnostic | null = null;
let chatInferenceQueue: Promise<void> = Promise.resolve();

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

function report(requestId: string, diagnostic: ChatDiagnostic, message: string) {
  self.postMessage({ type: 'status', requestId, model: 'chat', diagnostic, message });
}

function errorDetails(error: unknown) {
  if (error instanceof Error) return { error: error.message, stack: error.stack ?? `${error.name}: ${error.message}` };
  return { error: String(error), stack: String(error) };
}

function onnxFileFor(dtype: ChatDtype) {
  return `onnx/model${({ q4f16: '_q4f16', q4: '_q4', q8: '_quantized' } as const)[dtype]}.onnx`;
}

function runChatInference(requestId: string, prompt: string) {
  const task = chatInferenceQueue.then(async () => {
    if (!chat) throw new Error('Qwen is not ready.');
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
    const started = performance.now();
    try {
      const result = await chat([{ role: 'user', content: `${prompt}\n/no_think` }], { max_new_tokens: 112, do_sample: false });
      const modelCallMs = performance.now() - started;
      const metrics = { tokenizationMs, generationMs: Math.max(0, modelCallMs - tokenizationMs), modelCallMs };
      self.postMessage({ type: 'status', requestId, model: 'chat', metrics, message: 'Answer processed by the local model.' });
      self.postMessage({ type: 'result', requestId, text: generatedText(result), metrics });
    } finally {
      if (typeof originalCall === 'function') tokenizer._call = originalCall;
    }
  });
  chatInferenceQueue = task.then(() => undefined, () => undefined);
  return task;
}

async function load(which: 'asr' | 'chat', requestId: string) {
  if ((which === 'asr' && asr) || (which === 'chat' && chat)) {
    self.postMessage({ type: 'ready', requestId, model: which, device: which === 'chat' ? chatDiagnostic?.backend : undefined, diagnostic: chatDiagnostic });
    return;
  }
  if (loading) await loading;
  if ((which === 'asr' && asr) || (which === 'chat' && chat)) {
    self.postMessage({ type: 'ready', requestId, model: which, device: which === 'chat' ? chatDiagnostic?.backend : undefined, diagnostic: chatDiagnostic });
    return;
  }
  loading = (async () => {
    const model = which === 'asr' ? ASR_MODEL : ASSISTANT_CHAT_MODEL;
    const candidates: Array<{ device: Device; dtype: ChatDtype }> = [];
    if (which === 'asr') {
      const hasWebGpu = await webGpuAvailable();
      if (hasWebGpu) candidates.push({ device: 'webgpu', dtype: 'q8' });
      candidates.push({ device: 'wasm', dtype: 'q8' });
    } else {
      const memoryGb = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
      if (memoryGb !== undefined && memoryGb <= 2) {
        throw new Error('This device reports 2 GB of memory or less. Qwen3 may not fit safely; use manual entry or direct dictation on this device.');
      }
      const hasWebGpu = await webGpuAvailable(true);
      chatDiagnostic = {
        buildId: __ACPH_BUILD_ID__, sourceRevision: __ACPH_SOURCE_REVISION__, modelId: model, revision: ASSISTANT_CHAT_REVISION, onnxFile: 'resolved by Transformers.js ModelRegistry',
        transformersVersion: __TRANSFORMERS_VERSION__, onnxRuntimeVersion: __ONNX_RUNTIME_VERSION__, backend: hasWebGpu ? 'webgpu' : 'wasm', dtype: 'detecting',
        downloadStatus: 'checking model config and available ONNX files', sessionStatus: 'waiting', inferenceTestStatus: 'waiting',
      };
      report(requestId, chatDiagnostic, 'Checking the pinned Qwen model revision and available ONNX dtypes…');
      let dtypes: string[];
      try { dtypes = await ModelRegistry.get_available_dtypes(model, { revision: ASSISTANT_CHAT_REVISION }); }
      catch (error) {
        chatDiagnostic.downloadStatus = 'failed';
        chatDiagnostic.sessionStatus = 'not started';
        report(requestId, chatDiagnostic, 'Could not verify model files from Hugging Face.');
        throw new Error(`Could not verify ${model} at revision ${ASSISTANT_CHAT_REVISION}: ${error instanceof Error ? error.message : String(error)}`);
      }
      if (hasWebGpu && dtypes.includes('q4f16')) candidates.push({ device: 'webgpu', dtype: 'q4f16' });
      for (const dtype of ['q4', 'q8'] as const) if (dtypes.includes(dtype)) candidates.push({ device: 'wasm', dtype });
      if (!candidates.length) {
        chatDiagnostic.downloadStatus = 'no supported ONNX dtype';
        chatDiagnostic.sessionStatus = 'not started';
        throw new Error(`No verified ONNX dtype is available for ${model} at revision ${ASSISTANT_CHAT_REVISION}. Registry reports: ${dtypes.join(', ') || 'none'}.`);
      }
    }

    let lastError: unknown;
    const attemptFailures: string[] = [];
    for (const candidate of candidates) {
      let pipe: Pipe | null = null;
      const diagnostic: ChatDiagnostic | null = which === 'chat' ? {
        buildId: __ACPH_BUILD_ID__, sourceRevision: __ACPH_SOURCE_REVISION__, modelId: model, revision: ASSISTANT_CHAT_REVISION, onnxFile: onnxFileFor(candidate.dtype),
        transformersVersion: __TRANSFORMERS_VERSION__, onnxRuntimeVersion: __ONNX_RUNTIME_VERSION__, backend: candidate.device, dtype: candidate.dtype,
        attemptFailures,
        downloadStatus: 'loading', sessionStatus: 'initializing', inferenceTestStatus: 'waiting',
      } : null;
      if (diagnostic) report(requestId, diagnostic, `Loading ${model} (${candidate.dtype}) on ${candidate.device.toUpperCase()}…`);
      else self.postMessage({ type: 'status', requestId, model: which, status: 'loading', message: `Loading Whisper Tiny on ${candidate.device.toUpperCase()}…` });
      try {
        pipe = await pipeline(which === 'asr' ? 'automatic-speech-recognition' : 'text-generation', model, {
          device: candidate.device,
          dtype: candidate.dtype,
          ...(which === 'chat' ? { revision: ASSISTANT_CHAT_REVISION } : {}),
          progress_callback: (info: any) => {
            const percent = typeof info.progress === 'number' ? Math.round(info.progress) : (info.total ? Math.round(info.loaded * 100 / info.total) : 0);
            if (diagnostic) {
              diagnostic.downloadStatus = info.status === 'progress' || info.status === 'progress_total' ? `${percent}%` : (info.status ?? 'loading');
              if (typeof info.file === 'string' && /\.onnx(?:_data)?(?:$|\?)/i.test(info.file)) diagnostic.onnxFile = info.file.split('/').slice(-2).join('/').split('?')[0];
              report(requestId, diagnostic, info.file || `Downloading model files (${diagnostic.downloadStatus})…`);
            } else {
              self.postMessage({ type: 'progress', requestId, model: which, status: info.status, file: info.file ?? '', loaded: info.loaded ?? 0, total: info.total ?? 0, percent });
            }
          },
        }) as unknown as Pipe;

        if (which === 'chat' && diagnostic) {
          diagnostic.downloadStatus = 'complete';
          diagnostic.sessionStatus = 'initialized';
          diagnostic.inferenceTestStatus = 'running';
          report(requestId, diagnostic, 'Running local Qwen inference check…');
          const result = await pipe([
            { role: 'system', content: 'You are a warm, concise patient interviewer. Ask one question only.' },
            { role: 'user', content: 'We are beginning a patient interview. Ask the patient to share their name. /no_think' },
          ], { max_new_tokens: 48, do_sample: false });
          const output = generatedText(result).trim();
          if (!output || !/(name|patient)/i.test(output)) throw new Error(`Qwen inference check returned an empty or irrelevant answer: ${output || '(empty)'}`);
          diagnostic.inferenceTestStatus = 'passed';
          chatDiagnostic = diagnostic;
          chat = pipe;
        } else if (which === 'asr') {
          asr = pipe;
        }
        self.postMessage({ type: 'ready', requestId, model: which, device: candidate.device, diagnostic });
        return;
      } catch (error) {
        lastError = error;
        if (pipe?.dispose) await pipe.dispose().catch(() => undefined);
        if (which === 'chat' && diagnostic) {
          diagnostic.sessionStatus = 'failed';
          diagnostic.inferenceTestStatus = 'failed';
          const message = error instanceof Error ? error.message : String(error);
          diagnostic.errorStack = error instanceof Error ? (error.stack ?? `${error.name}: ${message}`) : String(error);
          const mismatch = message.match(/Type \((tensor\([^)]*\)) of output arg .*? does not match expected type \((tensor\([^)]*\))\)/i);
          if (mismatch) diagnostic.typeMismatch = `Node output actual type: ${mismatch[1]}; expected type: ${mismatch[2]}. ONNX Runtime's message does not include the node input type.`;
          attemptFailures.push(`${candidate.device}/${candidate.dtype} (${diagnostic.onnxFile}): ${message}${diagnostic.typeMismatch ? ` ${diagnostic.typeMismatch}` : ''}`);
          diagnostic.attemptFailures = [...attemptFailures];
          chatDiagnostic = diagnostic;
          report(requestId, diagnostic, 'This model variant failed its session or inference check; trying the next verified backend/dtype.');
          // Remove only this model revision and dtype from Transformers.js cache.
          // This cache is separate from the application's IndexedDB records.
          if (/tensor\(float16\)|expected type \(tensor\(float\)\)|Type Error/i.test(message)) {
            try { await ModelRegistry.clear_pipeline_cache('text-generation', model, { revision: ASSISTANT_CHAT_REVISION, dtype: candidate.dtype, device: candidate.device }); }
            catch { /* keep the original diagnostic; the fallback can still proceed */ }
          }
        }
      }
    }
    throw lastError instanceof Error ? lastError : new Error(`Could not initialize ${model}.`);
  })();
  try { await loading; }
  catch (error) { self.postMessage({ type: 'error', requestId, model: which, ...errorDetails(error), diagnostic: chatDiagnostic }); }
  finally { loading = null; }
}

self.addEventListener('message', async (event: MessageEvent) => {
  const message = event.data;
  try {
    if (message.type === 'load') { await load(message.model, message.requestId); return; }
    if (message.type === 'transcribe') {
      if (!asr) throw new Error('Whisper is not ready.');
      self.postMessage({ type: 'status', requestId: message.requestId, model: 'asr', status: 'processing', message: 'Transcribing locally…' });
      const result = await asr(message.audio, {
        language: 'english',
        task: 'transcribe',
        chunk_length_s: 30,
        stride_length_s: 5,
        return_timestamps: false,
        do_sample: false,
        num_beams: 1,
      });
      self.postMessage({ type: 'result', requestId: message.requestId, text: Array.isArray(result) ? result.map((part: any) => part.text ?? '').join(' ').trim() : result.text ?? '' });
      return;
    }
    if (message.type === 'understand') {
      if (!chat || !chatDiagnostic || chatDiagnostic.inferenceTestStatus !== 'passed') throw new Error('Qwen has not passed its local inference check.');
      self.postMessage({ type: 'status', requestId: message.requestId, model: 'chat', status: 'processing', diagnostic: chatDiagnostic, message: 'Understanding your answer on this device…' });
      await runChatInference(message.requestId, message.prompt);
    }
  } catch (error) {
    self.postMessage({ type: 'error', requestId: message.requestId, ...errorDetails(error), diagnostic: chatDiagnostic });
  }
});
