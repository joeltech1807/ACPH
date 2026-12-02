import { env, pipeline } from '@huggingface/transformers';

env.allowRemoteModels = true;
env.allowLocalModels = false;
env.useBrowserCache = true;

const ASR_MODEL = 'onnx-community/whisper-tiny';
const CHAT_MODEL = 'onnx-community/Qwen3-0.6B-Instruct-ONNX';
type Device = 'webgpu' | 'wasm';
type Pipe = ((input: any, options?: any) => Promise<any>) & { dispose?: () => Promise<void> };
let asr: Pipe | null = null;
let chat: Pipe | null = null;
let loading: Promise<void> | null = null;
let device: Device = 'wasm';

async function pickDevice(): Promise<Device> {
  try {
    const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<unknown> } }).gpu;
    return gpu && await gpu.requestAdapter() ? 'webgpu' : 'wasm';
  } catch { return 'wasm'; }
}

async function load(which: 'asr' | 'chat', requestId: string) {
  if ((which === 'asr' && asr) || (which === 'chat' && chat)) {
    self.postMessage({ type: 'ready', requestId, model: which }); return;
  }
  if (loading) await loading;
  if ((which === 'asr' && asr) || (which === 'chat' && chat)) {
    self.postMessage({ type: 'ready', requestId, model: which }); return;
  }
  loading = (async () => {
    const model = which === 'asr' ? ASR_MODEL : CHAT_MODEL;
    const preferred = await pickDevice();
    const memoryGb = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
    if (which === 'chat' && memoryGb !== undefined && memoryGb <= 2) {
      throw new Error('This device reports 2 GB of memory or less. Qwen3 may not fit safely; use manual entry or direct dictation on this device.');
    }
    const candidates: Device[] = preferred === 'webgpu' ? ['webgpu', 'wasm'] : ['wasm'];
    let lastError: unknown;
    for (const selected of candidates) {
      try {
        self.postMessage({ type: 'status', requestId, model: which, status: 'loading', message: `Loading ${which === 'asr' ? 'Whisper Tiny' : 'Qwen3 0.6B'} on ${selected.toUpperCase()}…` });
        const pipe = await pipeline(which === 'asr' ? 'automatic-speech-recognition' : 'text-generation', model, {
          device: selected,
          // This Qwen ONNX export's q4 graph can emit float16 activations on WASM,
          // which older/non-GPU ORT builds reject. Use its float32-compatible q8
          // export for WASM; reserve q4f16 for WebGPU.
          dtype: which === 'asr' ? 'q8' : (selected === 'webgpu' ? 'q4f16' : 'q8'),
          progress_callback: (info: any) => self.postMessage({
            type: 'progress', requestId, model: which, status: info.status,
            file: info.file ?? '', loaded: info.loaded ?? 0, total: info.total ?? 0,
            percent: typeof info.progress === 'number' ? Math.round(info.progress) : (info.total ? Math.round(info.loaded * 100 / info.total) : 0),
          }),
        }) as unknown as Pipe;
        if (which === 'asr') asr = pipe; else chat = pipe;
        device = selected;
        self.postMessage({ type: 'ready', requestId, model: which, device });
        return;
      } catch (error) { lastError = error; }
    }
    throw lastError instanceof Error ? lastError : new Error(`Could not load ${model}.`);
  })();
  try { await loading; }
  catch (error) { self.postMessage({ type: 'error', requestId, model: which, error: error instanceof Error ? error.message : String(error) }); }
  finally { loading = null; }
}

self.addEventListener('message', async (event: MessageEvent) => {
  const message = event.data;
  try {
    if (message.type === 'load') { await load(message.model, message.requestId); return; }
    if (message.type === 'transcribe') {
      if (!asr) throw new Error('Whisper is not ready.');
      self.postMessage({ type: 'status', requestId: message.requestId, model: 'asr', status: 'processing', message: 'Transcribing locally…' });
      const result = await asr(message.audio, { language: 'english', task: 'transcribe', return_timestamps: false });
      self.postMessage({ type: 'result', requestId: message.requestId, text: Array.isArray(result) ? result.map((part: any) => part.text ?? '').join(' ').trim() : result.text ?? '' });
      return;
    }
    if (message.type === 'understand') {
      if (!chat) throw new Error('Qwen is not ready.');
      self.postMessage({ type: 'status', requestId: message.requestId, model: 'chat', status: 'processing', message: 'Understanding your answer on this device…' });
      const result = await chat([{ role: 'user', content: `${message.prompt}\n/no_think` }], { max_new_tokens: 128, do_sample: false });
      const generated = Array.isArray(result) ? result[0]?.generated_text : '';
      const text = typeof generated === 'string' ? generated : Array.isArray(generated) ? generated.at(-1)?.content : '';
      self.postMessage({ type: 'result', requestId: message.requestId, text: typeof text === 'string' ? text : '' });
    }
  } catch (error) {
    self.postMessage({ type: 'error', requestId: message.requestId, error: error instanceof Error ? error.message : String(error) });
  }
});
