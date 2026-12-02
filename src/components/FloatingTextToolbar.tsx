import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  Copy,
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
  pickSupportedAudioMimeType,
  saveSelectedModelKey,
  transcribeWithLocalWhisper,
  TRANSCRIPTION_LANGUAGES,
  WHISPER_MODELS,
  type ModelProgressInfo,
  type WhisperDevice,
  type WhisperEngineStatus,
  type WhisperModelKey,
} from '../utils/audioTranscription';

type Target = HTMLInputElement | HTMLTextAreaElement;
type FieldContext = { key: string; label: string } | null;
type RecordingPhase = 'idle' | 'setup' | 'loading_model' | 'recording' | 'paused' | 'transcribing';
type InsertMode = 'cursor' | 'append' | 'replace';

interface DictationSession {
  id: string;
  target: Target;
  targetLabel: string;
  cursorStart: number;
  cursorEnd: number;
}

interface TranscriptionReview {
  session: DictationSession;
  transcript: string;
  device: WhisperDevice;
}

function applyValueToTarget(target: Target, nextValue: string, caretPos?: number) {
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(target), 'value')?.set;
  setter?.call(target, nextValue);
  target.dispatchEvent(new Event('input', { bubbles: true }));
  if (typeof caretPos === 'number') {
    try {
      target.focus();
      target.setSelectionRange(caretPos, caretPos);
    } catch {
      /* some input types do not support setSelectionRange */
    }
  }
}

function insertTranscriptIntoTarget(
  session: DictationSession,
  transcript: string,
  mode: InsertMode,
) {
  const { target, cursorStart, cursorEnd } = session;
  if (!target.isConnected) return;
  const current = target.value;
  const clean = transcript.trim();
  if (!clean) return;

  if (mode === 'replace') {
    applyValueToTarget(target, clean, clean.length);
    return;
  }

  if (mode === 'append' || current.length === 0) {
    const sep = current && !/\s$/.test(current) ? ' ' : '';
    const next = `${current}${sep}${clean}`;
    applyValueToTarget(target, next, next.length);
    return;
  }

  const start = Math.min(cursorStart, current.length);
  const end = Math.min(Math.max(start, cursorEnd), current.length);
  const before = current.slice(0, start);
  const after = current.slice(end);
  const leadSep = before && !/\s$/.test(before) ? ' ' : '';
  const trailSep = after && !/^\s/.test(after) ? ' ' : '';
  const next = `${before}${leadSep}${clean}${trailSep}${after}`;
  const caret = before.length + leadSep.length + clean.length;
  applyValueToTarget(target, next, caret);
}

