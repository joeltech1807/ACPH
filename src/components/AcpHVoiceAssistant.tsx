import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  AudioLines,
  Bot,
  Check,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  Mic,
  Minimize2,
  Pause,
  Play,
  RotateCcw,
  Send,
  SlidersHorizontal,
  Undo2,
  X,
} from 'lucide-react';
import type { HealingRecord, SectionId } from '../types/healingRecord';
import { SECTIONS } from '../types/healingRecord';
import { getRecordProgress } from '../utils/recordFactory';
import {
  clearAssistantModelCache,
  getAssistantModelCache,
  loadAssistantModel,
  transcribeAssistantPcm,
  understandAssistantAnswer,
  type AssistantModelName,
  type AssistantModelProgress,
} from '../utils/assistantModels';
import {
  ASR_MODEL_PROFILES,
  CHAT_MODEL_PROFILES,
  COMBINED_PROFILES,
  detectDeviceCapability,
  estimateStorageAvailableMb,
  getSavedModelProfile,
  type ModelProfileId,
  saveModelProfile,
} from '../utils/assistantModelConfig';
import {
  detectConversationalIntent,
  getFieldPdfCapacity,
  parseStructuredAssistantResponse,
} from '../utils/conversationManager';
import { extractDeterministicAnswer } from '../utils/assistantAnswerRules';
import {
  computeWaveformBars,
  DEFAULT_POST_SPEECH_DELAY_MS,
  normalizeSpeechPcm,
  resampleFloat32,
  SILENCE_THRESHOLD_MAX_MS,
  SILENCE_THRESHOLD_MIN_MS,
  VoiceActivityDetector,
} from '../utils/voiceActivityDetection';
import {
  type AssistantState,
  STATE_LABELS,
  transitionAssistantState,
} from '../utils/assistantStateMachine';

type UpdateRecord = (updater: (record: HealingRecord) => HealingRecord) => void;
type Candidate = { path: string; key: string; label: string; value: string; group: string };
type ProposedEdit = { path: string; value: string; source: string; label: string; before: string; override?: boolean };
type Message = { role: 'assistant' | 'user'; text: string };
type MicPermissionState = 'unknown' | 'granted' | 'denied' | 'unavailable' | 'interrupted';

const PRE_ROLL_MAX_SAMPLES = 4800; // 300ms at 16 kHz

const SECTION_KEYS: Record<SectionId, keyof HealingRecord> = {
  1: 'patientSection',
  2: 'scanningSheets',
  3: 'primaryFeedback',
  4: 'continuationSheets',
  5: 'protocolRows',
  6: 'additionalComments',
};
const SKIP_KEYS = new Set(['id', 'createdAt', 'updatedAt', 'status', 'attachments', 'signatureOfPatient', 'signatureOfPatientImage', 'signatureOfHealer', 'symptomNames']);
const QUESTION_OVERRIDES: Record<string, string> = {
  patientName: "What is the patient's full name?",
  age: 'How old is the patient?',
  gender: "What is the patient's gender?",
  maritalStatus: "What is the patient's marital status?",
  medicalConditionDiagnosis: "What is the patient's main medical condition or diagnosis?",
  symptom1: 'What is the first symptom or difficulty the patient experiences?',
  symptom2: 'What other symptom would you like to record?',
  symptom3: 'Is there another symptom to include?',
  symptom4: 'Would you like to add one more symptom?',
};

function humanize(value: string) {
  return value.replace(/\[\d+\]/g, '').replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_-]/g, ' ').replace(/\s+/g, ' ').trim().replace(/^./, (ch) => ch.toUpperCase());
}
function titleFor(path: string) {
  return path.split('.').map((part) => humanize(part)).filter(Boolean).join(' · ');
}
function getAtPath(root: unknown, path: string): unknown {
  return path.replace(/\[(\d+)\]/g, '.$1').split('.').reduce<unknown>((value, key) => value && typeof value === 'object' ? (value as Record<string, unknown>)[key] : undefined, root);
}
function setAtPath(root: HealingRecord, path: string, value: string): HealingRecord {
  const parts = path.replace(/\[(\d+)\]/g, '.$1').split('.');
  const clone = structuredClone(root) as unknown as Record<string, unknown>;
  let source: Record<string, unknown> = clone;
  for (const part of parts.slice(0, -1)) {
    const child = source[part];
    const next = Array.isArray(child) ? [...child] : { ...(child as Record<string, unknown>) };
    source[part] = next;
    source = next as unknown as Record<string, unknown>;
  }
  source[parts.at(-1)!] = value;
  return clone as unknown as HealingRecord;
}
function collectCandidates(root: unknown, prefix: string, group: string, output: Candidate[], includeFilled = false) {
  if (Array.isArray(root)) {
    root.forEach((value, index) => collectCandidates(value, `${prefix}[${index}]`, group, output, includeFilled));
    return;
  }
  if (!root || typeof root !== 'object') return;
  for (const [key, value] of Object.entries(root as Record<string, unknown>)) {
    if (SKIP_KEYS.has(key) || key.startsWith('declaration') || /signature|image/i.test(key)) continue;
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof value === 'string') {
      if (value.trim() && !includeFilled) continue;
      output.push({ path, key, label: titleFor(path.replace(/^patientSection\./, '')), value, group });
    } else if (Array.isArray(value) || (value && typeof value === 'object')) {
      collectCandidates(value, path, group, output, includeFilled);
    }
  }
}
function getCandidates(record: HealingRecord, section: SectionId, includeFilled = false) {
  const output: Candidate[] = [];
  const key = SECTION_KEYS[section];
  collectCandidates(record[key], String(key), SECTIONS.find((item) => item.id === section)?.shortTitle ?? '', output, includeFilled);
  return output;
}
function validateValue(candidate: Candidate, raw: unknown, transcript: string): string | null {
  if (typeof raw !== 'string') return null;
  const value = raw.trim();
  if (!value || value.length > 1800) return null;
  const key = candidate.key.toLowerCase();
  if (key === 'gender') {
    const normalized = value.toLowerCase();
    if (normalized === 'm' || normalized === 'male') return 'M';
    if (normalized === 'f' || normalized === 'female') return 'F';
    if (normalized === 'other') return 'Other';
    return null;
  }
  if (key === 'maritalstatus') {
    const normalized = value.toLowerCase();
    if (normalized === 'single') return 'SINGLE';
    if (normalized === 'married') return 'MARRIED';
    if (normalized === 'others' || normalized === 'other') return 'OTHERS';
    return null;
  }
  if (/^(energy|activation)(before|after)$/i.test(candidate.key)) {
    if (!/\b[UONCD]\b/i.test(transcript)) return null;
    const code = value.toUpperCase();
    return ['U', 'O', 'N', 'C', 'D'].includes(code) ? code : null;
  }
  if (/^scales\[\d+\]$/.test(candidate.path.split('.').at(-1) ?? '')) {
    const number = Number(value);
    return Number.isInteger(number) && number >= 0 && number <= 10 ? String(number) : null;
  }
  if (key === 'age' || key === 'totalnoofhealings') {
    const number = Number(value);
    return Number.isInteger(number) && number >= 0 && number <= 130 ? String(number) : null;
  }
  if (key === 'zippincode') return /^\d{4,10}$/.test(value) ? value : null;
  if (key === 'ishealingstillcontinued') {
    const normalized = value.toUpperCase();
    return normalized === 'YES' || normalized === 'NO' ? normalized : null;
  }
  if (key.endsWith('date') || key.includes('date')) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(value))) return null;
    if (new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) !== value) return null;
  }
  return value;
}
function relevantCandidates(candidates: Candidate[], active: Candidate | null, answer: string) {
  const selected = new Map<string, Candidate>();
  if (active) selected.set(active.path, active);
  const clinicalContext = Boolean(active && /medicalConditionDiagnosis|symptom\d/i.test(active.path)) || /\b(pain|symptom|ache|numbness|tingling|medical condition|diagnos(?:is|ed))\b/i.test(answer);
  const feedbackContext = Boolean(active && /feedback/i.test(active.path)) || /\b(feedback|healing session|treatment|rating|improv(?:e|ed|ement))\b/i.test(answer);
  if (clinicalContext) for (const candidate of candidates) if (/medicalConditionDiagnosis|symptom\d/i.test(candidate.path)) selected.set(candidate.path, candidate);
  if (feedbackContext) for (const candidate of candidates) if (/feedback|symptomNames/i.test(candidate.path)) selected.set(candidate.path, candidate);
  const keywords: Array<[RegExp, RegExp]> = [
    [/\b(?:name|called)\b/i, /patientName/i],
    [/\b(?:age|years? old|\d{1,3})\b/i, /\.age$/i],
    [/\b(?:male|female|gender)\b/i, /\.gender$/i],
    [/\b(?:married|single|marital)\b/i, /\.maritalStatus$/i],
    [/\b(?:email|e-mail)\b/i, /\.email$/i],
    [/\b(?:phone|mobile|whatsapp|number)\b/i, /contactWhatsapp|healingNo|healingNumber/i],
    [/\b(?:city|town)\b/i, /\.city$/i],
    [/\b(?:state|province)\b/i, /\.state$/i],
    [/\b(?:pin|postal|zip)\b/i, /zipPincode/i],
  ];
  for (const [answerPattern, pathPattern] of keywords) {
    if (answerPattern.test(answer)) {
      for (const candidate of candidates) if (pathPattern.test(candidate.path)) selected.set(candidate.path, candidate);
    }
  }
  return [...selected.values()].slice(0, 14).map(({ path }) => path);
}

