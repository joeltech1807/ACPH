import { decodeAudioBlobToFloat32 } from './audioTranscription';
import {
  ASR_MODEL_PROFILES,
  type AsrQualityTier,
  getSavedAsrTier,
} from './assistantModelConfig';

export type AssistantModelName = 'asr';
export interface AssistantModelDiagnostic {
  modelId: string;
  revision: string;
  buildId: string;
  sourceRevision: string;
  onnxFile: string;
  transformersVersion: string;
  onnxRuntimeVersion: string;
  backend: 'webgpu' | 'wasm';
  dtype: string;
  downloadStatus: string;
  sessionStatus: string;
  inferenceTestStatus: string;
  errorStack?: string;
}
export interface AssistantModelProgress {
  model: AssistantModelName;
  status?: string;
  file?: string;
  loaded?: number;
  total?: number;
  percent?: number;
  message?: string;
  diagnostic?: AssistantModelDiagnostic;
}
type Pending = { resolve: (text: string) => void; reject: (error: Error) => void; onProgress?: (progress: AssistantModelProgress) => void };
let worker: Worker | null = null;
const pending = new Map<string, Pending>();
let sequence = 0;

function getWorker() {
  if (!worker) {
    worker = new Worker(new URL('../workers/assistantWorker.ts', import.meta.url), { type: 'module' });
    worker.addEventListener('message', (event: MessageEvent) => {
      const data = event.data;
      const operation = pending.get(data.requestId);
      if (!operation) return;
      if (data.type === 'progress' || data.type === 'status') {
        operation.onProgress?.({
          model: data.model ?? 'asr',
          status: data.status,
          file: data.file,
          loaded: data.loaded,
          total: data.total,
          percent: data.percent,
          message: data.message,
          diagnostic: data.diagnostic,
        });
      } else if (data.type === 'ready') {
        if (data.diagnostic) {
          operation.onProgress?.({
            model: 'asr',
            message: 'Local speech recognition model ready after verified inference check.',
            diagnostic: data.diagnostic,
          });
        }
        operation.resolve(data.device ?? 'ready');
        pending.delete(data.requestId);
      } else if (data.type === 'result') {
        operation.resolve(data.text ?? '');
        pending.delete(data.requestId);
      } else if (data.type === 'error') {
        if (data.diagnostic) {
          operation.onProgress?.({
            model: 'asr',
            message: 'Local speech recognition initialization failed.',
            diagnostic: data.diagnostic,
          });
        }
        operation.reject(new Error(data.error || 'Local speech recognition failed.'));
        pending.delete(data.requestId);
      }
    });
    worker.addEventListener('error', (event) => {
      for (const item of pending.values()) item.reject(new Error(event.message || 'Speech recognition worker stopped unexpectedly.'));
      pending.clear();
      worker = null;
    });
  }
  return worker;
}

function request(type: string, payload: Record<string, unknown>, onProgress?: (progress: AssistantModelProgress) => void, transfer: Transferable[] = []) {
  const requestId = `assistant_${Date.now()}_${sequence++}`;
  return new Promise<string>((resolve, reject) => {
    pending.set(requestId, { resolve, reject, onProgress });
    getWorker().postMessage({ type, requestId, ...payload }, transfer);
  });
}

export async function loadAssistantModel(
  _model: AssistantModelName,
  onProgress?: (progress: AssistantModelProgress) => void,
  options?: { asrTier?: AsrQualityTier },
) {
  const asrProfile = ASR_MODEL_PROFILES[options?.asrTier ?? getSavedAsrTier()];
  await request('load', { model: 'asr', modelId: asrProfile.id }, onProgress);
}

export async function transcribeAssistantAudio(blob: Blob, onProgress?: (progress: AssistantModelProgress) => void) {
  const audio = await decodeAudioBlobToFloat32(blob);
  return request('transcribe', { audio }, onProgress, [audio.buffer]);
}

export async function transcribeAssistantPcm(audio: Float32Array, onProgress?: (progress: AssistantModelProgress) => void) {
  const copy = new Float32Array(audio);
  return request('transcribe', { audio: copy }, onProgress, [copy.buffer]);
}

export interface GeminiAssistantRequest {
  transcript: string;
  activeField: { path: string; label: string } | null;
  allowedFields: Array<{ path: string; label: string }>;
  recentTurns: Array<{ role: 'assistant' | 'user'; text: string }>;
  capacityHint: number;
  consent: boolean;
}

export async function understandWithGemini(payload: GeminiAssistantRequest): Promise<string> {
  if (!payload.consent) {
    throw new Error('Explicit user consent is required before sending text to Google Gemini.');
  }
  if (!navigator.onLine) {
    throw new Error('Google Gemini requires an internet connection. Manual entry and local dictation remain available.');
  }
  const response = await fetch('/api/gemini-assistant', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error ?? `Gemini request failed (HTTP ${response.status}).`);
  }
  return typeof data.text === 'string' ? data.text : '';
}

export async function getAssistantModelCache(options?: { asrTier?: AsrQualityTier }) {
  const asrProfile = ASR_MODEL_PROFILES[options?.asrTier ?? getSavedAsrTier()];
  const result = { asr: false, asrModelId: asrProfile.id };
  if (typeof caches === 'undefined') return result;
  try {
    const cache = await caches.open('transformers-cache');
    const keys = await cache.keys();
    const urls = keys.map((req) => req.url);
    result.asr = urls.some((url) => url.includes(asrProfile.id) && /\.onnx/i.test(url));
  } catch { /* cache inspection is only advisory */ }
  return result;
}
