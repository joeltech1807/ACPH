import { decodeAudioBlobToFloat32 } from './audioTranscription';

export type AssistantModelName = 'asr' | 'chat';
export interface AssistantModelProgress {
  model: AssistantModelName;
  status?: string;
  file?: string;
  loaded?: number;
  total?: number;
  percent?: number;
  message?: string;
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
        operation.onProgress?.({ model: data.model, status: data.status, file: data.file, loaded: data.loaded, total: data.total, percent: data.percent, message: data.message });
      } else if (data.type === 'ready') {
        operation.resolve(data.device ?? 'ready'); pending.delete(data.requestId);
      } else if (data.type === 'result') {
        operation.resolve(data.text ?? ''); pending.delete(data.requestId);
      } else if (data.type === 'error') {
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

export async function understandAssistantAnswer(prompt: string, onProgress?: (progress: AssistantModelProgress) => void) {
  return request('understand', { prompt }, onProgress);
}

export async function getAssistantModelCache() {
  const result = { asr: false, chat: false };
  if (typeof caches === 'undefined') return result;
  try {
    const cache = await caches.open('transformers-cache');
    const urls = (await cache.keys()).map((request) => request.url);
    result.asr = urls.some((url) => url.includes('onnx-community/whisper-tiny') || url.includes('whisper-tiny'));
    result.chat = urls.some((url) => url.includes('onnx-community/Qwen3-0.6B-Instruct-ONNX') || url.includes('Qwen3-0.6B-Instruct-ONNX'));
  } catch { /* cache inspection is only advisory */ }
  return result;
}
