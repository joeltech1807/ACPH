import { normalizeSpeechPcm } from './voiceActivityDetection';

export type WhisperModelKey = 'base' | 'small';
export type WhisperDevice = 'webgpu' | 'wasm';
export type WhisperEngineStatus = 'idle' | 'downloading' | 'loading' | 'ready' | 'transcribing';

export interface WhisperModelOption {
  key: WhisperModelKey;
  id: string;
  label: string;
  approxSize: string;
  description: string;
}

export const WHISPER_MODELS: Record<WhisperModelKey, WhisperModelOption> = {
  base: {
    key: 'base',
    id: 'onnx-community/whisper-base',
    label: 'Whisper Base (Quantized)',
    approxSize: '~80 MB',
    description: 'Recommended default. Fast local inference with Indian English & multilingual support.',
  },
  small: {
    key: 'small',
    id: 'onnx-community/whisper-small',
    label: 'Whisper Small (Quantized)',
    approxSize: '~270 MB',
    description: 'High-accuracy mode for capable devices. Larger one-time download.',
  },
};

export interface TranscriptionLanguageOption {
  code: string;
  label: string;
}

export const TRANSCRIPTION_LANGUAGES: readonly TranscriptionLanguageOption[] = [
  { code: 'english', label: 'English (India / Global)' },
  { code: 'hindi', label: 'Hindi' },
  { code: 'tamil', label: 'Tamil' },
  { code: 'telugu', label: 'Telugu' },
  { code: 'kannada', label: 'Kannada' },
  { code: 'malayalam', label: 'Malayalam' },
  { code: 'marathi', label: 'Marathi' },
  { code: 'bengali', label: 'Bengali' },
  { code: 'gujarati', label: 'Gujarati' },
];

export interface ModelProgressInfo {
  file: string;
  loaded: number;
  total: number;
  percent: number;
}

const TARGET_SAMPLE_RATE = 16000;
const DOWNLOADED_MODELS_KEY = 'acph_whisper_downloaded_models_v1';
const SELECTED_MODEL_KEY = 'acph_whisper_selected_model_v1';

export function getSavedModelKey(): WhisperModelKey {
  try {
    const val = localStorage.getItem(SELECTED_MODEL_KEY);
    return val === 'small' ? 'small' : 'base';
  } catch {
    return 'base';
  }
}

export function saveSelectedModelKey(key: WhisperModelKey): void {
  try {
    localStorage.setItem(SELECTED_MODEL_KEY, key);
  } catch {
    /* ignore storage errors */
  }
}

function getRecordedCachedModels(): Set<string> {
  try {
    const raw = localStorage.getItem(DOWNLOADED_MODELS_KEY);
    if (!raw) return new Set();
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? new Set(arr.filter((v): v is string => typeof v === 'string')) : new Set();
  } catch {
    return new Set();
  }
}

function markModelCached(modelId: string): void {
  try {
    const set = getRecordedCachedModels();
    set.add(modelId);
    localStorage.setItem(DOWNLOADED_MODELS_KEY, JSON.stringify(Array.from(set)));
  } catch {
    /* ignore */
  }
}

export async function isModelCachedLocally(modelKey: WhisperModelKey): Promise<boolean> {
  const modelId = WHISPER_MODELS[modelKey].id;
  if (getRecordedCachedModels().has(modelId)) {
    if (typeof caches !== 'undefined') {
      try {
        const cache = await caches.open('transformers-cache');
        const keys = await cache.keys();
        if (keys.some((req) => req.url.includes(modelId))) return true;
      } catch {
        return true;
      }
    } else {
      return true;
    }
  }
  if (typeof caches !== 'undefined') {
    try {
      const cache = await caches.open('transformers-cache');
      const keys = await cache.keys();
      const found = keys.some((req) => req.url.includes(modelId) && req.url.includes('.onnx'));
      if (found) markModelCached(modelId);
      return found;
    } catch {
      return false;
    }
  }
  return false;
}

export async function detectPreferredDevice(): Promise<WhisperDevice> {
  try {
    const nav = navigator as Navigator & { gpu?: { requestAdapter(): Promise<unknown> } };
    if (nav.gpu) {
      const adapter = await nav.gpu.requestAdapter();
      if (adapter) return 'webgpu';
    }
  } catch {
    /* fall back to WASM */
  }
  return 'wasm';
}

