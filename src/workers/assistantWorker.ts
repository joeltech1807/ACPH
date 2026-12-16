import { env, pipeline } from '@huggingface/transformers';

env.allowRemoteModels = true;
env.allowLocalModels = false;
env.useBrowserCache = true;

const DEFAULT_ASR_MODEL = 'onnx-community/whisper-base';
type Device = 'webgpu' | 'wasm';
type Pipe = ((input: any, options?: any) => Promise<any>) & { dispose?: () => Promise<void> };
type AsrDiagnostic = {
  buildId: string;
  sourceRevision: string;
  modelId: string;
  revision: string;
  onnxFile: string;
  transformersVersion: string;
  onnxRuntimeVersion: string;
  errorStack?: string;
  backend: Device;
  dtype: string;
  downloadStatus: string;
  sessionStatus: string;
  inferenceTestStatus: string;
};

let asr: Pipe | null = null;
let loadedAsrModelId: string | null = null;
let loading: Promise<void> | null = null;
let asrDiagnostic: AsrDiagnostic | null = null;

async function webGpuAvailable(): Promise<boolean> {
  try {
    const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<any> } }).gpu;
    const adapter = await gpu?.requestAdapter();
    if (!adapter) return false;
    const device = await adapter.requestDevice();
    device.destroy();
    return true;
  } catch { return false; }
}

function report(requestId: string, diagnostic: AsrDiagnostic, message: string) {
  self.postMessage({ type: 'status', requestId, model: 'asr', diagnostic, message });
}

function errorDetails(error: unknown) {
  if (error instanceof Error) return { error: error.message, stack: error.stack ?? `${error.name}: ${error.message}` };
  return { error: String(error), stack: String(error) };
}

async function loadAsr(requestId: string, requestedModelId?: string) {
  const targetModel = requestedModelId || DEFAULT_ASR_MODEL;
  if (asr && loadedAsrModelId === targetModel) {
    self.postMessage({ type: 'ready', requestId, model: 'asr', device: asrDiagnostic?.backend, diagnostic: asrDiagnostic });
    return;
  }
  if (loading) await loading;

  loading = (async () => {
    if (asr && loadedAsrModelId !== targetModel) {
      await asr.dispose?.().catch(() => undefined);
      asr = null;
      loadedAsrModelId = null;
    }

    const hasWebGpu = await webGpuAvailable();
    const candidates: Array<{ device: Device; dtype: { encoder_model: string; decoder_model_merged: string } }> = [];
    if (hasWebGpu) candidates.push({ device: 'webgpu', dtype: { encoder_model: 'q8', decoder_model_merged: 'q4' } });
    candidates.push({ device: 'wasm', dtype: { encoder_model: 'q8', decoder_model_merged: 'quantized' } });

    let lastError: unknown;
    for (const candidate of candidates) {
      let pipe: Pipe | null = null;
      const diag: AsrDiagnostic = {
        buildId: __ACPH_BUILD_ID__,
        sourceRevision: __ACPH_SOURCE_REVISION__,
        modelId: targetModel,
        revision: 'main',
        onnxFile: 'encoder_model_q8 + decoder_model_merged',
        transformersVersion: __TRANSFORMERS_VERSION__,
        onnxRuntimeVersion: __ONNX_RUNTIME_VERSION__,
        backend: candidate.device,
        dtype: `${candidate.dtype.encoder_model}/${candidate.dtype.decoder_model_merged}`,
        downloadStatus: 'loading',
        sessionStatus: 'initializing',
        inferenceTestStatus: 'waiting',
      };
      report(requestId, diag, `Loading ${targetModel} on ${candidate.device.toUpperCase()}…`);
      try {
        pipe = await pipeline('automatic-speech-recognition', targetModel, {
          device: candidate.device,
          dtype: candidate.dtype as any,
          progress_callback: (info: any) => {
            const percent = typeof info.progress === 'number' ? Math.round(info.progress) : (info.total ? Math.round(info.loaded * 100 / info.total) : 0);
            self.postMessage({ type: 'progress', requestId, model: 'asr', status: info.status, file: info.file ?? '', loaded: info.loaded ?? 0, total: info.total ?? 0, percent });
          },
        }) as unknown as Pipe;
        diag.downloadStatus = 'complete';
        diag.sessionStatus = 'initialized';
        diag.inferenceTestStatus = 'running';
        await pipe(new Float32Array(8000), { language: 'english', task: 'transcribe', return_timestamps: false });
        diag.inferenceTestStatus = 'passed';
        asr = pipe;
        loadedAsrModelId = targetModel;
        asrDiagnostic = diag;
        self.postMessage({ type: 'ready', requestId, model: 'asr', device: candidate.device, diagnostic: diag });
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
  })();
  try { await loading; }
  catch (error) { self.postMessage({ type: 'error', requestId, model: 'asr', ...errorDetails(error), diagnostic: asrDiagnostic }); }
  finally { loading = null; }
}

self.addEventListener('message', async (event: MessageEvent) => {
  const message = event.data;
  try {
    if (message.type === 'load') { await loadAsr(message.requestId, message.modelId); return; }
    if (message.type === 'transcribe') {
      if (!asr) throw new Error('Speech recognition model is not ready.');
      self.postMessage({ type: 'status', requestId: message.requestId, model: 'asr', status: 'processing', message: 'Transcribing locally…' });
      const result = await asr(message.audio, {
        language: 'english',
        task: 'transcribe',
        chunk_length_s: 30,
        stride_length_s: 5,
        return_timestamps: false,
        do_sample: false,
        num_beams: 1,
        no_repeat_ngram_size: 3,
      });
      self.postMessage({ type: 'result', requestId: message.requestId, text: Array.isArray(result) ? result.map((part: any) => part.text ?? '').join(' ').trim() : result.text ?? '' });
    }
  } catch (error) {
    self.postMessage({ type: 'error', requestId: message.requestId, ...errorDetails(error), diagnostic: asrDiagnostic });
  }
});
