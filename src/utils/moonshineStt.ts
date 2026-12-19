import {
  MicTranscriber,
  ModelArch,
  Transcriber,
  type TranscriptLine,
} from '@moonshine-ai/moonshine-wasm';

export type MoonshineModelKey = 'tiny' | 'small';
export type MoonshineEngineStatus = 'idle' | 'downloading' | 'loading' | 'ready' | 'listening' | 'paused';

export interface MoonshineModelOption {
  key: MoonshineModelKey;
  arch: ModelArch;
  cacheHint: string;
  label: string;
  approxSize: string;
  approxBytes: number;
  description: string;
}

export const MOONSHINE_MODELS: Record<MoonshineModelKey, MoonshineModelOption> = {
  tiny: {
    key: 'tiny',
    arch: ModelArch.TinyStreaming,
    cacheHint: 'tiny-streaming',
    label: 'Moonshine Tiny Streaming (34M)',
    approxSize: '~51 MB',
    approxBytes: 51.4 * 1024 * 1024,
    description: 'Recommended default. 5× faster & 3× smaller than Whisper Base with real-time streaming and ACPH keyterm biasing.',
  },
  small: {
    key: 'small',
    arch: ModelArch.SmallStreaming,
    cacheHint: 'small-streaming',
    label: 'Moonshine Small Streaming',
    approxSize: '~165 MB',
    approxBytes: 165.5 * 1024 * 1024,
    description: 'Higher-accuracy streaming English model for capable desktops (~2.3× slower than Tiny Streaming).',
  },
};

export interface MoonshineProgress {
  fraction: number; // 0..1
  percent: number; // 0..100
  file: string;
  loaded: number;
  total?: number;
}

export interface MoonshineMicSession {
  stop: () => Promise<void>;
  mute: (muted: boolean) => void;
  setKeyterms: (keyterms: string[]) => void;
  close: () => void;
  readonly isRunning: boolean;
}

const MOONSHINE_CACHE_NAME = 'moonshine-models-v1';
const SELECTED_MODEL_KEY = 'acph_moonshine_model_v1';
const DOWNLOADED_MODELS_KEY = 'acph_moonshine_downloaded_v1';
const STT_ENGINE_PREF_KEY = 'acph_stt_engine_v1';

export type SttEnginePreference = 'moonshine' | 'browser';

export function getSttEnginePreference(): SttEnginePreference {
  try {
    return localStorage.getItem(STT_ENGINE_PREF_KEY) === 'browser' ? 'browser' : 'moonshine';
  } catch {
    return 'moonshine';
  }
}

export function saveSttEnginePreference(pref: SttEnginePreference): void {
  try { localStorage.setItem(STT_ENGINE_PREF_KEY, pref); } catch { /* ignore */ }
}

/**
 * Moonshine Voice WASM uses SIMD + pthreads (SharedArrayBuffer), which requires
 * a cross-origin isolated browsing context (COOP/COEP headers).
 */
export function isMoonshineSupported(): boolean {
  return (
    typeof WebAssembly === 'object'
    && typeof SharedArrayBuffer !== 'undefined'
    && Boolean(globalThis.crossOriginIsolated)
  );
}

export function getSavedMoonshineModel(): MoonshineModelKey {
  try {
    return localStorage.getItem(SELECTED_MODEL_KEY) === 'small' ? 'small' : 'tiny';
  } catch {
    return 'tiny';
  }
}

export function saveMoonshineModel(key: MoonshineModelKey): void {
  try { localStorage.setItem(SELECTED_MODEL_KEY, key); } catch { /* ignore */ }
}

function getRecordedModels(): Set<string> {
  try {
    const raw = localStorage.getItem(DOWNLOADED_MODELS_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed.filter((v): v is string => typeof v === 'string')) : new Set();
  } catch {
    return new Set();
  }
}

function markModelCached(key: MoonshineModelKey): void {
  try {
    const set = getRecordedModels();
    set.add(key);
    localStorage.setItem(DOWNLOADED_MODELS_KEY, JSON.stringify([...set]));
  } catch { /* ignore */ }
}

