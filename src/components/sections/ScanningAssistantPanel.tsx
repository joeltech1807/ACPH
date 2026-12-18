import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  ChevronLeft,
  Mic,
  MicOff,
  Pause,
  Play,
  RotateCcw,
  Send,
  SkipForward,
  Square,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  ACTIVATION_OPTIONS,
  ENERGY_OPTIONS,
  type ScanningRow,
  type ScanningSheet,
} from '../../types/healingRecord';
import {
  PREDEFINED_ROW_COUNT,
  SCAN_FIELDS,
  SCAN_FIELD_LABELS,
  computeScanningProgress,
  dedupeConsecutiveWords,
  findFirstIncompleteStep,
  getNextStep,
  getPreviousStep,
  getRowDisplayName,
  getStepFieldKey,
  getStepQuestion,
  getStepRowIdx,
  isEnergyField,
  parseScanningResponse,
  type ScanStep,
} from '../../utils/scanningAssistantEngine';

interface ChatMessage {
  id: number;
  role: 'assistant' | 'user' | 'warning';
  text: string;
}

interface ScanningAssistantPanelProps {
  sheet: ScanningSheet;
  sheetLabel: string;
  onUpdateRow: <K extends keyof ScanningRow>(rowId: string, field: K, value: ScanningRow[K]) => void;
  onActiveRowChange: (rowId: string | null) => void;
  onClose: () => void;
}

interface PersistedState {
  step: ScanStep;
  paused: boolean;
}

function storageKey(sheetId: string) {
  return `acph_scan_pos_${sheetId}`;
}

function loadPersistedStep(sheet: ScanningSheet): PersistedState | null {
  try {
    const raw = window.localStorage.getItem(storageKey(sheet.id));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PersistedState;
    if (!parsed || typeof parsed !== 'object' || !parsed.step) return null;
    const s = parsed.step;
    if (s.kind === 'field' && (s.rowIdx < 0 || s.rowIdx >= sheet.rows.length || s.fieldIdx < 0 || s.fieldIdx >= SCAN_FIELDS.length)) {
      return null;
    }
    if ((s.kind === 'organ_prompt' || s.kind === 'organ_name') && s.organIdx !== 0 && s.organIdx !== 1) {
      return null;
    }
    return { step: s, paused: Boolean(parsed.paused) };
  } catch {
    return null;
  }
}

function savePersistedStep(sheetId: string, state: PersistedState) {
  try {
    window.localStorage.setItem(storageKey(sheetId), JSON.stringify(state));
  } catch {
    // Ignore quota/storage errors
  }
}

export function hasSavedScanningPosition(sheetId: string): boolean {
  try {
    return Boolean(window.localStorage.getItem(storageKey(sheetId)));
  } catch {
    return false;
  }
}

interface SpeechRecognitionResultLike {
  readonly isFinal?: boolean;
  readonly length: number;
  readonly [index: number]: { readonly transcript: string };
}