export function pickSupportedAudioMimeType(): string {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
  ];
  for (const mime of candidates) {
    if (typeof MediaRecorder.isTypeSupported === 'function' && MediaRecorder.isTypeSupported(mime)) {
      return mime;
    }
  }
  return '';
}

export function formatElapsedTime(totalSeconds: number): string {
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function resampleMonoTo16k(audioBuffer: AudioBuffer): Float32Array {
  const numChannels = audioBuffer.numberOfChannels;
  const srcLen = audioBuffer.length;
  const mono = new Float32Array(srcLen);
  for (let ch = 0; ch < numChannels; ch += 1) {
    const channelData = audioBuffer.getChannelData(ch);
    for (let i = 0; i < srcLen; i += 1) {
      mono[i] += channelData[i] / numChannels;
    }
  }

  if (audioBuffer.sampleRate === TARGET_SAMPLE_RATE) return mono;

  const ratio = audioBuffer.sampleRate / TARGET_SAMPLE_RATE;
  const outLen = Math.max(1, Math.floor(srcLen / ratio));
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i += 1) {
    const srcPos = i * ratio;
    const idx = Math.floor(srcPos);
    const frac = srcPos - idx;
    const a = mono[idx] ?? 0;
    const b = mono[Math.min(idx + 1, srcLen - 1)] ?? a;
    out[i] = a + (b - a) * frac;
  }
  return out;
}

/** Encode a mono PCM window as WAV so the existing local Whisper worker can decode it. */
export function encodePcm16Wav(samples: Float32Array, sampleRate: number): Blob {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  const write = (offset: number, value: string) => {
    for (let i = 0; i < value.length; i += 1) view.setUint8(offset + i, value.charCodeAt(i));
  };
  write(0, 'RIFF'); view.setUint32(4, 36 + samples.length * 2, true); write(8, 'WAVE');
  write(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true);
  view.setUint16(22, 1, true); view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); view.setUint16(32, 2, true);
  view.setUint16(34, 16, true); write(36, 'data'); view.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i += 1) {
    const value = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(44 + i * 2, value < 0 ? value * 0x8000 : value * 0x7fff, true);
  }
  return new Blob([buffer], { type: 'audio/wav' });
}

export async function decodeAudioBlobToFloat32(blob: Blob): Promise<Float32Array> {
  if (blob.size < 256) {
    throw new Error('No audio was captured. Please check your microphone and try again.');
  }
  const AudioCtx = window.AudioContext ?? (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) {
    throw new Error('Web Audio decoding (AudioContext) is not supported in this browser.');
  }
  const ctx = new AudioCtx();
  try {
    const arrayBuffer = await blob.arrayBuffer();
    const decoded = await ctx.decodeAudioData(arrayBuffer);
    return normalizeSpeechPcm(resampleMonoTo16k(decoded));
  } finally {
    await ctx.close().catch(() => {});
  }
}

// ─── Singleton Web Worker Manager ─────────────────────────────────────────────
let workerInstance: Worker | null = null;
let loadedModelIdInMemory: string | null = null;
let activeDeviceInMemory: WhisperDevice | null = null;

function getWhisperWorker(): Worker {
  if (!workerInstance) {
    workerInstance = new Worker(new URL('../workers/whisperWorker.ts', import.meta.url), {
      type: 'module',
    });
  }
  return workerInstance;
}

export function isModelLoadedInMemory(modelKey: WhisperModelKey): boolean {
  return loadedModelIdInMemory === WHISPER_MODELS[modelKey].id;
}

