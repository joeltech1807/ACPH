import { decodeAudioBlobToFloat32 } from './audioTranscription';
import {
  ASR_MODEL_PROFILES,
  CHAT_MODEL_PROFILES,
  COMBINED_PROFILES,
  getSavedModelProfile,
  type ModelProfileId,
} from './assistantModelConfig';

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
  attemptFailures?: string[];
}
export interface AssistantModelProgress {
  model: AssistantModelName;
  status?: string;
  file?: string;
  loaded?: number;
  total?: number;
  percent?: number;
  speedBytesPerSec?: number;
  etaSeconds?: number;
  message?: string;
  diagnostic?: AssistantModelDiagnostic;
  metrics?: { tokenizationMs?: number; generationMs?: number; modelCallMs?: number };
}

type Pending = { resolve: (text: string) => void; reject: (error: Error) => void; onProgress?: (progress: AssistantModelProgress) => void };
let worker: Worker | null = null;
const pending = new Map<string, Pending>();
let sequence = 0;
let chatLoadedInMemory = false;

function getWorker() {
  if (!worker) {
    worker = new Worker(new URL('../workers/assistantWorker.ts', import.meta.url), { type: 'module' });
    worker.addEventListener('message', (event: MessageEvent) => {
      const data = event.data;
      const operation = pending.get(data.requestId);
      if (!operation) return;
      if (data.type === 'progress' || data.type === 'status') {
        operation.onProgress?.({
          model: data.model,
          status: data.status,
          file: data.file,
          loaded: data.loaded,
          total: data.total,
          percent: data.percent,
          speedBytesPerSec: data.speedBytesPerSec,
          etaSeconds: data.etaSeconds,
          message: data.message,
          diagnostic: data.diagnostic,
          metrics: data.metrics,
        });
      } else if (data.type === 'ready') {
        if (data.model === 'chat') chatLoadedInMemory = true;
        if (data.diagnostic) {
          operation.onProgress?.({
            model: data.model,
            message: `${data.model === 'asr' ? 'Speech' : 'Conversational'} model ready after verified inference check.`,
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
            model: data.model,
            message: 'Model initialization failed.',
            diagnostic: data.diagnostic,
          });
        }
        operation.reject(new Error(data.error || 'Local assistant model failed.'));
        pending.delete(data.requestId);
      }
    });
    worker.addEventListener('error', (event) => {
      const detail = event.message || (event.filename ? `Failed to load worker (${event.filename}:${event.lineno})` : 'Assistant worker stopped unexpectedly.');
      for (const item of pending.values()) item.reject(new Error(detail));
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
  model: AssistantModelName,
  onProgress?: (progress: AssistantModelProgress) => void,
  options?: { profileId?: ModelProfileId },
) {
  const profile = COMBINED_PROFILES[options?.profileId ?? getSavedModelProfile()];
  const asrProfile = ASR_MODEL_PROFILES[profile.asrTier];
  const chatProfile = CHAT_MODEL_PROFILES[profile.chatTier];

  await request('load', {
    model,
    modelId: model === 'asr' ? asrProfile.id : chatProfile.id,
    fallbackModelId: model === 'chat' ? chatProfile.fallbackId : undefined,
    englishOnly: model === 'asr' ? asrProfile.englishOnly : undefined,
    asrDtype: model === 'asr' ? asrProfile.dtype : undefined,
  }, onProgress);
}

export async function transcribeAssistantAudio(blob: Blob, onProgress?: (progress: AssistantModelProgress) => void) {
  const audio = await decodeAudioBlobToFloat32(blob);
  return request('transcribe', { audio }, onProgress, [audio.buffer]);
}

export async function transcribeAssistantPcm(audio: Float32Array, onProgress?: (progress: AssistantModelProgress) => void) {
  const copy = new Float32Array(audio);
  return request('transcribe', { audio: copy }, onProgress, [copy.buffer]);
}

export function isLocalChatModelLoaded(): boolean {
  return chatLoadedInMemory;
}

export async function understandAssistantAnswer(prompt: string, onProgress?: (progress: AssistantModelProgress) => void) {
  return request('understand', { prompt }, onProgress);
}

export interface LocalEnhanceInput {
  fieldLabel: string;
  text: string;
  boxWidthPt: number;
  boxHeightPt: number;
  maxLines: number;
  maxCharacters: number;
}

export async function enhanceFieldTextLocally(
  input: LocalEnhanceInput,
  onProgress?: (progress: AssistantModelProgress) => void,
): Promise<string> {
  const prompt = [
    'You are a copy editor for an ACPH healing data sheet, not a clinician.',
    'Fix grammar, spelling, clarity, and remove unnecessary repetition while preserving the writer’s exact meaning, voice, medical facts, durations, numbers, and negations (no, not, never).',
    'Never invent, diagnose, or add disclaimers or commentary.',
    `Field: "${input.fieldLabel}" (PDF box ${input.boxWidthPt}x${input.boxHeightPt} pt, ~${input.maxLines} lines, max ${input.maxCharacters} chars).`,
    'Return ONLY the improved text, with no quotes, no markdown, and no explanation.',
    `Text:\n${input.text.trim().slice(0, 6000)}`,
  ].join('\n');

  const maxNewTokens = Math.min(180, Math.max(48, Math.ceil(input.text.length / 3) + 24));
  const raw = await request('enhance', { prompt, maxNewTokens }, onProgress);
  const cleaned = raw
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/^["“]|["”]$/g, '')
    .trim();
  if (!cleaned) throw new Error('The local AI model returned an empty suggestion. Please try again.');
  if (cleaned.length > input.maxCharacters) {
    throw new Error(`The suggestion (${cleaned.length} chars) exceeded this PDF field’s estimated capacity (${input.maxCharacters} chars). Try shorter text.`);
  }
  return cleaned;
}

export async function getAssistantModelCache(options?: { profileId?: ModelProfileId }) {
  const profile = COMBINED_PROFILES[options?.profileId ?? getSavedModelProfile()];
  const asrProfile = ASR_MODEL_PROFILES[profile.asrTier];
  const chatProfile = CHAT_MODEL_PROFILES[profile.chatTier];
  const result = { asr: false, chat: false, asrModelId: asrProfile.id, chatModelId: chatProfile.id };
  if (typeof caches === 'undefined') return result;
  try {
    const cache = await caches.open('transformers-cache');
    const keys = await cache.keys();
    const urls = keys.map((req) => req.url);
    result.asr = urls.some((url) => url.includes(asrProfile.id) && /\.onnx/i.test(url));
    result.chat = urls.some(
      (url) => (url.includes(chatProfile.id) || (chatProfile.fallbackId ? url.includes(chatProfile.fallbackId) : false)) && /\.onnx/i.test(url),
    );
  } catch { /* advisory only */ }
  return result;
}

/** Removes only incompatible Qwen3-0.6B-ONNX-OPT cache entries; never touches Whisper, verified Qwen3, or IndexedDB patient records. */
export async function pruneIncompatibleModelCache(): Promise<number> {
  if (typeof caches === 'undefined') return 0;
  try {
    const cache = await caches.open('transformers-cache');
    const keys = await cache.keys();
    const incompatible = keys.filter((req) => /Qwen3-0\.6B-ONNX-OPT/i.test(req.url));
    await Promise.all(incompatible.map((req) => cache.delete(req)));
    return incompatible.length;
  } catch {
    return 0;
  }
}

/** Clears only Transformers.js model cache; never touches IndexedDB patient records. */
export async function clearAssistantModelCache(): Promise<void> {
  if (typeof caches !== 'undefined') {
    await caches.delete('transformers-cache');
  }
}