type SpeechRecognitionCtor = new () => {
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
};

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { SpeechRecognition?: SpeechRecognitionCtor; webkitSpeechRecognition?: SpeechRecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export const ScanningAssistantPanel: React.FC<ScanningAssistantPanelProps> = ({
  sheet,
  sheetLabel,
  onUpdateRow,
  onActiveRowChange,
  onClose,
}) => {
  const msgIdRef = useRef(1);
  const nextId = () => msgIdRef.current++;
  const recognitionRef = useRef<InstanceType<SpeechRecognitionCtor> | null>(null);
  const sessionIdRef = useRef(0);
  const committedSegmentsRef = useRef<Set<string>>(new Set());
  const processingLockRef = useRef(false);
  const messagesBoxRef = useRef<HTMLDivElement | null>(null);
  const sheetRef = useRef(sheet);
  sheetRef.current = sheet;

  const [step, setStep] = useState<ScanStep>(() => {
    const saved = loadPersistedStep(sheet);
    return saved?.step ?? findFirstIncompleteStep(sheet);
  });
  const stepRef = useRef<ScanStep>(step);
  stepRef.current = step;
  const [paused, setPaused] = useState<boolean>(() => Boolean(loadPersistedStep(sheet)?.paused));
  const [input, setInput] = useState('');
  const [interimTranscript, setInterimTranscript] = useState('');
  const [messages, setMessages] = useState<ChatMessage[]>(() => {
    const saved = loadPersistedStep(sheet);
    const initial = saved?.step ?? findFirstIncompleteStep(sheet);
    const isFresh = initial.kind === 'field' && initial.rowIdx === 0 && initial.fieldIdx === 0 && !saved;
    return [{ id: 0, role: 'assistant', text: getStepQuestion(sheet, initial, { isFirstStart: isFresh }) }];
  });
  const [voiceEnabled, setVoiceEnabled] = useState(true);
  const [listening, setListening] = useState(false);
  const [micNote, setMicNote] = useState('');

  const speechSupported = useMemo(() => Boolean(getSpeechRecognitionCtor()), []);

  const speak = useCallback((text: string) => {
    if (!voiceEnabled || typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(text);
      utter.lang = 'en-IN';
      utter.rate = 1.02;
      window.speechSynthesis.speak(utter);
    } catch {
      // Ignore synthesis failure
    }
  }, [voiceEnabled]);

  const stopListening = useCallback(() => {
    sessionIdRef.current += 1;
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
    setListening(false);
    setInterimTranscript('');
  }, []);

  // Switch independent session whenever the active scanning sheet changes
  const prevSheetIdRef = useRef(sheet.id);
  useEffect(() => {
    if (prevSheetIdRef.current === sheet.id) return;
    prevSheetIdRef.current = sheet.id;
    stopListening();
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    const saved = loadPersistedStep(sheet);
    const initial = saved?.step ?? findFirstIncompleteStep(sheet);
    const isFresh = initial.kind === 'field' && initial.rowIdx === 0 && initial.fieldIdx === 0 && !saved;
    const q = getStepQuestion(sheet, initial, { isFirstStart: isFresh });
    setStep(initial);
    setPaused(Boolean(saved?.paused));
    setInput('');
    setMicNote('');
    setMessages([{ id: nextId(), role: 'assistant', text: q }]);
    if (!saved?.paused) speak(q);
  }, [sheet, speak, stopListening]);

  // Speak initial question once on mount (if not paused)
  const spokeInitialRef = useRef(false);
  useEffect(() => {
    if (!spokeInitialRef.current && !paused && messages[0]) {
      spokeInitialRef.current = true;
      speak(messages[0].text);
    }
    return () => {
      stopListening();
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
      onActiveRowChange(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Persist position per sheet
  useEffect(() => {
    savePersistedStep(sheet.id, { step, paused });
  }, [sheet.id, step, paused]);

  // Notify parent of active row ID for live highlight
  const activeRowIdx = getStepRowIdx(step);
  const activeRow = activeRowIdx !== null ? sheet.rows[activeRowIdx] : undefined;
  useEffect(() => {
    onActiveRowChange(paused ? null : (activeRow?.id ?? null));
  }, [activeRow?.id, paused, onActiveRowChange]);

  useEffect(() => {
    const el = messagesBoxRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages]);

  const appendMessages = useCallback((...items: Array<Omit<ChatMessage, 'id'>>) => {
    setMessages((prev) => [...prev.slice(-14), ...items.map((m) => ({ ...m, id: nextId() }))]);
  }, []);

  const currentFieldKey = getStepFieldKey(step);
  const progress = useMemo(() => computeScanningProgress(sheet, activeRowIdx), [sheet, activeRowIdx]);

  const moveToStep = useCallback((next: ScanStep, promptText: string, userEcho?: string, warning?: string) => {
    stepRef.current = next;
    setStep(next);
    const batch: Array<Omit<ChatMessage, 'id'>> = [];
    if (userEcho) batch.push({ role: 'user', text: userEcho });
    if (warning) batch.push({ role: 'warning', text: warning });
    batch.push({ role: 'assistant', text: promptText });
    appendMessages(...batch);
    speak(promptText);
  }, [appendMessages, speak]);

  const handleSkip = useCallback((userEcho?: string) => {
    const s = sheetRef.current;
    if (step.kind === 'done') return;
    if (step.kind === 'organ_prompt') {
      const next: ScanStep = { kind: 'done' };
      moveToStep(next, getStepQuestion(s, next), userEcho ?? 'Skip');
      return;
    }
    if (step.kind === 'organ_name') {
      const next: ScanStep = step.organIdx === 0 ? { kind: 'organ_prompt', organIdx: 1 } : { kind: 'done' };
      const q = getStepQuestion(s, next);
      moveToStep(next, `Skipped (left blank). ${q}`, userEcho ?? 'Skip');
      return;
    }
    const next = getNextStep(s, step);
    const nextRowChanged = next.kind === 'field' ? next.rowIdx !== step.rowIdx : true;
    const prevName = nextRowChanged ? getRowDisplayName(s.rows[step.rowIdx], step.rowIdx) : undefined;
    const q = getStepQuestion(s, next, { transitionFrom: undefined });
    moveToStep(
      next,
      nextRowChanged && prevName ? `Skipped (marked unanswered). Moving on. ${q}` : `Skipped (marked unanswered). ${q}`,
      userEcho ?? 'Skip',
    );
  }, [step, moveToStep]);

  const handlePrevious = useCallback(() => {
    const s = sheetRef.current;
    const prev = getPreviousStep(s, step);
    setPaused(false);
    const q = getStepQuestion(s, prev);
    moveToStep(prev, `Going back. ${q}`);
  }, [step, moveToStep]);

  const handleRepeat = useCallback(() => {
    const q = getStepQuestion(sheetRef.current, step);
    appendMessages({ role: 'assistant', text: q });
    speak(q);
  }, [step, appendMessages, speak]);

  const handleFinishSheet = useCallback(() => {
    stopListening();
    const s = sheetRef.current;
    const done: ScanStep = { kind: 'done' };
    setStep(done);
    setPaused(false);
    const q = getStepQuestion(s, done);
    appendMessages({ role: 'assistant', text: q });
    speak(q);
  }, [appendMessages, speak, stopListening]);

  const handleSubmit = useCallback((rawText: string) => {
    if (processingLockRef.current) return;
    const text = dedupeConsecutiveWords(rawText);
    if (!text) return;
    processingLockRef.current = true;
    try {
      setInput('');
      setInterimTranscript('');
      setMicNote('');
      if (paused) setPaused(false);
      const s = sheetRef.current;
      const curStep = stepRef.current;
      const parsed = parseScanningResponse(text, curStep);

      if (parsed.type === 'explain_options') {
        const q = getStepQuestion(s, curStep);
        const reply = `${parsed.message} ${q}`;
        appendMessages({ role: 'user', text }, { role: 'assistant', text: reply });
        speak(reply);
        return;
      }
      if (parsed.type === 'repeat') {
        handleRepeat();
        return;
      }
      if (parsed.type === 'previous') {
        handlePrevious();
        return;
      }
      if (parsed.type === 'skip') {
        handleSkip(text);
        return;
      }
      if (parsed.type === 'pause') {
        stopListening();
        setPaused(true);
        appendMessages({ role: 'user', text }, { role: 'assistant', text: 'Scanning paused. Click Resume whenever you are ready.' });
        return;
      }
      if (parsed.type === 'stop') {
        stopListening();
        onClose();
        return;
      }
      if (parsed.type === 'wrong_category' || parsed.type === 'unclear') {
        appendMessages({ role: 'user', text }, { role: 'warning', text: parsed.message });
        speak(parsed.message);
        return;
      }
      if (parsed.type === 'organ_decision' && curStep.kind === 'organ_prompt') {
        if (parsed.add) {
          const next: ScanStep = { kind: 'organ_name', organIdx: curStep.organIdx };
          moveToStep(next, getStepQuestion(s, next), text);
        } else {
          const next: ScanStep = { kind: 'done' };
          moveToStep(next, getStepQuestion(s, next), text);
        }
        return;
      }
      if (parsed.type === 'organ_name' && curStep.kind === 'organ_name') {
        const rowIdx = PREDEFINED_ROW_COUNT + curStep.organIdx;
        const targetRow = s.rows[rowIdx];
        if (targetRow) {
          onUpdateRow(targetRow.id, 'name', parsed.name);
          const virtualSheet: ScanningSheet = {
            ...s,
            rows: s.rows.map((r, i) => (i === rowIdx ? { ...r, name: parsed.name } : r)),
          };
          const next: ScanStep = { kind: 'field', rowIdx, fieldIdx: 0 };
          moveToStep(next, getStepQuestion(virtualSheet, next), parsed.name);
        }
        return;
      }
      if (parsed.type === 'value' && curStep.kind === 'field') {
        const targetRow = s.rows[curStep.rowIdx];
        const fieldKey = SCAN_FIELDS[curStep.fieldIdx];
        if (!targetRow || !fieldKey) return;
        onUpdateRow(targetRow.id, fieldKey, parsed.code);
        const virtualSheet: ScanningSheet = {
          ...s,
          rows: s.rows.map((r, i) => (i === curStep.rowIdx ? { ...r, [fieldKey]: parsed.code } : r)),
        };
        const next = getNextStep(virtualSheet, curStep);
        const sameRow = next.kind === 'field' && next.rowIdx === curStep.rowIdx;
        const completedName = !sameRow ? getRowDisplayName(virtualSheet.rows[curStep.rowIdx], curStep.rowIdx) : undefined;
        const nextQ = getStepQuestion(virtualSheet, next, { transitionFrom: completedName });
        const reply = sameRow ? `Good. ${nextQ}` : nextQ;
        moveToStep(next, reply, `${parsed.label} (${parsed.code})`);
      }
    } finally {
      queueMicrotask(() => {
        processingLockRef.current = false;
      });
    }
  }, [paused, appendMessages, speak, handleRepeat, handlePrevious, handleSkip, stopListening, onClose, moveToStep, onUpdateRow]);

  const handleSubmitRef = useRef(handleSubmit);
  handleSubmitRef.current = handleSubmit;

  const toggleMic = () => {
    if (listening || recognitionRef.current) {
      stopListening();
      return;
    }
    if (processingLockRef.current) return;
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      setMicNote('Voice input is not supported in this browser. Tap the text box to use Whisper Dictate.');
      return;
    }
    setMicNote('');
    setInterimTranscript('');
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    const mySessionId = ++sessionIdRef.current;
    let sessionCommitted = false;
    // Keep committed-segment set bounded
    if (committedSegmentsRef.current.size > 200) {
      committedSegmentsRef.current.clear();
    }
    const rec = new Ctor();
    rec.lang = 'en-IN';
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    rec.continuous = false;
    rec.onresult = (ev) => {
      if (sessionIdRef.current !== mySessionId || sessionCommitted) return;
      const startIdx = typeof ev.resultIndex === 'number' && ev.resultIndex >= 0 ? ev.resultIndex : 0;
      let interim = '';
      let finalText = '';
      let finalIdx = -1;
      for (let i = startIdx; i < ev.results.length; i++) {
        const res = ev.results[i];
        const part = res?.[0]?.transcript?.trim() ?? '';
        if (!part) continue;
        if (res.isFinal) {
          finalText = finalText ? `${finalText} ${part}` : part;
          finalIdx = i;
        } else {
          interim = interim ? `${interim} ${part}` : part;
        }
      }
      if (finalText && finalIdx >= 0) {
        const segKey = `${mySessionId}:${finalIdx}`;
        if (committedSegmentsRef.current.has(segKey)) return;
        committedSegmentsRef.current.add(segKey);
        sessionCommitted = true;
        // Stop and detach immediately so duplicate/trailing onresult events for this utterance cannot fire
        stopListening();
        handleSubmitRef.current(finalText);
      } else {
        setInterimTranscript(interim);
      }
    };
    rec.onerror = (ev) => {
      if (sessionIdRef.current !== mySessionId) return;
      if (ev.error !== 'aborted' && ev.error !== 'no-speech') {
        setMicNote(`Microphone error: ${ev.error}. You can type or tap a quick option below.`);
      }
      stopListening();
    };
    rec.onend = () => {
      if (sessionIdRef.current !== mySessionId) return;
      recognitionRef.current = null;
      setListening(false);
      setInterimTranscript('');
    };
    recognitionRef.current = rec;
    setListening(true);
    try {
      rec.start();
    } catch {
      stopListening();
      setMicNote('Could not start microphone. Check browser permissions.');
    }
  };

  const quickOptions = useMemo(() => {
    if (step.kind === 'organ_prompt') {
      return [
        { label: 'Yes, Add Organ / Mini Chakra', send: 'Yes', tone: 'primary' as const },
        { label: 'No, Skip', send: 'No', tone: 'neutral' as const },
      ];
    }
    if (step.kind === 'field' && currentFieldKey) {
      const list = isEnergyField(currentFieldKey) ? ENERGY_OPTIONS : ACTIVATION_OPTIONS;
      return list.map((o) => ({ label: o.label, send: o.meaning, tone: 'option' as const }));
    }
    return [];
  }, [step, currentFieldKey]);

  const currentLocationLabel =
    step.kind === 'field' && currentFieldKey
      ? SCAN_FIELD_LABELS[currentFieldKey]
      : step.kind === 'organ_prompt'
        ? `Optional Organ / Mini Chakra ${step.organIdx + 1}`
        : step.kind === 'organ_name'
          ? `Organ / Mini Chakra ${step.organIdx + 1} – Name`
          : 'Completed';

  return (
    <section
      aria-label="Guided Scanning Assistant"
      className="no-print rounded-xl border border-blue-200 bg-gradient-to-b from-sky-50/70 to-white p-3.5 sm:p-4 shadow-sm space-y-3"
    >
      {/* Top status bar */}
      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-blue-100 pb-2.5">
        <div className="min-w-0 space-y-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-bold uppercase tracking-wider text-blue-900">
              Scanning Assistant
            </span>
            <span className="rounded-full border border-blue-200 bg-white px-2 py-0.5 text-[10px] font-semibold text-blue-800">
              {sheetLabel}
            </span>
            {paused && (
              <span className="rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-[10px] font-bold uppercase text-amber-800">
                Paused
              </span>
            )}
          </div>
          <p className="text-xs font-semibold text-slate-900">
            {progress.activeRowLabel ? (
              <>
                {progress.activeRowLabel}
                <span className="font-normal text-slate-500"> · {currentLocationLabel}</span>
              </>
            ) : (
              currentLocationLabel
            )}
          </p>
          <p className="text-[11px] text-slate-600">
            {progress.activeRowLabel && step.kind === 'field' && (
              <>
                <strong>{progress.activeRowLabel}</strong> – {progress.rowFilled} of {progress.rowTotal} fields completed ·{' '}
              </>
            )}
            Scanning progress: <strong>{progress.completedRows} of {progress.totalRows}</strong> rows completed
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1">
          <button
            type="button"
            onClick={() => {
              const next = !voiceEnabled;
              setVoiceEnabled(next);
              if (!next && typeof window !== 'undefined' && 'speechSynthesis' in window) {
                window.speechSynthesis.cancel();
              }
            }}
            title={voiceEnabled ? 'Mute spoken questions' : 'Speak questions aloud'}
            aria-label={voiceEnabled ? 'Mute spoken questions' : 'Speak questions aloud'}
            className="rounded-md border border-slate-300 bg-white p-1.5 text-slate-700 hover:bg-slate-50"
          >
            {voiceEnabled ? <Volume2 className="h-3.5 w-3.5 text-blue-700" /> : <VolumeX className="h-3.5 w-3.5 text-slate-400" />}
          </button>
          <button
            type="button"
            onClick={() => {
              if (paused) {
                setPaused(false);
                handleRepeat();
              } else {
                stopListening();
                setPaused(true);
              }
            }}
            className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
          >
            {paused ? <Play className="h-3 w-3 text-emerald-700" /> : <Pause className="h-3 w-3 text-amber-700" />}
            {paused ? 'Resume' : 'Pause'}
          </button>
          <button
            type="button"
            onClick={handleFinishSheet}
            className="inline-flex items-center gap-1 rounded-md border border-emerald-300 bg-emerald-50 px-2.5 py-1.5 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100"
          >
            <CheckCircle2 className="h-3 w-3" />
            Finish Sheet
          </button>
          <button
            type="button"
            onClick={() => {
              stopListening();
              onClose();
            }}
            className="inline-flex items-center gap-1 rounded-md border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-[11px] font-semibold text-rose-700 hover:bg-rose-100"
          >
            <Square className="h-3 w-3" />
            Stop Scanning
          </button>
        </div>
      </div>

      {/* Progress bar */}
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
        <div
          className="h-full bg-blue-600 transition-all duration-300"
          style={{ width: `${progress.totalRows > 0 ? Math.round((progress.completedRows / progress.totalRows) * 100) : 0}%` }}
        />
      </div>

      {/* Compact conversation transcript */}
      <div ref={messagesBoxRef} className="max-h-40 overflow-y-auto rounded-lg border border-slate-200 bg-white p-2.5 space-y-2 text-xs">
        {messages.map((m) => (
          <div
            key={m.id}
            className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
          >
            <div
              className={`max-w-[90%] rounded-lg px-2.5 py-1.5 leading-relaxed ${
                m.role === 'user'
                  ? 'bg-blue-700 text-white font-medium'
                  : m.role === 'warning'
                    ? 'border border-amber-300 bg-amber-50 text-amber-950 font-medium'
                    : 'border border-slate-200 bg-slate-50 text-slate-900'
              }`}
            >
              {m.text}
            </div>
          </div>
        ))}
      </div>

      {/* Quick-select option buttons */}
      {!paused && quickOptions.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          {quickOptions.map((opt) => (
            <button
              key={opt.label}
              type="button"
              onClick={() => handleSubmit(opt.send)}
              className={`rounded-md border px-3 py-1.5 text-xs font-semibold transition-colors ${
                opt.tone === 'primary'
                  ? 'border-blue-700 bg-blue-700 text-white hover:bg-blue-800'
                  : opt.tone === 'option'
                    ? 'border-blue-200 bg-white text-blue-900 hover:bg-blue-50 hover:border-blue-400'
                    : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      )}

      {/* Input row + navigation controls */}
      {!paused && step.kind !== 'done' && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleSubmit(input);
          }}
          className="flex items-center gap-1.5"
        >
          <input
            type="text"
            data-floating-toolbar="ignore"
            value={input}
            onFocus={() => {
              if (listening) stopListening();
            }}
            onChange={(e) => setInput(e.target.value)}
            placeholder={
              step.kind === 'organ_name'
                ? 'Type organ / mini chakra name…'
                : step.kind === 'organ_prompt'
                  ? 'Type Yes or No…'
                  : currentFieldKey && isEnergyField(currentFieldKey)
                    ? 'Congested, Depleted, Normal (or ask options)…'
                    : 'Underactivated, Overactivated, Normal (or ask options)…'
            }
            aria-label="Scanning Assistant response"
            className="min-w-0 flex-1 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600"
          />
          <button
            type="button"
            onClick={toggleMic}
            title={listening ? 'Stop listening' : speechSupported ? 'Speak answer' : 'Voice input unavailable'}
            aria-label={listening ? 'Stop listening' : 'Speak answer'}
            className={`inline-flex shrink-0 items-center justify-center rounded-md border p-2 transition-colors ${
              listening
                ? 'border-rose-600 bg-rose-600 text-white animate-pulse'
                : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            {listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
          </button>
          <button
            type="submit"
            aria-label="Send answer"
            className="inline-flex shrink-0 items-center gap-1 rounded-md bg-blue-700 px-3 py-2 text-xs font-semibold text-white hover:bg-blue-800"
          >
            <Send className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Send</span>
          </button>
        </form>
      )}

      {listening && (
        <p className="text-[11px] italic text-blue-700" role="status" aria-live="polite">
          {interimTranscript ? `Hearing: “${interimTranscript}”…` : 'Listening… speak your answer once.'}
        </p>
      )}

      {micNote && <p className="text-[11px] text-amber-800">{micNote}</p>}

      {/* Secondary step controls */}
      <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
        <button
          type="button"
          onClick={handlePrevious}
          disabled={step.kind === 'field' && step.rowIdx === 0 && step.fieldIdx === 0}
          className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
        >
          <ChevronLeft className="h-3.5 w-3.5" />
          Previous Question
        </button>
        <button
          type="button"
          onClick={handleRepeat}
          className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
        >
          <RotateCcw className="h-3 w-3" />
          Repeat Question
        </button>
        {step.kind !== 'done' && (
          <button
            type="button"
            onClick={() => handleSkip()}
            className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
          >
            <SkipForward className="h-3 w-3" />
            Skip
          </button>
        )}
        {step.kind === 'done' && (
          <button
            type="button"
            onClick={() => {
              const restart: ScanStep = { kind: 'field', rowIdx: 0, fieldIdx: 0 };
              moveToStep(restart, getStepQuestion(sheet, restart, { isFirstStart: true }));
            }}
            className="inline-flex items-center gap-1 rounded border border-blue-300 bg-blue-50 px-2.5 py-1 text-[11px] font-semibold text-blue-800 hover:bg-blue-100"
          >
            <RotateCcw className="h-3 w-3" />
            Start Over
          </button>
        )}
      </div>
    </section>
  );
};
