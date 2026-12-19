import { decodeAudioBlobToFloat32 } from './audioTranscription';
import {
  ASR_MODEL_PROFILES,
  CHAT_MODEL_PROFILES,
  COMBINED_PROFILES,
  getSavedModelProfile,
  type ModelProfileId,
} from './assistantModelConfig';
import {
  validateMedicalFactPreservation,
  type FactPreservationResult,
} from './quickCorrection';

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
export interface EnhanceMetrics {
  tokenizationMs?: number;
  ttftMs?: number;
  generationMs?: number;
  modelCallMs?: number;
  backend?: 'webgpu' | 'wasm' | string;
  modelId?: string;
  dtype?: string;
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
  metrics?: EnhanceMetrics;
}

export type EnhanceMode = 'rewrite' | 'concise';

export interface EnhanceResult {
  text: string;
  factCheck: FactPreservationResult;
  metrics: EnhanceMetrics;
  exceedsPdfCapacity: boolean;
}

export interface LoadedChatModelInfo {
  loaded: boolean;
  modelId?: string;
  backend?: 'webgpu' | 'wasm';
  dtype?: string;
}

type Pending = {
  resolve: (value: { text: string; metrics?: EnhanceMetrics }) => void;
  reject: (error: Error & { cancelled?: boolean }) => void;
  onProgress?: (progress: AssistantModelProgress) => void;
  onToken?: (text: string, ttftMs?: number) => void;
};
let worker: Worker | null = null;
const pending = new Map<string, Pending>();
let sequence = 0;
let chatLoadedInMemory = false;
let loadedChatInfo: LoadedChatModelInfo = { loaded: false };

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
      } else if (data.type === 'token') {
        operation.onToken?.(data.text ?? '', data.ttftMs);
      } else if (data.type === 'ready') {
        if (data.model === 'chat') {
          chatLoadedInMemory = true;
          loadedChatInfo = {
            loaded: true,
            modelId: data.diagnostic?.modelId,
            backend: data.diagnostic?.backend ?? data.device,
            dtype: data.diagnostic?.dtype,
          };
        }
        if (data.diagnostic) {
          operation.onProgress?.({
            model: data.model,
            message: `${data.model === 'asr' ? 'Speech' : 'Local writing'} model ready.`,
            diagnostic: data.diagnostic,
          });
        }
        operation.resolve({ text: data.device ?? 'ready' });
        pending.delete(data.requestId);
      } else if (data.type === 'result') {
        operation.resolve({ text: data.text ?? '', metrics: data.metrics });
        pending.delete(data.requestId);
      } else if (data.type === 'error') {
        if (data.diagnostic) {
          operation.onProgress?.({
            model: data.model,
            message: data.cancelled ? 'Enhancement cancelled.' : 'Model initialization failed.',
            diagnostic: data.diagnostic,
          });
        }
        const err = new Error(data.error || 'Local assistant model failed.') as Error & { cancelled?: boolean };
        if (data.cancelled) err.cancelled = true;
        operation.reject(err);
        pending.delete(data.requestId);
      }
    });
    worker.addEventListener('error', (event) => {
      const detail = event.message || (event.filename ? `Failed to load worker (${event.filename}:${event.lineno})` : 'Assistant worker stopped unexpectedly.');
      for (const item of pending.values()) item.reject(new Error(detail));
      pending.clear();
      worker = null;
      chatLoadedInMemory = false;
      loadedChatInfo = { loaded: false };
    });
  }
  return worker;
}

function requestRaw(
  type: string,
  payload: Record<string, unknown>,
  options?: {
    onProgress?: (progress: AssistantModelProgress) => void;
    onToken?: (text: string, ttftMs?: number) => void;
    onRequestId?: (requestId: string) => void;
  },
  transfer: Transferable[] = [],
) {
  const requestId = `assistant_${Date.now()}_${sequence++}`;
  options?.onRequestId?.(requestId);
  return new Promise<{ text: string; metrics?: EnhanceMetrics }>((resolve, reject) => {
    pending.set(requestId, { resolve, reject, onProgress: options?.onProgress, onToken: options?.onToken });
    getWorker().postMessage({ type, requestId, ...payload }, transfer);
  });
}