function fieldContext(target: Target): FieldContext {
  const id = target.id;
  if (id === 'medical-condition') return { key: 'medical_condition', label: 'Medical Condition / Diagnosis' };
  if (/^symptom[1-4]$/.test(id)) return { key: `symptom_${id.slice(-1)}`, label: `Symptom ${id.slice(-1)}` };
  if (id === 'healing-details') return { key: 'healing_details', label: 'Healing Details / Protocol' };
  if (id === 'healers-additional-comments') return { key: 'additional_comments', label: "Healer's Additional Comments" };
  if (id.startsWith('qual-feedback-')) {
    const idx = id.match(/-(\d+)$/)?.[1];
    if (idx === '0' || idx === '1' || idx === '2') return { key: `feedback_box_${Number(idx) + 1}`, label: `Patient's Feedback – Box ${Number(idx) + 1}` };
  }
  const label = (target.getAttribute('aria-label') ?? target.labels?.[0]?.textContent ?? '').toLowerCase();
  if (/chakras \/ organs \/ affected parts/.test(label)) return { key: 'protocol_reason', label: 'Protocol: affected chakra / organ and reason' };
  if (/cleansing colors/.test(label)) return { key: 'protocol_cleansing', label: 'Protocol: cleansing colors and properties' };
  if (/energising colors/.test(label)) return { key: 'protocol_energising', label: 'Protocol: energising colors and properties' };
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
  const [transcriptionReview, setTranscriptionReview] = useState<TranscriptionReview | null>(null);
  const [insertMode, setInsertMode] = useState<InsertMode>('cursor');
  const [replaceConfirmed, setReplaceConfirmed] = useState(false);
  const [copied, setCopied] = useState(false);
  const [statusBanner, setStatusBanner] = useState('');

  // Enhance with AI state (kept separate)
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [consentOpen, setConsentOpen] = useState(false);
  const [review, setReview] = useState<{ original: string; enhanced: string } | null>(null);

  const targetRef = useRef<Target | null>(null);
  const toolbarRef = useRef<HTMLDivElement | null>(null);
  const spacingTarget = useRef<Target | null>(null);
  const previousMargin = useRef('');
  const busyRef = useRef(false);
  const recPhaseRef = useRef<RecordingPhase>('idle');
  const [revision, setRevision] = useState(0);

  // Recording hardware refs (strictly one active session at a time)
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const activeSessionRef = useRef<DictationSession | null>(null);
  const cancelRequestedRef = useRef(false);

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
    const mr = mediaRecorderRef.current;
    if (mr) {
      mr.ondataavailable = null;
      mr.onstop = null;
      mr.onerror = null;
      if (mr.state !== 'inactive') {
        try { mr.stop(); } catch { /* ignore */ }
      }
      mediaRecorderRef.current = null;
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((track) => track.stop());
      mediaStreamRef.current = null;
    }
    audioChunksRef.current = [];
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
          targetRef.current = null; setTarget(null); setReview(null); setConsentOpen(false);
        }
        return;
      }
      const type = el instanceof HTMLInputElement ? el.type : 'textarea';
      if (el.disabled || el.readOnly || !['text', 'search', 'email', 'url', 'tel', 'textarea'].includes(type)) {
        restoreTargetSpacing();
        targetRef.current = null; setTarget(null); setReview(null); setConsentOpen(false);
        return;
      }
      targetRef.current = el;
      reserveToolbarSpace(el);
      setTarget(el);
      setRevision((n) => n + 1);
      setError('');
      requestAnimationFrame(reposition);
    };
    const onFocus = (event: FocusEvent) => activate(event.target);
    const onInput = (event: Event) => { if (event.target === targetRef.current) setRevision((n) => n + 1); };
    const onPointer = (event: PointerEvent) => {
      const node = event.target as Node;
      if (node instanceof Element && (node.closest('[data-floating-toolbar]') || node.closest('[role="dialog"]'))) return;
      if (recPhaseRef.current !== 'idle') return;
      if (node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement) { activate(node); return; }
      if (node !== targetRef.current) {
        restoreTargetSpacing();
        targetRef.current = null; setTarget(null); setReview(null); setConsentOpen(false);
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
  }, [reposition, releaseMediaResources]);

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
    setError('');
    setStatusBanner('');
    setTranscriptionReview(null);
    setReplaceConfirmed(false);
    setCopied(false);

    releaseMediaResources();
    cancelRequestedRef.current = false;
    activeSessionRef.current = session;

    // Ensure local model is loaded in the Web Worker (offline-ready if already cached)
    if (!isModelLoadedInMemory(chosenModelKey)) {
      setRecPhase('loading_model');
      setEngineStatus('loading');
      setEngineMessage('Loading local Whisper model…');
      try {
        await loadLocalWhisperModel(chosenModelKey, {
          onStatus: (status, message, dev) => {
            setEngineStatus(status);
            setEngineMessage(message);
            if (dev) setPreferredDevice(dev);
          },
          onProgress: (prog) => setModelProgress(prog),
        });
        await refreshModelAvailability();
      } catch (err) {
        setRecPhase('idle');
        setEngineStatus('idle');
        activeSessionRef.current = null;
        setPendingSession(null);
        setError(err instanceof Error ? err.message : 'Failed to load local Whisper model.');
        return;
      }
    }

    if (cancelRequestedRef.current) {
      setRecPhase('idle');
      activeSessionRef.current = null;
      return;
    }

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      setRecPhase('idle');
      setPendingSession(null);
      activeSessionRef.current = null;
      setError('Microphone permission was denied or unavailable.');
      return;
    }

    const mimeType = pickSupportedAudioMimeType();
    let recorder: MediaRecorder;
    try {
      recorder = mimeType
        ? new MediaRecorder(stream, { mimeType, audioBitsPerSecond: 32000 })
        : new MediaRecorder(stream, { audioBitsPerSecond: 32000 });
    } catch {
      recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
    }

    mediaStreamRef.current = stream;
    mediaRecorderRef.current = recorder;
    audioChunksRef.current = [];

    recorder.ondataavailable = (event: BlobEvent) => {
      if (event.data && event.data.size > 0) {
        audioChunksRef.current.push(event.data);
      }
    };

    recorder.onerror = () => {
      releaseMediaResources();
      activeSessionRef.current = null;
      setRecPhase('idle');
      setError('Audio recording encountered an error. Please try again.');
    };

    recorder.onstop = async () => {
      const capturedChunks = [...audioChunksRef.current];
      const capturedMime = recorder.mimeType || mimeType || 'audio/webm';
      const finishedSession = activeSessionRef.current;

      stopTimer();
      if (mediaStreamRef.current) {
        mediaStreamRef.current.getTracks().forEach((track) => track.stop());
        mediaStreamRef.current = null;
      }
      mediaRecorderRef.current = null;
      audioChunksRef.current = [];

      if (cancelRequestedRef.current || !finishedSession) {
        activeSessionRef.current = null;
        setRecPhase('idle');
        return;
      }

      const audioBlob = new Blob(capturedChunks, { type: capturedMime });
      if (audioBlob.size < 256) {
        activeSessionRef.current = null;
        setRecPhase('idle');
        setError('No audio was captured. Please speak clearly and try again.');
        return;
      }

      setRecPhase('transcribing');
      setEngineStatus('transcribing');
      setEngineMessage('Transcribing locally…');

      try {
        const result = await transcribeWithLocalWhisper(audioBlob, {
          sessionId: finishedSession.id,
          modelKey: chosenModelKey,
          language,
          onStatus: (status, message, dev) => {
            setEngineStatus(status);
            setEngineMessage(message);
            if (dev) setPreferredDevice(dev);
          },
        });

        if (cancelRequestedRef.current) return;

        setPendingSession(null);
        activeSessionRef.current = null;
        setRecPhase('idle');
        setEngineStatus('ready');

        if (!result.text) {
          setError('No spoken words were detected in the recording. Please try again.');
          return;
        }

        const hasExisting = finishedSession.target.value.trim().length > 0;
        setInsertMode(hasExisting ? 'cursor' : 'append');
        setReplaceConfirmed(false);
        setStatusBanner('Transcription completed');
        window.setTimeout(() => setStatusBanner(''), 3000);
        setTranscriptionReview({
          session: finishedSession,
          transcript: result.text,
          device: result.device,
        });
      } catch (cause) {
        if (cancelRequestedRef.current) return;
        setPendingSession(null);
        activeSessionRef.current = null;
        setRecPhase('idle');
        setEngineStatus('idle');
        setError(cause instanceof Error ? cause.message : 'Local Whisper transcription failed.');
      }
    };

    setPendingSession(null);
    setElapsedSec(0);
    setRecPhase('recording');
    recorder.start(1000);
    timerRef.current = window.setInterval(() => {
      setElapsedSec((prev) => prev + 1);
    }, 1000);
  };

  const handleDictateClick = async () => {
    const active = targetRef.current;
    if (!active) return;
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setError('Audio recording (MediaRecorder) is not supported in this browser.');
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
    const mr = mediaRecorderRef.current;
    if (!mr || mr.state !== 'recording') return;
    mr.pause();
    stopTimer();
    setRecPhase('paused');
  };

  const resumeRecording = () => {
    const mr = mediaRecorderRef.current;
    if (!mr || mr.state !== 'paused') return;
    mr.resume();
    setRecPhase('recording');
    timerRef.current = window.setInterval(() => {
      setElapsedSec((prev) => prev + 1);
    }, 1000);
  };

  const stopAndTranscribe = () => {
    const mr = mediaRecorderRef.current;
    if (!mr || mr.state === 'inactive') return;
    cancelRequestedRef.current = false;
    mr.stop();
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

  const requestEnhancement = async () => {
    const active = targetRef.current;
    const context = active ? fieldContext(active) : null;
    const text = active?.value ?? '';
    if (!active || !context || !text.trim()) { setConsentOpen(false); setError('AI enhancement is unavailable for this field or empty text.'); return; }
    if (!navigator.onLine) { setConsentOpen(false); setError('AI enhancement needs an internet connection. Your local record is unchanged.'); return; }
    setConsentOpen(false); setBusy(true); busyRef.current = true; setError(''); setReview(null);
    try {
      const response = await fetch('/api/ovh-enhance', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ fieldKey: context.key, text, consent: true }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error ?? `OVH AI Endpoints request failed (HTTP ${response.status}).`);
      setReview({ original: text, enhanced: result.enhancedText });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'OVH AI Endpoints could not enhance this text.');
    } finally {
      setBusy(false); busyRef.current = false;
      requestAnimationFrame(reposition);
    }
  };

  const text = target?.value ?? '';
  const context = target ? fieldContext(target) : null;
  const identity = !!target && /patient-name|address/i.test(`${target.id} ${target.getAttribute('aria-label') ?? ''} ${target.labels?.[0]?.textContent ?? ''}`);
  if (!target && !transcriptionReview && recPhase === 'idle' && !settingsOpen) return null;

  const isActiveRecording = recPhase === 'recording' || recPhase === 'paused';
  const targetHasExistingText = (transcriptionReview?.session.target.value.trim().length ?? 0) > 0;
  const canInsertTranscript = !!transcriptionReview?.transcript.trim() && (insertMode !== 'replace' || replaceConfirmed);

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
            <button type="button" disabled={!text.trim() || !context || identity || busy} onClick={() => { setError(''); setConsentOpen(true); }}
              className="inline-flex items-center gap-1 rounded px-2 py-1.5 text-xs font-semibold text-blue-800 hover:bg-sky-100 focus:outline-none focus:ring-2 focus:ring-blue-600 disabled:cursor-not-allowed disabled:opacity-40"
              aria-label="Enhance with AI" title={identity ? 'AI rewriting is disabled for personal identity fields.' : undefined}>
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

    {/* VOICE TRANSCRIPTION Review Modal */}
    {transcriptionReview && createPortal(
      <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/50 p-4" role="dialog" aria-modal="true" aria-labelledby="voice-review-title">
        <div className="w-full max-w-2xl rounded-xl bg-white p-5 shadow-2xl">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 id="voice-review-title" className="text-base font-bold uppercase tracking-wide text-slate-900">
                VOICE TRANSCRIPTION
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Target: {transcriptionReview.session.targetLabel} · Local Whisper ({WHISPER_MODELS[modelKey].key.toUpperCase()} · {transcriptionReview.device.toUpperCase()})
              </p>
            </div>
            <button type="button" onClick={() => setTranscriptionReview(null)} aria-label="Cancel" className="rounded p-2 hover:bg-slate-100">
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="mt-4">
            <label htmlFor="voice-transcript-preview" className="block text-xs font-semibold uppercase text-slate-600 mb-1">
              Verbatim Transcript (Editable)
            </label>
            <textarea
              id="voice-transcript-preview"
              rows={5}
              value={transcriptionReview.transcript}
              onChange={(e) => setTranscriptionReview((prev) => prev ? { ...prev, transcript: e.target.value } : null)}
              className="w-full rounded-md border border-slate-300 p-3 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600"
            />
          </div>

          {targetHasExistingText && (
            <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2">
              <div className="text-xs font-semibold text-slate-700">
                Existing text detected in “{transcriptionReview.session.targetLabel}”. Choose how to insert:
              </div>
              <div className="flex flex-wrap gap-3 text-xs text-slate-800">
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input type="radio" name="voice-insert-mode" checked={insertMode === 'cursor'} onChange={() => { setInsertMode('cursor'); setReplaceConfirmed(false); }} />
                  Insert at cursor
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input type="radio" name="voice-insert-mode" checked={insertMode === 'append'} onChange={() => { setInsertMode('append'); setReplaceConfirmed(false); }} />
                  Append to existing text
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer text-red-700 font-medium">
                  <input type="radio" name="voice-insert-mode" checked={insertMode === 'replace'} onChange={() => setInsertMode('replace')} />
                  Replace existing text
                </label>
              </div>
              {insertMode === 'replace' && (
                <label className="flex items-center gap-2 pt-1 text-xs font-medium text-red-800 cursor-pointer">
                  <input type="checkbox" checked={replaceConfirmed} onChange={(e) => setReplaceConfirmed(e.target.checked)} />
                  Confirm overwriting existing text in this field
                </label>
              )}
            </div>
          )}

          <div className="mt-5 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard?.writeText(transcriptionReview.transcript).then(() => {
                    setCopied(true);
                    window.setTimeout(() => setCopied(false), 2000);
                  });
                }}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                {copied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                {copied ? 'Copied' : 'Copy Text'}
              </button>
              <button
                type="button"
                onClick={() => {
                  const freshSession = createSessionForTarget(transcriptionReview.session.target);
                  setTranscriptionReview(null);
                  void beginRecording(freshSession, modelKey);
                }}
                className="inline-flex items-center gap-1.5 rounded-md border border-blue-200 px-3 py-2 text-xs font-semibold text-blue-700 hover:bg-blue-50"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Retry Recording
              </button>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setTranscriptionReview(null)}
                className="rounded-md border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!canInsertTranscript}
                onClick={() => {
                  insertTranscriptIntoTarget(transcriptionReview.session, transcriptionReview.transcript, insertMode);
                  setTranscriptionReview(null);
                }}
                className="rounded-md bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-40"
              >
                Insert into Textbox
              </button>
            </div>
          </div>
        </div>
      </div>,
      document.body,
    )}

    {/* Enhance with AI Consent & Review Modals (unchanged) */}
    {consentOpen && createPortal(<div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/50 p-4" role="dialog" aria-modal="true" aria-labelledby="ovh-consent-title">
      <div className="w-full max-w-xl rounded-xl bg-white p-5 shadow-2xl">
        <div className="flex items-start justify-between gap-3"><div><h2 id="ovh-consent-title" className="text-lg font-bold text-slate-900">Send this field to OVH?</h2><p className="mt-1 text-sm text-slate-600">Only “{context?.label}”, its field purpose, and the PDF box capacity are sent. No other record fields, attachments, or patient name are included.</p></div><button type="button" onClick={() => setConsentOpen(false)} aria-label="Cancel" className="rounded p-2 hover:bg-slate-100"><X className="h-4 w-4" /></button></div>
        <div className="mt-4 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm leading-relaxed text-amber-950"><strong>Privacy notice:</strong> OVHcloud states that AI Endpoints retain only data required for billing. This field may contain confidential health information. Proceed only if you have the patient’s authorization and are permitted to share this text. Do not send information you cannot share with OVHcloud.</div>
        <p className="mt-3 text-xs leading-relaxed text-slate-600">Requests use the fixed Olala-v1.0-summarise model, which OVHcloud currently lists as free. Anonymous access is limited to 2 requests per minute per IP and model. No paid-model fallback is used. Review OVHcloud’s <a className="font-semibold text-blue-700 underline" href="https://docs.ovh.com/gb/en/public-cloud/ai-endpoints/" target="_blank" rel="noreferrer">AI Endpoints information</a> and <a className="font-semibold text-blue-700 underline" href="https://www.ovhcloud.com/en/terms-and-conditions/" target="_blank" rel="noreferrer">terms</a>. Consent is requested for each enhancement.</p>
        <div className="mt-5 flex flex-wrap justify-end gap-2"><button type="button" onClick={() => setConsentOpen(false)} className="rounded-md border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-700">Cancel</button><button type="button" onClick={() => void requestEnhancement()} className="rounded-md bg-blue-700 px-3 py-2 text-sm font-semibold text-white hover:bg-blue-800">I agree — send this field</button></div>
      </div>
    </div>, document.body)}

    {review && createPortal(<div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/50 p-4" role="dialog" aria-modal="true" aria-labelledby="enhance-title">
      <div className="w-full max-w-3xl rounded-xl bg-white p-5 shadow-2xl"><div className="flex items-center justify-between"><h2 id="enhance-title" className="text-lg font-bold text-slate-900">Review OVH suggestion</h2><button type="button" onClick={() => setReview(null)} aria-label="Cancel" className="rounded p-2 hover:bg-slate-100"><X className="h-4 w-4" /></button></div>
        <p className="mt-1 text-sm text-slate-500">Compare the original with OVHcloud’s suggestion. Your field changes only if you accept.</p><div className="mt-4 grid gap-4 md:grid-cols-2"><label className="text-xs font-semibold uppercase text-slate-600">Original<textarea readOnly rows={7} value={review.original} className="mt-1 w-full rounded border border-slate-300 p-3 text-sm font-normal normal-case text-slate-800" /></label><label className="text-xs font-semibold uppercase text-slate-600">OVH suggestion<textarea readOnly rows={7} value={review.enhanced} className="mt-1 w-full rounded border border-blue-300 bg-sky-50 p-3 text-sm font-normal normal-case text-slate-800" /></label></div>
        <p className="mt-3 text-xs text-slate-500">Check that no medical facts or patient-reported details changed.</p><div className="mt-5 flex justify-end gap-2"><button type="button" onClick={() => setReview(null)} className="rounded-md border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-700">Cancel</button><button type="button" onClick={() => { setReview(null); setConsentOpen(true); }} className="rounded-md border border-blue-200 px-3 py-2 text-sm font-semibold text-blue-700">Try Again</button><button type="button" onClick={() => { const el = targetRef.current; if (el) { const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')?.set; setter?.call(el, review.enhanced); el.dispatchEvent(new Event('input', { bubbles: true })); } setReview(null); }} className="rounded-md bg-blue-700 px-3 py-2 text-sm font-semibold text-white">Accept</button></div>
      </div></div>, document.body)}
  </>, document.body);
}
