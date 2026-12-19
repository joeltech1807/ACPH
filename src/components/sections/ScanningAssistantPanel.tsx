import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  ChevronLeft,
  History,
  Mic,
  MicOff,
  Pause,
  Play,
  PlusCircle,
  RotateCcw,
  Send,
  SkipForward,
  Square,
  Trash2,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { recordsApi } from '../../api/client';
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

type ScanningSessionStatus = 'active' | 'paused' | 'stopped' | 'completed';

interface ChatMessage {
  id: number;
  role: 'assistant' | 'user' | 'warning';
  text: string;
  timestamp?: string;
}

interface ScanningRecordedEvent {
  timestamp: string;
  rowLabel: string;
  fieldLabel: string;
  value: string;
}

interface ScanningHistorySession {
  sessionId: string;
  startedAt: string;
  updatedAt: string;
  status: ScanningSessionStatus;
  step: ScanStep;
  messages: ChatMessage[];
  events: ScanningRecordedEvent[];
}

interface ScanningAssistantPersistedHistory {
  sheetId: string;
  currentSessionId: string | null;
  step: ScanStep;
  status: ScanningSessionStatus;
  updatedAt: string;
  sessions: ScanningHistorySession[];
}

interface ScanningAssistantPanelProps {
  sheet: ScanningSheet;
  sheetLabel: string;
  recordId?: string;
  isPersistedOnServer?: boolean;
  onUpdateRow: <K extends keyof ScanningRow>(rowId: string, field: K, value: ScanningRow[K]) => void;
  onActiveRowChange: (rowId: string | null) => void;
  onClose: () => void;
}

function storageKey(recordId: string, sheetId: string) {
  return `acph_scan_hist_${recordId || 'local'}_${sheetId}`;
}

function isValidScanStep(s: ScanStep | undefined, rowCount: number): s is ScanStep {
  if (!s || typeof s !== 'object') return false;
  if (s.kind === 'done') return true;
  if (s.kind === 'field') {
    return s.rowIdx >= 0 && s.rowIdx < rowCount && s.fieldIdx >= 0 && s.fieldIdx < SCAN_FIELDS.length;
  }
  if (s.kind === 'organ_prompt' || s.kind === 'organ_name') {
    return s.organIdx === 0 || s.organIdx === 1;
  }
  return false;
}