export async function isMoonshineModelCached(key: MoonshineModelKey): Promise<boolean> {
  if (typeof caches === 'undefined') return getRecordedModels().has(key);
  try {
    const cache = await caches.open(MOONSHINE_CACHE_NAME);
    const keys = await cache.keys();
    if (!keys.length) return false;
    const urls = keys.map((req) => req.url.toLowerCase());
    const hint = MOONSHINE_MODELS[key].cacheHint;
    const altHint = key === 'tiny' ? 'tiny_streaming' : 'small_streaming';
    const found = urls.some((u) => (u.includes(hint) || u.includes(altHint)) && u.includes('.ort'));
    if (found) markModelCached(key);
    return found || (getRecordedModels().has(key) && urls.some((u) => u.includes('.ort')));
  } catch {
    return getRecordedModels().has(key);
  }
}

// ─── Singleton Transcriber (loaded once per session & reused) ──────────────────
let activeTranscriber: Transcriber | null = null;
let loadedModelKey: MoonshineModelKey | null = null;
let loadPromise: Promise<Transcriber> | null = null;
let loadingKey: MoonshineModelKey | null = null;

export function isMoonshineLoadedInMemory(key?: MoonshineModelKey): boolean {
  if (!activeTranscriber) return false;
  return key ? loadedModelKey === key : true;
}

export function getLoadedMoonshineModelKey(): MoonshineModelKey | null {
  return activeTranscriber ? loadedModelKey : null;
}

function buildModuleOptions() {
  const base = typeof location !== 'undefined' ? `${location.origin}/moonshine/` : '/moonshine/';
  const mjsUrl = `${base}moonshine.mjs`;
  return {
    locateFile: (file: string) => `${base}${file}`,
    factory: async (moduleArgs?: Record<string, unknown>) => {
      const mod = await import(/* @vite-ignore */ mjsUrl);
      const createMoonshine = mod.default ?? mod;
      return createMoonshine(moduleArgs);
    },
  };
}

export async function loadMoonshineTranscriber(
  key: MoonshineModelKey,
  callbacks?: {
    onProgress?: (progress: MoonshineProgress) => void;
    onStatus?: (status: MoonshineEngineStatus, message: string) => void;
  },
): Promise<Transcriber> {
  if (!isMoonshineSupported()) {
    throw new Error(
      'Local Moonshine Voice requires WebAssembly threads (SharedArrayBuffer / cross-origin isolation). Use a modern Chromium/Firefox browser or the local Whisper fallback.',
    );
  }

  if (activeTranscriber && loadedModelKey === key) {
    callbacks?.onStatus?.('ready', `${MOONSHINE_MODELS[key].label} ready (WASM).`);
    return activeTranscriber;
  }

  if (loadPromise && loadingKey === key) {
    return loadPromise;
  }

  const cached = await isMoonshineModelCached(key);
  if (!cached && typeof navigator !== 'undefined' && !navigator.onLine) {
    throw new Error(
      `${MOONSHINE_MODELS[key].label} (${MOONSHINE_MODELS[key].approxSize}) is not downloaded yet. Connect to the internet once to cache it for offline use.`,
    );
  }

  const run = (async () => {
    if (activeTranscriber) {
      try { activeTranscriber.close(); } catch { /* ignore */ }
      activeTranscriber = null;
      loadedModelKey = null;
    }

    const opt = MOONSHINE_MODELS[key];
    callbacks?.onStatus?.(
      cached ? 'loading' : 'downloading',
      cached ? `Loading cached ${opt.label}…` : `Downloading ${opt.label} (${opt.approxSize})…`,
    );

    const transcriber = await Transcriber.load({
      language: 'en',
      modelArch: opt.arch,
      moduleOptions: buildModuleOptions(),
      options: {
        // Mildly favour short words & domain keyterms without over-biasing
        vad_threshold: '0.45',
      },
      onProgress: (loaded, total, file) => {
        const fraction = total && total > 0 ? Math.min(1, loaded / total) : 0;
        const percent = Math.round(fraction * 100);
        callbacks?.onProgress?.({ fraction, percent, file, loaded, total });
        if (percent >= 100) {
          callbacks?.onStatus?.('loading', `Initializing ${opt.label} WASM engine…`);
        }
      },
    });

    activeTranscriber = transcriber;
    loadedModelKey = key;
    markModelCached(key);
    callbacks?.onStatus?.('ready', `${opt.label} ready (WASM).`);
    return transcriber;
  })();

  loadPromise = run;
  loadingKey = key;
  try {
    return await run;
  } finally {
    if (loadPromise === run) {
      loadPromise = null;
      loadingKey = null;
    }
  }
}