async function request(type: string, payload: Record<string, unknown>, onProgress?: (progress: AssistantModelProgress) => void, transfer: Transferable[] = []) {
  const res = await requestRaw(type, payload, { onProgress }, transfer);
  return res.text;
}

export function cancelAssistantRequest(requestId: string | null | undefined): void {
  if (!requestId || !worker) return;
  worker.postMessage({ type: 'cancel', requestId });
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

export function getLoadedChatModelInfo(): LoadedChatModelInfo {
  return { ...loadedChatInfo };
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
  mode?: EnhanceMode;
}

export interface LocalEnhanceOptions {
  onProgress?: (progress: AssistantModelProgress) => void;
  onToken?: (partialText: string, ttftMs?: number) => void;
  onRequestId?: (requestId: string) => void;
  mode?: EnhanceMode;
}

function cleanGeneratedOutput(raw: string): string {
  return raw
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/^(?:here(?:'s| is)\s+(?:the\s+)?(?:rewritten|shortened|improved|revised|corrected)\s+(?:text|note|version)\s*:\s*)/i, '')
    .replace(/^(?:(?:rewritten|shortened|improved|revised|corrected|rewrite|shorten)\s*)?(?:text|note|output|answer)?\s*:\s*/i, '')
    .replace(/^["“']+|["”']+$/g, '')
    .trim();
}

export async function enhanceFieldTextLocally(
  input: LocalEnhanceInput,
  options?: LocalEnhanceOptions | ((progress: AssistantModelProgress) => void),
): Promise<EnhanceResult> {
  const opts: LocalEnhanceOptions = typeof options === 'function' ? { onProgress: options } : (options ?? {});
  const mode: EnhanceMode = opts.mode ?? input.mode ?? 'rewrite';
  const sourceText = input.text.trim().slice(0, 4000);

  const systemPrompt = mode === 'concise'
    ? 'You are a strict clarity and conciseness editor. Tighten the supplied text while preserving every factual detail, number, amount, date, name, symptom, negation and contextual statement. Preserve the original first-person or third-person perspective. Do not interpret, fabricate, or silently remove important information. Return only the tightened text. Do not provide explanations or commentary.'
    : [
        'You are a strict grammar and readability correction engine.',
        'Correct the supplied text while preserving its complete original meaning.',
        'Make only necessary corrections to spelling, grammar, punctuation, capitalization and sentence flow.',
        'Do not summarise, shorten, expand, interpret or introduce new information.',
        'Preserve the original first-person or third-person perspective.',
        'Preserve every factual detail, number, amount, date, name, symptom, negation and contextual statement.',
        'If a sentence is already grammatically correct, leave it unchanged.',
        'Return only the corrected text. Do not provide explanations or commentary.',
      ].join('\n');

  // Keep user prompt free of field labels or character-limit numbers so compact models never echo metadata
  const prompt = sourceText;

  const estTokens = Math.ceil(sourceText.length / 3.5);
  const maxNewTokens = mode === 'concise'
    ? Math.min(260, Math.max(48, Math.ceil(estTokens * 1.15) + 16))
    : Math.min(420, Math.max(64, Math.ceil(estTokens * 1.35) + 24));

  const res = await requestRaw(
    'enhance',
    { prompt, systemPrompt, maxNewTokens, stream: true },
    {
      onProgress: opts.onProgress,
      onToken: (partial, ttftMs) => opts.onToken?.(cleanGeneratedOutput(partial), ttftMs),
      onRequestId: opts.onRequestId,
    },
  );

  const cleaned = cleanGeneratedOutput(res.text);
  if (!cleaned) {
    throw new Error('The local AI model returned an empty suggestion. Please try again.');
  }

  const factCheck = validateMedicalFactPreservation(sourceText, cleaned, { mode });
  const exceedsPdfCapacity = cleaned.length > input.maxCharacters;
  if (exceedsPdfCapacity) {
    factCheck.warnings.push(`Suggestion is ${cleaned.length} chars, exceeding this PDF field’s estimated ${input.maxCharacters}-char capacity.`);
    factCheck.ok = false;
  }

  return {
    text: cleaned,
    factCheck,
    metrics: res.metrics ?? {},
    exceedsPdfCapacity,
  };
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