function buildClarificationPrompt(candidate: Candidate): string {
  const key = candidate.key.toLowerCase();
  if (key === 'gender') return 'Is the patient male or female?';
  if (key === 'maritalstatus') return 'Is the patient single, married, or others?';
  if (key === 'ishealingstillcontinued') return 'Is the healing still continued — yes or no?';
  return `Could you repeat that for ${candidate.label.toLowerCase()}?`;
}

export interface AcpHVoiceAssistantProps {
  record: HealingRecord;
  section: SectionId;
  onSectionChange: (section: SectionId) => void;
  onUpdateRecord: UpdateRecord;
  onExpandedChange?: (expanded: boolean) => void;
  /** Hides the inline collapsed launcher on md+ screens when a navbar trigger is rendered instead. */
  hideDesktopLauncher?: boolean;
  /** Increment to toggle the assistant open/closed from an external navbar button. */
  toggleSignal?: number;
}

export function AcpHVoiceAssistant({
  record,
  section,
  onSectionChange,
  onUpdateRecord,
  onExpandedChange,
  hideDesktopLauncher = false,
  toggleSignal = 0,
}: AcpHVoiceAssistantProps) {
  const [open, setOpen] = useState(false);
  const [minimized, setMinimized] = useState(false);
  const [profileId, setProfileId] = useState<ModelProfileId>(() => getSavedModelProfile());
  const [storageMb, setStorageMb] = useState<number | null>(null);
  const capability = useMemo(() => detectDeviceCapability(), []);
  const activeProfile = COMBINED_PROFILES[profileId];
  const asrProfile = ASR_MODEL_PROFILES[activeProfile.asrTier];
  const chatProfile = CHAT_MODEL_PROFILES[activeProfile.chatTier];
  const [cache, setCache] = useState({ asr: false, chat: false, asrModelId: '', chatModelId: '' });
  const [state, setState] = useState<AssistantState>('IDLE');
  const [progress, setProgress] = useState<AssistantModelProgress | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [error, setError] = useState('');
  const [micPermission, setMicPermission] = useState<MicPermissionState>('unknown');
  const [micActive, setMicActive] = useState(false);
  const [micWarning, setMicWarning] = useState('');
  const [noResponseNotice, setNoResponseNotice] = useState(false);
  const [slowProcessing, setSlowProcessing] = useState(false);
  const [updates, setUpdates] = useState<string[]>([]);
  const [proposal, setProposal] = useState<ProposedEdit[] | null>(null);
  const [lastTranscript, setLastTranscript] = useState('');
  const [undoEntries, setUndoEntries] = useState<ProposedEdit[]>([]);
  const [textInput, setTextInput] = useState('');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [silenceThresholdMs, setSilenceThresholdMs] = useState(1100);
  const [maxAnswerDurationMs, setMaxAnswerDurationMs] = useState(45000);
  const [postSpeechDelayMs, setPostSpeechDelayMs] = useState(DEFAULT_POST_SPEECH_DELAY_MS);
  const [waveformBars, setWaveformBars] = useState<number[]>(() => new Array(14).fill(0.08));

  // Persistent audio session refs (one stream & AudioContext for the entire interview)
  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const muteGainRef = useRef<GainNode | null>(null);
  const waveformRafRef = useRef<number | null>(null);
  const preRollRef = useRef<Float32Array[]>([]);
  const preRollSamplesRef = useRef(0);
  const utteranceChunksRef = useRef<Float32Array[]>([]);

  const autoListenTimerRef = useRef<number | null>(null);
  const speechWatchdogRef = useRef<number | null>(null);
  const speechPollRef = useRef<number | null>(null);
  const vadRef = useRef(new VoiceActivityDetector({ silenceThresholdMs: 1100, maxAnswerDurationMs: 45000 }));
  const isSpeakingRef = useRef(false);
  const manualTypingRef = useRef(false);
  const stateRef = useRef<AssistantState>('IDLE');
  const openRef = useRef(false);
  const micActiveRef = useRef(false);
  const silenceThresholdRef = useRef(silenceThresholdMs);
  const maxAnswerDurationRef = useRef(maxAnswerDurationMs);
  const postSpeechDelayRef = useRef(postSpeechDelayMs);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const conversationRef = useRef<Message[]>([]);
  const currentQuestionRef = useRef<Candidate | null>(null);
  const interruptedQuestionRef = useRef<Candidate | null>(null);
  const skippedPathsRef = useRef(new Set<string>());
  const correctionPathRef = useRef<string | null>(null);
  const fieldAttemptsRef = useRef(new Map<string, number>());
  const pendingClarificationRef = useRef<{ candidate: Candidate; suggestedValue?: string } | null>(null);
  const modelReadyRef = useRef({ asr: false, chat: false });
  const chatLoadPromiseRef = useRef<Promise<void> | null>(null);
  const [chatWarming, setChatWarming] = useState(false);
  const answerOperationRef = useRef(0);
  const slowTimerRef = useRef<number | null>(null);
  const activeTimingRef = useRef<Record<string, number | string> | null>(null);
  const latestRecordRef = useRef(record);
  const latestSectionRef = useRef(section);

  latestRecordRef.current = record;
  latestSectionRef.current = section;
  openRef.current = open;
  silenceThresholdRef.current = silenceThresholdMs;
  maxAnswerDurationRef.current = maxAnswerDurationMs;
  postSpeechDelayRef.current = postSpeechDelayMs;
  vadRef.current.updateConfig({ silenceThresholdMs, maxAnswerDurationMs });

  const recordProgress = useMemo(() => getRecordProgress(record), [record]);

  const setMachineState = useCallback((next: AssistantState) => {
    const resolved = transitionAssistantState(stateRef.current, next);
    stateRef.current = resolved;
    setState(resolved);
    return resolved;
  }, []);

  useEffect(() => {
    if (open) {
      void getAssistantModelCache({ profileId }).then(setCache);
      void estimateStorageAvailableMb().then(setStorageMb);
    }
    onExpandedChange?.(open && !minimized);
  }, [open, minimized, profileId, onExpandedChange]);

  const lastToggleSignalRef = useRef(toggleSignal);
  useEffect(() => {
    if (toggleSignal !== lastToggleSignalRef.current) {
      lastToggleSignalRef.current = toggleSignal;
      if (!open || minimized) {
        setOpen(true);
        setMinimized(false);
      } else {
        setOpen(false);
      }
    }
  }, [toggleSignal, open, minimized]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, open]);

  const clearSpeechTimers = useCallback(() => {
    if (speechWatchdogRef.current !== null) {
      window.clearTimeout(speechWatchdogRef.current);
      speechWatchdogRef.current = null;
    }
    if (speechPollRef.current !== null) {
      window.clearInterval(speechPollRef.current);
      speechPollRef.current = null;
    }
  }, []);

  const clearAutoListenTimer = useCallback(() => {
    if (autoListenTimerRef.current !== null) {
      window.clearTimeout(autoListenTimerRef.current);
      autoListenTimerRef.current = null;
    }
  }, []);

  const clearUtteranceBuffers = useCallback(() => {
    preRollRef.current = [];
    preRollSamplesRef.current = 0;
    utteranceChunksRef.current = [];
  }, []);

  const teardownPersistentMic = useCallback(() => {
    clearAutoListenTimer();
    if (waveformRafRef.current !== null) {
      window.cancelAnimationFrame(waveformRafRef.current);
      waveformRafRef.current = null;
    }
    if (processorRef.current) {
      processorRef.current.onaudioprocess = null;
      try { processorRef.current.disconnect(); } catch { /* ignore */ }
      processorRef.current = null;
    }
    if (muteGainRef.current) {
      try { muteGainRef.current.disconnect(); } catch { /* ignore */ }
      muteGainRef.current = null;
    }
    analyserRef.current = null;
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => {
        track.onended = null;
        track.stop();
      });
      streamRef.current = null;
    }
    clearUtteranceBuffers();
    micActiveRef.current = false;
    setMicActive(false);
    setWaveformBars(new Array(14).fill(0.08));
  }, [clearAutoListenTimer, clearUtteranceBuffers]);

  useEffect(() => () => {
    clearSpeechTimers();
    teardownPersistentMic();
    if ('speechSynthesis' in window) speechSynthesis.cancel();
    if (slowTimerRef.current !== null) window.clearTimeout(slowTimerRef.current);
  }, [clearSpeechTimers, teardownPersistentMic]);

  const appendMessage = useCallback((message: Message) => {
    conversationRef.current = [...conversationRef.current, message].slice(-20);
    setMessages(conversationRef.current);
  }, []);

  const processAnswerRef = useRef<(transcript: string, retry?: boolean) => Promise<void>>(async () => {});

  const finalizeSpeechSegment = useCallback(async () => {
    if (stateRef.current !== 'SPEECH_DETECTED' && stateRef.current !== 'WAITING_FOR_CLARIFICATION') return;
    setMachineState('END_OF_SPEECH');

    const chunks = utteranceChunksRef.current;
    clearUtteranceBuffers();

    const totalLen = chunks.reduce((acc, c) => acc + c.length, 0);
    if (totalLen < 1600) {
      setNoResponseNotice(true);
      setMachineState('LISTENING');
      vadRef.current.reset(Date.now());
      return;
    }

    const merged = new Float32Array(totalLen);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.length;
    }
    const normalized = normalizeSpeechPcm(merged);

    setMachineState('TRANSCRIBING');
    try {
      const transcript = await transcribeAssistantPcm(normalized, updateProgress);
      const currentAfter = stateRef.current as AssistantState;
      if (currentAfter === 'IDLE' || currentAfter === 'PAUSED') return;
      if (!transcript.trim()) {
        setNoResponseNotice(true);
        setMachineState('LISTENING');
        vadRef.current.reset(Date.now());
        return;
      }
      await processAnswerRef.current(transcript);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Local speech recognition failed.');
      setMachineState('LISTENING');
      vadRef.current.reset(Date.now());
    }
  }, [clearUtteranceBuffers, setMachineState]);

  const initPersistentMicSession = useCallback(async (): Promise<MicPermissionState> => {
    if (streamRef.current && streamRef.current.getTracks().some((t) => t.readyState === 'live')) {
      if (audioCtxRef.current?.state === 'suspended') {
        await audioCtxRef.current.resume().catch(() => {});
      }
      micActiveRef.current = true;
      setMicActive(true);
      setMicPermission('granted');
      setMicWarning('');
      return 'granted';
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      setMicPermission('unavailable');
      setMicWarning('Microphone capture is not supported in this browser. Type your answers below.');
      return 'unavailable';
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });

      streamRef.current = stream;
      const track = stream.getAudioTracks()[0];
      if (track) {
        track.onended = () => {
          micActiveRef.current = false;
          setMicActive(false);
          setMicPermission('interrupted');
          setMicWarning('Microphone access was interrupted by the browser. Your answers are preserved. Click Recover Microphone or type below.');
        };
      }

      const AudioCtx = window.AudioContext ?? (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        const ctx = new AudioCtx();
        audioCtxRef.current = ctx;
        if (ctx.state === 'suspended') {
          await ctx.resume().catch(() => {});
        }
        ctx.onstatechange = () => {
          if (ctx.state === 'suspended' && openRef.current && stateRef.current !== 'IDLE') {
            void ctx.resume().catch(() => {
              setMicWarning('Audio session was paused by the browser. Click Recover Microphone to continue.');
            });
          }
        };

        const source = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 128;
        analyser.smoothingTimeConstant = 0.65;
        analyserRef.current = analyser;

        const processor = ctx.createScriptProcessor(2048, 1, 1);
        processorRef.current = processor;

        const silentGain = ctx.createGain();
        silentGain.gain.value = 0;
        muteGainRef.current = silentGain;

        source.connect(analyser);
        analyser.connect(processor);
        processor.connect(silentGain);
        silentGain.connect(ctx.destination);

        const frameDurationMs = (2048 / ctx.sampleRate) * 1000;
        processor.onaudioprocess = (event) => {
          const st = stateRef.current;
          // Gate audio completely during AI_SPEAKING, TRANSCRIBING, UNDERSTANDING, UPDATING_FORM, PAUSED, etc.
          if (
            isSpeakingRef.current ||
            manualTypingRef.current ||
            (st !== 'LISTENING' && st !== 'SPEECH_DETECTED' && st !== 'WAITING_FOR_CLARIFICATION')
          ) {
            return;
          }

          const input = event.inputBuffer.getChannelData(0);
          const frame16k = resampleFloat32(input, ctx.sampleRate, 16000);
          const snap = vadRef.current.processFrame(frame16k, Date.now(), frameDurationMs);

          if (st === 'LISTENING' || st === 'WAITING_FOR_CLARIFICATION') {
            if (snap.event === 'speech-start') {
              setNoResponseNotice(false);
              setMachineState('SPEECH_DETECTED');
              utteranceChunksRef.current = [...preRollRef.current, new Float32Array(frame16k)];
              preRollRef.current = [];
              preRollSamplesRef.current = 0;
            } else {
              // Maintain rolling 300ms pre-roll buffer
              preRollRef.current.push(new Float32Array(frame16k));
              preRollSamplesRef.current += frame16k.length;
              while (preRollSamplesRef.current > PRE_ROLL_MAX_SAMPLES && preRollRef.current.length > 1) {
                const removed = preRollRef.current.shift()!;
                preRollSamplesRef.current -= removed.length;
              }
              if (snap.event === 'no-response-timeout') {
                setNoResponseNotice(true);
              }
            }
          } else if (st === 'SPEECH_DETECTED') {
            utteranceChunksRef.current.push(new Float32Array(frame16k));
            if (snap.event === 'finalize-speech') {
              void finalizeSpeechSegment();
            }
          }
        };

        const freqData = new Uint8Array(analyser.frequencyBinCount);
        let lastWaveUpdate = 0;
        const drawWaveform = (timestamp: number) => {
          const node = analyserRef.current;
          if (!node || !micActiveRef.current) return;
          if (timestamp - lastWaveUpdate >= 50) {
            lastWaveUpdate = timestamp;
            const st = stateRef.current;
            if (st === 'LISTENING' || st === 'SPEECH_DETECTED' || st === 'WAITING_FOR_CLARIFICATION') {
              node.getByteFrequencyData(freqData);
              setWaveformBars(computeWaveformBars(freqData, 14));
            }
          }
          waveformRafRef.current = window.requestAnimationFrame(drawWaveform);
        };
        waveformRafRef.current = window.requestAnimationFrame(drawWaveform);
      }

      micActiveRef.current = true;
      setMicActive(true);
      setMicPermission('granted');
      setMicWarning('');
      return 'granted';
    } catch {
      micActiveRef.current = false;
      setMicActive(false);
      setMicPermission('denied');
      setMicWarning('Microphone permission was denied or unavailable. Type your answer below or click Recover Microphone.');
      return 'denied';
    }
  }, [finalizeSpeechSegment, setMachineState]);

  const enterListeningState = useCallback((nextState: 'LISTENING' | 'WAITING_FOR_CLARIFICATION' = 'LISTENING') => {
    clearAutoListenTimer();
    if (
      !openRef.current ||
      isSpeakingRef.current ||
      manualTypingRef.current ||
      stateRef.current === 'PAUSED' ||
      stateRef.current === 'COMPLETED' ||
      stateRef.current === 'IDLE'
    ) {
      return;
    }

    autoListenTimerRef.current = window.setTimeout(() => {
      autoListenTimerRef.current = null;
      const synthesisActive = 'speechSynthesis' in window && speechSynthesis.speaking;
      if (
        !openRef.current ||
        isSpeakingRef.current ||
        synthesisActive ||
        manualTypingRef.current ||
        stateRef.current === 'PAUSED' ||
        stateRef.current === 'COMPLETED' ||
        stateRef.current === 'IDLE'
      ) {
        return;
      }
      clearUtteranceBuffers();
      vadRef.current.updateConfig({
        silenceThresholdMs: silenceThresholdRef.current,
        maxAnswerDurationMs: maxAnswerDurationRef.current,
      });
      vadRef.current.reset(Date.now());
      setMachineState(nextState);
    }, postSpeechDelayRef.current);
  }, [clearAutoListenTimer, clearUtteranceBuffers, setMachineState]);

  const speak = useCallback((text: string, options: { onComplete?: () => void } = {}) => {
    clearAutoListenTimer();
    clearSpeechTimers();
    clearUtteranceBuffers();

    if (!('speechSynthesis' in window) || typeof SpeechSynthesisUtterance === 'undefined') {
      isSpeakingRef.current = false;
      options.onComplete?.();
      return;
    }

    isSpeakingRef.current = true;
    setMachineState('AI_SPEAKING');
    speechSynthesis.cancel();

    let completed = false;
    const finishSpeaking = () => {
      if (completed) return;
      completed = true;
      clearSpeechTimers();
      isSpeakingRef.current = false;
      options.onComplete?.();
    };

    const utterance = new SpeechSynthesisUtterance(text);
    utterance.rate = 0.96;
    utterance.pitch = 1.02;
    utterance.onend = finishSpeaking;
    utterance.onerror = finishSpeaking;

    const maxSpeechMs = Math.max(5000, text.length * 105);
    speechWatchdogRef.current = window.setTimeout(finishSpeaking, maxSpeechMs);

    const startedAt = Date.now();
    speechPollRef.current = window.setInterval(() => {
      if (Date.now() - startedAt > 600 && !speechSynthesis.speaking && !speechSynthesis.pending) {
        finishSpeaking();
      }
    }, 250);

    try {
      speechSynthesis.speak(utterance);
    } catch {
      finishSpeaking();
    }
  }, [clearAutoListenTimer, clearSpeechTimers, clearUtteranceBuffers, setMachineState]);

  const announce = useCallback((text: string, options: { expectAnswer?: boolean; clarification?: boolean } = {}) => {
    appendMessage({ role: 'assistant', text });
    const expectAnswer = options.expectAnswer !== false;
    const nextListenState = options.clarification ? 'WAITING_FOR_CLARIFICATION' : 'LISTENING';
    speak(text, {
      onComplete: () => {
        if (expectAnswer) {
          enterListeningState(nextListenState);
        }
      },
    });
  }, [appendMessage, enterListeningState, speak]);

  const findNext = useCallback((from: HealingRecord, fromSection: SectionId) => {
    for (let sectionId = fromSection; sectionId <= 6; sectionId = (sectionId + 1) as SectionId) {
      const candidate = getCandidates(from, sectionId).find((field) => !skippedPathsRef.current.has(field.path));
      if (candidate) return { candidate, section: sectionId as SectionId };
    }
    return null;
  }, []);

  const askNext = useCallback((from: HealingRecord, fromSection: SectionId, greeting = false) => {
    if (interruptedQuestionRef.current) {
      const resumed = interruptedQuestionRef.current;
      interruptedQuestionRef.current = null;
      currentQuestionRef.current = resumed;
      pendingClarificationRef.current = null;
      const q = QUESTION_OVERRIDES[resumed.key] ?? `What would you like to enter for ${resumed.label.toLowerCase()}?`;
      announce(`Returning to our previous question: ${q}`, { expectAnswer: true });
      return;
    }
    const next = findNext(from, fromSection);
    if (!next) {
      currentQuestionRef.current = null;
      pendingClarificationRef.current = null;
      setMachineState('COMPLETED');
      announce('The interviewable text fields are complete. Please review the form before saving or exporting it.', { expectAnswer: false });
      return;
    }
    if (next.section !== fromSection) {
      onSectionChange(next.section);
      appendMessage({
        role: 'assistant',
        text: `${SECTIONS.find((item) => item.id === fromSection)?.shortTitle} is complete. Let's continue with ${SECTIONS.find((item) => item.id === next.section)?.shortTitle}.`,
      });
    }
    currentQuestionRef.current = next.candidate;
    pendingClarificationRef.current = null;
    const questionText = QUESTION_OVERRIDES[next.candidate.key] ?? `What would you like to enter for ${next.candidate.label.toLowerCase()}?`;
    const promptText = greeting
      ? `Hello! I'm your ACPH assistant. Let's complete the healing record together. ${questionText}`
      : questionText;
    announce(promptText, { expectAnswer: true });
  }, [announce, appendMessage, findNext, onSectionChange, setMachineState]);

  const updateProgress = (progressInfo: AssistantModelProgress) => {
    setProgress(progressInfo);
    if (progressInfo.metrics && activeTimingRef.current) Object.assign(activeTimingRef.current, progressInfo.metrics);
  };

  const applyUpdates = (edits: ProposedEdit[]) => {
    if (!edits.length) return latestRecordRef.current;
    setMachineState('UPDATING_FORM');
    const applied = edits.map((edit) => ({ ...edit, before: String(getAtPath(latestRecordRef.current, edit.path) ?? '') }));
    let predicted = latestRecordRef.current;
    for (const edit of applied) if (getAtPath(predicted, edit.path) === '' || edit.override) predicted = setAtPath(predicted, edit.path, edit.value);
    onUpdateRecord((previous) => {
      let next = previous;
      for (const edit of applied) if (getAtPath(next, edit.path) === '' || edit.override) next = setAtPath(next, edit.path, edit.value);
      return next;
    });
    const actuallyNew = applied.filter((edit) => edit.before === '' || edit.override);
    if (!actuallyNew.length) {
      announce('That field has changed since I heard the answer, so I left it untouched.');
      return predicted;
    }
    setUndoEntries((old) => [...old, ...actuallyNew].slice(-12));
    setUpdates(actuallyNew.map((edit) => `${edit.label} updated`));
    window.setTimeout(() => setUpdates([]), 4200);
    for (const edit of actuallyNew) appendMessage({ role: 'assistant', text: `${edit.label} updated.` });
    latestRecordRef.current = predicted;
    return predicted;
  };

  const undoLast = () => {
    const edit = undoEntries.at(-1);
    if (!edit) return;
    onUpdateRecord((previous) => getAtPath(previous, edit.path) === edit.value ? setAtPath(previous, edit.path, edit.before) : previous);
    setUndoEntries((old) => old.slice(0, -1));
    appendMessage({ role: 'assistant', text: `Undid the assistant's update to ${edit.label}.` });
  };

  const handleFailedRecognition = (active: Candidate) => {
    const attempts = (fieldAttemptsRef.current.get(active.path) ?? 0) + 1;
    fieldAttemptsRef.current.set(active.path, attempts);
    if (attempts >= 2) {
      pendingClarificationRef.current = null;
      announce(
        `I'm having trouble catching ${active.label.toLowerCase()} clearly. Please select or type it directly, or say "skip" to move on.`,
        { expectAnswer: true, clarification: true },
      );
      return;
    }
    pendingClarificationRef.current = { candidate: active };
    announce(buildClarificationPrompt(active), { expectAnswer: true, clarification: true });
  };

  const processAnswer = async (transcript: string, retry = false) => {
    const clean = transcript.trim();
    if (!clean) {
      setNoResponseNotice(true);
      enterListeningState('LISTENING');
      return;
    }
    const operationId = ++answerOperationRef.current;
    const answerStarted = performance.now();
    const answerReceivedAt = new Date().toISOString();
    activeTimingRef.current = { answerReceivedAt };
    if (!retry) {
      setLastTranscript(clean);
      appendMessage({ role: 'user', text: clean });
    }
    setSlowProcessing(false);
    setNoResponseNotice(false);
    setMachineState('UNDERSTANDING');
    setError('');

    const userCommand = clean.toLowerCase();
    if (/\b(repeat|say that again)\b/.test(userCommand)) {
      const recent = [...conversationRef.current].reverse().find((message) => message.role === 'assistant');
      if (recent) {
        announce(recent.text);
        return;
      }
    }
    if (/\b(pause interview|pause)\b/.test(userCommand)) {
      if ('speechSynthesis' in window) speechSynthesis.cancel();
      isSpeakingRef.current = false;
      setMachineState('PAUSED');
      appendMessage({ role: 'assistant', text: 'Interview paused. Resume when you are ready.' });
      return;
    }
    if (/\b(skip|next question)\b/.test(userCommand)) {
      if (currentQuestionRef.current) skippedPathsRef.current.add(currentQuestionRef.current.path);
      askNext(latestRecordRef.current, latestSectionRef.current);
      return;
    }
    if (/\b(go back|correct|change|update|fix)\b/.test(userCommand) && !correctionPathRef.current) {
      const completed = getCandidates(latestRecordRef.current, latestSectionRef.current, true).filter((item) => item.value.trim());
      const match = completed.find((item) => userCommand.includes(item.key.toLowerCase()) || userCommand.includes(item.label.toLowerCase()));
      const fallback = /\b(go back)\b/.test(userCommand) ? undoEntries.at(-1) : undefined;
      const chosenPath = match?.path ?? fallback?.path;
      if (chosenPath) {
        correctionPathRef.current = chosenPath;
        const targetField = completed.find((item) => item.path === chosenPath);
        const label = targetField?.label ?? fallback?.label ?? 'that answer';
        currentQuestionRef.current = targetField ?? null;
        announce(`What should I change ${label.toLowerCase()} to?`);
        return;
      }
      announce('Which field would you like to correct?');
      return;
    }
    if (/\b(what have we completed|show me what|summary so far)\b/.test(userCommand)) {
      const summary = getCandidates(latestRecordRef.current, latestSectionRef.current).filter((item) => item.value.trim()).slice(0, 8).map((item) => `${item.label}: ${item.value}`).join('. ');
      announce(summary || 'There are no completed answers in this section yet.');
      return;
    }

    // Hybrid conversational intent pre-check (section switching, topic changes, inline corrections, additional symptoms)
    const allSectionCandidates = getCandidates(latestRecordRef.current, latestSectionRef.current, true);
    const localIntent = detectConversationalIntent(clean, allSectionCandidates);
    if (localIntent.type === 'switch_section') {
      onSectionChange(localIntent.sectionId);
      appendMessage({ role: 'assistant', text: localIntent.reply });
      askNext(latestRecordRef.current, localIntent.sectionId);
      return;
    }
    if (localIntent.type === 'request_field_change') {
      if (currentQuestionRef.current && currentQuestionRef.current.path !== localIntent.target.path) {
        interruptedQuestionRef.current = currentQuestionRef.current;
      }
      correctionPathRef.current = localIntent.target.path;
      currentQuestionRef.current = localIntent.target;
      announce(`Of course. What should I change ${localIntent.target.label.toLowerCase()} to?`);
      return;
    }
    if (localIntent.type === 'inline_correction') {
      const current = String(getAtPath(latestRecordRef.current, localIntent.target.path) ?? '');
      const predicted = applyUpdates([
        { path: localIntent.target.path, value: localIntent.value, source: clean, label: localIntent.target.label, before: current, override: true },
      ]);
      appendMessage({ role: 'assistant', text: localIntent.reply });
      askNext(predicted, latestSectionRef.current);
      return;
    }
    if (localIntent.type === 'add_symptom') {
      const predicted = applyUpdates([
        { path: localIntent.target.path, value: localIntent.value, source: clean, label: localIntent.target.label, before: '', override: false },
      ]);
      appendMessage({ role: 'assistant', text: localIntent.reply });
      askNext(predicted, latestSectionRef.current);
      return;
    }

    // Handle confirmation of a suggested clarification value ("Did you say male?" -> "Yes.")
    const pendingClar = pendingClarificationRef.current;
    if (pendingClar?.suggestedValue && /^(?:yes|yeah|yep|correct|that'?s right)\b/i.test(clean)) {
      const active = pendingClar.candidate;
      pendingClarificationRef.current = null;
      fieldAttemptsRef.current.delete(active.path);
      const current = String(getAtPath(latestRecordRef.current, active.path) ?? '');
      const predicted = applyUpdates([{ path: active.path, value: pendingClar.suggestedValue, source: clean, label: active.label, before: current, override: correctionPathRef.current === active.path }]);
      if (correctionPathRef.current === active.path) correctionPathRef.current = null;
      askNext(predicted, latestSectionRef.current);
      return;
    }

    const active = currentQuestionRef.current;
    const ruleStarted = performance.now();
    const ruleResult = extractDeterministicAnswer(active, clean);
    const ruleMs = performance.now() - ruleStarted;
    if (ruleResult.handled && active) {
      const value = validateValue(active, ruleResult.value, clean);
      if (!value) {
        // Only treat short direct answers as a failed recognition on the active field;
        // longer conversational sentences go to Gemini for intent/multi-field understanding.
        if (clean.split(/\s+/).length <= 3) {
          if (import.meta.env.DEV) console.debug('[ACPH assistant timing]', { answerReceivedAt, ruleExtractionMs: ruleMs, geminiInferenceMs: 'skipped; invalid short answer', totalResponseMs: performance.now() - answerStarted });
          handleFailedRecognition(active);
          activeTimingRef.current = null;
          return;
        }
      } else {
        fieldAttemptsRef.current.delete(active.path);
        pendingClarificationRef.current = null;
        const updateStarted = performance.now();
        const current = String(getAtPath(latestRecordRef.current, active.path) ?? '');
        const override = correctionPathRef.current === active.path;
        const predicted = applyUpdates([{ path: active.path, value, source: clean, label: active.label, before: current, override }]);
        const fieldUpdateMs = performance.now() - updateStarted;
        if (override) correctionPathRef.current = null;
        const nextStarted = performance.now();
        askNext(predicted, latestSectionRef.current);
        const nextQuestionMs = performance.now() - nextStarted;
        if (import.meta.env.DEV) console.debug('[ACPH assistant timing]', { answerReceivedAt, ruleExtractionMs: ruleMs, geminiInferenceMs: 'skipped; deterministic field answer', fieldUpdateMs, nextQuestionMs, totalResponseMs: performance.now() - answerStarted });
        activeTimingRef.current = null;
        return;
      }
    }

    const candidates = getCandidates(latestRecordRef.current, latestSectionRef.current, Boolean(correctionPathRef.current));
    const allowedPaths = relevantCandidates(candidates, active, clean);
    const capacityHint = active ? getFieldPdfCapacity(active.path) : 240;
    const prompt = [
      `Extract explicit ACPH facts only (no inventing; keep negations/durations; <=${capacityHint} chars). Return JSON only:`,
      '{"intent":"update_fields","assistant_message":"Short reply.","field_updates":[{"field_id":"patientSection.symptom1","value":"Back pain","requires_confirmation":false,"confidence":0.95}],"next_action":"ask_next_question","needs_clarification":false}',
      `Field: ${active?.path ?? 'none'}. Allowed: ${JSON.stringify(allowedPaths)}.`,
      `Answer: ${clean.slice(0, 2000)}`,
    ].join('\n');
    const isFreeTextDirectField = Boolean(
      active &&
      /medicalConditionDiagnosis|symptom\d|healingDetails|feedback|additionalComments|chakrasOrgansReason|cleansingColorsProperties|energisingColorsProperties/i.test(active.path) &&
      !/\b(?:actually|instead|change|correct|update|go to|skip to|switch to|wait)\b/i.test(clean) &&
      !/\b(?:my|the|his|her)?\s*(?:name|age|gender|marital|email|phone|whatsapp|occupation|address|city|state|pincode)\s+is\b/i.test(clean) &&
      !/[?]/.test(clean)
    );

    const applyDirectFreeTextFallback = () => {
      if (!active) return false;
      const directVal = validateValue(active, clean.slice(0, capacityHint).trim(), clean);
      if (!directVal) return false;
      fieldAttemptsRef.current.delete(active.path);
      pendingClarificationRef.current = null;
      const current = String(getAtPath(latestRecordRef.current, active.path) ?? '');
      const override = correctionPathRef.current === active.path;
      const predicted = applyUpdates([{ path: active.path, value: directVal, source: clean, label: active.label, before: current, override }]);
      if (override) correctionPathRef.current = null;
      askNext(predicted, latestSectionRef.current);
      activeTimingRef.current = null;
      return true;
    };

    // If the local LLM is still warming up in the background on a direct free-text answer,
    // record the user's exact spoken words immediately (< 1 ms) so the interview stays at 1–2s per turn.
    if (isFreeTextDirectField && !modelReadyRef.current.chat && applyDirectFreeTextFallback()) {
      return;
    }

    let slowTimer: number | null = null;
    try {
      if (!modelReadyRef.current.chat) {
        if (!chatLoadPromiseRef.current) {
          setChatWarming(true);
          chatLoadPromiseRef.current = loadAssistantModel('chat', updateProgress, { profileId })
            .then(() => {
              modelReadyRef.current.chat = true;
              setCache((value) => ({ ...value, chat: true }));
            })
            .finally(() => {
              chatLoadPromiseRef.current = null;
              setChatWarming(false);
            });
        }
        await chatLoadPromiseRef.current;
      }
      slowTimer = window.setTimeout(() => {
        if (answerOperationRef.current === operationId) setSlowProcessing(true);
      }, 8000);
      slowTimerRef.current = slowTimer;
      const inferenceStarted = performance.now();
      const raw = isFreeTextDirectField
        ? await Promise.race([
            understandAssistantAnswer(prompt, updateProgress),
            new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 2000)),
          ])
        : await understandAssistantAnswer(prompt, updateProgress);
      if (answerOperationRef.current !== operationId) return;
      if (raw === null && applyDirectFreeTextFallback()) {
        return;
      }
      if (raw === null) throw new Error('Local AI took too long to respond.');
      const localLlmMs = performance.now() - inferenceStarted;
      const response = parseStructuredAssistantResponse(raw);
      const validated: ProposedEdit[] = [];
      for (const update of response.field_updates) {
        const candidate = candidates.find((option) => option.path === update.field_id);
        const confidence = typeof update.confidence === 'number' ? update.confidence : 0.9;
        if (!candidate || confidence < 0.8 || (correctionPathRef.current && candidate.path !== correctionPathRef.current)) continue;
        const value = validateValue(candidate, update.value, clean);
        if (!value) continue;
        const current = String(getAtPath(latestRecordRef.current, candidate.path) ?? '');
        const override = correctionPathRef.current === candidate.path;
        if (current.trim() && !override) continue;
        validated.push({ path: candidate.path, value, source: clean, label: candidate.label, before: current, override });
      }
      const longSummary = validated.some((edit) => /medicalCondition|symptom|feedback/i.test(edit.path) && edit.source.length > edit.value.length + 45);
      const updateStarted = performance.now();
      const predicted = longSummary ? latestRecordRef.current : applyUpdates(validated);
      const fieldUpdateMs = performance.now() - updateStarted;
      if (validated.some((edit) => edit.override)) correctionPathRef.current = null;
      if (validated.length > 0 && active) {
        fieldAttemptsRef.current.delete(active.path);
        pendingClarificationRef.current = null;
      }
      const reply = response.assistant_message;
      const nextStarted = performance.now();
      const next = correctionPathRef.current ? undefined : findNext(predicted, latestSectionRef.current);
      if (longSummary) {
        setProposal(validated);
        announce('I have a concise suggestion for the clinical details. Please review it before I add it to the record.', { expectAnswer: false });
      } else if (interruptedQuestionRef.current && validated.length > 0) {
        askNext(predicted, latestSectionRef.current);
      } else if (next && next.candidate.path !== active?.path) {
        currentQuestionRef.current = next.candidate;
        if (next.section !== latestSectionRef.current) onSectionChange(next.section);
        const nextQuestion = QUESTION_OVERRIDES[next.candidate.key] ?? `What would you like to enter for ${next.candidate.label.toLowerCase()}?`;
        const sectionNotice = next.section !== latestSectionRef.current ? `Let's continue with ${SECTIONS.find((item) => item.id === next.section)?.shortTitle}.` : '';
        const alreadyAsksQuestion = /\?\s*$/.test(reply);
        announce(
          alreadyAsksQuestion
            ? [reply, sectionNotice].filter(Boolean).join(' ')
            : [reply, sectionNotice, nextQuestion].filter(Boolean).join(' '),
        );
      } else if (!next) {
        currentQuestionRef.current = null;
        setMachineState('COMPLETED');
        announce('The interviewable text fields are complete. Please review the form before saving or exporting it.', { expectAnswer: false });
      } else if (reply) {
        announce(reply);
      } else if (!validated.length && response.needs_clarification !== true) {
        if (active) handleFailedRecognition(active);
        else announce('I could not identify a safe field update. Could you say that another way?');
      }
      if (import.meta.env.DEV) console.debug('[ACPH assistant timing]', { answerReceivedAt, ruleExtractionMs: ruleMs, localLlmMs, fieldUpdateMs, nextQuestionMs: performance.now() - nextStarted, totalResponseMs: performance.now() - answerStarted });
    } catch (cause) {
      if (answerOperationRef.current !== operationId) return;
      setError(cause instanceof Error ? cause.message : 'The local assistant could not understand that answer.');
      if (active) handleFailedRecognition(active);
      else announce('I could not safely interpret that. Please try once more or type your answer.');
    } finally {
      if (slowTimer !== null) window.clearTimeout(slowTimer);
      if (slowTimerRef.current === slowTimer) slowTimerRef.current = null;
      if (answerOperationRef.current === operationId) {
        setSlowProcessing(false);
        activeTimingRef.current = null;
      }
    }
  };

  processAnswerRef.current = processAnswer;

  const startInterview = async () => {
    setError('');
    setNoResponseNotice(false);
    setMachineState('INITIALISING');
    // Request persistent microphone permission once during the explicit Start Interview click.
    await initPersistentMicSession();
    try {
      await navigator.storage?.persist?.().catch(() => false);
      if (!modelReadyRef.current.asr) {
        await loadAssistantModel('asr', updateProgress, { profileId });
        modelReadyRef.current.asr = true;
      }
      setCache((value) => ({ ...value, asr: true }));
      conversationRef.current = [];
      setMessages([]);
      skippedPathsRef.current.clear();
      fieldAttemptsRef.current.clear();
      pendingClarificationRef.current = null;
      interruptedQuestionRef.current = null;
      manualTypingRef.current = false;
      // Start the interview immediately once speech recognition is ready;
      // warm up the larger conversational LLM in the background while simple fields are answered.
      askNext(latestRecordRef.current, latestSectionRef.current, true);
      if (!modelReadyRef.current.chat && !chatLoadPromiseRef.current) {
        setChatWarming(true);
        chatLoadPromiseRef.current = loadAssistantModel('chat', updateProgress, { profileId })
          .then(() => {
            modelReadyRef.current.chat = true;
            setCache((value) => ({ ...value, chat: true }));
          })
          .catch(() => {
            /* will retry on demand if a complex answer needs the LLM */
          })
          .finally(() => {
            chatLoadPromiseRef.current = null;
            setChatWarming(false);
          });
      }
    } catch (cause) {
      teardownPersistentMic();
      setMachineState('IDLE');
      setError(cause instanceof Error ? cause.message : 'The local browser AI models could not be loaded.');
    }
  };

  const recoverMicrophone = async () => {
    teardownPersistentMic();
    const status = await initPersistentMicSession();
    if (status === 'granted' && stateRef.current !== 'PAUSED' && stateRef.current !== 'COMPLETED' && stateRef.current !== 'IDLE') {
      enterListeningState('LISTENING');
    }
  };

  const submitText = async (event: React.FormEvent) => {
    event.preventDefault();
    const text = textInput.trim();
    if (!text) return;
    manualTypingRef.current = false;
    clearUtteranceBuffers();
    setTextInput('');
    await processAnswer(text);
  };

  const repeatQuestion = () => {
    const last = [...conversationRef.current].reverse().find((item) => item.role === 'assistant');
    if (last) {
      setNoResponseNotice(false);
      speak(last.text, {
        onComplete: () => {
          if (stateRef.current !== 'PAUSED' && stateRef.current !== 'COMPLETED') {
            enterListeningState('LISTENING');
          }
        },
      });
    }
  };

  const togglePause = () => {
    if (state === 'PAUSED') {
      setNoResponseNotice(false);
      const last = [...conversationRef.current].reverse().find((item) => item.role === 'assistant');
      if (last) {
        speak(last.text, { onComplete: () => enterListeningState('LISTENING') });
      } else {
        enterListeningState('LISTENING');
      }
    } else {
      clearSpeechTimers();
      clearAutoListenTimer();
      clearUtteranceBuffers();
      if ('speechSynthesis' in window) speechSynthesis.cancel();
      isSpeakingRef.current = false;
      setMachineState('PAUSED');
    }
  };

  const nextSection = () => {
    clearUtteranceBuffers();
    const next = Math.min(6, section + 1) as SectionId;
    onSectionChange(next);
    askNext(latestRecordRef.current, next);
  };

  const endInterview = () => {
    clearSpeechTimers();
    teardownPersistentMic();
    if ('speechSynthesis' in window) speechSynthesis.cancel();
    isSpeakingRef.current = false;
    setMachineState('IDLE');
    setMessages([]);
    setNoResponseNotice(false);
  };

  const activeInterview = state !== 'IDLE' && state !== 'INITIALISING';
  const isListeningNow =
    micActive &&
    (state === 'LISTENING' || state === 'SPEECH_DETECTED' || state === 'WAITING_FOR_CLARIFICATION') &&
    !manualTypingRef.current;

  return (
    <div className={`no-print ${open ? 'w-full' : 'flex justify-end w-full'}`}>
      {!open && (
        <button
          type="button"
          onClick={() => {
            setOpen(true);
            setMinimized(false);
          }}
          className={`${hideDesktopLauncher ? 'inline-flex md:hidden' : 'inline-flex'} shrink-0 items-center gap-2 rounded-lg border border-blue-200 bg-white px-2.5 sm:px-3.5 py-1.5 sm:py-2 text-left text-blue-900 shadow-xs transition hover:border-blue-300 hover:bg-sky-50/60`}
          aria-label="Open AI Assistant"
        >
          <span className="grid h-7 w-7 sm:h-8 sm:w-8 shrink-0 place-items-center rounded-lg bg-sky-50 text-blue-700">
            <Bot className="h-4 w-4" />
          </span>
          <span className="min-w-0">
            <span className="block text-xs font-bold text-slate-900 sm:hidden">AI Fill</span>
            <span className="hidden sm:block text-xs font-bold text-slate-900">AI Assistant – Fill My Form</span>
            <span className="hidden sm:block text-[10px] text-slate-500">
              100% Free Local Voice AI
            </span>
          </span>
          <ChevronRight className="hidden sm:block h-4 w-4 shrink-0 text-blue-600" />
        </button>
      )}

      {open && (
        <aside
          className={`flex flex-col overflow-hidden bg-white transition-all duration-200 ${
            minimized
              ? 'w-full h-auto rounded-lg border border-slate-200 shadow-sm'
              : 'fixed inset-0 z-[70] h-[100dvh] w-full rounded-none border-0 shadow-2xl md:static md:inset-auto md:z-auto md:h-[min(62dvh,520px)] md:rounded-lg md:border md:border-slate-200 md:shadow-sm lg:h-[min(80dvh,700px)]'
          }`}
          style={!minimized ? { paddingTop: 'env(safe-area-inset-top)', paddingBottom: 'env(safe-area-inset-bottom)' } : undefined}
          aria-label="ACPH AI Assistant"
        >
          <header className="shrink-0 flex items-center gap-2.5 border-b border-slate-200 bg-sky-50 px-3.5 py-2.5">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-white text-blue-700 shadow-sm">
              <Bot className="h-5 w-5" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-bold leading-tight text-slate-900">ACPH Assistant</div>
              <p className="truncate text-[11px] leading-tight text-slate-600 mt-0.5">
                {state === 'INITIALISING' ? progress?.message ?? STATE_LABELS.INITIALISING : STATE_LABELS[state]}
              </p>
            </div>
            {activeInterview && (
              <span className="rounded-full border border-blue-200 bg-white px-2 py-1 text-[10px] font-semibold text-blue-800">
                Section {section}/6
              </span>
            )}
            <button
              type="button"
              onClick={() => setSettingsOpen((value) => !value)}
              className="rounded-md p-1.5 text-slate-500 hover:bg-white"
              aria-label="Voice settings"
              title="Voice & silence threshold settings"
            >
              <SlidersHorizontal className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => setMinimized((value) => !value)}
              className="rounded-md p-1.5 text-slate-500 hover:bg-white"
              aria-label={minimized ? 'Expand assistant' : 'Minimize assistant'}
            >
              {minimized ? <ChevronDown className="h-4 w-4" /> : <Minimize2 className="h-4 w-4" />}
            </button>
            <button
              type="button"
              onClick={() => {
                clearSpeechTimers();
                teardownPersistentMic();
                if ('speechSynthesis' in window) speechSynthesis.cancel();
                isSpeakingRef.current = false;
                setMachineState('IDLE');
                setOpen(false);
              }}
              className="rounded-md p-1.5 text-slate-500 hover:bg-white"
              aria-label="Close assistant"
            >
              <X className="h-4 w-4" />
            </button>
          </header>

          {!minimized && (
            <>
              {settingsOpen && (
                <div className="border-b border-slate-200 bg-slate-50 px-4 py-3 text-xs space-y-2.5">
                  <div className="flex items-center justify-between font-semibold text-slate-800">
                    <span>Hands-Free Voice Settings</span>
                    <button type="button" onClick={() => setSettingsOpen(false)} className="text-slate-500 hover:text-slate-800">
                      Done
                    </button>
                  </div>
                  <label className="block space-y-1">
                    <div className="flex justify-between text-[11px] text-slate-600">
                      <span>End-of-answer silence threshold</span>
                      <span className="font-semibold text-slate-900">{(silenceThresholdMs / 1000).toFixed(2)}s</span>
                    </div>
                    <input
                      type="range"
                      min={SILENCE_THRESHOLD_MIN_MS}
                      max={SILENCE_THRESHOLD_MAX_MS}
                      step={100}
                      value={silenceThresholdMs}
                      onChange={(e) => setSilenceThresholdMs(Number(e.target.value))}
                      className="w-full accent-blue-700"
                    />
                  </label>
                  <label className="block space-y-1">
                    <div className="flex justify-between text-[11px] text-slate-600">
                      <span>Maximum answer duration</span>
                      <span className="font-semibold text-slate-900">{Math.round(maxAnswerDurationMs / 1000)}s</span>
                    </div>
                    <input
                      type="range"
                      min={15000}
                      max={90000}
                      step={5000}
                      value={maxAnswerDurationMs}
                      onChange={(e) => setMaxAnswerDurationMs(Number(e.target.value))}
                      className="w-full accent-blue-700"
                    />
                  </label>
                  <label className="block space-y-1">
                    <div className="flex justify-between text-[11px] text-slate-600">
                      <span>Delay after AI speech before listening</span>
                      <span className="font-semibold text-slate-900">{postSpeechDelayMs}ms</span>
                    </div>
                    <input
                      type="range"
                      min={200}
                      max={700}
                      step={50}
                      value={postSpeechDelayMs}
                      onChange={(e) => setPostSpeechDelayMs(Number(e.target.value))}
                      className="w-full accent-blue-700"
                    />
                  </label>
                </div>
              )}

              {state === 'IDLE' && (
                <div className="flex flex-1 flex-col justify-start gap-3 overflow-y-auto p-4">
                  <div className="rounded-xl border border-blue-100 bg-gradient-to-br from-sky-50 to-white p-3.5">
                    <span className="mb-2 grid h-9 w-9 place-items-center rounded-xl bg-white text-blue-700 shadow-sm">
                      <AudioLines className="h-5 w-5" />
                    </span>
                    <h3 className="text-sm font-bold text-slate-900">100% Free Local Browser AI Assistant</h3>
                    <p className="mt-1 text-xs leading-relaxed text-slate-600">
                      Both speech recognition and conversational AI run directly on your device—no API keys, no paid endpoints, works offline after one-time download.
                    </p>
                  </div>

                  <div className="space-y-2 rounded-xl border border-slate-200 p-3 text-xs text-slate-700">
                    <div className="flex items-center justify-between gap-2">
                      <p className="font-semibold text-slate-900">Local Model Manager</p>
                      <span className="text-[10px] text-slate-500">
                        {capability.isMobile ? 'Mobile' : 'Desktop'} · {capability.webGpuSupported ? 'WebGPU' : 'WASM'}
                        {capability.deviceMemoryGb ? ` · ${capability.deviceMemoryGb}GB RAM` : ''}
                        {storageMb !== null ? ` · ${(storageMb / 1024).toFixed(1)}GB free` : ''}
                      </span>
                    </div>

                    <label className="block space-y-1">
                      <span className="text-[11px] font-medium text-slate-600">Device Profile (Auto-recommended: {COMBINED_PROFILES[capability.recommendedProfile].label.split(' ')[0]})</span>
                      <select
                        aria-label="AI Model Profile"
                        value={profileId}
                        onChange={(e) => {
                          const next = e.target.value as ModelProfileId;
                          setProfileId(next);
                          saveModelProfile(next);
                          modelReadyRef.current = { asr: false, chat: false };
                        }}
                        className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
                      >
                        {Object.values(COMBINED_PROFILES).map((p) => (
                          <option key={p.id} value={p.id} disabled={!p.mobileSafe && capability.isMobile}>
                            {p.label} ({p.approxTotalSize}){!p.mobileSafe && capability.isMobile ? ' — Desktop only' : ''}
                          </option>
                        ))}
                      </select>
                    </label>

                    <div className="space-y-1.5 rounded-lg bg-slate-50 p-2.5 text-[11px]">
                      <div className="flex items-start justify-between gap-2">
                        <span className="flex items-center gap-1.5 font-medium text-slate-800">
                          <span className={`h-2 w-2 rounded-full ${cache.asr ? 'bg-emerald-500' : 'bg-slate-300'}`} />
                          Speech: {asrProfile.label}
                        </span>
                        <span className="shrink-0 text-[10px] text-slate-500">{asrProfile.approxSize} · {cache.asr ? 'Cached' : 'Download'}</span>
                      </div>
                      <p className="truncate text-[10px] text-slate-500">{asrProfile.id} · {asrProfile.license} · {asrProfile.languages}</p>

                      <div className="flex items-start justify-between gap-2 pt-1 border-t border-slate-200/70">
                        <span className="flex items-center gap-1.5 font-medium text-slate-800">
                          <span className={`h-2 w-2 rounded-full ${cache.chat ? 'bg-emerald-500' : 'bg-slate-300'}`} />
                          Chat: {chatProfile.label}
                        </span>
                        <span className="shrink-0 text-[10px] text-slate-500">{chatProfile.approxSize} · {cache.chat ? 'Cached' : 'Download'}</span>
                      </div>
                      <p className="truncate text-[10px] text-slate-500">{chatProfile.id} · {chatProfile.license}</p>
                    </div>

                    <div className="flex items-center justify-between pt-0.5 text-[10px] text-slate-500">
                      <span>Models are marked READY only after a verified inference check.</span>
                      {(cache.asr || cache.chat) && (
                        <button
                          type="button"
                          onClick={() => {
                            void clearAssistantModelCache().then(() => {
                              modelReadyRef.current = { asr: false, chat: false };
                              return getAssistantModelCache({ profileId }).then(setCache);
                            });
                          }}
                          className="shrink-0 font-semibold text-rose-700 underline hover:text-rose-800"
                        >
                          Clear Cache
                        </button>
                      )}
                    </div>
                  </div>

                  <p className="rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-[11px] leading-relaxed text-emerald-950">
                    <strong>On-Device Privacy:</strong> Patient voice recordings and transcripts stay on your device. Only public model weights are downloaded from Hugging Face; patient records in IndexedDB are untouched.
                  </p>

                  {error && (
                    <div role="alert" className="flex items-center justify-between gap-2 rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-800">
                      <span>{error}</span>
                      <button type="button" onClick={() => void startInterview()} className="shrink-0 font-semibold underline">
                        Retry
                      </button>
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={() => void startInterview()}
                    className="inline-flex items-center justify-center gap-2 rounded-xl bg-blue-700 px-4 py-3 text-sm font-semibold text-white shadow-sm hover:bg-blue-800"
                  >
                    <Play className="h-4 w-4" />
                    Start Interview
                  </button>
                  <p className="text-center text-[10px] text-slate-500">
                    Current form progress: {recordProgress.percent}% · Section {section}: {SECTIONS.find((item) => item.id === section)?.shortTitle}
                  </p>
                </div>
              )}

              {state === 'INITIALISING' && (
                <div className="flex flex-1 flex-col justify-center gap-3.5 p-5" role="status">
                  <div className="mx-auto grid h-12 w-12 animate-pulse place-items-center rounded-full bg-sky-100 text-blue-700">
                    <Bot className="h-6 w-6" />
                  </div>
                  <h3 className="text-center text-sm font-bold text-slate-900">Initialising local browser models…</h3>
                  <div className="space-y-2.5">
                    {(['asr', 'chat'] as AssistantModelName[]).map((model) => {
                      const activeModel = progress?.model === model;
                      const pct = activeModel
                        ? (progress.percent ?? (progress.diagnostic?.inferenceTestStatus === 'passed' ? 100 : 6))
                        : modelReadyRef.current[model]
                          ? 100
                          : 0;
                      const speedMbps = activeModel && progress.speedBytesPerSec ? `${(progress.speedBytesPerSec / (1024 * 1024)).toFixed(1)} MB/s` : '';
                      const eta = activeModel && progress.etaSeconds ? `~${progress.etaSeconds}s left` : '';
                      return (
                        <div key={model} className="rounded-xl border border-slate-200 p-3">
                          <div className="flex justify-between text-xs">
                            <span className="font-semibold">{model === 'asr' ? asrProfile.label : chatProfile.label}</span>
                            <span className="text-[11px] text-slate-600">
                              {activeModel && progress.diagnostic
                                ? `${progress.diagnostic.backend.toUpperCase()} · ${progress.diagnostic.sessionStatus} · ${progress.diagnostic.inferenceTestStatus}`
                                : modelReadyRef.current[model]
                                  ? 'READY'
                                  : `${pct}%`}
                            </span>
                          </div>
                          <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-slate-100">
                            <div className="h-full bg-blue-600 transition-all" style={{ width: `${Math.min(100, pct)}%` }} />
                          </div>
                          <div className="mt-1 flex justify-between gap-2 text-[10px] text-slate-500">
                            <span className="truncate">{activeModel ? (progress.file || progress.message || 'Loading…') : (modelReadyRef.current[model] ? 'Inference check passed' : 'Waiting')}</span>
                            {(speedMbps || eta) && <span className="shrink-0">{[speedMbps, eta].filter(Boolean).join(' · ')}</span>}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  {error && (
                    <div className="rounded-lg bg-rose-50 p-3 text-xs text-rose-800">
                      {error}
                      <button type="button" className="ml-2 font-semibold underline" onClick={() => setMachineState('IDLE')}>
                        Back
                      </button>
                    </div>
                  )}
                </div>
              )}

              {activeInterview && (
                <>
                  {/* Status Bar */}
                  <div className="shrink-0 flex items-center justify-between border-b border-slate-100 px-3.5 py-2">
                    <div className="flex items-center gap-2 text-[11px] font-medium text-slate-700" role="status">
                      {isListeningNow ? (
                        <span className="inline-flex h-2.5 w-2.5 rounded-full bg-emerald-500 ring-2 ring-emerald-200" />
                      ) : state === 'AI_SPEAKING' ? (
                        <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-blue-600" />
                      ) : state === 'TRANSCRIBING' || state === 'END_OF_SPEECH' || state === 'UNDERSTANDING' || state === 'UPDATING_FORM' ? (
                        <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-amber-500" />
                      ) : state === 'PAUSED' ? (
                        <span className="h-2.5 w-2.5 rounded-full bg-slate-400" />
                      ) : (
                        <span className="h-2.5 w-2.5 rounded-full bg-emerald-600" />
                      )}
                      <span>{STATE_LABELS[state]}</span>
                    </div>
                    <span className="text-[10px] text-slate-500">
                      {chatWarming ? 'Warming up AI… · ' : ''}{recordProgress.percent}% form progress
                    </span>
                  </div>

                  {/* Conversation Feed */}
                  <div className="min-h-0 flex-1 space-y-3 overflow-y-auto bg-slate-50/70 p-3.5" aria-live="polite">
                    {messages.map((message, index) => (
                      <div
                        key={`${index}:${message.role}`}
                        className={`max-w-[90%] rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed shadow-sm ${
                          message.role === 'assistant'
                            ? 'mr-auto rounded-bl-sm border border-slate-200 bg-white text-slate-800'
                            : 'ml-auto rounded-br-sm bg-blue-700 text-white'
                        }`}
                      >
                        {message.text}
                      </div>
                    ))}

                    {isListeningNow && (
                      <div className="mx-auto flex w-full max-w-xs flex-col items-center gap-2 rounded-2xl border border-emerald-200 bg-emerald-50/90 px-4 py-3 text-emerald-900 shadow-xs">
                        <div className="flex items-center gap-2 text-xs font-semibold">
                          <span className="grid h-6 w-6 place-items-center rounded-full bg-emerald-600 text-white">
                            <Mic className="h-3.5 w-3.5" />
                          </span>
                          <span>
                            {state === 'SPEECH_DETECTED'
                              ? 'Speech Detected...'
                              : 'Listening... Speak your answer.'}
                          </span>
                        </div>
                        <div className="flex h-7 items-center gap-1" aria-label="Live microphone audio waveform">
                          {waveformBars.map((height, idx) => (
                            <span
                              key={idx}
                              className="w-1.5 rounded-full bg-emerald-600 transition-[height] duration-75"
                              style={{ height: `${Math.round(height * 26)}px` }}
                            />
                          ))}
                        </div>
                      </div>
                    )}

                    {noResponseNotice && (
                      <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                        No response detected. Continue speaking or repeat the question.
                      </div>
                    )}

                    {micWarning && (
                      <div role="alert" className="flex items-start justify-between gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950">
                        <div className="flex items-start gap-2">
                          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                          <span>{micWarning}</span>
                        </div>
                        {(micPermission === 'denied' || micPermission === 'interrupted') && (
                          <button
                            type="button"
                            onClick={() => void recoverMicrophone()}
                            className="shrink-0 rounded-md border border-amber-400 bg-white px-2 py-1 text-[11px] font-semibold text-amber-900 hover:bg-amber-100"
                          >
                            Recover Microphone
                          </button>
                        )}
                      </div>
                    )}

                    {(state === 'END_OF_SPEECH' || state === 'TRANSCRIBING' || state === 'UNDERSTANDING' || state === 'UPDATING_FORM') && (
                      <div className="mr-auto rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-600">
                        <div className="flex items-center gap-2">
                          <span className="h-2 w-2 animate-pulse rounded-full bg-blue-600" />
                          {STATE_LABELS[state]}
                        </div>
                        {slowProcessing && (
                          <div className="mt-2">
                            <p className="mb-2">This answer is taking longer than usual. Your answer is saved.</p>
                            <button
                              type="button"
                              onClick={() => void processAnswer(lastTranscript, true)}
                              className="rounded-md border border-blue-200 px-2 py-1 font-semibold text-blue-800"
                            >
                              Retry answer
                            </button>
                          </div>
                        )}
                      </div>
                    )}

                    {proposal && (
                      <div className="rounded-xl border border-amber-200 bg-amber-50 p-3">
                        <p className="flex items-center gap-1.5 text-xs font-bold text-amber-950">
                          <CircleHelp className="h-4 w-4" />
                          Review concise field suggestions
                        </p>
                        {proposal.map((edit) => (
                          <div key={edit.path} className="mt-2 text-xs">
                            <p className="font-semibold">{edit.label}</p>
                            <p className="mt-1 text-slate-600">Original: {edit.source}</p>
                            <p className="mt-1 text-slate-900">Suggested: {edit.value}</p>
                          </div>
                        ))}
                        <div className="mt-3 flex gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              const updated = applyUpdates(proposal);
                              setProposal(null);
                              askNext(updated, latestSectionRef.current);
                            }}
                            className="rounded-lg bg-blue-700 px-3 py-1.5 text-xs font-semibold text-white"
                          >
                            Apply
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setProposal(null);
                              enterListeningState('LISTENING');
                            }}
                            className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
                          >
                            Keep original / dismiss
                          </button>
                        </div>
                      </div>
                    )}

                    {updates.length > 0 && (
                      <div className="rounded-lg bg-emerald-50 px-3 py-2 text-[11px] text-emerald-900">
                        {updates.map((item) => (
                          <p key={item} className="flex items-center gap-1">
                            <Check className="h-3 w-3" />
                            {item}
                          </p>
                        ))}
                      </div>
                    )}

                    {error && (
                      <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
                        {error}
                      </p>
                    )}

                    <div ref={messagesEndRef} />
                  </div>

                  {/* Manual Input & Essential Controls (No per-answer Microphone/Mute buttons) */}
                  <div className="shrink-0 border-t border-slate-200 bg-white p-3">
                    {lastTranscript && (
                      <details className="mb-2 text-[11px] text-slate-500">
                        <summary className="cursor-pointer">View latest transcript</summary>
                        <p className="mt-1 rounded bg-slate-50 p-2 text-slate-700">{lastTranscript}</p>
                      </details>
                    )}
                    {undoEntries.length > 0 && (
                      <button
                        type="button"
                        onClick={undoLast}
                        className="mb-2 inline-flex items-center gap-1 text-[11px] font-medium text-blue-700 hover:underline"
                      >
                        <Undo2 className="h-3 w-3" />
                        Undo last assistant update
                      </button>
                    )}

                    <form onSubmit={(event) => void submitText(event)} className="flex gap-2">
                      <input
                        value={textInput}
                        onFocus={() => {
                          manualTypingRef.current = true;
                          clearUtteranceBuffers();
                        }}
                        onBlur={() => {
                          if (!textInput.trim()) manualTypingRef.current = false;
                        }}
                        onChange={(event) => {
                          const val = event.target.value;
                          setTextInput(val);
                          manualTypingRef.current = Boolean(val.trim());
                          if (val.trim()) clearUtteranceBuffers();
                        }}
                        disabled={state === 'TRANSCRIBING' || state === 'UNDERSTANDING' || state === 'UPDATING_FORM'}
                        placeholder="Type an answer…"
                        className="min-w-0 flex-1 rounded-xl border border-slate-300 px-3 py-2.5 text-sm focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600"
                      />
                      <button
                        type="submit"
                        disabled={!textInput.trim() || state === 'TRANSCRIBING' || state === 'UNDERSTANDING' || state === 'UPDATING_FORM'}
                        className="rounded-xl bg-blue-700 p-2.5 text-white disabled:opacity-40"
                        aria-label="Send answer"
                      >
                        <Send className="h-4 w-4" />
                      </button>
                    </form>

                    <div className="mt-2 flex flex-wrap items-center justify-between gap-1.5">
                      <div className="flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          onClick={togglePause}
                          disabled={state === 'COMPLETED'}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                          aria-label={state === 'PAUSED' ? 'Resume Interview' : 'Pause Interview'}
                        >
                          {state === 'PAUSED' ? <Play className="h-3 w-3" /> : <Pause className="h-3 w-3" />}
                          {state === 'PAUSED' ? 'Resume' : 'Pause'}
                        </button>
                        <button
                          type="button"
                          onClick={repeatQuestion}
                          disabled={state === 'TRANSCRIBING' || state === 'UPDATING_FORM'}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1.5 text-[11px] text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                        >
                          <RotateCcw className="h-3 w-3" />
                          Repeat
                        </button>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          onClick={nextSection}
                          disabled={state === 'COMPLETED'}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1.5 text-[11px] text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                        >
                          Skip <ChevronRight className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          onClick={endInterview}
                          className="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-[11px] font-medium text-rose-800 hover:bg-rose-100"
                        >
                          End
                        </button>
                      </div>
                    </div>
                  </div>
                </>
              )}
            </>
          )}
        </aside>
      )}
    </div>
  );
}
