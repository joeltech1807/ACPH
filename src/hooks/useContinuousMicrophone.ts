import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  DEFAULT_POST_SPEECH_DELAY_MS,
  DEFAULT_VAD_CONFIG,
} from '../utils/voiceActivityDetection';
import {
  getSavedMoonshineModel,
  getSttEnginePreference,
  isMoonshineSupported,
  startMoonshineMicSession,
  type MoonshineMicSession,
} from '../utils/moonshineStt';

export type MicrophoneStatus =
  | 'off'
  | 'starting'
  | 'active'
  | 'processing'
  | 'stopped'
  | 'error';

const DEFAULT_ASSISTANT_KEYTERMS = [
  'Normal', 'Congested', 'Depleted', 'Underactivated', 'Overactivated',
  'Meng Mein', 'Solar Plexus', 'Back Spleen', 'Ajna', 'Perineum', 'Add Organ',
];

export const MICROPHONE_STATUS_LABEL: Record<MicrophoneStatus, string> = {
  off: 'Microphone Off',
  starting: 'Microphone Starting',
  active: 'Microphone Active',
  processing: 'Processing Answer',
  stopped: 'Microphone Stopped',
  error: 'Microphone Error',
};

interface SpeechRecognitionResultLike {
  readonly isFinal?: boolean;
  readonly length: number;
  readonly [index: number]: { readonly transcript: string };
}