export interface StartMoonshineMicOptions {
  modelKey?: MoonshineModelKey;
  keyterms?: string[];
  onInterim?: (text: string) => void;
  onFinal: (line: { id: string; text: string }) => void;
  onError?: (error: Error) => void;
  onProgress?: (progress: MoonshineProgress) => void;
  onStatus?: (status: MoonshineEngineStatus, message: string) => void;
}

/**
 * Starts a single persistent, streaming microphone session backed by
 * `@moonshine-ai/moonshine-wasm` (16 kHz mono via AudioWorklet/ScriptProcessor,
 * echo cancellation, noise suppression, AGC, built-in VAD, and opaque string
 * `line.id` deduplication).
 */
export async function startMoonshineMicSession(
  options: StartMoonshineMicOptions,
): Promise<MoonshineMicSession> {
  const key = options.modelKey ?? getSavedMoonshineModel();
  const transcriber = await loadMoonshineTranscriber(key, {
    onProgress: options.onProgress,
    onStatus: options.onStatus,
  });

  if (options.keyterms && options.keyterms.length > 0) {
    try { transcriber.setKeyterms(options.keyterms); } catch { /* ignore */ }
  } else {
    try { transcriber.setKeyterms([]); } catch { /* ignore */ }
  }

  const seenLineIds = new Set<string>();
  let muted = false;

  const mic = new MicTranscriber()
    .useTranscriber(transcriber)
    .audioConstraints({
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    })
    .onText((text: string) => {
      if (muted) return;
      options.onInterim?.(text.trim());
    })
    .onLine((line: TranscriptLine) => {
      if (muted) return;
      const id = String(line.id);
      if (seenLineIds.has(id)) return;
      const text = (line.text ?? '').trim();
      if (!text) return;
      seenLineIds.add(id);
      if (seenLineIds.size > 500) {
        const first = seenLineIds.values().next().value;
        if (first !== undefined) seenLineIds.delete(first);
      }
      options.onInterim?.('');
      options.onFinal({ id, text });
    })
    .onError((err: Error) => {
      options.onError?.(err);
    });

  await mic.start();
  options.onStatus?.('listening', `Listening • ${MOONSHINE_MODELS[key].label}`);

  return {
    stop: async () => {
      try { await mic.stop(); } catch { /* ignore */ }
      try { mic.close(); } catch { /* ignore */ }
    },
    mute: (nextMuted: boolean) => {
      muted = nextMuted;
      mic.mute(nextMuted);
    },
    setKeyterms: (keyterms: string[]) => {
      try {
        transcriber.setKeyterms(keyterms);
      } catch { /* ignore */ }
    },
    close: () => {
      try { mic.close(); } catch { /* ignore */ }
    },
    get isRunning() {
      return mic.isRunning;
    },
  };
}

const DIGIT_KEYTERMS = [
  'zero', 'one', 'two', 'three', 'four', 'five',
  'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve',
];

/**
 * Transcribes a short 16 kHz mono PCM burst biased toward spoken digits 0–12.
 * Used as an automatic local safety net when Chrome's Web Speech API silently drops
 * a 1-syllable digit (e.g. "one", "two", "three").
 */
export async function transcribeShortDigitPcm(pcm16k: Float32Array): Promise<string> {
  if (!isMoonshineSupported() || pcm16k.length < 1600) return '';
  const transcriber = await loadMoonshineTranscriber('tiny');
  try { transcriber.setKeyterms(DIGIT_KEYTERMS); } catch { /* ignore */ }
  const res = transcriber.transcribe(pcm16k, { sampleRate: 16000 });
  return (res.lines ?? []).map((l) => l.text).join(' ').trim();
}

export async function clearMoonshineCache(): Promise<void> {
  try { localStorage.removeItem(DOWNLOADED_MODELS_KEY); } catch { /* ignore */ }
  if (activeTranscriber) {
    try { activeTranscriber.close(); } catch { /* ignore */ }
    activeTranscriber = null;
    loadedModelKey = null;
  }
  if (typeof caches !== 'undefined') {
    await caches.delete(MOONSHINE_CACHE_NAME);
  }
}
