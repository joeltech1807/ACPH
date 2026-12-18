import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Download,
  HardDrive,
  LoaderCircle,
  Mic,
  Pause,
  Play,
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
import {
  enhanceFieldTextLocally,
  getAssistantModelCache,
  isLocalChatModelLoaded,
  loadAssistantModel,
  type AssistantModelProgress,
} from '../utils/assistantModels';
import { dedupeConsecutiveWords } from '../utils/scanningAssistantEngine';
import {
  CHAT_MODEL_PROFILES,
  COMBINED_PROFILES,
  getSavedModelProfile,
} from '../utils/assistantModelConfig';
import {
  PAGE1,
  PAGE6,
  PROTOCOL_TABLE,
  QUAL_FEEDBACK_BOXES,
} from '../export/pdfFieldMap';

type Target = HTMLInputElement | HTMLTextAreaElement;
type FieldContext = {
  key: string;
  label: string;
  boxWidthPt: number;
  boxHeightPt: number;
  maxLines: number;
  maxCharacters: number;
} | null;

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
  const [preferredDevice, setPreferredDevice] = useState<WhisperDevice>('wasm');
  const [modelProgress, setModelProgress] = useState<ModelProgressInfo | null>(null);
  const [isDownloadingModel, setIsDownloadingModel] = useState(false);
  const [cachedStatus, setCachedStatus] = useState<Record<WhisperModelKey, boolean>>({ base: false, small: false });
  const [settingsOpen, setSettingsOpen] = useState(false);

  const [elapsedSec, setElapsedSec] = useState(0);
  const [language, setLanguage] = useState('english');
  const [pendingSession, setPendingSession] = useState<DictationSession | null>(null);
  const [statusBanner, setStatusBanner] = useState('');

  // Local Hugging Face Enhance with AI state (zero external APIs)
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [enhanceLoadOpen, setEnhanceLoadOpen] = useState(false);
  const [enhanceLoading, setEnhanceLoading] = useState(false);
  const [enhanceProgress, setEnhanceProgress] = useState<AssistantModelProgress | null>(null);
  const [enhanceCached, setEnhanceCached] = useState(false);
  const [review, setReview] = useState<{ original: string; enhanced: string } | null>(null);

  const targetRef = useRef<Target | null>(null);
  const toolbarRef = useRef<HTMLDivElement | null>(null);
  const spacingTarget = useRef<Target | null>(null);
  const previousMargin = useRef('');
  const busyRef = useRef(false);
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

  useEffect(() => {
    recPhaseRef.current = recPhase;
  }, [recPhase]);

  const refreshModelAvailability = useCallback(async () => {
    const [baseCached, smallCached, dev] = await Promise.all([
      isModelCachedLocally('base'),
      isModelCachedLocally('small'),
      detectPreferredDevice(),
    ]);
    setCachedStatus({ base: baseCached, small: smallCached });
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
    let rect = current.getBoundingClientRect();
    const toolbarRect = toolbarRef.current?.getBoundingClientRect();
    const toolbarHeight = toolbarRect?.height ?? 42;
    const toolbarWidth = toolbarRect?.width ?? Math.min(360, window.innerWidth - 16);
    const leftFor = (left: number) => Math.max(8, Math.min(left, window.innerWidth - toolbarWidth - 8));
    const gap = 8;
    if (rect.bottom + gap + toolbarHeight > window.innerHeight - 8) {
      current.scrollIntoView({ block: 'center', behavior: 'smooth' });
      requestAnimationFrame(() => {
        const adjusted = current.getBoundingClientRect();
        const top = Math.min(adjusted.bottom + gap, window.innerHeight - toolbarHeight - 8);
        setPosition({ top: Math.max(8, top), left: leftFor(adjusted.left) });
      });
      return;
    }
    rect = current.getBoundingClientRect();
    setPosition({
      top: rect.bottom + gap,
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
          targetRef.current = null; setTarget(null); setReview(null); setEnhanceLoadOpen(false);
        }
        return;
      }
      const type = el instanceof HTMLInputElement ? el.type : 'textarea';
      if (el.disabled || el.readOnly || !['text', 'search', 'email', 'url', 'tel', 'textarea'].includes(type)) {
        restoreTargetSpacing();
        targetRef.current = null; setTarget(null); setReview(null); setEnhanceLoadOpen(false);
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
        targetRef.current = null; setTarget(null); setReview(null); setEnhanceLoadOpen(false);
      }
    };
    document.addEventListener('focusin', onFocus);
    document.addEventListener('focus', onFocus, true);
    document.addEventListener('input', onInput);
    document.addEventListener('pointerdown', onPointer);
    window.addEventListener('resize', reposition);
    window.addEventListener('scroll', reposition, true);
    return () => {
      document.removeEventListener('focusin', onFocus); document.removeEventListener('focus', onFocus, true);
      document.removeEventListener('input', onInput); document.removeEventListener('pointerdown', onPointer);
      window.removeEventListener('resize', reposition); window.removeEventListener('scroll', reposition, true);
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
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } }); }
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

  const handleDictateClick = async () => {
    if (recPhaseRef.current !== 'idle') return;
    const active = targetRef.current;
    if (!active) return;
    if (!navigator.mediaDevices?.getUserMedia || !(window.AudioContext || (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext)) {
      setError('Live audio capture is not supported in this browser.');
      return;
    }
    setError('');
    const session = createSessionForTarget(active);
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
      setError('An internet connection is needed once to download the Whisper model for offline use.');
      return;
    }
    setError('');
    setIsDownloadingModel(true);
    setModelProgress({ file: '', loaded: 0, total: 0, percent: 0 });
    saveSelectedModelKey(modelKey);
    try {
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
      setError(err instanceof Error ? err.message : 'Could not download the local Whisper model.');
    }
  };

  const pauseRecording = () => {
    if (recPhaseRef.current !== 'recording') return;
    mediaStreamRef.current?.getAudioTracks().forEach((track) => { track.enabled = false; });
    stopTimer();
    setRecPhase('paused');
  };

  const resumeRecording = () => {
    if (recPhaseRef.current !== 'paused') return;
    mediaStreamRef.current?.getAudioTracks().forEach((track) => { track.enabled = true; });
    setRecPhase('recording');
    timerRef.current = window.setInterval(() => {
      setElapsedSec((prev) => prev + 1);
    }, 1000);
  };

  const stopAndTranscribe = async () => {
    if (!activeSessionRef.current) return;
    setRecPhase('transcribing');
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

  const runLocalEnhancement = async () => {
    const active = targetRef.current;
    const context = active ? fieldContext(active) : null;
    const text = active?.value ?? '';
    if (!active || !context || !text.trim()) {
      setEnhanceLoadOpen(false);
      setError('AI enhancement is unavailable for this field or empty text.');
      return;
    }
    setBusy(true);
    busyRef.current = true;
    setError('');
    setReview(null);
    try {
      if (!isLocalChatModelLoaded()) {
        setEnhanceLoading(true);
        const profileId = getSavedModelProfile();
        await loadAssistantModel('chat', setEnhanceProgress, { profileId });
        setEnhanceLoading(false);
        setEnhanceCached(true);
      }
      setEnhanceLoadOpen(false);
      const enhanced = await enhanceFieldTextLocally(
        {
          fieldLabel: context.label,
          text,
          boxWidthPt: context.boxWidthPt,
          boxHeightPt: context.boxHeightPt,
          maxLines: context.maxLines,
          maxCharacters: context.maxCharacters,
        },
        setEnhanceProgress,
      );
      setReview({ original: text, enhanced });
    } catch (cause) {
      setEnhanceLoading(false);
      setError(cause instanceof Error ? cause.message : 'Local AI model could not enhance this text.');
    } finally {
      setBusy(false);
      busyRef.current = false;
      requestAnimationFrame(reposition);
    }
  };

  const handleEnhanceClick = async () => {
    setError('');
    if (isLocalChatModelLoaded()) {
      await runLocalEnhancement();
      return;
    }
    const cacheInfo = await getAssistantModelCache();
    setEnhanceCached(cacheInfo.chat);
    setEnhanceProgress(null);
    setEnhanceLoadOpen(true);
  };

  const text = target?.value ?? '';
  const context = target ? fieldContext(target) : null;
  const identity = !!target && /patient-name|address/i.test(`${target.id} ${target.getAttribute('aria-label') ?? ''} ${target.labels?.[0]?.textContent ?? ''}`);
  if (!target && recPhase === 'idle' && !settingsOpen) return null;

  const isActiveRecording = recPhase === 'recording' || recPhase === 'paused';

  return createPortal(<>
    {target && (
      <div ref={toolbarRef} data-floating-toolbar data-revision={revision}
        style={{ position: 'fixed', top: position.top, left: position.left, zIndex: 80 }}
        className="flex max-w-[calc(100vw-16px)] flex-wrap items-center gap-1 rounded-md border border-blue-400 bg-sky-50 p-1 shadow-md">

        {recPhase === 'idle' || recPhase === 'setup' ? (
          <>
            <button type="button" disabled={busy || recPhase === 'setup'} onClick={() => void handleDictateClick()}
              className="inline-flex items-center gap-1 rounded px-2 py-1.5 text-xs font-semibold text-slate-800 hover:bg-sky-100 focus:outline-none focus:ring-2 focus:ring-blue-600 disabled:opacity-40"
              aria-label="Dictate">
              <Mic className="h-3.5 w-3.5 text-blue-700" />Dictate
            </button>
            <button type="button" disabled={busy} onClick={() => { void refreshModelAvailability(); setSettingsOpen(true); }}
              className="rounded p-1.5 text-slate-600 hover:bg-sky-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
              aria-label="Local Whisper model settings"
              title={`Local Whisper (${WHISPER_MODELS[modelKey].label})`}>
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
            <button type="button" disabled={!text.trim() || !context || identity || busy} onClick={() => void handleEnhanceClick()}
              className="inline-flex items-center gap-1 rounded px-2 py-1.5 text-xs font-semibold text-blue-800 hover:bg-sky-100 focus:outline-none focus:ring-2 focus:ring-blue-600 disabled:cursor-not-allowed disabled:opacity-40"
              aria-label="Enhance with AI" title={identity ? 'AI rewriting is disabled for personal identity fields.' : 'Enhance grammar & clarity locally in your browser'}>
              <Sparkles className="h-3.5 w-3.5 text-blue-700" />Enhance with AI
            </button>
            {busy && <span className="inline-flex items-center gap-1 px-2 text-xs text-blue-800" role="status"><LoaderCircle className="h-3.5 w-3.5 animate-spin" />Enhancing</span>}
            {statusBanner && <span className="px-1.5 text-[11px] font-medium text-emerald-700" role="status">{statusBanner}</span>}
            <button type="button" onClick={() => { if (busyRef.current) return; restoreTargetSpacing(); targetRef.current = null; setTarget(null); }} className="rounded p-1 text-slate-500 hover:bg-sky-100" aria-label="Close toolbar"><X className="h-3.5 w-3.5" /></button>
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
                {recPhase === 'setup' ? 'Download Local Speech-to-Text Model' : 'Local Whisper Settings'}
              </h2>
              <p className="mt-1 text-xs text-slate-600">
                100% free &amp; private — runs locally in your browser ({preferredDevice === 'webgpu' ? 'WebGPU accelerated' : 'WASM SIMD CPU'}). No paid API, no API key, works offline after download.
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
            {(['base', 'small'] as const).map((key) => {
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
            })}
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
            {(cachedStatus.base || cachedStatus.small) ? (
              <button
                type="button"
                disabled={isDownloadingModel}
                onClick={() => {
                  void clearLocalWhisperCache().then(() => refreshModelAvailability());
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
                  {isDownloadingModel ? 'Downloading…' : `Download ${WHISPER_MODELS[modelKey].approxSize} & Record`}
                </button>
              )}
            </div>
          </div>
        </div>
      </div>,
      document.body,
    )}

    {/* Local Hugging Face AI Model Load Modal (reuses existing assistant chat model) */}
    {enhanceLoadOpen && createPortal((() => {
      const profile = COMBINED_PROFILES[getSavedModelProfile()];
      const chatModel = CHAT_MODEL_PROFILES[profile.chatTier];
      const pct = enhanceProgress?.percent ?? (enhanceProgress?.diagnostic?.inferenceTestStatus === 'passed' ? 100 : 0);
      return (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/50 p-4" role="dialog" aria-modal="true" aria-labelledby="local-enhance-title">
          <div className="w-full max-w-lg rounded-xl bg-white p-5 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 id="local-enhance-title" className="text-lg font-bold text-slate-900">Load Local AI Model</h2>
                <p className="mt-1 text-sm text-slate-600">
                  Enhance “{context?.label}” directly in your browser using <strong>{chatModel.label}</strong> ({chatModel.approxSize}).
                </p>
              </div>
              <button type="button" disabled={enhanceLoading} onClick={() => setEnhanceLoadOpen(false)} aria-label="Cancel" className="rounded p-2 hover:bg-slate-100 disabled:opacity-40">
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs leading-relaxed text-emerald-950">
              <strong>100% Free &amp; On-Device:</strong> No API keys, no OVH/external inference, and no billing. Reuses the same cached Hugging Face ONNX model ({chatModel.id}) as the AI Assistant. {enhanceCached ? 'Model files are already cached on this device.' : 'One-time download from Hugging Face, then works offline.'}
            </div>

            {enhanceLoading && (
              <div className="mt-4 rounded-lg border border-blue-200 bg-blue-50 p-3 space-y-2" role="status">
                <div className="flex items-center justify-between text-xs font-semibold text-blue-900">
                  <span>{enhanceProgress?.message || 'Loading local AI model…'}</span>
                  <span>{pct}%</span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-blue-200">
                  <div className="h-full bg-blue-700 transition-all" style={{ width: `${Math.min(100, pct)}%` }} />
                </div>
                {enhanceProgress?.file && <p className="truncate text-[11px] text-blue-800">{enhanceProgress.file}</p>}
              </div>
            )}

            {error && <p role="alert" className="mt-3 rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-800">{error}</p>}

            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <button type="button" disabled={enhanceLoading} onClick={() => setEnhanceLoadOpen(false)} className="rounded-md border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-700 disabled:opacity-40">
                Cancel
              </button>
              <button type="button" disabled={enhanceLoading} onClick={() => void runLocalEnhancement()} className="inline-flex items-center gap-1.5 rounded-md bg-blue-700 px-3.5 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50">
                {enhanceLoading ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                {enhanceLoading ? 'Loading Model…' : (error ? 'Retry Load AI Model' : 'Load AI Model')}
              </button>
            </div>
          </div>
        </div>
      );
    })(), document.body)}

    {review && createPortal(<div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/50 p-4" role="dialog" aria-modal="true" aria-labelledby="enhance-title">
      <div className="w-full max-w-3xl rounded-xl bg-white p-5 shadow-2xl"><div className="flex items-center justify-between"><h2 id="enhance-title" className="text-lg font-bold text-slate-900">Review Local AI Suggestion</h2><button type="button" onClick={() => setReview(null)} aria-label="Cancel" className="rounded p-2 hover:bg-slate-100"><X className="h-4 w-4" /></button></div>
        <p className="mt-1 text-sm text-slate-500">Compare the original with the on-device suggestion ({context?.maxCharacters} char PDF capacity). Your field changes only if you click Accept.</p><div className="mt-4 grid gap-4 md:grid-cols-2"><label className="text-xs font-semibold uppercase text-slate-600">Original<textarea readOnly rows={7} value={review.original} className="mt-1 w-full rounded border border-slate-300 p-3 text-sm font-normal normal-case text-slate-800" /></label><label className="text-xs font-semibold uppercase text-slate-600">Enhanced suggestion<textarea readOnly rows={7} value={review.enhanced} className="mt-1 w-full rounded border border-blue-300 bg-sky-50 p-3 text-sm font-normal normal-case text-slate-800" /></label></div>
        <p className="mt-3 text-xs text-slate-500">Check that no medical facts, numbers, durations, or negations changed.</p><div className="mt-5 flex justify-end gap-2"><button type="button" onClick={() => setReview(null)} className="rounded-md border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-700">Cancel</button><button type="button" onClick={() => { setReview(null); void runLocalEnhancement(); }} className="rounded-md border border-blue-200 px-3 py-2 text-sm font-semibold text-blue-700">Try Again</button><button type="button" onClick={() => { const el = targetRef.current; if (el) { const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')?.set; setter?.call(el, review.enhanced); el.dispatchEvent(new Event('input', { bubbles: true })); } setReview(null); }} className="rounded-md bg-blue-700 px-3 py-2 text-sm font-semibold text-white">Accept</button></div>
      </div></div>, document.body)}
  </>, document.body);
}