export async function loadLocalWhisperModel(
  modelKey: WhisperModelKey,
  callbacks?: {
    onStatus?: (status: WhisperEngineStatus, message: string, device?: WhisperDevice) => void;
    onProgress?: (progress: ModelProgressInfo) => void;
  },
): Promise<{ modelId: string; device: WhisperDevice }> {
  const modelId = WHISPER_MODELS[modelKey].id;
  const cached = await isModelCachedLocally(modelKey);
  if (!cached && !navigator.onLine) {
    throw new Error(
      `The ${WHISPER_MODELS[modelKey].label} model is not downloaded yet. Connect to the internet once to download it for offline use.`,
    );
  }

  const preferredDevice = await detectPreferredDevice();
  const worker = getWhisperWorker();
  const requestId = `load_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

  return new Promise((resolve, reject) => {
    const onMessage = (event: MessageEvent) => {
      const data = event.data;
      if (data?.type === 'status') {
        callbacks?.onStatus?.(data.status, data.message, data.device);
      } else if (data?.type === 'progress') {
        callbacks?.onProgress?.({
          file: data.file ?? '',
          loaded: data.loaded ?? 0,
          total: data.total ?? 0,
          percent: data.percent ?? 0,
        });
      } else if (data?.type === 'loaded' && data.requestId === requestId) {
        cleanup();
        loadedModelIdInMemory = data.modelId;
        activeDeviceInMemory = data.device;
        markModelCached(modelId);
        resolve({ modelId: data.modelId, device: data.device });
      } else if (data?.type === 'error' && data.requestId === requestId) {
        cleanup();
        reject(new Error(data.error || 'Could not load local Whisper model.'));
      }
    };

    const onError = (err: ErrorEvent) => {
      cleanup();
      reject(new Error(err.message || 'Whisper worker crashed while loading model.'));
    };

    const cleanup = () => {
      worker.removeEventListener('message', onMessage);
      worker.removeEventListener('error', onError);
    };

    worker.addEventListener('message', onMessage);
    worker.addEventListener('error', onError);
    worker.postMessage({ type: 'load', requestId, modelId, device: preferredDevice });
  });
}

export async function transcribeWithLocalWhisper(
  audioBlob: Blob,
  options: {
    sessionId: string;
    modelKey: WhisperModelKey;
    language: string;
    onStatus?: (status: WhisperEngineStatus, message: string, device?: WhisperDevice) => void;
    onProgress?: (progress: ModelProgressInfo) => void;
  },
): Promise<{ text: string; device: WhisperDevice }> {
  const modelId = WHISPER_MODELS[options.modelKey].id;
  const cached = await isModelCachedLocally(options.modelKey);
  if (!cached && !navigator.onLine) {
    throw new Error(
      `The ${WHISPER_MODELS[options.modelKey].label} model is not cached locally. Connect to the internet once to download it.`,
    );
  }

  options.onStatus?.('loading', 'Decoding audio locally…');
  const samples = await decodeAudioBlobToFloat32(audioBlob);
  const preferredDevice = activeDeviceInMemory ?? (await detectPreferredDevice());
  const worker = getWhisperWorker();
  const requestId = `tx_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

  return new Promise((resolve, reject) => {
    const onMessage = (event: MessageEvent) => {
      const data = event.data;
      if (data?.type === 'status') {
        options.onStatus?.(data.status, data.message, data.device);
      } else if (data?.type === 'progress') {
        options.onProgress?.({
          file: data.file ?? '',
          loaded: data.loaded ?? 0,
          total: data.total ?? 0,
          percent: data.percent ?? 0,
        });
      } else if (data?.type === 'result' && data.requestId === requestId) {
        cleanup();
        loadedModelIdInMemory = modelId;
        activeDeviceInMemory = data.device;
        markModelCached(modelId);
        resolve({ text: data.text ?? '', device: data.device });
      } else if (data?.type === 'error' && data.requestId === requestId) {
        cleanup();
        reject(new Error(data.error || 'Local Whisper transcription failed.'));
      }
    };

    const onError = (err: ErrorEvent) => {
      cleanup();
      reject(new Error(err.message || 'Whisper worker encountered an error.'));
    };

    const cleanup = () => {
      worker.removeEventListener('message', onMessage);
      worker.removeEventListener('error', onError);
    };

    worker.addEventListener('message', onMessage);
    worker.addEventListener('error', onError);
    worker.postMessage(
      {
        type: 'transcribe',
        requestId,
        sessionId: options.sessionId,
        modelId,
        device: preferredDevice,
        language: options.language || 'english',
        audio: samples,
      },
      [samples.buffer],
    );
  });
}

export async function clearLocalWhisperCache(): Promise<void> {
  try {
    localStorage.removeItem(DOWNLOADED_MODELS_KEY);
  } catch {
    /* ignore */
  }
  loadedModelIdInMemory = null;
  activeDeviceInMemory = null;

  if (workerInstance) {
    const worker = workerInstance;
    const requestId = `clear_${Date.now()}`;
    await new Promise<void>((resolve) => {
      const onMessage = (event: MessageEvent) => {
        if (event.data?.requestId === requestId) {
          worker.removeEventListener('message', onMessage);
          resolve();
        }
      };
      worker.addEventListener('message', onMessage);
      worker.postMessage({ type: 'clear-cache', requestId });
    });
  } else if (typeof caches !== 'undefined') {
    await caches.delete('transformers-cache');
  }
}
