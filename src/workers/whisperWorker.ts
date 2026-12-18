import { env, pipeline, type AutomaticSpeechRecognitionPipeline } from '@huggingface/transformers';

// Persist downloaded model weights in browser CacheStorage ('transformers-cache'),
// completely separate from Workbox static precache.
env.allowRemoteModels = true;
env.allowLocalModels = false;
if (typeof caches !== 'undefined') {
  env.useBrowserCache = true;
}

// Enable multi-threaded WASM SIMD when cross-origin isolation (SharedArrayBuffer) is active
try {
  const wasm = (env.backends as any)?.onnx?.wasm;
  if (wasm) {
    wasm.simd = true;
    wasm.numThreads = self.crossOriginIsolated ? Math.min(navigator.hardwareConcurrency || 4, 8) : 1;
  }
} catch { /* ignore if backend config differs */ }

type DeviceType = 'webgpu' | 'wasm';

interface LoadRequest {
  type: 'load';
  requestId: string;
  modelId: string;
  device: DeviceType;
}

interface TranscribeRequest {
  type: 'transcribe';
  requestId: string;
  sessionId: string;
  modelId: string;
  device: DeviceType;
  language: string;
  audio: Float32Array;
}

interface ClearCacheRequest {
  type: 'clear-cache';
  requestId: string;
}

type WorkerRequest = LoadRequest | TranscribeRequest | ClearCacheRequest;

let activePipeline: AutomaticSpeechRecognitionPipeline | null = null;
let activeModelId: string | null = null;
let activeDevice: DeviceType | null = null;

function computeRms(samples: Float32Array): number {
  if (samples.length === 0) return 0;
  let sumSq = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const v = samples[i];
    sumSq += v * v;
  }
  return Math.sqrt(sumSq / samples.length);
}

async function ensurePipeline(
  modelId: string,
  requestedDevice: DeviceType,
): Promise<{ pipe: AutomaticSpeechRecognitionPipeline; device: DeviceType }> {
  if (activePipeline && activeModelId === modelId && activeDevice) {
    return { pipe: activePipeline, device: activeDevice };
  }

  if (activePipeline) {
    try {
      await activePipeline.dispose();
    } catch {
      /* ignore disposal error */
    }
    activePipeline = null;
    activeModelId = null;
    activeDevice = null;
  }

  const devicesToTry: DeviceType[] = requestedDevice === 'webgpu' ? ['webgpu', 'wasm'] : ['wasm'];
  let lastError: unknown;

  for (const device of devicesToTry) {
    try {
      self.postMessage({
        type: 'status',
        status: 'downloading',
        message: `Preparing ${modelId} (${device.toUpperCase()})…`,
        device,
        modelId,
      });

      const pipe = (await pipeline('automatic-speech-recognition', modelId, {
        device,
        dtype: {
          encoder_model: 'q8',
          decoder_model_merged: 'q4',
        },
        progress_callback: (info: { status?: string; file?: string; loaded?: number; total?: number; progress?: number }) => {
          if (info.status === 'progress' || info.status === 'initiate' || info.status === 'done') {
            const percent = typeof info.progress === 'number'
              ? Math.round(info.progress)
              : info.total && info.loaded
                ? Math.round((info.loaded / info.total) * 100)
                : 0;
            self.postMessage({
              type: 'progress',
              file: info.file ?? '',
              loaded: info.loaded ?? 0,
              total: info.total ?? 0,
              percent,
              fileStatus: info.status,
            });
          } else if (info.status === 'ready') {
            self.postMessage({
              type: 'status',
              status: 'loading',
              message: 'Initializing local Whisper engine…',
              device,
              modelId,
            });
          }
        },
      })) as unknown as AutomaticSpeechRecognitionPipeline;

      activePipeline = pipe;
      activeModelId = modelId;
      activeDevice = device;

      self.postMessage({
        type: 'status',
        status: 'ready',
        message: `Local Whisper ready (${device.toUpperCase()}).`,
        device,
        modelId,
      });

      return { pipe, device };
    } catch (err) {
      lastError = err;
      // Fall back from WebGPU to CPU WASM if WebGPU initialization fails
    }
  }

  throw lastError instanceof Error ? lastError : new Error('Failed to initialize local Whisper model.');
}

self.addEventListener('message', async (event: MessageEvent<WorkerRequest>) => {
  const msg = event.data;

  if (msg.type === 'load') {
    try {
      const { device } = await ensurePipeline(msg.modelId, msg.device);
      self.postMessage({ type: 'loaded', requestId: msg.requestId, modelId: msg.modelId, device });
    } catch (err) {
      self.postMessage({
        type: 'error',
        requestId: msg.requestId,
        error: err instanceof Error ? err.message : 'Could not download or load the local Whisper model.',
      });
    }
    return;
  }

  if (msg.type === 'transcribe') {
    try {
      const { pipe, device } = await ensurePipeline(msg.modelId, msg.device);

      // Guard against pure silence so Whisper does not hallucinate filler phrases
      if (computeRms(msg.audio) < 0.0012) {
        self.postMessage({
          type: 'result',
          requestId: msg.requestId,
          sessionId: msg.sessionId,
          text: '',
          device,
        });
        return;
      }

      self.postMessage({
        type: 'status',
        status: 'transcribing',
        message: `Transcribing locally (${device.toUpperCase()})…`,
        device,
        modelId: msg.modelId,
      });

      const output = await pipe(msg.audio, {
        language: msg.language || 'english',
        task: 'transcribe',
        chunk_length_s: 30,
        stride_length_s: 5,
        return_timestamps: false,
        do_sample: false,
        num_beams: 1,
        no_repeat_ngram_size: 3,
      } as Record<string, unknown>);

      const rawText = Array.isArray(output)
        ? output.map((item) => (typeof item?.text === 'string' ? item.text : '')).join(' ')
        : typeof (output as { text?: unknown })?.text === 'string'
          ? (output as { text: string }).text
          : '';

      self.postMessage({
        type: 'result',
        requestId: msg.requestId,
        sessionId: msg.sessionId,
        text: rawText.trim(),
        device,
      });
    } catch (err) {
      self.postMessage({
        type: 'error',
        requestId: msg.requestId,
        sessionId: msg.sessionId,
        error: err instanceof Error ? err.message : 'Local Whisper transcription failed.',
      });
    }
    return;
  }

  if (msg.type === 'clear-cache') {
    try {
      if (activePipeline) {
        await activePipeline.dispose();
        activePipeline = null;
        activeModelId = null;
        activeDevice = null;
      }
      if (typeof caches !== 'undefined') {
        await caches.delete('transformers-cache');
      }
      self.postMessage({ type: 'cache-cleared', requestId: msg.requestId });
    } catch (err) {
      self.postMessage({
        type: 'error',
        requestId: msg.requestId,
        error: err instanceof Error ? err.message : 'Could not clear local Whisper model cache.',
      });
    }
  }
});
