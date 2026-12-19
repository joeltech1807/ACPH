import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Download,
  HardDrive,
  LoaderCircle,
  Mic,
  Pause,
  Play,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import {
  clearLocalWhisperCache,
  detectPreferredDevice,
  formatElapsedTime,
  getSavedModelKey,
  isModelCachedLocally,
  isModelLoadedInMemory,
  loadLocalWhisperModel,
  saveSelectedModelKey,
  transcribeWithLocalWhisper,
  encodePcm16Wav,
  TRANSCRIPTION_LANGUAGES,
  WHISPER_MODELS,
  type ModelProgressInfo,
  type WhisperDevice,
  type WhisperEngineStatus,
  type WhisperModelKey,
} from '../utils/audioTranscription';
import { dedupeConsecutiveWords } from '../utils/scanningAssistantEngine';
import {
  clearMoonshineCache,
  getSavedMoonshineModel,
  isMoonshineLoadedInMemory,
  isMoonshineModelCached,
  isMoonshineSupported,
  loadMoonshineTranscriber,
  MOONSHINE_MODELS,
  saveMoonshineModel,
  startMoonshineMicSession,
  type MoonshineMicSession,
  type MoonshineModelKey,
} from '../utils/moonshineStt';
import {
  getKeytermsForContext,
  inferFieldContextKind,
  validateTranscriptForContext,
} from '../utils/sttContext';
import { EnhanceTextModal, type EnhanceFieldContext } from './EnhanceTextModal';
import {
  PAGE1,
  PAGE6,
  PROTOCOL_TABLE,
  QUAL_FEEDBACK_BOXES,
} from '../export/pdfFieldMap';

interface BrowserSpeechResultLike {
  readonly isFinal?: boolean;
  readonly length: number;
  readonly [index: number]: { readonly transcript: string };
}

interface BrowserSpeechRecognition {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  continuous: boolean;
  onresult: ((ev: { resultIndex?: number; results: ArrayLike<BrowserSpeechResultLike> }) => void) | null;
  onerror: ((ev: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type BrowserSpeechCtor = new () => BrowserSpeechRecognition;

function getBrowserSpeechCtor(): BrowserSpeechCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: BrowserSpeechCtor;
    webkitSpeechRecognition?: BrowserSpeechCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

const SPEECH_LANG_MAP: Record<string, string> = {
  english: 'en-IN',
  hindi: 'hi-IN',
  tamil: 'ta-IN',
  telugu: 'te-IN',
  kannada: 'kn-IN',
  malayalam: 'ml-IN',
  marathi: 'mr-IN',
  bengali: 'bn-IN',
  gujarati: 'gu-IN',
};

type Target = HTMLInputElement | HTMLTextAreaElement;
type FieldContext = EnhanceFieldContext | null;

function computePdfBoxFit(width: number, height: number, minFont: number) {
  const lineHeight = minFont * 1.12;
  const maxLines = Math.max(1, Math.floor((height - minFont) / lineHeight) + 1);
  const charsPerLine = Math.max(1, Math.floor(width / (minFont * 0.52)));
  return {
    boxWidthPt: width,
    boxHeightPt: height,
    maxLines,
    maxCharacters: maxLines * charsPerLine,
  };
}
type RecordingPhase = 'idle' | 'setup' | 'loading_model' | 'recording' | 'paused' | 'transcribing';

interface DictationSession {
  id: string;
  target: Target;
  targetLabel: string;
  cursorStart: number;
  cursorEnd: number;
}


function applyValueToTarget(target: Target, nextValue: string, caretPos?: number) {
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(target), 'value')?.set;
  setter?.call(target, nextValue);
  target.dispatchEvent(new Event('input', { bubbles: true }));
  if (typeof caretPos === 'number') {
    try {
      target.setSelectionRange(caretPos, caretPos);
    } catch {
      /* some input types do not support setSelectionRange */
    }
  }
}

function fieldContext(target: Target): FieldContext {
  const id = target.id;
  const qfb = QUAL_FEEDBACK_BOXES(2);
  if (id === 'medical-condition') {
    const s = PAGE1.medicalCondition;
    return { key: 'medical_condition', label: 'Medical Condition / Diagnosis', ...computePdfBoxFit(s.maxWidth, s.maxHeight ?? 120, s.minFontSize ?? 4.5) };
  }
  if (/^symptom[1-4]$/.test(id)) {
    const n = id.slice(-1);
    const s = PAGE1[`symptom${n}`];
    return { key: `symptom_${n}`, label: `Symptom ${n}`, ...computePdfBoxFit(s.maxWidth, s.maxHeight ?? 21, s.minFontSize ?? 5.0) };
  }
  if (id === 'healing-details') {
    const s = PAGE1.healingDetails;
    return { key: 'healing_details', label: 'Healing Details / Protocol', ...computePdfBoxFit(s.maxWidth, s.maxHeight ?? 104, s.minFontSize ?? 4.5) };
  }
  if (id === 'healers-additional-comments') {
    const s = PAGE6.additionalComments;
    return { key: 'additional_comments', label: "Healer's Additional Comments", ...computePdfBoxFit(s.maxWidth, s.maxHeight ?? 622, s.minFontSize ?? 4.5) };
  }
  if (id.startsWith('qual-feedback-')) {
    const idx = id.match(/-(\d+)$/)?.[1];
    if (idx === '0' || idx === '1' || idx === '2') {
      const box = idx === '0' ? qfb.box1 : idx === '1' ? qfb.box2 : qfb.box3;
      return {
        key: `feedback_box_${Number(idx) + 1}`,
        label: `Patient's Feedback – Box ${Number(idx) + 1}`,
        ...computePdfBoxFit(box.maxWidth, box.maxHeight ?? 102, box.minFontSize ?? 4.5),
      };
    }
  }
  const label = (target.getAttribute('aria-label') ?? target.labels?.[0]?.textContent ?? '').toLowerCase();
  const protoFit = computePdfBoxFit(PROTOCOL_TABLE.colWidth, PROTOCOL_TABLE.maxHeight, 4.0);
  if (/chakras \/ organs \/ affected parts/.test(label)) return { key: 'protocol_reason', label: 'Protocol: affected chakra / organ and reason', ...protoFit };
  if (/cleansing colors/.test(label)) return { key: 'protocol_cleansing', label: 'Protocol: cleansing colors and properties', ...protoFit };
  if (/energising colors/.test(label)) return { key: 'protocol_energising', label: 'Protocol: energising colors and properties', ...protoFit };
  return null;
}

function describeTarget(target: Target): string {
  const ctx = fieldContext(target);
  if (ctx) return ctx.label;
  return (
    target.labels?.[0]?.textContent?.trim()
    || target.getAttribute('aria-label')?.trim()
    || target.placeholder?.trim()
    || 'Selected field'
  );
}

export function FloatingTextToolbar() {
  const [target, setTarget] = useState<Target | null>(null);
  const [position, setPosition] = useState({ top: 0, left: 8 });

  // Local Whisper dictation state
  const [recPhase, setRecPhase] = useState<RecordingPhase>('idle');
  const [engineStatus, setEngineStatus] = useState<WhisperEngineStatus>('idle');
  const [engineMessage, setEngineMessage] = useState('');
  const [modelKey, setModelKey] = useState<WhisperModelKey>(() => getSavedModelKey());
  const [moonshineKey, setMoonshineKey] = useState<MoonshineModelKey>(() => getSavedMoonshineModel());
  const [moonshineCached, setMoonshineCached] = useState<Record<MoonshineModelKey, boolean>>({ tiny: false, small: false });
  const [liveInterim, setLiveInterim] = useState('');
  const [preferredDevice, setPreferredDevice] = useState<WhisperDevice>('wasm');
  const [modelProgress, setModelProgress] = useState<ModelProgressInfo | null>(null);
  const [isDownloadingModel, setIsDownloadingModel] = useState(false);
  const [cachedStatus, setCachedStatus] = useState<Record<WhisperModelKey, boolean>>({ base: false, small: false });
  const [settingsOpen, setSettingsOpen] = useState(false);

  const [elapsedSec, setElapsedSec] = useState(0);
  const [language, setLanguage] = useState('english');
  const [pendingSession, setPendingSession] = useState<DictationSession | null>(null);
  const [statusBanner, setStatusBanner] = useState('');

  // Local Enhance with AI state (zero external APIs — Harper.js + local SmolLM2)
  const [error, setError] = useState('');
  const [enhanceOpen, setEnhanceOpen] = useState(false);
  const [enhanceOriginalText, setEnhanceOriginalText] = useState('');
  const restoreHistoryRef = useRef<WeakMap<Target, string>>(new WeakMap());

  const targetRef = useRef<Target | null>(null);
  const toolbarRef = useRef<HTMLDivElement | null>(null);
  const spacingTarget = useRef<Target | null>(null);
  const previousMargin = useRef('');
  const recPhaseRef = useRef<RecordingPhase>('idle');
  const [revision, setRevision] = useState(0);

  // Recording hardware refs (strictly one active session at a time)
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const activeSessionRef = useRef<DictationSession | null>(null);
  const cancelRequestedRef = useRef(false);
  const audioContextRef = useRef<AudioContext | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const audioWindowRef = useRef<Float32Array[]>([]);
  const audioWindowSamplesRef = useRef(0);
  const chunkChainRef = useRef<Promise<void>>(Promise.resolve());
  const insertionRef = useRef({ start: 0, end: 0, confirmed: '', separator: '' });
  const committedSegmentsRef = useRef(new Set<string>());
  const syntheticInputRef = useRef(false);
  const lastTargetValueRef = useRef('');
  const flushAudioRef = useRef<(() => void) | null>(null);
  const moonshineSessionRef = useRef<MoonshineMicSession | null>(null);
  const browserRecRef = useRef<BrowserSpeechRecognition | null>(null);
  const browserRecGenRef = useRef(0);
  const browserInterimRef = useRef('');
  const browserRestartTimerRef = useRef<number | null>(null);
  const spawnBrowserDictateRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    recPhaseRef.current = recPhase;
  }, [recPhase]);