function loadLocalHistory(recordId: string, sheet: ScanningSheet): ScanningAssistantPersistedHistory | null {
  try {
    const raw = window.localStorage.getItem(storageKey(recordId, sheet.id));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ScanningAssistantPersistedHistory;
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.sessions)) return null;
    if (!isValidScanStep(parsed.step, sheet.rows.length)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function saveLocalHistory(recordId: string, sheetId: string, data: ScanningAssistantPersistedHistory) {
  try {
    window.localStorage.setItem(storageKey(recordId, sheetId), JSON.stringify(data));
  } catch {
    // Ignore quota/storage errors
  }
}

function createFreshSession(initialMessage: string, nowIso: string, step: ScanStep): ScanningHistorySession {
  return {
    sessionId: `scs_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    startedAt: nowIso,
    updatedAt: nowIso,
    status: step.kind === 'done' ? 'completed' : 'active',
    step,
    messages: [{ id: 1, role: 'assistant', text: initialMessage, timestamp: nowIso }],
    events: [],
  };
}

function createInitialHistory(sheet: ScanningSheet): ScanningAssistantPersistedHistory {
  const now = new Date().toISOString();
  const initialStep = findFirstIncompleteStep(sheet);
  const isFresh = initialStep.kind === 'field' && initialStep.rowIdx === 0 && initialStep.fieldIdx === 0;
  const q = getStepQuestion(sheet, initialStep, { isFirstStart: isFresh });
  const session = createFreshSession(q, now, initialStep);
  return {
    sheetId: sheet.id,
    currentSessionId: session.sessionId,
    step: initialStep,
    status: initialStep.kind === 'done' ? 'completed' : 'active',
    updatedAt: now,
    sessions: [session],
  };
}

function capHistory(h: ScanningAssistantPersistedHistory): ScanningAssistantPersistedHistory {
  const sessions = h.sessions.slice(-25).map((s) => ({
    ...s,
    messages: s.messages.slice(-200),
    events: s.events.slice(-200),
  }));
  return { ...h, sessions };
}

function formatTimeShort(iso?: string): string {
  if (!iso) return '';
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.valueOf())) return iso;
    return d.toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

export function hasSavedScanningPosition(sheetId: string, recordId = ''): boolean {
  try {
    return Boolean(
      window.localStorage.getItem(storageKey(recordId, sheetId)) ||
      window.localStorage.getItem(`acph_scan_pos_${sheetId}`),
    );
  } catch {
    return false;
  }
}

export const ScanningAssistantPanel: React.FC<ScanningAssistantPanelProps> = ({
  sheet,
  sheetLabel,
  recordId = '',
  isPersistedOnServer = false,
  onUpdateRow,
  onActiveRowChange,
  onClose,
}) => {
  const processingLockRef = useRef(false);
  const messagesBoxRef = useRef<HTMLDivElement | null>(null);
  const sheetRef = useRef(sheet);
  sheetRef.current = sheet;
  const recordIdRef = useRef(recordId);
  recordIdRef.current = recordId;
  const persistedRef = useRef(isPersistedOnServer);
  persistedRef.current = isPersistedOnServer;
  const handleSubmitRef = useRef<(text: string) => void>(() => {});
  const saveTimerRef = useRef<number | null>(null);
  const dirtyHistoryRef = useRef(false);

  const [history, setHistory] = useState<ScanningAssistantPersistedHistory>(() => {
    const local = loadLocalHistory(recordId, sheet);
    if (local && local.sessions.length > 0) return local;
    return createInitialHistory(sheet);
  });
  const historyRef = useRef(history);
  historyRef.current = history;

  const [showHistoryDrawer, setShowHistoryDrawer] = useState(false);
  const [hasLoadedContextKey, setHasLoadedContextKey] = useState('');
  const [input, setInput] = useState('');
  const [voiceEnabled, setVoiceEnabled] = useState(true);

  const currentSession = useMemo(() => {
    if (history.currentSessionId) {
      const found = history.sessions.find((s) => s.sessionId === history.currentSessionId);
      if (found) return found;
    }
    return history.sessions[history.sessions.length - 1] ?? null;
  }, [history]);

  const step = history.step;
  const status = history.status;
  const paused = status === 'paused' || status === 'stopped';
  const previousSessions = useMemo(
    () => history.sessions.filter((s) => s.sessionId !== currentSession?.sessionId).reverse(),
    [history.sessions, currentSession?.sessionId],
  );
  const hasAnyPriorHistory = history.sessions.length > 1 || (currentSession?.events.length ?? 0) > 0;

  const mic = useContinuousMicrophone({
    onFinalTranscript: (transcript) => handleSubmitRef.current(transcript),
    voiceEnabled,
  });
  const { speak, cancelSpeech, stopMicrophone } = mic;

  const flushHistoryToServer = useCallback(async (targetRecordId: string, targetSheetId: string, payload: ScanningAssistantPersistedHistory) => {
    if (!targetRecordId || !targetSheetId || !persistedRef.current) return;
    try {
      await recordsApi.saveScanningAssistantHistory(targetRecordId, targetSheetId, capHistory(payload));
      dirtyHistoryRef.current = false;
    } catch {
      // Keep local copy; will retry on next change or reload
    }
  }, []);

  const commitHistory = useCallback((
    updater: (prev: ScanningAssistantPersistedHistory) => ScanningAssistantPersistedHistory,
    { flushNow = false }: { flushNow?: boolean } = {},
  ) => {
    const next = capHistory(updater(historyRef.current));
    historyRef.current = next;
    setHistory(next);
    const rid = recordIdRef.current;
    const sid = sheetRef.current.id;
    saveLocalHistory(rid, sid, next);
    dirtyHistoryRef.current = true;
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    if (flushNow && persistedRef.current && rid) {
      void flushHistoryToServer(rid, sid, next);
    } else if (persistedRef.current && rid) {
      saveTimerRef.current = window.setTimeout(() => {
        saveTimerRef.current = null;
        void flushHistoryToServer(rid, sid, historyRef.current);
      }, 350);
    }
  }, [flushHistoryToServer]);

  useEffect(() => {
    if (isPersistedOnServer && dirtyHistoryRef.current && recordId) {
      void flushHistoryToServer(recordId, sheet.id, historyRef.current);
    }
  }, [isPersistedOnServer, recordId, sheet.id, flushHistoryToServer]);

  const contextKey = `${recordId}::${sheet.id}`;
  useEffect(() => {
    let cancelled = false;
    if (hasLoadedContextKey && hasLoadedContextKey !== contextKey) {
      stopMicrophone();
      cancelSpeech();
      setInput('');
      setShowHistoryDrawer(false);
    }

    const s = sheetRef.current;
    const local = loadLocalHistory(recordId, s);
    const localValid = local && local.sessions.length > 0 ? local : null;

    if (hasLoadedContextKey !== contextKey) {
      const initial = localValid ?? createInitialHistory(s);
      historyRef.current = initial;
      setHistory(initial);
      setHasLoadedContextKey(contextKey);
    }

    if (recordId && isPersistedOnServer) {
      recordsApi
        .getScanningAssistantHistory<ScanningAssistantPersistedHistory>(recordId, s.id)
        .then((res) => {
          if (cancelled) return;
          const remote = res.history;
          if (remote && Array.isArray(remote.sessions) && remote.sessions.length > 0 && isValidScanStep(remote.step, s.rows.length)) {
            const current = historyRef.current;
            const remoteTime = Date.parse(remote.updatedAt || '0') || 0;
            const localTime = Date.parse(localValid?.updatedAt || '0') || 0;
            if (!dirtyHistoryRef.current || remoteTime > localTime || remote.sessions.length > current.sessions.length) {
              historyRef.current = remote;
              setHistory(remote);
              saveLocalHistory(recordId, s.id, remote);
            }
          }
        })
        .catch(() => {
          // Ignore network error; local history remains available
        });
    }

    return () => {
      cancelled = true;
    };
  }, [contextKey, recordId, isPersistedOnServer, hasLoadedContextKey, stopMicrophone, cancelSpeech]);

  // Speak initial question once on mount (if not paused)
  const spokeInitialRef = useRef(false);
  useEffect(() => {
    if (!spokeInitialRef.current && !paused && currentSession?.messages[0]) {
      spokeInitialRef.current = true;
      speak(currentSession.messages[0].text);
    }
    return () => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      if (dirtyHistoryRef.current && persistedRef.current && recordIdRef.current) {
        void flushHistoryToServer(recordIdRef.current, sheetRef.current.id, historyRef.current);
      }
      onActiveRowChange(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Notify parent of active row ID for live highlight
  const activeRowIdx = getStepRowIdx(step);
  const activeRow = activeRowIdx !== null ? sheet.rows[activeRowIdx] : undefined;
  useEffect(() => {
    onActiveRowChange(paused ? null : (activeRow?.id ?? null));
  }, [activeRow?.id, paused, onActiveRowChange]);

  useEffect(() => {
    const el = messagesBoxRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [currentSession?.messages.length, showHistoryDrawer]);

  const appendToActiveSession = useCallback((
    newMessages: Array<Omit<ChatMessage, 'id' | 'timestamp'>>,
    options: {
      nextStep?: ScanStep;
      nextStatus?: ScanningSessionStatus;
      event?: Omit<ScanningRecordedEvent, 'timestamp'>;
      flushNow?: boolean;
    } = {},
  ) => {
    const now = new Date().toISOString();
    commitHistory((prev) => {
      const targetId = prev.currentSessionId ?? prev.sessions[prev.sessions.length - 1]?.sessionId;
      const sessions = prev.sessions.map((sess) => {
        if (sess.sessionId !== targetId) return sess;
        let nextMsgId = (sess.messages[sess.messages.length - 1]?.id ?? 0) + 1;
        const added: ChatMessage[] = newMessages.map((m) => ({
          ...m,
          id: nextMsgId++,
          timestamp: now,
        }));
        const events = options.event
          ? [...sess.events, { ...options.event, timestamp: now }]
          : sess.events;
        return {
          ...sess,
          status: options.nextStatus ?? sess.status,
          step: options.nextStep ?? sess.step ?? prev.step,
          updatedAt: now,
          messages: [...sess.messages, ...added],
          events,
        };
      });
      return {
        ...prev,
        step: options.nextStep ?? prev.step,
        status: options.nextStatus ?? prev.status,
        updatedAt: now,
        sessions,
      };
    }, { flushNow: options.flushNow });
  }, [commitHistory]);

  const appendMessages = useCallback((...items: Array<Omit<ChatMessage, 'id'>>) => {
    appendToActiveSession(items);
  }, [appendToActiveSession]);

  const currentFieldKey = getStepFieldKey(step);
  const progress = useMemo(() => computeScanningProgress(sheet, activeRowIdx), [sheet, activeRowIdx]);

  const moveToStep = useCallback((
    next: ScanStep,
    promptText: string,
    userEcho?: string,
    warning?: string,
    event?: Omit<ScanningRecordedEvent, 'timestamp'>,
  ) => {
    const batch: Array<Omit<ChatMessage, 'id' | 'timestamp'>> = [];
    if (userEcho) batch.push({ role: 'user', text: userEcho });
    if (warning) batch.push({ role: 'warning', text: warning });
    batch.push({ role: 'assistant', text: promptText });
    appendToActiveSession(batch, {
      nextStep: next,
      nextStatus: next.kind === 'done' ? 'completed' : 'active',
      event,
    });
    speak(promptText);
  }, [appendToActiveSession, speak]);

  const handleResumeSession = useCallback(() => {
    const s = sheetRef.current;
    const cur = historyRef.current;
    const resumeStep = cur.step.kind === 'done' ? findFirstIncompleteStep(s) : cur.step;
    const q = getStepQuestion(s, resumeStep);
    const reply = resumeStep.kind === 'done' ? q : `Resuming. ${q}`;
    appendToActiveSession([{ role: 'assistant', text: reply }], {
      nextStep: resumeStep,
      nextStatus: resumeStep.kind === 'done' ? 'completed' : 'active',
    });
    speak(reply);
    setShowHistoryDrawer(false);
  }, [appendToActiveSession, speak]);

  const handleStartNewSession = useCallback(() => {
    stopMicrophone();
    cancelSpeech();
    const s = sheetRef.current;
    const now = new Date().toISOString();
    const firstIncomplete = findFirstIncompleteStep(s);
    const startStep: ScanStep = firstIncomplete.kind === 'done' ? { kind: 'field', rowIdx: 0, fieldIdx: 0 } : firstIncomplete;
    const isFresh = startStep.kind === 'field' && startStep.rowIdx === 0 && startStep.fieldIdx === 0;
    const q = getStepQuestion(s, startStep, { isFirstStart: isFresh });
    const newSess = createFreshSession(q, now, startStep);
    commitHistory((prev) => ({
      ...prev,
      currentSessionId: newSess.sessionId,
      step: startStep,
      status: 'active',
      updatedAt: now,
      sessions: [...prev.sessions, newSess],
    }), { flushNow: true });
    setShowHistoryDrawer(false);
    speak(q);
  }, [commitHistory, speak, stopMicrophone, cancelSpeech]);

  const handleRestoreSession = useCallback((sessionId: string) => {
    const target = historyRef.current.sessions.find((s) => s.sessionId === sessionId);
    if (!target) return;
    stopMicrophone();
    cancelSpeech();
    const now = new Date().toISOString();
    const s = sheetRef.current;
    const restoredStep = isValidScanStep(target.step, s.rows.length)
      ? target.step
      : findFirstIncompleteStep(s);
    const restoredStatus: ScanningSessionStatus = restoredStep.kind === 'done' ? 'completed' : 'active';
    const q = getStepQuestion(s, restoredStep);
    const reply = restoredStep.kind === 'done' ? q : `Session restored. ${q}`;
    commitHistory((prev) => {
      const prevId = prev.currentSessionId;
      const sessions = prev.sessions.map((sess) => {
        if (sess.sessionId === sessionId) {
          let nextMsgId = (sess.messages[sess.messages.length - 1]?.id ?? 0) + 1;
          return {
            ...sess,
            status: restoredStatus,
            step: restoredStep,
            updatedAt: now,
            messages: [...sess.messages, { id: nextMsgId++, role: 'assistant' as const, text: reply, timestamp: now }],
          };
        }
        if (sess.sessionId === prevId && sess.status === 'active') {
          return { ...sess, status: 'paused' as const, step: prev.step, updatedAt: now };
        }
        return sess;
      });
      return {
        ...prev,
        currentSessionId: sessionId,
        step: restoredStep,
        status: restoredStatus,
        updatedAt: now,
        sessions,
      };
    }, { flushNow: true });
    speak(reply);
    setShowHistoryDrawer(false);
  }, [commitHistory, stopMicrophone, cancelSpeech, speak]);

  const handleDeleteSession = useCallback((sessionId: string) => {
    stopMicrophone();
    cancelSpeech();
    const s = sheetRef.current;
    commitHistory((prev) => {
      const remaining = prev.sessions.filter((sess) => sess.sessionId !== sessionId);
      if (remaining.length === 0) {
        return createInitialHistory(s);
      }
      if (prev.currentSessionId !== sessionId) {
        return { ...prev, updatedAt: new Date().toISOString(), sessions: remaining };
      }
      const fallback = remaining[remaining.length - 1];
      const nextStep = isValidScanStep(fallback.step, s.rows.length)
        ? fallback.step
        : findFirstIncompleteStep(s);
      return {
        ...prev,
        currentSessionId: fallback.sessionId,
        step: nextStep,
        status: fallback.status,
        updatedAt: new Date().toISOString(),
        sessions: remaining,
      };
    }, { flushNow: true });
  }, [commitHistory, stopMicrophone, cancelSpeech]);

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
    const q = getStepQuestion(s, done);
    appendToActiveSession([{ role: 'assistant', text: q }], {
      nextStep: done,
      nextStatus: 'completed',
      flushNow: true,
    });
    speak(q);
  }, [appendToActiveSession, speak, cancelSpeech, stopMicrophone]);

  const handleSubmit = useCallback((rawText: string) => {
    if (processingLockRef.current) return;
    const text = dedupeConsecutiveWords(rawText);
    if (!text) return;
    processingLockRef.current = true;
    try {
      setInput('');
      const s = sheetRef.current;
      const curStep = historyRef.current.step;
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
        appendToActiveSession(
          [{ role: 'user', text }, { role: 'assistant', text: 'Scanning paused. Click Resume whenever you are ready.' }],
          { nextStatus: 'paused', flushNow: true },
        );
        return;
      }
      if (parsed.type === 'resume') {
        const q = getStepQuestion(s, curStep);
        appendToActiveSession(
          [{ role: 'user', text }, { role: 'assistant', text: `Resuming. ${q}` }],
          { nextStatus: curStep.kind === 'done' ? 'completed' : 'active' },
        );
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
          moveToStep(
            next,
            `${parsed.name} added. Let's record its scanning results. ${q}`,
            parsed.name,
            undefined,
            { rowLabel: `Organ / Mini Chakra ${curStep.organIdx + 1}`, fieldLabel: 'Name', value: parsed.name },
          );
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
        moveToStep(next, reply, `${parsed.label} (${parsed.code})`, undefined, {
          rowLabel: getRowDisplayName(targetRow, curStep.rowIdx),
          fieldLabel: SCAN_FIELD_LABELS[fieldKey],
          value: `${parsed.label} (${parsed.code})`,
        });
      }
    } finally {
      queueMicrotask(() => {
        processingLockRef.current = false;
      });
    }
  }, [appendMessages, appendToActiveSession, speak, cancelSpeech, handleRepeat, handlePrevious, handleSkip, stopMicrophone, onClose, moveToStep, onUpdateRow]);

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
      className="no-print acph-card-luxe acph-enter relative overflow-hidden rounded-2xl p-3.5 sm:p-4 space-y-3"
    >
      <div className="acph-shimmer-bar absolute inset-x-0 top-0 h-[3px]" aria-hidden="true" />
      {/* Top status bar */}
      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-[#E5DCC8] pb-2.5">
        <div className="min-w-0 space-y-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-extrabold uppercase tracking-wider text-[#181510]">
              Scanning Assistant
            </span>
            <span className="rounded-full border border-[#BF9B30]/45 bg-[#FFF5CE] px-2.5 py-0.5 text-[10px] font-bold text-[#6E5410]">
              {sheetLabel}
            </span>
            {paused && (
              <span className="rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-[10px] font-bold uppercase text-amber-800">
                Paused
              </span>
            )}
          </div>
          <p className="text-xs font-semibold text-[#181510]">
            {progress.activeRowLabel ? (
              <>
                {progress.activeRowLabel}
                <span className="font-normal text-[#786E5C]"> · {currentLocationLabel}</span>
              </>
            ) : (
              currentLocationLabel
            )}
          </p>
          <p className="text-[11px] text-[#5C5343]">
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
            onClick={() => setShowHistoryDrawer((v) => !v)}
            className={`acph-btn inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-semibold ${
              showHistoryDrawer
                ? 'border-indigo-400 bg-indigo-50 text-indigo-900'
                : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            <History className="h-3 w-3" />
            Sessions
            {history.sessions.length > 0 ? ` (${history.sessions.length})` : ''}
          </button>
          <button
            type="button"
            onClick={() => {
              const next = !voiceEnabled;
              setVoiceEnabled(next);
              if (!next) cancelSpeech();
            }}
            title={voiceEnabled ? 'Mute spoken questions' : 'Speak questions aloud'}
            aria-label={voiceEnabled ? 'Mute spoken questions' : 'Speak questions aloud'}
            className="acph-btn acph-btn-secondary rounded-lg p-1.5"
          >
            {voiceEnabled ? <Volume2 className="h-3.5 w-3.5 text-[#8E6E1B]" /> : <VolumeX className="h-3.5 w-3.5 text-[#9A8F7A]" />}
          </button>
          <button
            type="button"
            onClick={() => {
              if (paused) {
                handleResumeSession();
              } else {
                stopMicrophone();
                cancelSpeech();
                appendToActiveSession(
                  [{ role: 'assistant', text: 'Scanning paused. Click Resume whenever you are ready.' }],
                  { nextStatus: 'paused', flushNow: true },
                );
              }
            }}
            className="acph-btn acph-btn-secondary inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold"
          >
            {paused ? <Play className="h-3 w-3 text-emerald-700" /> : <Pause className="h-3 w-3 text-[#8E6E1B]" />}
            {paused ? 'Resume' : 'Pause'}
          </button>
          <button
            type="button"
            onClick={handleFinishSheet}
            className="acph-btn inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 py-1.5 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100"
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
            className="acph-btn inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-[11px] font-semibold text-rose-700 hover:bg-rose-100"
          >
            <Square className="h-3 w-3" />
            Stop Scanning
          </button>
        </div>
      </div>

      {/* Progress bar */}
      <div className="acph-progress-track h-1.5 w-full overflow-hidden rounded-full">
        <div
          className="acph-progress-fill-gold h-full transition-all duration-300"
          style={{ width: `${progress.totalRows > 0 ? Math.round((progress.completedRows / progress.totalRows) * 100) : 0}%` }}
        />
      </div>

      {/* Session management bar (Resume Previous / Start New) */}
      {(hasAnyPriorHistory || paused || step.kind === 'done') && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50/90 px-3 py-2 text-[11px]">
          <span className="text-slate-600">
            Session {history.sessions.length}
            {currentSession ? ` · ${currentSession.events.length} field event${currentSession.events.length === 1 ? '' : 's'} recorded` : ''}
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            {paused && (
              <button
                type="button"
                onClick={handleResumeSession}
                className="inline-flex items-center gap-1 rounded border border-emerald-300 bg-emerald-50 px-2.5 py-1 font-semibold text-emerald-800 hover:bg-emerald-100"
              >
                <Play className="h-3 w-3" />
                Resume Previous Session
              </button>
            )}
            <button
              type="button"
              onClick={handleStartNewSession}
              className="inline-flex items-center gap-1 rounded border border-indigo-200 bg-white px-2.5 py-1 font-semibold text-indigo-800 hover:bg-indigo-50"
            >
              <PlusCircle className="h-3 w-3" />
              Start New Session
            </button>
          </div>
        </div>
      )}

      {/* Sessions Drawer (View / Restore / Delete) */}
      {showHistoryDrawer && (
        <div
          aria-label="Scanning Assistant Sessions"
          className="max-h-64 overflow-y-auto rounded-lg border border-indigo-200 bg-white p-3 space-y-3 text-xs"
        >
          <div className="flex items-center justify-between border-b border-slate-200 pb-1.5">
            <h4 className="font-bold text-slate-900">
              Conversation History ({sheetLabel})
            </h4>
            <span className="text-[11px] text-slate-500">
              {history.sessions.length} session{history.sessions.length === 1 ? '' : 's'} stored
            </span>
          </div>

          {[...(currentSession ? [currentSession] : []), ...previousSessions].map((sess, idx) => (
            <div key={sess.sessionId} className="rounded-md border border-slate-200 bg-slate-50/70 p-2.5 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-1 text-[11px]">
                <span className="font-bold text-slate-800">
                  {idx === 0 ? 'Current Session' : `Previous Session ${history.sessions.length - idx}`}
                </span>
                <div className="flex flex-wrap items-center gap-1.5 text-slate-500">
                  <span className="rounded border border-slate-300 bg-white px-1.5 py-0.5 text-[10px] font-semibold uppercase text-slate-700">
                    {sess.status}
                  </span>
                  <span>Updated {formatTimeShort(sess.updatedAt)}</span>
                  {sess.sessionId !== currentSession?.sessionId && (
                    <button
                      type="button"
                      onClick={() => handleRestoreSession(sess.sessionId)}
                      className="inline-flex items-center gap-1 rounded border border-indigo-300 bg-indigo-50 px-2 py-0.5 text-[10px] font-semibold text-indigo-800 hover:bg-indigo-100"
                    >
                      <RotateCcw className="h-2.5 w-2.5" />
                      Restore
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => handleDeleteSession(sess.sessionId)}
                    title="Delete session"
                    aria-label={`Delete ${idx === 0 ? 'Current Session' : `Previous Session ${history.sessions.length - idx}`}`}
                    className="inline-flex items-center gap-1 rounded border border-rose-200 bg-rose-50 px-2 py-0.5 text-[10px] font-semibold text-rose-700 hover:bg-rose-100"
                  >
                    <Trash2 className="h-2.5 w-2.5" />
                    Delete
                  </button>
                </div>
              </div>

              {sess.events.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {sess.events.map((ev, evIdx) => (
                    <span
                      key={evIdx}
                      className="rounded border border-indigo-100 bg-white px-2 py-0.5 text-[10px] font-medium text-slate-800"
                    >
                      {ev.rowLabel} · {ev.fieldLabel}: <strong>{ev.value}</strong>
                    </span>
                  ))}
                </div>
              )}

              <div className="max-h-36 overflow-y-auto space-y-1 border-t border-slate-200 pt-1.5 text-[11px]">
                {sess.messages.map((m) => (
                  <p key={m.id} className="leading-snug text-slate-700">
                    <span className={`font-bold ${m.role === 'user' ? 'text-indigo-800' : m.role === 'warning' ? 'text-amber-800' : 'text-slate-900'}`}>
                      {m.role === 'user' ? 'Healer' : m.role === 'warning' ? 'Validation' : 'Assistant'}:
                    </span>{' '}
                    {m.text}
                  </p>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Compact conversation transcript */}
      <div ref={messagesBoxRef} className="max-h-40 overflow-y-auto rounded-xl border border-[#E5DCC8] bg-white p-2.5 space-y-2 text-xs">
        {(currentSession?.messages ?? []).map((m) => (
          <div
            key={m.id}
            className={`acph-bubble-in flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
          >
            <div
              className={`max-w-[90%] rounded-xl px-3 py-1.5 leading-relaxed ${
                m.role === 'user'
                  ? 'acph-btn-dark text-[#FAF6EC] font-semibold'
                  : m.role === 'warning'
                    ? 'border border-[#F1B501]/55 bg-[#FFF5CE] text-[#6E5410] font-medium'
                    : 'border border-[#E5DCC8] bg-[#FAF6EC] text-[#181510]'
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
              className={`acph-btn rounded-xl border px-3 py-1.5 text-xs font-semibold ${
                opt.tone === 'primary'
                  ? 'acph-btn-gold font-bold'
                  : opt.tone === 'option'
                    ? 'border-[#BF9B30]/45 bg-white text-[#181510] hover:border-[#BF9B30] hover:bg-[#FFF6D6]'
                    : 'acph-btn-secondary'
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
              className="acph-btn acph-btn-gold inline-flex shrink-0 items-center gap-1 rounded-xl px-3.5 py-2 text-xs font-bold"
            >
              <Send className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Send</span>
            </button>
          </form>
        </div>
      )}

      {mic.isSessionActive && mic.isSpeakingTts && (
        <p className="text-[11px] italic text-[#786E5C]" role="status" aria-live="polite">
          AI speaking question — microphone paused to prevent echo…
        </p>
      )}

      {mic.isSessionActive && !mic.isSpeakingTts && (
        <p className="inline-flex items-center gap-2 text-[11px] italic font-medium text-[#6E5410]" role="status" aria-live="polite">
          <VoiceWaveform active tone="gold" />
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
