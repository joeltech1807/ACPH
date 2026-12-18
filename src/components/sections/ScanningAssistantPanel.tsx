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
  findFirstBlankOrganIdx,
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

import {
  useContinuousMicrophone,
  type MicrophoneStatus,
} from '../../hooks/useContinuousMicrophone';
import { VoiceWaveform } from '../VoiceWaveform';

const MIC_BADGE_STYLE: Record<MicrophoneStatus, string> = {
  off: 'border-slate-300 bg-slate-100 text-slate-600',
  starting: 'border-amber-300 bg-amber-50 text-amber-800',
  active: 'border-emerald-300 bg-emerald-50 text-emerald-800',
  processing: 'border-blue-300 bg-blue-50 text-blue-800',
  stopped: 'border-slate-300 bg-slate-100 text-slate-700',
  error: 'border-rose-300 bg-rose-50 text-rose-800',
};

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

export const ScanningAssistantPanel: React.FC<ScanningAssistantPanelProps> = ({
  sheet,
  sheetLabel,
  onUpdateRow,
  onActiveRowChange,
  onClose,
}) => {
  const msgIdRef = useRef(1);
  const nextId = () => msgIdRef.current++;
  const processingLockRef = useRef(false);
  const messagesBoxRef = useRef<HTMLDivElement | null>(null);
  const sheetRef = useRef(sheet);
  sheetRef.current = sheet;
  const handleSubmitRef = useRef<(text: string) => void>(() => {});

  const [step, setStep] = useState<ScanStep>(() => {
    const saved = loadPersistedStep(sheet);
    return saved?.step ?? findFirstIncompleteStep(sheet);
  });
  const stepRef = useRef<ScanStep>(step);
  stepRef.current = step;
  const [paused, setPaused] = useState<boolean>(() => Boolean(loadPersistedStep(sheet)?.paused));
  const [input, setInput] = useState('');
  const [messages, setMessages] = useState<ChatMessage[]>(() => {
    const saved = loadPersistedStep(sheet);
    const initial = saved?.step ?? findFirstIncompleteStep(sheet);
    const isFresh = initial.kind === 'field' && initial.rowIdx === 0 && initial.fieldIdx === 0 && !saved;
    return [{ id: 0, role: 'assistant', text: getStepQuestion(sheet, initial, { isFirstStart: isFresh }) }];
  });
  const [voiceEnabled, setVoiceEnabled] = useState(true);

  const mic = useContinuousMicrophone({
    onFinalTranscript: (transcript) => handleSubmitRef.current(transcript),
    voiceEnabled,
  });
  const { speak, cancelSpeech, stopMicrophone } = mic;

  // Switch independent session whenever the active scanning sheet changes
  const prevSheetIdRef = useRef(sheet.id);
  useEffect(() => {
    if (prevSheetIdRef.current === sheet.id) return;
    prevSheetIdRef.current = sheet.id;
    stopMicrophone();
    cancelSpeech();
    const saved = loadPersistedStep(sheet);
    const initial = saved?.step ?? findFirstIncompleteStep(sheet);
    const isFresh = initial.kind === 'field' && initial.rowIdx === 0 && initial.fieldIdx === 0 && !saved;
    const q = getStepQuestion(sheet, initial, { isFirstStart: isFresh });
    setStep(initial);
    setPaused(Boolean(saved?.paused));
    setInput('');
    setMessages([{ id: nextId(), role: 'assistant', text: q }]);
    if (!saved?.paused) speak(q);
  }, [sheet, speak, cancelSpeech, stopMicrophone]);

  // Speak initial question once on mount (if not paused)
  const spokeInitialRef = useRef(false);
  useEffect(() => {
    if (!spokeInitialRef.current && !paused && messages[0]) {
      spokeInitialRef.current = true;
      speak(messages[0].text);
    }
    return () => {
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
    stopMicrophone();
    cancelSpeech();
    const s = sheetRef.current;
    const done: ScanStep = { kind: 'done' };
    setStep(done);
    setPaused(false);
    const q = getStepQuestion(s, done);
    appendMessages({ role: 'assistant', text: q });
    speak(q);
  }, [appendMessages, speak, cancelSpeech, stopMicrophone]);

  const handleSubmit = useCallback((rawText: string) => {
    if (processingLockRef.current) return;
    const text = dedupeConsecutiveWords(rawText);
    if (!text) return;
    processingLockRef.current = true;
    try {
      setInput('');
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
        stopMicrophone();
        cancelSpeech();
        setPaused(true);
        appendMessages({ role: 'user', text }, { role: 'assistant', text: 'Scanning paused. Click Resume whenever you are ready.' });
        return;
      }
      if (parsed.type === 'resume') {
        setPaused(false);
        const q = getStepQuestion(s, curStep);
        appendMessages({ role: 'user', text }, { role: 'assistant', text: `Resuming. ${q}` });
        speak(`Resuming. ${q}`);
        return;
      }
      if (parsed.type === 'stop_mic') {
        stopMicrophone();
        cancelSpeech();
        appendMessages({ role: 'user', text }, { role: 'assistant', text: 'Microphone stopped. Your progress is preserved. Click Start Microphone or type to continue.' });
        return;
      }
      if (parsed.type === 'stop') {
        stopMicrophone();
        cancelSpeech();
        onClose();
        return;
      }
      if (parsed.type === 'add_organ') {
        const blankIdx = findFirstBlankOrganIdx(s);
        if (blankIdx === null) {
          const msg = 'Both available Organ / Mini Chakra rows have already been used on this scanning sheet. I cannot overwrite them or add a third row.';
          appendMessages({ role: 'user', text }, { role: 'warning', text: msg });
          speak(msg);
          return;
        }
        const next: ScanStep = { kind: 'organ_name', organIdx: blankIdx };
        moveToStep(next, getStepQuestion(s, next), text);
        return;
      }
      if (parsed.type === 'wrong_category' || parsed.type === 'unclear') {
        appendMessages({ role: 'user', text }, { role: 'warning', text: parsed.message });
        speak(parsed.message);
        return;
      }
      if (parsed.type === 'organ_decision' && curStep.kind === 'organ_prompt') {
        if (parsed.add) {
          const blankIdx = findFirstBlankOrganIdx(s);
          if (blankIdx === null) {
            const msg = 'Both available Organ / Mini Chakra rows have already been used on this scanning sheet. I cannot overwrite them or add a third row.';
            appendMessages({ role: 'user', text }, { role: 'warning', text: msg });
            speak(msg);
            return;
          }
          const next: ScanStep = { kind: 'organ_name', organIdx: blankIdx };
          moveToStep(next, getStepQuestion(s, next), text);
        } else {
          const next: ScanStep = { kind: 'done' };
          stopMicrophone();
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
          sheetRef.current = virtualSheet;
          const next: ScanStep = { kind: 'field', rowIdx, fieldIdx: 0 };
          const q = getStepQuestion(virtualSheet, next);
          moveToStep(next, `${parsed.name} added. Let's record its scanning results. ${q}`, parsed.name);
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
        sheetRef.current = virtualSheet;
        const next = getNextStep(virtualSheet, curStep);
        if (next.kind === 'done') stopMicrophone();
        const sameRow = next.kind === 'field' && next.rowIdx === curStep.rowIdx;
        const completedName = !sameRow ? getRowDisplayName(virtualSheet.rows[curStep.rowIdx], curStep.rowIdx) : undefined;
        const isOrganRow = targetRow.category === 'organ_mini';
        const nextQ = getStepQuestion(virtualSheet, next, { transitionFrom: completedName, isOrganTransition: isOrganRow });
        const reply = sameRow ? `Good. ${nextQ}` : nextQ;
        moveToStep(next, reply, `${parsed.label} (${parsed.code})`);
      }
    } finally {
      queueMicrotask(() => {
        processingLockRef.current = false;
      });
    }
  }, [paused, appendMessages, speak, cancelSpeech, handleRepeat, handlePrevious, handleSkip, stopMicrophone, onClose, moveToStep, onUpdateRow]);

  handleSubmitRef.current = handleSubmit;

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
      className="no-print acph-card acph-enter rounded-2xl border-teal-200/80 bg-gradient-to-b from-teal-50/50 to-white p-3.5 sm:p-4 space-y-3"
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
              if (!next) cancelSpeech();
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
                stopMicrophone();
                cancelSpeech();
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
              stopMicrophone();
              cancelSpeech();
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
            className={`acph-bubble-in flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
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

      {/* Continuous Microphone Controls + Input row */}
      {!paused && step.kind !== 'done' && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => void mic.startMicrophone()}
                disabled={mic.isSessionActive}
                title={mic.speechSupported ? 'Start continuous listening' : 'Voice recognition unavailable'}
                className="inline-flex items-center gap-1.5 rounded-md bg-emerald-600 px-2.5 py-1.5 text-[11px] font-semibold text-white shadow-xs hover:bg-emerald-700 disabled:opacity-45 disabled:cursor-not-allowed transition-colors"
              >
                <Mic className="h-3.5 w-3.5" />
                Start Microphone
              </button>
              <button
                type="button"
                onClick={() => mic.stopMicrophone()}
                disabled={!mic.isSessionActive}
                className="inline-flex items-center gap-1.5 rounded-md border border-rose-300 bg-rose-50 px-2.5 py-1.5 text-[11px] font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-45 disabled:cursor-not-allowed transition-colors"
              >
                <MicOff className="h-3.5 w-3.5" />
                Stop Microphone
              </button>
            </div>
            <span
              role="status"
              aria-live="polite"
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${MIC_BADGE_STYLE[mic.status]}`}
            >
              {mic.status === 'active' && (
                <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse" aria-hidden="true" />
              )}
              {mic.statusLabel}
            </span>
          </div>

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
              type="submit"
              aria-label="Send answer"
              className="inline-flex shrink-0 items-center gap-1 rounded-md bg-blue-700 px-3 py-2 text-xs font-semibold text-white hover:bg-blue-800"
            >
              <Send className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Send</span>
            </button>
          </form>
        </div>
      )}

      {mic.isSessionActive && mic.isSpeakingTts && (
        <p className="text-[11px] italic text-slate-600" role="status" aria-live="polite">
          AI speaking question — microphone paused to prevent echo…
        </p>
      )}

      {mic.isSessionActive && !mic.isSpeakingTts && (
        <p className="inline-flex items-center gap-2 text-[11px] italic text-teal-800" role="status" aria-live="polite">
          <VoiceWaveform active tone="teal" />
          <span>
            {mic.interimTranscript
              ? `Hearing: “${mic.interimTranscript}”…`
              : 'Listening continuously… speak your answer when ready.'}
          </span>
        </p>
      )}

      {mic.errorMessage && (
        <p className="rounded border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-[11px] text-rose-800" role="alert">
          {mic.errorMessage}
        </p>
      )}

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