interface SpeechRecognitionInstance {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  continuous: boolean;
  onresult: ((ev: { resultIndex?: number; results: ArrayLike<SpeechRecognitionResultLike> }) => void) | null;
  onerror: ((ev: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionInstance;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

interface UseContinuousMicrophoneOptions {
  /** Called synchronously when one unique, stable spoken answer is finalised. */
  onFinalTranscript: (transcript: string, alternatives?: string[]) => void;
  /** Whether spoken TTS questions are enabled. */
  voiceEnabled: boolean;
  /** Configurable silence duration (ms) after interim speech before auto-finalising (default 1800ms). */
  silenceThresholdMs?: number;
  /** Recognition language (default 'en-IN'). */
  lang?: string;
  /** Optional context-specific keyterms for Moonshine streaming decoder biasing. */
  keyterms?: string[];
}

export function useContinuousMicrophone({
  onFinalTranscript,
  voiceEnabled,
  silenceThresholdMs = DEFAULT_VAD_CONFIG.silenceThresholdMs,
  lang = 'en-IN',
  keyterms,
}: UseContinuousMicrophoneOptions) {
  const [status, setStatus] = useState<MicrophoneStatus>('off');
  const [interimTranscript, setInterimTranscript] = useState('');
  const [lastTranscript, setLastTranscript] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [isSpeakingTts, setIsSpeakingTts] = useState(false);

  const shouldUseMoonshine = () => isMoonshineSupported() && getSttEnginePreference() !== 'browser';
  const speechSupported = useMemo(
    () => isMoonshineSupported() || Boolean(getSpeechRecognitionCtor()),
    [],
  );

  // Refs for synchronous, race-free coordination across events
  const sessionActiveRef = useRef(false);
  const mountedRef = useRef(true);
  const startAttemptIdRef = useRef(0);
  const statusRef = useRef<MicrophoneStatus>('off');
  statusRef.current = status;
  const streamRef = useRef<MediaStream | null>(null);
  const moonshineRef = useRef<MoonshineMicSession | null>(null);
  const keytermsRef = useRef<string[]>(keyterms ?? DEFAULT_ASSISTANT_KEYTERMS);
  keytermsRef.current = keyterms ?? DEFAULT_ASSISTANT_KEYTERMS;
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const recGenRef = useRef(0);
  const committedSegmentsRef = useRef<Set<string>>(new Set());
  const processingLockRef = useRef(false);
  const ttsSpeakingRef = useRef(false);
  const ttsUtteranceIdRef = useRef(0);
  const utteranceRef = useRef<SpeechSynthesisUtterance | null>(null);
  const pendingInterimRef = useRef('');
  const pendingInterimAltsRef = useRef<string[]>([]);
  const silenceTimerRef = useRef<number | null>(null);
  const restartTimerRef = useRef<number | null>(null);
  const ttsFallbackTimerRef = useRef<number | null>(null);
  const consecutiveErrorsRef = useRef(0);
  const noSpeechStreakRef = useRef(0);

  const onFinalRef = useRef(onFinalTranscript);
  onFinalRef.current = onFinalTranscript;
  const voiceEnabledRef = useRef(voiceEnabled);
  voiceEnabledRef.current = voiceEnabled;
  const silenceMsRef = useRef(silenceThresholdMs);
  silenceMsRef.current = silenceThresholdMs;
  const langRef = useRef(lang);
  langRef.current = lang;

  const clearTimers = useCallback(() => {
    if (silenceTimerRef.current !== null) {
      window.clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = null;
    }
    if (restartTimerRef.current !== null) {
      window.clearTimeout(restartTimerRef.current);
      restartTimerRef.current = null;
    }
  }, []);

  const clearTtsTimer = useCallback(() => {
    if (ttsFallbackTimerRef.current !== null) {
      window.clearTimeout(ttsFallbackTimerRef.current);
      ttsFallbackTimerRef.current = null;
    }
  }, []);

  /** Pauses active recognition (keeps persistent MediaStream or Moonshine session alive). */
  const abortRecognition = useCallback(() => {
    recGenRef.current += 1;
    pendingInterimRef.current = '';
    pendingInterimAltsRef.current = [];
    if (silenceTimerRef.current !== null) {
      window.clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = null;
    }
    if (moonshineRef.current) {
      moonshineRef.current.mute(true);
    }
    const rec = recognitionRef.current;
    recognitionRef.current = null;
    if (rec) {
      rec.onresult = null;
      rec.onerror = null;
      rec.onend = null;
      try {
        rec.abort();
      } catch {
        try { rec.stop(); } catch { /* ignore */ }
      }
    }
    setInterimTranscript('');
  }, []);

  /** Releases the persistent MediaStream and any active Moonshine session. */
  const releaseStream = useCallback(() => {
    if (moonshineRef.current) {
      moonshineRef.current.close();
      moonshineRef.current = null;
    }
    const stream = streamRef.current;
    streamRef.current = null;
    if (stream) {
      try {
        for (const track of stream.getTracks()) {
          track.onended = null;
          track.stop();
        }
      } catch {
        // Ignore track stop errors
      }
    }
  }, []);

  const failSession = useCallback((message: string) => {
    sessionActiveRef.current = false;
    processingLockRef.current = false;
    clearTimers();
    abortRecognition();
    releaseStream();
    setErrorMessage(message);
    setStatus('error');
  }, [abortRecognition, clearTimers, releaseStream]);

  // Forward-declared ref so restart callbacks always invoke the latest spawn function
  const spawnRecognitionRef = useRef<() => void>(() => {});

  const scheduleRestart = useCallback((delayMs: number) => {
    if (restartTimerRef.current !== null) {
      window.clearTimeout(restartTimerRef.current);
      restartTimerRef.current = null;
    }
    if (!sessionActiveRef.current) return;
    if (ttsSpeakingRef.current || processingLockRef.current) return;
    if (typeof document !== 'undefined' && document.hidden) return;
    restartTimerRef.current = window.setTimeout(() => {
      restartTimerRef.current = null;
      spawnRecognitionRef.current();
    }, delayMs);
  }, []);

  const commitTranscriptOnce = useCallback((text: string, alternatives: string[] = []) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    if (!sessionActiveRef.current || processingLockRef.current || ttsSpeakingRef.current) return;
    processingLockRef.current = true;
    noSpeechStreakRef.current = 0;
    setStatus('processing');
    setLastTranscript(trimmed);
    setErrorMessage('');
    // Abort this recognition instance immediately so trailing duplicate onresult events for this utterance cannot fire
    abortRecognition();
    const dedupAlts = Array.from(new Set([trimmed, ...alternatives.map((a) => a.trim()).filter(Boolean)]));
    try {
      onFinalRef.current(trimmed, dedupAlts);
    } finally {
      queueMicrotask(() => {
        processingLockRef.current = false;
        if (!sessionActiveRef.current) return;
        setStatus('active');
        // If onFinalTranscript started TTS, tts.onend will restart recognition; otherwise resume listening automatically
        if (!ttsSpeakingRef.current) {
          scheduleRestart(120);
        }
      });
    }
  }, [abortRecognition, scheduleRestart]);

  const spawnRecognition = useCallback(() => {
    if (!sessionActiveRef.current) return;
    if (ttsSpeakingRef.current || processingLockRef.current) return;
    if (moonshineRef.current) {
      moonshineRef.current.setKeyterms(keytermsRef.current);
      moonshineRef.current.mute(false);
      return;
    }
    if (recognitionRef.current) return;
    if (typeof document !== 'undefined' && document.hidden) return;

    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      failSession('Voice recognition is not supported in this browser. You can type your answers or use quick-select buttons.');
      return;
    }

    const myGen = ++recGenRef.current;
    let instanceCommitted = false;
    pendingInterimRef.current = '';
    if (committedSegmentsRef.current.size > 200) {
      committedSegmentsRef.current.clear();
    }

    const rec = new Ctor();
    rec.lang = langRef.current;
    rec.interimResults = true;
    rec.maxAlternatives = 5;
    rec.continuous = true;

    rec.onresult = (ev) => {
      if (recGenRef.current !== myGen || instanceCommitted) return;
      if (!sessionActiveRef.current || ttsSpeakingRef.current || processingLockRef.current) return;
      consecutiveErrorsRef.current = 0;
      noSpeechStreakRef.current = 0;

      const startIdx = typeof ev.resultIndex === 'number' && ev.resultIndex >= 0 ? ev.resultIndex : 0;
      let interim = '';
      const interimAlts: string[] = [];
      let finalText = '';
      const finalAlts: string[] = [];
      let finalIdx = -1;

      for (let i = startIdx; i < ev.results.length; i++) {
        const res = ev.results[i];
        const part = res?.[0]?.transcript?.trim() ?? '';
        if (!part) continue;
        const altCount = Math.min(res.length ?? 1, 5);
        if (res.isFinal) {
          finalText = finalText ? `${finalText} ${part}` : part;
          for (let a = 0; a < altCount; a++) {
            const alt = res[a]?.transcript?.trim();
            if (alt) finalAlts.push(alt);
          }
          finalIdx = i;
        } else {
          interim = interim ? `${interim} ${part}` : part;
          for (let a = 0; a < altCount; a++) {
            const alt = res[a]?.transcript?.trim();
            if (alt) interimAlts.push(alt);
          }
        }
      }

      if (finalText && finalIdx >= 0) {
        const segKey = `${myGen}:${finalIdx}`;
        if (committedSegmentsRef.current.has(segKey)) return;
        committedSegmentsRef.current.add(segKey);
        instanceCommitted = true;
        pendingInterimRef.current = '';
        pendingInterimAltsRef.current = [];
        if (silenceTimerRef.current !== null) {
          window.clearTimeout(silenceTimerRef.current);
          silenceTimerRef.current = null;
        }
        commitTranscriptOnce(finalText, finalAlts);
        return;
      }

      if (interim) {
        pendingInterimRef.current = interim;
        pendingInterimAltsRef.current = interimAlts;
        setInterimTranscript(interim);
        // Reset configurable silence timer (~1.5–2s) so we don't wait indefinitely or split brief pauses
        if (silenceTimerRef.current !== null) {
          window.clearTimeout(silenceTimerRef.current);
        }
        silenceTimerRef.current = window.setTimeout(() => {
          silenceTimerRef.current = null;
          if (recGenRef.current !== myGen || instanceCommitted) return;
          if (!sessionActiveRef.current || ttsSpeakingRef.current || processingLockRef.current) return;
          const buffered = pendingInterimRef.current.trim();
          const bufferedAlts = pendingInterimAltsRef.current;
          if (!buffered) return;
          const segKey = `${myGen}:interim:${startIdx}`;
          if (committedSegmentsRef.current.has(segKey)) return;
          committedSegmentsRef.current.add(segKey);
          instanceCommitted = true;
          pendingInterimRef.current = '';
          pendingInterimAltsRef.current = [];
          commitTranscriptOnce(buffered, bufferedAlts);
        }, silenceMsRef.current);
      }
    };

    rec.onerror = (ev) => {
      if (recGenRef.current !== myGen) return;
      const code = ev.error;
      if (code === 'aborted') {
        return;
      }
      if (code === 'no-speech') {
        noSpeechStreakRef.current += 1;
        // On Android Chrome / some Windows headsets, holding getUserMedia open can starve SpeechRecognition of audio.
        // Release the auxiliary stream after 2 consecutive no-speech timeouts while keeping continuous mode active.
        if (noSpeechStreakRef.current >= 2 && streamRef.current) {
          releaseStream();
        }
        return;
      }
      if (code === 'not-allowed' || code === 'service-not-allowed') {
        failSession('Microphone permission was denied. Please allow microphone access in your browser settings, or type your answer.');
        return;
      }
      if (code === 'audio-capture') {
        // Retry once after releasing auxiliary getUserMedia stream in case of exclusive-mode mic lock
        if (streamRef.current) {
          releaseStream();
          consecutiveErrorsRef.current += 1;
          return;
        }
        failSession('No working microphone was detected. Check your microphone connection or type your answer.');
        return;
      }
      consecutiveErrorsRef.current += 1;
      if (code === 'network') {
        if (consecutiveErrorsRef.current >= 3) {
          failSession('Speech recognition network error. You can retry with Start Microphone or type your answer.');
        } else {
          setErrorMessage('Temporary speech recognition interruption — recovering…');
        }
        return;
      }
      if (consecutiveErrorsRef.current >= 5) {
        failSession(`Speech recognition stopped (${code}). Click Start Microphone to retry, or type your answer.`);
      }
    };

    rec.onend = () => {
      if (recGenRef.current !== myGen) return;
      recognitionRef.current = null;
      setInterimTranscript('');
      // CRITICAL: Chrome/Android frequently ends a short utterance (like "3") with only an interim result
      // and never fires isFinal=true. Commit any buffered interim text before restarting!
      if (!instanceCommitted && sessionActiveRef.current && !ttsSpeakingRef.current && !processingLockRef.current) {
        const buffered = pendingInterimRef.current.trim();
        const bufferedAlts = pendingInterimAltsRef.current;
        if (buffered) {
          const segKey = `${myGen}:onend:${buffered.toLowerCase()}`;
          if (!committedSegmentsRef.current.has(segKey)) {
            committedSegmentsRef.current.add(segKey);
            instanceCommitted = true;
            pendingInterimRef.current = '';
            pendingInterimAltsRef.current = [];
            commitTranscriptOnce(buffered, bufferedAlts);
            return;
          }
        }
      }
      if (!sessionActiveRef.current) return;
      if (ttsSpeakingRef.current || processingLockRef.current) return;
      // Browser-native SpeechRecognition naturally terminates after silence; recover automatically
      scheduleRestart(consecutiveErrorsRef.current > 0 ? 500 : 200);
    };

    recognitionRef.current = rec;
    setStatus('active');
    try {
      rec.start();
    } catch {
      recognitionRef.current = null;
      consecutiveErrorsRef.current += 1;
      if (consecutiveErrorsRef.current >= 5) {
        failSession('Could not restart speech recognition. Click Start Microphone to retry, or type your answer.');
      } else {
        scheduleRestart(350);
      }
    }
  }, [commitTranscriptOnce, failSession, releaseStream, scheduleRestart]);

  spawnRecognitionRef.current = spawnRecognition;

  const startMicrophone = useCallback(async () => {
    if (sessionActiveRef.current) return;
    const useMoonshine = shouldUseMoonshine();
    if (!useMoonshine && !getSpeechRecognitionCtor()) {
      setErrorMessage('Local voice recognition requires a modern browser with WebAssembly threads. You can type your answers or use quick-select buttons.');
      setStatus('error');
      return;
    }

    setErrorMessage('');
    statusRef.current = 'starting';
    setStatus('starting');
    consecutiveErrorsRef.current = 0;
    const attemptId = ++startAttemptIdRef.current;

    if (useMoonshine) {
      try {
        const session = await startMoonshineMicSession({
          modelKey: getSavedMoonshineModel(),
          keyterms: keytermsRef.current,
          onStatus: (_st, msg) => {
            if (!mountedRef.current || startAttemptIdRef.current !== attemptId) return;
            if (statusRef.current === 'starting' && msg) setInterimTranscript(msg);
          },
          onProgress: (prog) => {
            if (!mountedRef.current || startAttemptIdRef.current !== attemptId) return;
            if (statusRef.current === 'starting') {
              setInterimTranscript(`Downloading local speech model (${prog.percent}%)…`);
            }
          },
          onInterim: (text) => {
            if (!sessionActiveRef.current || ttsSpeakingRef.current || processingLockRef.current) return;
            setInterimTranscript(text);
          },
          onFinal: ({ id, text }) => {
            if (!sessionActiveRef.current || ttsSpeakingRef.current || processingLockRef.current) return;
            if (committedSegmentsRef.current.has(id)) return;
            committedSegmentsRef.current.add(id);
            commitTranscriptOnce(text, [text]);
          },
          onError: (err) => {
            if (!sessionActiveRef.current) return;
            failSession(err.message || 'Local Moonshine speech recognition failed. You can type your answer or retry.');
          },
        });
        if (!mountedRef.current || startAttemptIdRef.current !== attemptId) {
          session.close();
          return;
        }
        moonshineRef.current = session;
        sessionActiveRef.current = true;
        setInterimTranscript('');
        if (ttsSpeakingRef.current || processingLockRef.current) {
          session.mute(true);
        }
        setStatus('active');
      } catch (err) {
        if (!mountedRef.current || startAttemptIdRef.current !== attemptId) return;
        const msg = err instanceof Error ? err.message : 'Could not start local Moonshine voice recognition.';
        failSession(msg);
      }
      return;
    }

    // Acquire ONE persistent MediaStream with echo cancellation for the entire session
    if (
      !streamRef.current &&
      typeof navigator !== 'undefined' &&
      navigator.mediaDevices &&
      typeof navigator.mediaDevices.getUserMedia === 'function'
    ) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });
        if (!mountedRef.current || startAttemptIdRef.current !== attemptId) {
          for (const track of stream.getTracks()) track.stop();
          return;
        }
        for (const track of stream.getTracks()) {
          track.onended = () => {
            if (sessionActiveRef.current) {
              failSession('Microphone was disconnected or suspended. Click Start Microphone to reconnect, or type your answer.');
            }
          };
        }
        streamRef.current = stream;
      } catch (err) {
        const name = err instanceof Error ? err.name : '';
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') {
          setErrorMessage('Microphone permission was denied. Please allow microphone access in your browser settings, or type your answer.');
        } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
          setErrorMessage('No microphone was found on this device. Connect a microphone or type your answer.');
        } else if (name === 'NotReadableError' || name === 'TrackStartError') {
          setErrorMessage('Microphone is currently in use by another application. Close the other app or type your answer.');
        } else {
          setErrorMessage('Could not access the microphone. Check browser permissions or type your answer.');
        }
        setStatus('error');
        return;
      }
    }

    sessionActiveRef.current = true;
    setStatus('active');

    // If TTS is currently speaking a question, stay paused until it finishes; otherwise start listening now
    if (!ttsSpeakingRef.current && !processingLockRef.current) {
      spawnRecognition();
    }
  }, [failSession, spawnRecognition]);

  const stopMicrophone = useCallback((silent = false) => {
    startAttemptIdRef.current += 1;
    const curStatus = statusRef.current;
    const wasActive = sessionActiveRef.current || curStatus === 'starting' || curStatus === 'active' || curStatus === 'processing';
    sessionActiveRef.current = false;
    processingLockRef.current = false;
    consecutiveErrorsRef.current = 0;
    clearTimers();
    abortRecognition();
    releaseStream();
    setErrorMessage('');
    if (!silent && wasActive) {
      statusRef.current = 'stopped';
      setStatus('stopped');
    } else if (silent) {
      statusRef.current = 'off';
      setStatus('off');
    }
  }, [abortRecognition, clearTimers, releaseStream]);

  const cancelSpeech = useCallback(() => {
    ttsUtteranceIdRef.current += 1;
    clearTtsTimer();
    ttsSpeakingRef.current = false;
    setIsSpeakingTts(false);
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore
      }
    }
    if (sessionActiveRef.current && !processingLockRef.current) {
      scheduleRestart(150);
    }
  }, [clearTtsTimer, scheduleRestart]);

  /** Speaks an assistant prompt while pausing SpeechRecognition so the AI never hears its own voice. */
  const speak = useCallback((text: string) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    if (!voiceEnabledRef.current || typeof window === 'undefined' || !('speechSynthesis' in window) || typeof SpeechSynthesisUtterance === 'undefined') {
      if (sessionActiveRef.current && !processingLockRef.current) {
        scheduleRestart(120);
      }
      return;
    }

    const myUtterId = ++ttsUtteranceIdRef.current;
    clearTtsTimer();
    ttsSpeakingRef.current = true;
    setIsSpeakingTts(true);

    // Pause recognition while AI speaks (keep persistent MediaStream open!)
    if (restartTimerRef.current !== null) {
      window.clearTimeout(restartTimerRef.current);
      restartTimerRef.current = null;
    }
    abortRecognition();

    const finishSpeaking = () => {
      if (ttsUtteranceIdRef.current !== myUtterId) return;
      clearTtsTimer();
      window.setTimeout(() => {
        if (ttsUtteranceIdRef.current !== myUtterId) return;
        ttsSpeakingRef.current = false;
        setIsSpeakingTts(false);
        if (sessionActiveRef.current && !processingLockRef.current) {
          spawnRecognitionRef.current();
        }
      }, DEFAULT_POST_SPEECH_DELAY_MS);
    };

    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(trimmed);
      utteranceRef.current = utter; // Prevent Chrome GC from dropping onend
      utter.lang = langRef.current;
      utter.rate = 1.02;
      utter.onend = finishSpeaking;
      utter.onerror = finishSpeaking;
      // Safety fallback in case browser speechSynthesis drops onend
      ttsFallbackTimerRef.current = window.setTimeout(
        finishSpeaking,
        Math.max(4000, Math.min(20000, trimmed.length * 110)),
      );
      window.speechSynthesis.speak(utter);
    } catch {
      finishSpeaking();
    }
  }, [abortRecognition, clearTtsTimer, scheduleRestart]);

  // Pause recognition when browser tab is backgrounded; resume when foregrounded
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const onVisibility = () => {
      if (!sessionActiveRef.current) return;
      if (document.hidden) {
        clearTimers();
        abortRecognition();
      } else if (!ttsSpeakingRef.current && !processingLockRef.current) {
        scheduleRestart(250);
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [abortRecognition, clearTimers, scheduleRestart]);

  // Cleanup everything on unmount
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      startAttemptIdRef.current += 1;
      sessionActiveRef.current = false;
      ttsUtteranceIdRef.current += 1;
      clearTimers();
      clearTtsTimer();
      abortRecognition();
      releaseStream();
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        try { window.speechSynthesis.cancel(); } catch { /* ignore */ }
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const setKeyterms = useCallback((terms: string[]) => {
    keytermsRef.current = terms;
    moonshineRef.current?.setKeyterms(terms);
  }, []);

  const isSessionActive = status === 'starting' || status === 'active' || status === 'processing';

  return {
    status,
    statusLabel: MICROPHONE_STATUS_LABEL[status],
    isSessionActive,
    isSpeakingTts,
    interimTranscript,
    lastTranscript,
    errorMessage,
    speechSupported,
    startMicrophone,
    stopMicrophone,
    speak,
    cancelSpeech,
    setKeyterms,
  };
}