  const moonshineAvailable = isMoonshineSupported();
  const useMoonshine = moonshineAvailable && language === 'english';

  const refreshModelAvailability = useCallback(async () => {
    const [baseCached, smallCached, mTiny, mSmall, dev] = await Promise.all([
      isModelCachedLocally('base'),
      isModelCachedLocally('small'),
      isMoonshineModelCached('tiny'),
      isMoonshineModelCached('small'),
      detectPreferredDevice(),
    ]);
    setCachedStatus({ base: baseCached, small: smallCached });
    setMoonshineCached({ tiny: mTiny, small: mSmall });
    setPreferredDevice(dev);
  }, []);

  useEffect(() => {
    void refreshModelAvailability();
  }, [refreshModelAvailability]);

  const stopTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const releaseMediaResources = useCallback(() => {
    stopTimer();
    browserRecGenRef.current += 1;
    browserInterimRef.current = '';
    if (browserRestartTimerRef.current !== null) {
      window.clearTimeout(browserRestartTimerRef.current);
      browserRestartTimerRef.current = null;
    }
    if (browserRecRef.current) {
      const rec = browserRecRef.current;
      browserRecRef.current = null;
      rec.onresult = null;
      rec.onerror = null;
      rec.onend = null;
      try { rec.abort(); } catch { try { rec.stop(); } catch { /* ignore */ } }
    }
    spawnBrowserDictateRef.current = null;
    if (moonshineSessionRef.current) {
      moonshineSessionRef.current.close();
      moonshineSessionRef.current = null;
    }
    setLiveInterim('');
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((track) => track.stop());
      mediaStreamRef.current = null;
    }
    audioChunksRef.current = [];
    if (processorRef.current) { processorRef.current.disconnect(); processorRef.current.onaudioprocess = null; processorRef.current = null; }
    if (audioContextRef.current) { void audioContextRef.current.close().catch(() => {}); audioContextRef.current = null; }
    audioWindowRef.current = [];
    audioWindowSamplesRef.current = 0;
  }, [stopTimer]);

  const reposition = useCallback(() => {
    const current = targetRef.current;
    if (!current?.isConnected) return;
    const vv = window.visualViewport;
    const vpWidth = vv?.width ?? window.innerWidth;
    const vpHeight = vv?.height ?? window.innerHeight;
    const vpTop = vv?.offsetTop ?? 0;
    let rect = current.getBoundingClientRect();
    const toolbarRect = toolbarRef.current?.getBoundingClientRect();
    const toolbarHeight = toolbarRect?.height ?? 44;
    const toolbarWidth = toolbarRect?.width ?? Math.min(360, vpWidth - 16);
    const leftFor = (left: number) => Math.max(8, Math.min(left, vpWidth - toolbarWidth - 8));
    const gap = 8;
    const maxBottom = vpTop + vpHeight - 8;
    if (rect.bottom + gap + toolbarHeight > maxBottom) {
      current.scrollIntoView({ block: 'center', behavior: 'smooth' });
      requestAnimationFrame(() => {
        const adjusted = current.getBoundingClientRect();
        const top = Math.min(adjusted.bottom + gap, maxBottom - toolbarHeight);
        setPosition({ top: Math.max(vpTop + 8, top), left: leftFor(adjusted.left) });
      });
      return;
    }
    rect = current.getBoundingClientRect();
    setPosition({
      top: Math.max(vpTop + 8, rect.bottom + gap),
      left: leftFor(rect.left),
    });
  }, []);

  const restoreTargetSpacing = () => {
    if (!spacingTarget.current) return;
    spacingTarget.current.style.marginBottom = previousMargin.current;
    spacingTarget.current = null;
    previousMargin.current = '';
  };

  const reserveToolbarSpace = (element: Target) => {
    if (spacingTarget.current === element) return;
    restoreTargetSpacing();
    spacingTarget.current = element;
    previousMargin.current = element.style.marginBottom;
    const baseMargin = Number.parseFloat(getComputedStyle(element).marginBottom) || 0;
    const toolbarHeight = toolbarRef.current?.getBoundingClientRect().height ?? 42;
    element.style.marginBottom = `${baseMargin + toolbarHeight + 8}px`;
  };

  useEffect(() => {
    const activate = (el: EventTarget | null) => {
      if (el instanceof Element && el.closest('[data-floating-toolbar], [role="dialog"]')) return;
      if (recPhaseRef.current !== 'idle') return;
      if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) {
        if (el instanceof Element && targetRef.current && !targetRef.current.contains(el)) {
          restoreTargetSpacing();
          targetRef.current = null; setTarget(null); setEnhanceOpen(false);
        }
        return;
      }
      const type = el instanceof HTMLInputElement ? el.type : 'textarea';
      if (el.disabled || el.readOnly || !['text', 'search', 'email', 'url', 'tel', 'textarea'].includes(type)) {
        restoreTargetSpacing();
        targetRef.current = null; setTarget(null); setEnhanceOpen(false);
        return;
      }
      targetRef.current = el;
      reserveToolbarSpace(el);
      setTarget(el);
      setRevision((n) => n + 1);
      setError('');
      requestAnimationFrame(reposition);
    };
    const onFocus = (event: FocusEvent) => {
      if ((recPhaseRef.current === 'recording' || recPhaseRef.current === 'paused')
        && event.target !== activeSessionRef.current?.target
        && !(event.target instanceof Element && event.target.closest('[data-floating-toolbar]'))) {
        browserRecRef.current?.stop();
        moonshineSessionRef.current?.mute(true);
        mediaStreamRef.current?.getAudioTracks().forEach((track) => { track.enabled = false; });
        stopTimer(); setRecPhase('paused'); return;
      }
      activate(event.target);
    };
    const onInput = (event: Event) => {
      if (event.target !== targetRef.current) return;
      setRevision((n) => n + 1);
      const el = event.target as Target;
      const previous = lastTargetValueRef.current;
      const next = el.value;
      let prefix = 0;
      while (prefix < previous.length && prefix < next.length && previous[prefix] === next[prefix]) prefix += 1;
      const delta = next.length - previous.length;
      if (prefix <= insertionRef.current.end) insertionRef.current.end = Math.max(insertionRef.current.start, insertionRef.current.end + delta);
      lastTargetValueRef.current = next;
      if (!syntheticInputRef.current && (recPhaseRef.current === 'recording' || recPhaseRef.current === 'paused')) {
        browserRecRef.current?.stop();
        moonshineSessionRef.current?.mute(true);
        mediaStreamRef.current?.getAudioTracks().forEach((track) => { track.enabled = false; });
        stopTimer(); setRecPhase('paused');
      }
    };
    const onPointer = (event: PointerEvent) => {
      const node = event.target as Node;
      if (node instanceof Element && (node.closest('[data-floating-toolbar]') || node.closest('[role="dialog"]'))) return;
      if (recPhaseRef.current !== 'idle') return;
      if (node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement) { activate(node); return; }
      if (node !== targetRef.current) {
        restoreTargetSpacing();
        targetRef.current = null; setTarget(null); setEnhanceOpen(false);
      }
    };
    document.addEventListener('focusin', onFocus);
    document.addEventListener('focus', onFocus, true);
    document.addEventListener('input', onInput);
    document.addEventListener('pointerdown', onPointer);
    window.addEventListener('resize', reposition);
    window.addEventListener('scroll', reposition, true);
    window.visualViewport?.addEventListener('resize', reposition);
    window.visualViewport?.addEventListener('scroll', reposition);
    return () => {
      document.removeEventListener('focusin', onFocus); document.removeEventListener('focus', onFocus, true);
      document.removeEventListener('input', onInput); document.removeEventListener('pointerdown', onPointer);
      window.removeEventListener('resize', reposition); window.removeEventListener('scroll', reposition, true);
      window.visualViewport?.removeEventListener('resize', reposition);
      window.visualViewport?.removeEventListener('scroll', reposition);
      releaseMediaResources();
      restoreTargetSpacing();
    };
  }, [reposition, releaseMediaResources, stopTimer]);

  const createSessionForTarget = (el: Target): DictationSession => ({
    id: typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `rec_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    target: el,
    targetLabel: describeTarget(el),
    cursorStart: el.selectionStart ?? el.value.length,
    cursorEnd: el.selectionEnd ?? el.value.length,
  });

  const beginRecording = async (session: DictationSession, chosenModelKey: WhisperModelKey) => {
    setError(''); setStatusBanner(''); releaseMediaResources(); cancelRequestedRef.current = false;
    activeSessionRef.current = session;
    if (!isModelLoadedInMemory(chosenModelKey)) {
      setRecPhase('loading_model'); setEngineStatus('loading'); setEngineMessage('Loading local Whisper model…');
      try {
        await loadLocalWhisperModel(chosenModelKey, {
          onStatus: (status, message, dev) => { setEngineStatus(status); setEngineMessage(message); if (dev) setPreferredDevice(dev); },
          onProgress: setModelProgress,
        });
        await refreshModelAvailability();
      } catch (err) {
        setRecPhase('idle'); setEngineStatus('idle'); activeSessionRef.current = null;
        setError(err instanceof Error ? err.message : 'Failed to load local Whisper model.'); return;
      }
    }
    if (cancelRequestedRef.current) return;
    let stream: MediaStream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } }); }
    catch { setRecPhase('idle'); activeSessionRef.current = null; setError('Microphone permission was denied or unavailable.'); return; }
    mediaStreamRef.current = stream;
    const AudioContextCtor = window.AudioContext ?? (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioContextCtor) { stream.getTracks().forEach((track) => track.stop()); setRecPhase('idle'); setError('Web Audio is not supported in this browser.'); return; }
    const ctx = new AudioContextCtor(); audioContextRef.current = ctx;
    await ctx.resume();
    const source = ctx.createMediaStreamSource(stream);
    const processor = ctx.createScriptProcessor(4096, 1, 1); processorRef.current = processor;
    const ratio = ctx.sampleRate / 16000;
    const windowSeconds = 2.0;
    const windowSamples = Math.floor(16000 * windowSeconds);
    const insertAt = session.cursorStart;
    const initial = session.target.value;
    lastTargetValueRef.current = initial;
    const before = initial.slice(0, insertAt);
    const after = initial.slice(insertAt);
    const separator = before && !/\s$/.test(before) ? ' ' : '';
    committedSegmentsRef.current.clear();
    insertionRef.current = { start: insertAt + separator.length, end: insertAt + separator.length, confirmed: '', separator };
    if (!session.target.isConnected || document.activeElement !== session.target) {
      session.target.focus();
      try { session.target.setSelectionRange(insertAt, session.cursorEnd); } catch { /* supported text controls only */ }
    }
    if (separator) {
      applyValueToTarget(session.target, before + separator + after, insertAt + separator.length);
    }
    const appendWindow = (pcm: Float32Array) => {
      const blob = encodePcm16Wav(pcm, 16000);
      const chunkId = `${session.id}:${Date.now()}:${Math.random().toString(36).slice(2, 6)}`;
      chunkChainRef.current = chunkChainRef.current.then(async () => {
        if (cancelRequestedRef.current || !activeSessionRef.current) return;
        if (committedSegmentsRef.current.has(chunkId)) return;
        setEngineStatus('transcribing'); setEngineMessage('Processing live audio…');
        const result = await transcribeWithLocalWhisper(blob, { sessionId: chunkId, modelKey: chosenModelKey, language,
          onStatus: (status, message, dev) => { setEngineStatus(status); setEngineMessage(message); if (dev) setPreferredDevice(dev); } });
        if (!result.text.trim() || cancelRequestedRef.current) return;
        if (committedSegmentsRef.current.has(chunkId)) return;
        committedSegmentsRef.current.add(chunkId);
        const targetEl = session.target;
        if (!targetEl.isConnected || activeSessionRef.current?.target !== targetEl) return;
        const insertion = insertionRef.current;
        const value = targetEl.value;
        const fragment = dedupeConsecutiveWords(result.text.trim().replace(/\s+/g, ' '));
        if (!fragment) return;
        const confirmedTrim = insertion.confirmed.trim().toLowerCase();
        const fragLower = fragment.toLowerCase();
        // Avoid appending an identical duplicate trailing chunk inside the same dictation session
        if (confirmedTrim && (confirmedTrim === fragLower || confirmedTrim.endsWith(` ${fragLower}`))) {
          setEngineStatus('ready'); setEngineMessage(`Live • ${result.device.toUpperCase()}`);
          return;
        }
        const lead = insertion.confirmed ? ' ' : '';
        const next = value.slice(0, insertion.end) + lead + fragment + value.slice(insertion.end);
        syntheticInputRef.current = true;
        applyValueToTarget(targetEl, next, insertion.end + lead.length + fragment.length);
        lastTargetValueRef.current = next;
        insertion.confirmed += lead + fragment;
        insertion.end += lead.length + fragment.length;
        syntheticInputRef.current = false;
        setEngineStatus('ready'); setEngineMessage(`Live • ${result.device.toUpperCase()}`);
      }).catch((err) => { setEngineMessage('Audio is buffered while Whisper catches up.'); setError(err instanceof Error ? err.message : 'Live transcription failed.'); });
    };
    flushAudioRef.current = () => {
      if (audioWindowSamplesRef.current < 2400) return;
      const all = new Float32Array(audioWindowSamplesRef.current); let offset = 0;
      for (const part of audioWindowRef.current) { all.set(part, offset); offset += part.length; }
      audioWindowRef.current = []; audioWindowSamplesRef.current = 0; appendWindow(all);
    };
    let resampleCarry = 0;
    processor.onaudioprocess = (event) => {
      if (recPhaseRef.current !== 'recording' || cancelRequestedRef.current) return;
      const input = event.inputBuffer.getChannelData(0);
      const outLen = Math.floor((input.length - resampleCarry) / ratio);
      const out = new Float32Array(outLen);
      for (let i = 0; i < outLen; i++) out[i] = input[Math.min(input.length - 1, Math.floor((i + resampleCarry) * ratio))];
      resampleCarry = (resampleCarry + outLen * ratio) % 1;
      let energy = 0; for (let i = 0; i < out.length; i++) energy += out[i] * out[i];
      const voiced = out.length > 0 && Math.sqrt(energy / out.length) > 0.003;
      if (!voiced && audioWindowSamplesRef.current === 0) return;
      audioWindowRef.current.push(out); audioWindowSamplesRef.current += out.length;
      if (audioWindowSamplesRef.current >= windowSamples) {
        const all = new Float32Array(audioWindowSamplesRef.current); let offset = 0;
        for (const part of audioWindowRef.current) { all.set(part, offset); offset += part.length; }
        appendWindow(all); audioWindowRef.current = []; audioWindowSamplesRef.current = 0;
      }
    };
    source.connect(processor); processor.connect(ctx.destination);
    setPendingSession(null); setElapsedSec(0); setRecPhase('recording');
    timerRef.current = window.setInterval(() => setElapsedSec((prev) => prev + 1), 1000);
  };

  const beginMoonshineRecording = async (session: DictationSession, chosenKey: MoonshineModelKey) => {
    setError(''); setStatusBanner(''); setLiveInterim(''); releaseMediaResources(); cancelRequestedRef.current = false;
    activeSessionRef.current = session;
    const fieldKind = inferFieldContextKind(session.target);
    const keyterms = getKeytermsForContext(fieldKind);

    const insertAt = session.cursorStart;
    const initial = session.target.value;
    lastTargetValueRef.current = initial;
    const before = initial.slice(0, insertAt);
    const after = initial.slice(insertAt);
    const isStructured = fieldKind !== 'free_text' && fieldKind !== 'organ_name';
    const separator = !isStructured && before && !/\s$/.test(before) ? ' ' : '';
    committedSegmentsRef.current.clear();
    insertionRef.current = { start: insertAt + separator.length, end: insertAt + separator.length, confirmed: '', separator };

    if (!session.target.isConnected || document.activeElement !== session.target) {
      session.target.focus();
      try { session.target.setSelectionRange(insertAt, session.cursorEnd); } catch { /* ignore */ }
    }
    if (separator) {
      applyValueToTarget(session.target, before + separator + after, insertAt + separator.length);
    }

    if (!isMoonshineLoadedInMemory(chosenKey)) {
      setRecPhase('loading_model');
      setEngineStatus('loading');
      setEngineMessage(`Loading ${MOONSHINE_MODELS[chosenKey].label}…`);
    }

    try {
      const micSession = await startMoonshineMicSession({
        modelKey: chosenKey,
        keyterms,
        onStatus: (status, message) => {
          if (status === 'downloading') setEngineStatus('downloading');
          else if (status === 'loading') setEngineStatus('loading');
          else setEngineStatus('ready');
          setEngineMessage(message);
        },
        onProgress: (prog) => {
          setModelProgress({ file: prog.file, loaded: prog.loaded, total: prog.total ?? 0, percent: prog.percent });
        },
        onInterim: (interim) => {
          if (cancelRequestedRef.current || recPhaseRef.current === 'paused') return;
          setLiveInterim(interim);
        },
        onFinal: ({ id, text: rawText }) => {
          if (cancelRequestedRef.current || !activeSessionRef.current) return;
          if (committedSegmentsRef.current.has(id)) return;
          const validated = validateTranscriptForContext(rawText, fieldKind);
          if (!validated.ok) {
            setStatusBanner(validated.message);
            window.setTimeout(() => setStatusBanner((prev) => (prev === validated.message ? '' : prev)), 3200);
            return;
          }
          committedSegmentsRef.current.add(id);
          const targetEl = session.target;
          if (!targetEl.isConnected || activeSessionRef.current?.target !== targetEl) return;
          const insertion = insertionRef.current;
          const fragment = validated.value;
          if (!fragment) return;

          if (isStructured) {
            syntheticInputRef.current = true;
            applyValueToTarget(targetEl, fragment, fragment.length);
            lastTargetValueRef.current = fragment;
            insertion.confirmed = fragment;
            insertion.end = fragment.length;
            syntheticInputRef.current = false;
            return;
          }

          const confirmedTrim = insertion.confirmed.trim().toLowerCase();
          const fragLower = fragment.toLowerCase();
          if (confirmedTrim && (confirmedTrim === fragLower || confirmedTrim.endsWith(` ${fragLower}`))) return;

          const value = targetEl.value;
          const lead = insertion.confirmed ? ' ' : '';
          const next = value.slice(0, insertion.end) + lead + fragment + value.slice(insertion.end);
          syntheticInputRef.current = true;
          applyValueToTarget(targetEl, next, insertion.end + lead.length + fragment.length);
          lastTargetValueRef.current = next;
          insertion.confirmed += lead + fragment;
          insertion.end += lead.length + fragment.length;
          syntheticInputRef.current = false;
        },
        onError: (err) => {
          setError(err.message || 'Moonshine microphone transcription error.');
        },
      });

      if (cancelRequestedRef.current) {
        micSession.close();
        return;
      }
      moonshineSessionRef.current = micSession;
      await refreshModelAvailability();
      setPendingSession(null);
      setModelProgress(null);
      setElapsedSec(0);
      setRecPhase('recording');
      timerRef.current = window.setInterval(() => setElapsedSec((prev) => prev + 1), 1000);
    } catch (err) {
      setRecPhase('idle');
      setEngineStatus('idle');
      activeSessionRef.current = null;
      setModelProgress(null);
      setError(err instanceof Error ? err.message : 'Could not start Moonshine live dictation.');
    }
  };

  const beginBrowserSpeechRecording = (session: DictationSession) => {
    const Ctor = getBrowserSpeechCtor();
    if (!Ctor) {
      setError('Speech recognition is not supported in this browser.');
      return;
    }
    setError(''); setStatusBanner(''); setLiveInterim(''); releaseMediaResources(); cancelRequestedRef.current = false;
    activeSessionRef.current = session;
    const fieldKind = inferFieldContextKind(session.target);
    const isStructured = fieldKind !== 'free_text' && fieldKind !== 'organ_name';

    const insertAt = session.cursorStart;
    const initial = session.target.value;
    lastTargetValueRef.current = initial;
    const before = initial.slice(0, insertAt);
    const after = initial.slice(insertAt);
    const separator = !isStructured && before && !/\s$/.test(before) ? ' ' : '';
    committedSegmentsRef.current.clear();
    insertionRef.current = { start: insertAt + separator.length, end: insertAt + separator.length, confirmed: '', separator };

    if (!session.target.isConnected || document.activeElement !== session.target) {
      session.target.focus();
      try { session.target.setSelectionRange(insertAt, session.cursorEnd); } catch { /* ignore */ }
    }
    if (separator) {
      applyValueToTarget(session.target, before + separator + after, insertAt + separator.length);
    }

    const commitPiece = (rawText: string, segId: string) => {
      if (cancelRequestedRef.current || !activeSessionRef.current) return;
      if (committedSegmentsRef.current.has(segId)) return;
      const validated = validateTranscriptForContext(rawText, fieldKind);
      if (!validated.ok) {
        setStatusBanner(validated.message);
        window.setTimeout(() => setStatusBanner((prev) => (prev === validated.message ? '' : prev)), 3000);
        return;
      }
      committedSegmentsRef.current.add(segId);
      const targetEl = session.target;
      if (!targetEl.isConnected || activeSessionRef.current?.target !== targetEl) return;
      const insertion = insertionRef.current;
      const fragment = validated.value;
      if (!fragment) return;

      if (isStructured) {
        syntheticInputRef.current = true;
        applyValueToTarget(targetEl, fragment, fragment.length);
        lastTargetValueRef.current = fragment;
        insertion.confirmed = fragment;
        insertion.end = fragment.length;
        syntheticInputRef.current = false;
        return;
      }

      const confirmedTrim = insertion.confirmed.trim().toLowerCase();
      const fragLower = fragment.toLowerCase();
      if (confirmedTrim && (confirmedTrim === fragLower || confirmedTrim.endsWith(` ${fragLower}`))) return;

      const value = targetEl.value;
      const lead = insertion.confirmed ? ' ' : '';
      const next = value.slice(0, insertion.end) + lead + fragment + value.slice(insertion.end);
      syntheticInputRef.current = true;
      applyValueToTarget(targetEl, next, insertion.end + lead.length + fragment.length);
      lastTargetValueRef.current = next;
      insertion.confirmed += lead + fragment;
      insertion.end += lead.length + fragment.length;
      syntheticInputRef.current = false;
    };

    const spawn = () => {
      if (cancelRequestedRef.current || recPhaseRef.current === 'paused' || !activeSessionRef.current) return;
      const myGen = ++browserRecGenRef.current;
      browserInterimRef.current = '';
      const rec = new Ctor();
      rec.lang = SPEECH_LANG_MAP[language] || 'en-IN';
      rec.interimResults = true;
      rec.maxAlternatives = 3;
      rec.continuous = !isStructured;

      rec.onresult = (ev) => {
        if (browserRecGenRef.current !== myGen || cancelRequestedRef.current || recPhaseRef.current === 'paused') return;
        const startIdx = isStructured ? 0 : (typeof ev.resultIndex === 'number' && ev.resultIndex >= 0 ? ev.resultIndex : 0);
        let interim = '';
        for (let i = startIdx; i < ev.results.length; i++) {
          const res = ev.results[i];
          const part = res?.[0]?.transcript?.trim() ?? '';
          if (!part) continue;
          if (res.isFinal) {
            browserInterimRef.current = '';
            setLiveInterim('');
            commitPiece(part, `${myGen}:${i}`);
          } else {
            interim = interim ? `${interim} ${part}` : part;
          }
        }
        if (interim) {
          browserInterimRef.current = interim;
          setLiveInterim(interim);
        }
      };

      rec.onerror = (ev) => {
        if (browserRecGenRef.current !== myGen) return;
        if (ev.error === 'aborted' || ev.error === 'no-speech') return;
        if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') {
          releaseMediaResources();
          activeSessionRef.current = null;
          setRecPhase('idle');
          setError('Microphone permission was denied. Please allow microphone access in browser settings.');
        }
      };

      rec.onend = () => {
        if (browserRecGenRef.current !== myGen) return;
        browserRecRef.current = null;
        const trailing = browserInterimRef.current.trim();
        browserInterimRef.current = '';
        setLiveInterim('');
        if (trailing && !cancelRequestedRef.current && activeSessionRef.current) {
          commitPiece(trailing, `${myGen}:end:${trailing.toLowerCase()}`);
        }
        if (recPhaseRef.current === 'recording' && !cancelRequestedRef.current && activeSessionRef.current) {
          browserRestartTimerRef.current = window.setTimeout(() => {
            browserRestartTimerRef.current = null;
            spawn();
          }, 80);
        }
      };

      browserRecRef.current = rec;
      try {
        rec.start();
      } catch {
        browserRecRef.current = null;
      }
    };

    spawnBrowserDictateRef.current = spawn;
    setPendingSession(null);
    setElapsedSec(0);
    recPhaseRef.current = 'recording';
    setRecPhase('recording');
    setEngineStatus('ready');
    setEngineMessage(`Live • ${SPEECH_LANG_MAP[language] || 'en-IN'}`);
    spawn();
    timerRef.current = window.setInterval(() => setElapsedSec((prev) => prev + 1), 1000);
  };

  const handleDictateClick = async () => {
    if (recPhaseRef.current !== 'idle') return;
    const active = targetRef.current;
    if (!active) return;
    setError('');
    const session = createSessionForTarget(active);
    // Primary: instant browser SpeechRecognition (same en-IN model as Pages 2, 3 & 4 — zero download)
    if (getBrowserSpeechCtor()) {
      beginBrowserSpeechRecording(session);
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia || !(window.AudioContext || (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext)) {
      setError('Live audio capture is not supported in this browser.');
      return;
    }
    if (useMoonshine) {
      const cached = await isMoonshineModelCached(moonshineKey);
      if (!cached && !isMoonshineLoadedInMemory(moonshineKey)) {
        setPendingSession(session);
        setModelProgress(null);
        setRecPhase('setup');
        return;
      }
      await beginMoonshineRecording(session, moonshineKey);
      return;
    }
    const cached = await isModelCachedLocally(modelKey);
    if (!cached) {
      setPendingSession(session);
      setModelProgress(null);
      setRecPhase('setup');
      return;
    }
    await beginRecording(session, modelKey);
  };

  const handleDownloadAndStart = async () => {
    if (!pendingSession) return;
    if (!navigator.onLine) {
      setError('An internet connection is needed once to download the speech model for offline use.');
      return;
    }
    setError('');
    setIsDownloadingModel(true);
    setModelProgress({ file: '', loaded: 0, total: 0, percent: 0 });
    try {
      if (useMoonshine) {
        saveMoonshineModel(moonshineKey);
        await loadMoonshineTranscriber(moonshineKey, {
          onStatus: (status, message) => {
            setEngineStatus(status === 'downloading' ? 'downloading' : status === 'loading' ? 'loading' : 'ready');
            setEngineMessage(message);
          },
          onProgress: (prog) => setModelProgress({ file: prog.file, loaded: prog.loaded, total: prog.total ?? 0, percent: prog.percent }),
        });
        await refreshModelAvailability();
        setIsDownloadingModel(false);
        setModelProgress(null);
        await beginMoonshineRecording(pendingSession, moonshineKey);
        return;
      }
      saveSelectedModelKey(modelKey);
      await loadLocalWhisperModel(modelKey, {
        onStatus: (status, message, dev) => {
          setEngineStatus(status);
          setEngineMessage(message);
          if (dev) setPreferredDevice(dev);
        },
        onProgress: (prog) => setModelProgress(prog),
      });
      await refreshModelAvailability();
      setIsDownloadingModel(false);
      setModelProgress(null);
      const sessionToRun = pendingSession;
      await beginRecording(sessionToRun, modelKey);
    } catch (err) {
      setIsDownloadingModel(false);
      setModelProgress(null);
      setError(err instanceof Error ? err.message : 'Could not download the local speech model.');
    }
  };

  const pauseRecording = () => {
    if (recPhaseRef.current !== 'recording') return;
    recPhaseRef.current = 'paused';
    setRecPhase('paused');
    if (browserRecRef.current) {
      try { browserRecRef.current.stop(); } catch { /* ignore */ }
      setLiveInterim('');
    }
    if (moonshineSessionRef.current) {
      moonshineSessionRef.current.mute(true);
      setLiveInterim('');
    }
    mediaStreamRef.current?.getAudioTracks().forEach((track) => { track.enabled = false; });
    stopTimer();
  };

  const resumeRecording = () => {
    if (recPhaseRef.current !== 'paused') return;
    recPhaseRef.current = 'recording';
    setRecPhase('recording');
    if (spawnBrowserDictateRef.current) {
      spawnBrowserDictateRef.current();
    }
    if (moonshineSessionRef.current) {
      moonshineSessionRef.current.mute(false);
    }
    mediaStreamRef.current?.getAudioTracks().forEach((track) => { track.enabled = true; });
    timerRef.current = window.setInterval(() => {
      setElapsedSec((prev) => prev + 1);
    }, 1000);
  };

  const stopAndTranscribe = async () => {
    if (!activeSessionRef.current) return;
    if (spawnBrowserDictateRef.current || browserRecRef.current) {
      const rec = browserRecRef.current;
      recPhaseRef.current = 'idle';
      if (rec) {
        try { rec.stop(); } catch { /* ignore */ }
        // Give onend a brief tick to commit any trailing interim text
        await new Promise((r) => window.setTimeout(r, 120));
      }
      releaseMediaResources();
      activeSessionRef.current = null;
      setEngineStatus('ready'); setEngineMessage('Dictation complete');
      setStatusBanner('Dictation completed'); window.setTimeout(() => setStatusBanner(''), 2500);
      setRecPhase('idle');
      return;
    }
    setRecPhase('transcribing');
    if (moonshineSessionRef.current) {
      const ms = moonshineSessionRef.current;
      moonshineSessionRef.current = null;
      await ms.stop();
      stopTimer();
      setLiveInterim('');
      activeSessionRef.current = null;
      setEngineStatus('ready'); setEngineMessage('Dictation complete');
      setStatusBanner('Dictation completed'); window.setTimeout(() => setStatusBanner(''), 2500);
      setRecPhase('idle');
      return;
    }
    if (processorRef.current) processorRef.current.onaudioprocess = null;
    flushAudioRef.current?.();
    await chunkChainRef.current;
    releaseMediaResources();
    activeSessionRef.current = null;
    setEngineStatus('ready'); setEngineMessage('Dictation complete');
    setStatusBanner('Dictation completed'); window.setTimeout(() => setStatusBanner(''), 2500);
    setRecPhase('idle');
  };

  const cancelDictation = () => {
    cancelRequestedRef.current = true;
    releaseMediaResources();
    activeSessionRef.current = null;
    setPendingSession(null);
    setIsDownloadingModel(false);
    setModelProgress(null);
    setElapsedSec(0);
    setRecPhase('idle');
  };

  const handleEnhanceClick = () => {
    const active = targetRef.current;
    const ctx = active ? fieldContext(active) : null;
    const currentText = active?.value ?? '';
    if (!active || !ctx || !currentText.trim()) {
      setError('AI enhancement is unavailable for this field or empty text.');
      return;
    }
    setError('');
    setEnhanceOriginalText(currentText);
    setEnhanceOpen(true);
  };

  const handleApplyEnhancement = (enhancedText: string) => {
    const active = targetRef.current;
    if (active) {
      if (!restoreHistoryRef.current.has(active)) {
        restoreHistoryRef.current.set(active, enhanceOriginalText);
      }
      applyValueToTarget(active, enhancedText);
      setRevision((n) => n + 1);
      setStatusBanner('Enhancement applied');
      window.setTimeout(() => setStatusBanner(''), 2500);
    }
    setEnhanceOpen(false);
    requestAnimationFrame(reposition);
  };

  const handleRestoreOriginal = () => {
    const active = targetRef.current;
    if (!active) return;
    const saved = restoreHistoryRef.current.get(active);
    if (saved !== undefined) {
      applyValueToTarget(active, saved);
      restoreHistoryRef.current.delete(active);
      setRevision((n) => n + 1);
      setStatusBanner('Original text restored');
      window.setTimeout(() => setStatusBanner(''), 2500);
    }
    setEnhanceOpen(false);
    requestAnimationFrame(reposition);
  };

  const text = target?.value ?? '';
  const context = target ? fieldContext(target) : null;
  const canRestoreTarget = Boolean(target && restoreHistoryRef.current.has(target));
  const identity = !!target && /patient-name|address/i.test(`${target.id} ${target.getAttribute('aria-label') ?? ''} ${target.labels?.[0]?.textContent ?? ''}`);
  if (!target && recPhase === 'idle' && !settingsOpen && !enhanceOpen) return null;

  const isActiveRecording = recPhase === 'recording' || recPhase === 'paused';

  return createPortal(<>
    {target && (
      <div ref={toolbarRef} data-floating-toolbar data-revision={revision}
        style={{ position: 'fixed', top: position.top, left: position.left, zIndex: 80 }}
        className="flex max-w-[calc(100vw-16px)] flex-wrap items-center gap-1 rounded-md border border-blue-400 bg-sky-50 p-1 shadow-md">

        {recPhase === 'idle' || recPhase === 'setup' ? (
          <>
            <button type="button" disabled={enhanceOpen || recPhase === 'setup'} onClick={() => void handleDictateClick()}
              className="inline-flex items-center gap-1 rounded px-2 py-1.5 text-xs font-semibold text-slate-800 hover:bg-sky-100 focus:outline-none focus:ring-2 focus:ring-blue-600 disabled:opacity-40"
              aria-label="Dictate">
              <Mic className="h-3.5 w-3.5 text-blue-700" />Dictate
            </button>
            <button type="button" disabled={enhanceOpen} onClick={() => { void refreshModelAvailability(); setSettingsOpen(true); }}
              className="rounded p-1.5 text-slate-600 hover:bg-sky-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
              aria-label="Local speech model settings"
              title={useMoonshine ? `Moonshine Voice (${MOONSHINE_MODELS[moonshineKey].label})` : `Local Whisper (${WHISPER_MODELS[modelKey].label})`}>
              <SlidersHorizontal className="h-3.5 w-3.5" />
            </button>
          </>
        ) : recPhase === 'loading_model' ? (
          <div className="inline-flex items-center gap-1.5 px-2 py-1 text-xs font-semibold text-blue-800" role="status">
            <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
            {engineStatus === 'downloading'
              ? `Downloading model${modelProgress?.percent ? ` (${modelProgress.percent}%)` : '…'}`
              : 'Loading model…'}
            <button type="button" onClick={cancelDictation} className="ml-1 text-slate-600 underline hover:text-slate-900">
              Cancel
            </button>
          </div>
        ) : isActiveRecording ? (
          <>
            <span className="inline-flex items-center gap-1.5 px-2 text-xs font-semibold text-red-700" aria-live="polite">
              <span className={`h-2 w-2 rounded-full ${recPhase === 'recording' ? 'bg-red-600 animate-pulse' : 'bg-amber-500'}`} />
              {recPhase === 'recording' ? 'Recording' : 'Paused'} {formatElapsedTime(elapsedSec)}
            </span>
            {recPhase === 'recording' ? (
              <button type="button" onClick={pauseRecording}
                className="inline-flex items-center gap-1 rounded px-2 py-1.5 text-xs font-semibold text-slate-700 hover:bg-sky-100"
                aria-label="Pause dictation">
                <Pause className="h-3.5 w-3.5" />Pause
              </button>
            ) : (
              <button type="button" onClick={resumeRecording}
                className="inline-flex items-center gap-1 rounded px-2 py-1.5 text-xs font-semibold text-blue-700 hover:bg-sky-100"
                aria-label="Resume dictation">
                <Play className="h-3.5 w-3.5" />Resume
              </button>
            )}
            <button type="button" onClick={stopAndTranscribe}
              className="inline-flex items-center gap-1 rounded bg-red-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-red-700"
              aria-label="Stop and transcribe">
              <Square className="h-3 w-3 fill-current" />Stop
            </button>
            <button type="button" onClick={cancelDictation}
              className="inline-flex items-center gap-1 rounded px-2 py-1.5 text-xs font-semibold text-slate-600 hover:bg-sky-100"
              aria-label="Cancel dictation">
              Cancel
            </button>
            {liveInterim && (
              <span className="max-w-[260px] truncate rounded bg-white/90 px-2 py-0.5 text-[11px] italic text-slate-700 border border-blue-200" aria-live="polite" title={liveInterim}>
                “{liveInterim}…”
              </span>
            )}
            {statusBanner && <span className="px-1.5 text-[11px] font-medium text-amber-800" role="status">{statusBanner}</span>}
          </>
        ) : (
          <div className="inline-flex items-center gap-1.5 px-2 py-1 text-xs font-semibold text-blue-800" role="status">
            <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
            {engineMessage || 'Transcribing locally…'}
            <button type="button" onClick={cancelDictation} className="ml-1 text-slate-600 underline hover:text-slate-900">
              Cancel
            </button>
          </div>
        )}

        {recPhase === 'idle' && (
          <>
            <button type="button" disabled={!text.trim() || !context || identity || enhanceOpen} onClick={handleEnhanceClick}
              className="inline-flex items-center gap-1 rounded px-2 py-1.5 text-xs font-semibold text-blue-800 hover:bg-sky-100 focus:outline-none focus:ring-2 focus:ring-blue-600 disabled:cursor-not-allowed disabled:opacity-40"
              aria-label="Enhance with AI" title={identity ? 'AI rewriting is disabled for personal identity fields.' : 'Quick grammar fix or local AI rewrite in your browser'}>
              <Sparkles className="h-3.5 w-3.5 text-blue-700" />Enhance with AI
            </button>
            {canRestoreTarget && (
              <button type="button" onClick={handleRestoreOriginal}
                className="inline-flex items-center gap-1 rounded px-2 py-1.5 text-xs font-semibold text-slate-700 hover:bg-sky-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
                aria-label="Restore original text" title="Revert last enhancement">
                <RotateCcw className="h-3 w-3" />Restore
              </button>
            )}
            {statusBanner && <span className="px-1.5 text-[11px] font-medium text-emerald-700" role="status">{statusBanner}</span>}
            <button type="button" onClick={() => { if (enhanceOpen) return; restoreTargetSpacing(); targetRef.current = null; setTarget(null); }} className="rounded p-1 text-slate-500 hover:bg-sky-100" aria-label="Close toolbar"><X className="h-3.5 w-3.5" /></button>
          </>
        )}
      </div>
    )}

    {error && <div role="alert" className="fixed z-[81] max-w-sm rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950 shadow" style={{ top: Math.min(position.top + 46, window.innerHeight - 80), left: position.left }}>{error}</div>}

    {/* One-Time Local Whisper Model Download & Setup Modal */}
    {(recPhase === 'setup' || settingsOpen) && createPortal(
      <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/50 p-4" role="dialog" aria-modal="true" aria-labelledby="whisper-setup-title">
        <div className="w-full max-w-lg rounded-xl bg-white p-5 shadow-2xl">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 id="whisper-setup-title" className="text-lg font-bold text-slate-900">
                {recPhase === 'setup' ? 'Download Local Speech-to-Text Model' : 'Local Speech-to-Text Settings'}
              </h2>
              <p className="mt-1 text-xs text-slate-600">
                100% free &amp; private — runs locally in your browser ({useMoonshine ? 'Moonshine Voice WASM Streaming' : (preferredDevice === 'webgpu' ? 'Whisper WebGPU' : 'Whisper WASM SIMD')}). No paid API, no external audio upload, works offline after download.
              </p>
            </div>
            <button
              type="button"
              disabled={isDownloadingModel}
              onClick={() => { setSettingsOpen(false); if (recPhase === 'setup') cancelDictation(); }}
              aria-label="Close"
              className="rounded p-2 hover:bg-slate-100 disabled:opacity-40"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="mt-4 space-y-2.5">
            {useMoonshine ? (
              (['tiny', 'small'] as const).map((key) => {
                const opt = MOONSHINE_MODELS[key];
                const isSelected = moonshineKey === key;
                const isCached = moonshineCached[key];
                return (
                  <label
                    key={key}
                    className={`flex items-start gap-3 rounded-lg border p-3 cursor-pointer transition-colors ${
                      isSelected ? 'border-teal-600 bg-teal-50/60' : 'border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <input
                      type="radio"
                      name="moonshine-model"
                      checked={isSelected}
                      disabled={isDownloadingModel}
                      onChange={() => { setMoonshineKey(key); saveMoonshineModel(key); }}
                      className="mt-1"
                    />
                    <div className="flex-1 min-w-0">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-sm font-bold text-slate-900">{opt.label}</span>
                        <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                          {isCached ? <><HardDrive className="h-3 w-3 text-emerald-600" /> Cached offline</> : opt.approxSize}
                        </span>
                      </div>
                      <p className="mt-0.5 text-xs text-slate-600">{opt.description}</p>
                    </div>
                  </label>
                );
              })
            ) : (
              (['base', 'small'] as const).map((key) => {
                const opt = WHISPER_MODELS[key];
                const isSelected = modelKey === key;
                const isCached = cachedStatus[key];
                return (
                  <label
                    key={key}
                    className={`flex items-start gap-3 rounded-lg border p-3 cursor-pointer transition-colors ${
                      isSelected ? 'border-blue-600 bg-blue-50/60' : 'border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <input
                      type="radio"
                      name="whisper-model"
                      checked={isSelected}
                      disabled={isDownloadingModel}
                      onChange={() => { setModelKey(key); saveSelectedModelKey(key); }}
                      className="mt-1"
                    />
                    <div className="flex-1 min-w-0">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-sm font-bold text-slate-900">{opt.label}</span>
                        <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                          {isCached ? <><HardDrive className="h-3 w-3 text-emerald-600" /> Cached offline</> : opt.approxSize}
                        </span>
                      </div>
                      <p className="mt-0.5 text-xs text-slate-600">{opt.description}</p>
                    </div>
                  </label>
                );
              })
            )}
            {!moonshineAvailable && language === 'english' && (
              <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-900">
                Moonshine streaming requires WebAssembly threads (cross-origin isolation). Using local Whisper fallback on this browser.
              </p>
            )}
          </div>

          <div className="mt-4">
            <label htmlFor="dictation-language" className="block text-xs font-semibold uppercase tracking-wide text-slate-700 mb-1">
              Spoken Language
            </label>
            <select
              id="dictation-language"
              value={language}
              disabled={isDownloadingModel}
              onChange={(e) => setLanguage(e.target.value)}
              className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600"
            >
              {TRANSCRIPTION_LANGUAGES.map((opt) => (
                <option key={opt.code} value={opt.code}>{opt.label}</option>
              ))}
            </select>
          </div>

          {isDownloadingModel && (
            <div className="mt-4 rounded-lg border border-blue-200 bg-blue-50 p-3 space-y-2">
              <div className="flex items-center justify-between text-xs font-semibold text-blue-900">
                <span>{engineStatus === 'loading' ? 'Loading model into engine…' : 'Downloading model…'}</span>
                <span>{modelProgress?.percent ?? 0}%</span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-blue-200">
                <div className="h-full bg-blue-700 transition-all" style={{ width: `${Math.min(100, modelProgress?.percent ?? 0)}%` }} />
              </div>
              {modelProgress?.file && (
                <p className="truncate text-[11px] text-blue-800">{modelProgress.file}</p>
              )}
            </div>
          )}

          <div className="mt-5 flex flex-wrap items-center justify-between gap-2">
            {(cachedStatus.base || cachedStatus.small || moonshineCached.tiny || moonshineCached.small) ? (
              <button
                type="button"
                disabled={isDownloadingModel}
                onClick={() => {
                  void Promise.all([clearLocalWhisperCache(), clearMoonshineCache()]).then(() => refreshModelAvailability());
                }}
                className="inline-flex items-center gap-1.5 rounded-md border border-red-200 px-3 py-2 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:opacity-40"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Clear Cached Models
              </button>
            ) : <span />}

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={isDownloadingModel}
                onClick={() => { setSettingsOpen(false); if (recPhase === 'setup') cancelDictation(); }}
                className="rounded-md border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
              >
                {recPhase === 'setup' ? 'Cancel' : 'Close'}
              </button>
              {recPhase === 'setup' && (
                <button
                  type="button"
                  disabled={isDownloadingModel}
                  onClick={() => void handleDownloadAndStart()}
                  className="inline-flex items-center gap-1.5 rounded-md bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
                >
                  {isDownloadingModel ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
                  {isDownloadingModel ? 'Downloading…' : `Download ${useMoonshine ? MOONSHINE_MODELS[moonshineKey].approxSize : WHISPER_MODELS[modelKey].approxSize} & Record`}
                </button>
              )}
            </div>
          </div>
        </div>
      </div>,
      document.body,
    )}

    {/* 3-Mode Local Enhance with AI Modal (Harper.js + SmolLM2 360M Instruct) */}
    {enhanceOpen && context && (
      <EnhanceTextModal
        context={context}
        originalText={enhanceOriginalText}
        canRestore={canRestoreTarget}
        onApply={handleApplyEnhancement}
        onRestoreOriginal={handleRestoreOriginal}
        onClose={() => setEnhanceOpen(false)}
      />
    )}
  </>, document.body);
}
