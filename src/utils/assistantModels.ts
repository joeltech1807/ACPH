import { decodeAudioBlobToFloat32 } from './audioTranscription';
import { ASSISTANT_CHAT_MODEL, ASSISTANT_CHAT_REVISION } from './assistantModelConfig';

export type AssistantModelName = 'asr' | 'chat';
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
  typeMismatch?: string;
  attemptFailures?: string[];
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
  metrics?: { tokenizationMs?: number; generationMs?: number; modelCallMs?: number };
}
type Pending = { resolve: (text: string) => void; reject: (error: Error) => void; onProgress?: (progress: AssistantModelProgress) => void };
let worker: Worker | null = null;
const pending = new Map<string, Pending>();
let sequence = 0;
const OBSOLETE_CHAT_MODEL = 'onnx-community/Qwen3-0.6B-Instruct-ONNX';

function getWorker() {
  if (!worker) {
    worker = new Worker(new URL('../workers/assistantWorker.ts', import.meta.url), { type: 'module' });
    worker.addEventListener('message', (event: MessageEvent) => {
      const data = event.data;
      const operation = pending.get(data.requestId);
      if (!operation) return;
      if (data.type === 'progress' || data.type === 'status') {
        operation.onProgress?.({ model: data.model, status: data.status, file: data.file, loaded: data.loaded, total: data.total, percent: data.percent, message: data.message, diagnostic: data.diagnostic, metrics: data.metrics });
      } else if (data.type === 'ready') {
        if (data.diagnostic) operation.onProgress?.({ model: data.model, message: 'Qwen is ready after a successful inference check.', diagnostic: data.diagnostic });
        operation.resolve(data.device ?? 'ready'); pending.delete(data.requestId);
      } else if (data.type === 'result') {
        operation.resolve(data.text ?? ''); pending.delete(data.requestId);
      } else if (data.type === 'error') {
        if (data.diagnostic) operation.onProgress?.({ model: data.model, message: 'Model initialization failed.', diagnostic: data.diagnostic });
        operation.reject(new Error(data.error || 'Local assistant model failed.')); pending.delete(data.requestId);
      }
    });
    worker.addEventListener('error', (event) => {
      for (const item of pending.values()) item.reject(new Error(event.message || 'Assistant worker stopped unexpectedly.'));
      pending.clear(); worker = null;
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

export async function loadAssistantModel(model: AssistantModelName, onProgress?: (progress: AssistantModelProgress) => void) {
  await request('load', { model }, onProgress);
}

export async function transcribeAssistantAudio(blob: Blob, onProgress?: (progress: AssistantModelProgress) => void) {
  const audio = await decodeAudioBlobToFloat32(blob);
  return request('transcribe', { audio }, onProgress, [audio.buffer]);
}

export async function transcribeAssistantPcm(audio: Float32Array, onProgress?: (progress: AssistantModelProgress) => void) {
  const copy = new Float32Array(audio);
  return request('transcribe', { audio: copy }, onProgress, [copy.buffer]);
}

export async function understandAssistantAnswer(prompt: string, onProgress?: (progress: AssistantModelProgress) => void) {
  return request('understand', { prompt }, onProgress);
}

export async function getAssistantModelCache() {
  const result = { asr: false, chat: false };
  if (typeof caches === 'undefined') return result;
  try {
    const cache = await caches.open('transformers-cache');
    const keys = await cache.keys();
    const obsoleteKeys = keys.filter((request) => request.url.includes(OBSOLETE_CHAT_MODEL));
    // Remove only the superseded Qwen assets from Transformers.js storage.
    // Patient records live in a separate IndexedDB database and are untouched.
    await Promise.all(obsoleteKeys.map((request) => cache.delete(request)));
    const urls = keys.filter((request) => !obsoleteKeys.includes(request)).map((request) => request.url);
    result.asr = urls.some((url) => (url.includes('onnx-community/whisper-tiny') || url.includes('whisper-tiny')) && /onnx\/model_(?:quantized|q8)\.onnx/i.test(url));
    // Cache presence is only an asset hint. Match the pinned repository and
    // revision so cached files from the old Instruct export aren't mistaken for
    // the active, verified model.
    result.chat = urls.some((url) => url.includes(ASSISTANT_CHAT_MODEL) && url.includes(ASSISTANT_CHAT_REVISION) && /onnx\/model_(?:q4f16|q4|quantized)\.onnx/i.test(url));
  } catch { /* cache inspection is only advisory */ }
  return result;
}
