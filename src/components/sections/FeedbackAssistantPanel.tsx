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
  Undo2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { recordsApi } from '../../api/client';
import type { FeedbackRatingEntry, FeedbackSheet } from '../../types/healingRecord';
import { FIXED_FEEDBACK_ROWS } from '../../utils/recordFactory';
import {
  FEEDBACK_FIELDS,
  computeFeedbackProgress,
  findFirstIncompleteFeedbackStep,
  getFeedbackStepQuestion,
  getFieldLabel,
  getNextFeedbackStep,
  getPreviousFeedbackStep,
  getStepRowIdx,
  getSymptomNameAtField,
  parseFeedbackResponse,
  sanitizeFeedbackTranscript,
  type FeedbackAssistantPersistedHistory,
  type FeedbackChatMessage,
  type FeedbackFieldKey,
  type FeedbackHistorySession,
  type FeedbackRecordedEvent,
  type FeedbackSessionStatus,
  type FeedbackStep,
} from '../../utils/feedbackAssistantEngine';

interface FeedbackAssistantPanelProps {
  recordId: string;
  isPersistedOnServer: boolean;
  sheet: FeedbackSheet;
  sheetLabel: string;
  symptomNames: readonly [string, string, string, string];
  onUpdateEntry: (entryId: string, updater: (entry: FeedbackRatingEntry) => FeedbackRatingEntry) => void;
  onActiveRowChange: (rowId: string | null) => void;
  onClose: () => void;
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

function localKey(recordId: string, sheetId: string): string {
  return `acph_fb_hist_${recordId}_${sheetId}`;
}

function loadLocalHistory(recordId: string, sheetId: string): FeedbackAssistantPersistedHistory | null {
  if (!recordId || !sheetId) return null;
  try {
    const raw = window.localStorage.getItem(localKey(recordId, sheetId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as FeedbackAssistantPersistedHistory;
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.sessions)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function saveLocalHistory(recordId: string, sheetId: string, data: FeedbackAssistantPersistedHistory) {
  if (!recordId || !sheetId) return;
  try {
    window.localStorage.setItem(localKey(recordId, sheetId), JSON.stringify(data));
  } catch {
    // Ignore storage quota errors
  }
}

function isValidStep(step: FeedbackStep | undefined | null, rowCount: number): step is FeedbackStep {
  if (!step || typeof step !== 'object') return false;
  if (step.kind === 'done') return true;
  if (step.kind === 'field') {
    return step.rowIdx >= 0 && step.rowIdx < rowCount && step.fieldIdx >= 0 && step.fieldIdx < FEEDBACK_FIELDS.length;
  }
  if (step.kind === 'confirm_date') {
    return step.rowIdx >= 0 && step.rowIdx < rowCount && Boolean(step.iso && step.dmy);
  }
  if (step.kind === 'continue_row') {
    return step.completedRowIdx >= 0 && step.completedRowIdx < rowCount;
  }
  return false;
}

function createFreshSession(initialMessage: string, nowIso: string): FeedbackHistorySession {
  return {
    sessionId: `fbs_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    startedAt: nowIso,
    updatedAt: nowIso,
    status: 'active',
    messages: [{ id: 1, role: 'assistant', text: initialMessage, timestamp: nowIso }],
    events: [],
  };
}

function createInitialHistory(
  sheet: FeedbackSheet,
  symptoms: readonly [string, string, string, string],
): FeedbackAssistantPersistedHistory {
  const now = new Date().toISOString();
  const initialStep = findFirstIncompleteFeedbackStep(sheet, symptoms);
  const isFresh = initialStep.kind === 'field' && initialStep.rowIdx === 0 && initialStep.fieldIdx === 0;
  const q = getFeedbackStepQuestion(sheet, initialStep, symptoms, { isFirstStart: isFresh });
  const session = createFreshSession(q, now);
  return {
    sheetId: sheet.id,
    currentSessionId: session.sessionId,
    step: initialStep,
    status: initialStep.kind === 'done' ? 'completed' : 'active',
    lastEnteredStep: null,
    updatedAt: now,
    sessions: [session],
  };
}

function capHistory(h: FeedbackAssistantPersistedHistory): FeedbackAssistantPersistedHistory {
  const sessions = h.sessions.slice(-25).map((s) => ({
    ...s,
    messages: s.messages.slice(-200),
    events: s.events.slice(-200),
  }));
  return { ...h, sessions };
}

function formatTimeShort(iso: string): string {
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.valueOf())) return iso;
    return d.toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

const SCALE_BUTTONS = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10'] as const;

export const FeedbackAssistantPanel: React.FC<FeedbackAssistantPanelProps> = ({
  recordId,
  isPersistedOnServer,
  sheet,
  sheetLabel,
  symptomNames,
  onUpdateEntry,
  onActiveRowChange,
  onClose,
}) => {
  const recognitionRef = useRef<InstanceType<SpeechRecognitionCtor> | null>(null);
  const sessionIdRef = useRef(0);
  const committedSegmentsRef = useRef<Set<string>>(new Set());
  const processingLockRef = useRef(false);
  const messagesBoxRef = useRef<HTMLDivElement | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const dirtyHistoryRef = useRef(false);

  const sheetRef = useRef(sheet);
  sheetRef.current = sheet;
  const symptomsRef = useRef(symptomNames);
  symptomsRef.current = symptomNames;
  const recordIdRef = useRef(recordId);
  recordIdRef.current = recordId;
  const persistedRef = useRef(isPersistedOnServer);
  persistedRef.current = isPersistedOnServer;

  const [history, setHistory] = useState<FeedbackAssistantPersistedHistory>(() => {
    const local = loadLocalHistory(recordId, sheet.id);
    if (local && local.sessions.length > 0 && isValidStep(local.step, Math.min(sheet.entries.length, FIXED_FEEDBACK_ROWS))) {
      return local;
    }
    return createInitialHistory(sheet, symptomNames);
  });
  const historyRef = useRef(history);
  historyRef.current = history;

  const [input, setInput] = useState('');
  const [interimTranscript, setInterimTranscript] = useState('');
  const [voiceEnabled, setVoiceEnabled] = useState(true);
  const [listening, setListening] = useState(false);
  const [micNote, setMicNote] = useState('');
  const [showHistoryDrawer, setShowHistoryDrawer] = useState(false);
  const [loadingRemote, setLoadingRemote] = useState(false);
  const [hasLoadedContextKey, setHasLoadedContextKey] = useState('');

  const speechSupported = useMemo(() => Boolean(getSpeechRecognitionCtor()), []);

  const currentSession = useMemo(() => {
    if (history.currentSessionId) {
      const found = history.sessions.find((s) => s.sessionId === history.currentSessionId);
      if (found) return found;
    }
    return history.sessions[history.sessions.length - 1] ?? null;
  }, [history]);

  const step = history.step;
  const status = history.status;
  const isPausedOrStopped = status === 'paused' || status === 'stopped';
  const previousSessions = useMemo(
    () => history.sessions.filter((s) => s.sessionId !== currentSession?.sessionId).reverse(),
    [history.sessions, currentSession?.sessionId],
  );
  const hasAnyPriorHistory = history.sessions.length > 1 || (currentSession?.events.length ?? 0) > 0;

  const speak = useCallback((text: string) => {
    if (!voiceEnabled || typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(text);
      utter.lang = 'en-IN';
      utter.rate = 1.02;
      window.speechSynthesis.speak(utter);
    } catch {
      // Ignore synthesis errors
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

  const flushHistoryToServer = useCallback(async (targetRecordId: string, targetSheetId: string, payload: FeedbackAssistantPersistedHistory) => {
    if (!targetRecordId || !targetSheetId || !persistedRef.current) return;
    try {
      await recordsApi.saveFeedbackAssistantHistory(targetRecordId, targetSheetId, capHistory(payload));
      dirtyHistoryRef.current = false;
    } catch {
      // Keep local copy; will retry on next change or reload
    }
  }, []);

  const commitHistory = useCallback((
    updater: (prev: FeedbackAssistantPersistedHistory) => FeedbackAssistantPersistedHistory,
    { flushNow = false }: { flushNow?: boolean } = {},
  ) => {
    setHistory((prev) => {
      const next = capHistory(updater(prev));
      historyRef.current = next;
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
      return next;
    });
  }, [flushHistoryToServer]);

  // Flush pending local history when a brand-new record finishes its first server save
  useEffect(() => {
    if (isPersistedOnServer && dirtyHistoryRef.current && recordId) {
      void flushHistoryToServer(recordId, sheet.id, historyRef.current);
    }
  }, [isPersistedOnServer, recordId, sheet.id, flushHistoryToServer]);

  // Load independent history whenever (recordId, sheet.id) changes
  const contextKey = `${recordId}::${sheet.id}`;
  useEffect(() => {
    let cancelled = false;
    if (hasLoadedContextKey && hasLoadedContextKey !== contextKey) {
      stopListening();
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
      setInput('');
      setMicNote('');
      setShowHistoryDrawer(false);
    }

    const s = sheetRef.current;
    const syms = symptomsRef.current;
    const local = loadLocalHistory(recordId, s.id);
    const localValid = local && local.sessions.length > 0 && isValidStep(local.step, Math.min(s.entries.length, FIXED_FEEDBACK_ROWS))
      ? local
      : null;

    if (hasLoadedContextKey !== contextKey) {
      const initial = localValid ?? createInitialHistory(s, syms);
      historyRef.current = initial;
      setHistory(initial);
      setHasLoadedContextKey(contextKey);
    }

    if (recordId && isPersistedOnServer) {
      setLoadingRemote(true);
      recordsApi
        .getFeedbackAssistantHistory<FeedbackAssistantPersistedHistory>(recordId, s.id)
        .then((res) => {
          if (cancelled) return;
          const remote = res.history;
          if (remote && Array.isArray(remote.sessions) && remote.sessions.length > 0 && isValidStep(remote.step, Math.min(s.entries.length, FIXED_FEEDBACK_ROWS))) {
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
        })
        .finally(() => {
          if (!cancelled) setLoadingRemote(false);
        });
    }

    return () => {
      cancelled = true;
    };
  }, [contextKey, recordId, isPersistedOnServer, hasLoadedContextKey, stopListening]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      stopListening();
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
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

  // Notify parent of active row for highlight
  const activeRowIdx = getStepRowIdx(step);
  const activeEntry = activeRowIdx !== null ? sheet.entries[activeRowIdx] : undefined;
  useEffect(() => {
    onActiveRowChange(isPausedOrStopped || step.kind === 'done' ? null : (activeEntry?.id ?? null));
  }, [activeEntry?.id, isPausedOrStopped, step.kind, onActiveRowChange]);

  // Keep transcript scrolled to bottom without smooth scrolling the outer page
  useEffect(() => {
    const el = messagesBoxRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [currentSession?.messages.length, showHistoryDrawer]);

  const progress = useMemo(
    () => computeFeedbackProgress(sheet, symptomNames, activeRowIdx),
    [sheet, symptomNames, activeRowIdx],
  );

  const appendToActiveSession = useCallback((
    newMessages: Array<Omit<FeedbackChatMessage, 'id' | 'timestamp'>>,
    options: {
      nextStep?: FeedbackStep;
      nextStatus?: FeedbackSessionStatus;
      lastEnteredStep?: { rowIdx: number; fieldIdx: number } | null;
      event?: Omit<FeedbackRecordedEvent, 'timestamp'>;
      flushNow?: boolean;
    } = {},
  ) => {
    const now = new Date().toISOString();
    commitHistory((prev) => {
      const targetId = prev.currentSessionId ?? prev.sessions[prev.sessions.length - 1]?.sessionId;
      const sessions = prev.sessions.map((sess) => {
        if (sess.sessionId !== targetId) return sess;
        let nextMsgId = (sess.messages[sess.messages.length - 1]?.id ?? 0) + 1;
        const added: FeedbackChatMessage[] = newMessages.map((m) => ({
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
          updatedAt: now,
          messages: [...sess.messages, ...added],
          events,
        };
      });
      return {
        ...prev,
        step: options.nextStep ?? prev.step,
        status: options.nextStatus ?? prev.status,
        lastEnteredStep: options.lastEnteredStep !== undefined ? options.lastEnteredStep : prev.lastEnteredStep,
        updatedAt: now,
        sessions,
      };
    }, { flushNow: options.flushNow });
  }, [commitHistory]);

  const applyFieldValue = useCallback((rowIdx: number, field: FeedbackFieldKey, value: string): FeedbackSheet => {
    const s = sheetRef.current;
    const target = s.entries[rowIdx];
    if (!target) return s;
    const updater = (entry: FeedbackRatingEntry): FeedbackRatingEntry => {
      if (field === 'healingNo') return { ...entry, healingNo: value };
      if (field === 'healingDate') return { ...entry, healingDate: value };
      const colIdx = Number(field.replace('scale', '')) as 0 | 1 | 2 | 3;
      const nextScales = [...entry.scales] as [string, string, string, string];
      nextScales[colIdx] = value;
      return { ...entry, scales: nextScales };
    };
    onUpdateEntry(target.id, updater);
    const virtualSheet: FeedbackSheet = {
      ...s,
      entries: s.entries.map((e, i) => (i === rowIdx ? updater(e) : e)),
    };
    sheetRef.current = virtualSheet;
    return virtualSheet;
  }, [onUpdateEntry]);

  const handleStop = useCallback((userEcho?: string) => {
    stopListening();
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    const msg = 'Assistant stopped. All previously recorded answers have been preserved and unanswered fields remain blank. Click Resume whenever you are ready to continue.';
    const batch: Array<Omit<FeedbackChatMessage, 'id' | 'timestamp'>> = [];
    if (userEcho) batch.push({ role: 'user', text: userEcho });
    batch.push({ role: 'assistant', text: msg });
    appendToActiveSession(batch, { nextStatus: 'stopped', flushNow: true });
  }, [appendToActiveSession, stopListening]);

  const handlePause = useCallback((userEcho?: string) => {
    stopListening();
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    const msg = 'Feedback assistant paused. Progress is saved. Click Resume whenever you are ready.';
    const batch: Array<Omit<FeedbackChatMessage, 'id' | 'timestamp'>> = [];
    if (userEcho) batch.push({ role: 'user', text: userEcho });
    batch.push({ role: 'assistant', text: msg });
    appendToActiveSession(batch, { nextStatus: 'paused', flushNow: true });
  }, [appendToActiveSession, stopListening]);

  const handleResume = useCallback((userEcho?: string) => {
    const s = sheetRef.current;
    const syms = symptomsRef.current;
    const cur = historyRef.current;
    const resumeStep = cur.step.kind === 'done'
      ? findFirstIncompleteFeedbackStep(s, syms)
      : cur.step;
    const q = getFeedbackStepQuestion(s, resumeStep, syms);
    const reply = resumeStep.kind === 'done' ? q : `Resuming. ${q}`;
    const batch: Array<Omit<FeedbackChatMessage, 'id' | 'timestamp'>> = [];
    if (userEcho) batch.push({ role: 'user', text: userEcho });
    batch.push({ role: 'assistant', text: reply });
    appendToActiveSession(batch, {
      nextStep: resumeStep,
      nextStatus: resumeStep.kind === 'done' ? 'completed' : 'active',
    });
    speak(reply);
    setShowHistoryDrawer(false);
  }, [appendToActiveSession, speak]);

  const handleStartNewSession = useCallback(() => {
    stopListening();
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    const s = sheetRef.current;
    const syms = symptomsRef.current;
    const now = new Date().toISOString();
    const firstIncomplete = findFirstIncompleteFeedbackStep(s, syms);
    const startStep: FeedbackStep = firstIncomplete.kind === 'done' ? { kind: 'field', rowIdx: 0, fieldIdx: 0 } : firstIncomplete;
    const isFresh = startStep.kind === 'field' && startStep.rowIdx === 0 && startStep.fieldIdx === 0;
    const q = getFeedbackStepQuestion(s, startStep, syms, { isFirstStart: isFresh });
    const newSess = createFreshSession(q, now);
    commitHistory((prev) => ({
      ...prev,
      currentSessionId: newSess.sessionId,
      step: startStep,
      status: 'active',
      lastEnteredStep: null,
      updatedAt: now,
      // Archive prior sessions intact without erasing them
      sessions: [...prev.sessions, newSess],
    }), { flushNow: true });
    setShowHistoryDrawer(false);
    speak(q);
  }, [commitHistory, speak, stopListening]);

  const handleRepeat = useCallback(() => {
    const q = getFeedbackStepQuestion(sheetRef.current, historyRef.current.step, symptomsRef.current);
    appendToActiveSession([{ role: 'assistant', text: q }]);
    speak(q);
  }, [appendToActiveSession, speak]);

  const handlePrevious = useCallback((userEcho?: string) => {
    const prevStep = getPreviousFeedbackStep(historyRef.current.step);
    const q = getFeedbackStepQuestion(sheetRef.current, prevStep, symptomsRef.current);
    const reply = `Going back. ${q}`;
    const batch: Array<Omit<FeedbackChatMessage, 'id' | 'timestamp'>> = [];
    if (userEcho) batch.push({ role: 'user', text: userEcho });
    batch.push({ role: 'assistant', text: reply });
    appendToActiveSession(batch, { nextStep: prevStep, nextStatus: 'active' });
    speak(reply);
  }, [appendToActiveSession, speak]);

  const handleCorrectLast = useCallback((userEcho?: string) => {
    const last = historyRef.current.lastEnteredStep;
    const targetStep: FeedbackStep = last
      ? { kind: 'field', rowIdx: last.rowIdx, fieldIdx: last.fieldIdx }
      : getPreviousFeedbackStep(historyRef.current.step);
    const label = targetStep.kind === 'field'
      ? getFieldLabel(FEEDBACK_FIELDS[targetStep.fieldIdx], symptomsRef.current)
      : 'the previous entry';
    const q = getFeedbackStepQuestion(sheetRef.current, targetStep, symptomsRef.current);
    const reply = `Okay, let's correct ${label}. ${q}`;
    const batch: Array<Omit<FeedbackChatMessage, 'id' | 'timestamp'>> = [];
    if (userEcho) batch.push({ role: 'user', text: userEcho });
    batch.push({ role: 'assistant', text: reply });
    appendToActiveSession(batch, { nextStep: targetStep, nextStatus: 'active' });
    speak(reply);
  }, [appendToActiveSession, speak]);

  const handleSkip = useCallback((userEcho?: string) => {
    const s = sheetRef.current;
    const syms = symptomsRef.current;
    const cur = historyRef.current.step;
    if (cur.kind === 'done') return;

    let skippedEvent: Omit<FeedbackRecordedEvent, 'timestamp'> | undefined;
    if (cur.kind === 'field') {
      const field = FEEDBACK_FIELDS[cur.fieldIdx];
      skippedEvent = {
        rowIdx: cur.rowIdx,
        healingNo: s.entries[cur.rowIdx]?.healingNo || undefined,
        field,
        label: getFieldLabel(field, syms),
        value: '',
        skipped: true,
      };
    } else if (cur.kind === 'confirm_date') {
      skippedEvent = {
        rowIdx: cur.rowIdx,
        healingNo: s.entries[cur.rowIdx]?.healingNo || undefined,
        field: 'healingDate',
        label: 'Healing Date',
        value: '',
        skipped: true,
      };
    }

    const next = getNextFeedbackStep(s, cur);
    const q = getFeedbackStepQuestion(s, next, syms, { recordedPrefix: 'Skipped (left blank).' });
    appendToActiveSession(
      [{ role: 'user', text: userEcho ?? 'Skip' }, { role: 'assistant', text: q }],
      {
        nextStep: next,
        nextStatus: next.kind === 'done' ? 'completed' : 'active',
        event: skippedEvent,
      },
    );
    speak(q);
  }, [appendToActiveSession, speak]);

  const handleFinish = useCallback((userEcho?: string) => {
    stopListening();
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    const prog = computeFeedbackProgress(sheetRef.current, symptomsRef.current, null);
    const msg = `Feedback session ended. ${prog.completedRows} of ${prog.totalRows} rows are completed on ${sheetLabel}. You can reopen the assistant anytime to review history or continue.`;
    const batch: Array<Omit<FeedbackChatMessage, 'id' | 'timestamp'>> = [];
    if (userEcho) batch.push({ role: 'user', text: userEcho });
    batch.push({ role: 'assistant', text: msg });
    appendToActiveSession(batch, { nextStep: { kind: 'done' }, nextStatus: 'completed', flushNow: true });
    speak(msg);
  }, [appendToActiveSession, sheetLabel, speak, stopListening]);

  const handleSubmit = useCallback((rawText: string) => {
    if (processingLockRef.current) return;
    const curStep = historyRef.current.step;
    const sanitized = sanitizeFeedbackTranscript(rawText, curStep);
    if (!sanitized) return;
    processingLockRef.current = true;
    try {
      setInput('');
      setInterimTranscript('');
      setMicNote('');
      const s = sheetRef.current;
      const syms = symptomsRef.current;
      const parsed = parseFeedbackResponse(sanitized, curStep, syms);

      if (parsed.type === 'stop') { handleStop(sanitized); return; }
      if (parsed.type === 'pause') { handlePause(sanitized); return; }
      if (parsed.type === 'resume') { handleResume(sanitized); return; }
      if (parsed.type === 'repeat') { handleRepeat(); return; }
      if (parsed.type === 'previous') { handlePrevious(sanitized); return; }
      if (parsed.type === 'correct') { handleCorrectLast(sanitized); return; }
      if (parsed.type === 'skip') { handleSkip(sanitized); return; }
      if (parsed.type === 'finish') { handleFinish(sanitized); return; }

      if (parsed.type === 'invalid') {
        appendToActiveSession(
          [{ role: 'user', text: sanitized }, { role: 'warning', text: parsed.message }],
          { nextStatus: 'active' },
        );
        speak(parsed.message);
        return;
      }

      // Date confirmation step
      if (curStep.kind === 'confirm_date') {
        if (parsed.type === 'confirm_yes' || parsed.type === 'confirm_alt') {
          const useAlt = parsed.type === 'confirm_alt' && curStep.altIso && curStep.altDmy && curStep.altSpoken;
          const iso = useAlt ? curStep.altIso! : curStep.iso;
          const dmy = useAlt ? curStep.altDmy! : curStep.dmy;
          const spoken = useAlt ? curStep.altSpoken! : curStep.spoken;
          const virtual = applyFieldValue(curStep.rowIdx, 'healingDate', iso);
          const next: FeedbackStep = { kind: 'field', rowIdx: curStep.rowIdx, fieldIdx: 2 };
          const q = getFeedbackStepQuestion(virtual, next, syms, {
            recordedPrefix: `Healing date ${dmy} (${spoken}) saved.`,
          });
          appendToActiveSession(
            [{ role: 'user', text: sanitized }, { role: 'assistant', text: q }],
            {
              nextStep: next,
              nextStatus: 'active',
              lastEnteredStep: { rowIdx: curStep.rowIdx, fieldIdx: 1 },
              event: {
                rowIdx: curStep.rowIdx,
                healingNo: virtual.entries[curStep.rowIdx]?.healingNo || undefined,
                field: 'healingDate',
                label: 'Healing Date',
                value: iso,
                display: dmy,
              },
            },
          );
          speak(q);
          return;
        }
        if (parsed.type === 'confirm_no') {
          const retryStep: FeedbackStep = { kind: 'field', rowIdx: curStep.rowIdx, fieldIdx: 1 };
          const q = 'Okay, please say or type the correct healing date.';
          appendToActiveSession(
            [{ role: 'user', text: sanitized }, { role: 'assistant', text: q }],
            { nextStep: retryStep, nextStatus: 'active' },
          );
          speak(q);
          return;
        }
        if (parsed.type === 'date') {
          const d = parsed.date;
          const confirmStep: FeedbackStep = {
            kind: 'confirm_date',
            rowIdx: curStep.rowIdx,
            iso: d.iso,
            dmy: d.dmy,
            spoken: d.spoken,
            ambiguous: d.ambiguous,
            altIso: d.altIso,
            altDmy: d.altDmy,
            altSpoken: d.altSpoken,
          };
          const q = getFeedbackStepQuestion(s, confirmStep, syms);
          appendToActiveSession(
            [{ role: 'user', text: sanitized }, { role: 'assistant', text: q }],
            { nextStep: confirmStep, nextStatus: 'active' },
          );
          speak(q);
          return;
        }
      }

      // Continue to next row prompt
      if (curStep.kind === 'continue_row') {
        if (parsed.type === 'confirm_yes') {
          const next = getNextFeedbackStep(s, curStep);
          const q = getFeedbackStepQuestion(s, next, syms);
          appendToActiveSession(
            [{ role: 'user', text: sanitized }, { role: 'assistant', text: q }],
            { nextStep: next, nextStatus: next.kind === 'done' ? 'completed' : 'active' },
          );
          speak(q);
          return;
        }
        if (parsed.type === 'confirm_no') {
          const next = getNextFeedbackStep(s, curStep);
          const msg = 'Okay, paused here. Your completed entries are saved. Click Resume whenever you want to enter the next healing entry.';
          appendToActiveSession(
            [{ role: 'user', text: sanitized }, { role: 'assistant', text: msg }],
            { nextStep: next, nextStatus: 'paused', flushNow: true },
          );
          speak(msg);
          return;
        }
      }

      // Field entries
      if (curStep.kind === 'field') {
        const field = FEEDBACK_FIELDS[curStep.fieldIdx];
        if (field === 'healingNo' && parsed.type === 'healing_no') {
          const virtual = applyFieldValue(curStep.rowIdx, 'healingNo', parsed.value);
          const next: FeedbackStep = { kind: 'field', rowIdx: curStep.rowIdx, fieldIdx: 1 };
          const q = getFeedbackStepQuestion(virtual, next, syms, {
            recordedPrefix: `Healing number ${parsed.value} recorded.`,
          });
          appendToActiveSession(
            [{ role: 'user', text: parsed.value }, { role: 'assistant', text: q }],
            {
              nextStep: next,
              nextStatus: 'active',
              lastEnteredStep: { rowIdx: curStep.rowIdx, fieldIdx: 0 },
              event: {
                rowIdx: curStep.rowIdx,
                healingNo: parsed.value,
                field: 'healingNo',
                label: 'Healing Number',
                value: parsed.value,
              },
            },
          );
          speak(q);
          return;
        }

        if (field === 'healingDate' && parsed.type === 'date') {
          const d = parsed.date;
          const confirmStep: FeedbackStep = {
            kind: 'confirm_date',
            rowIdx: curStep.rowIdx,
            iso: d.iso,
            dmy: d.dmy,
            spoken: d.spoken,
            ambiguous: d.ambiguous,
            altIso: d.altIso,
            altDmy: d.altDmy,
            altSpoken: d.altSpoken,
          };
          const q = getFeedbackStepQuestion(s, confirmStep, syms);
          appendToActiveSession(
            [{ role: 'user', text: sanitized }, { role: 'assistant', text: q }],
            { nextStep: confirmStep, nextStatus: 'active' },
          );
          speak(q);
          return;
        }

        if (field.startsWith('scale') && parsed.type === 'rating') {
          const sIdx = Number(field.replace('scale', ''));
          const virtual = applyFieldValue(curStep.rowIdx, field, parsed.value);
          const hNo = virtual.entries[curStep.rowIdx]?.healingNo || String(curStep.rowIdx + 1);
          const next = getNextFeedbackStep(virtual, curStep, hNo);
          const prefix = `Good. Symptom ${sIdx + 1} recorded as ${parsed.value}.`;
          const q = getFeedbackStepQuestion(virtual, next, syms, {
            recordedPrefix: next.kind === 'continue_row' ? undefined : prefix,
          });
          appendToActiveSession(
            [{ role: 'user', text: parsed.value }, { role: 'assistant', text: q }],
            {
              nextStep: next,
              nextStatus: next.kind === 'done' ? 'completed' : 'active',
              lastEnteredStep: { rowIdx: curStep.rowIdx, fieldIdx: curStep.fieldIdx },
              event: {
                rowIdx: curStep.rowIdx,
                healingNo: virtual.entries[curStep.rowIdx]?.healingNo || undefined,
                field,
                label: getFieldLabel(field, syms),
                value: parsed.value,
              },
              flushNow: next.kind === 'continue_row' || next.kind === 'done',
            },
          );
          speak(q);
        }
      }
    } finally {
      queueMicrotask(() => {
        processingLockRef.current = false;
      });
    }
  }, [
    appendToActiveSession,
    applyFieldValue,
    handleCorrectLast,
    handleFinish,
    handlePause,
    handlePrevious,
    handleRepeat,
    handleResume,
    handleSkip,
    handleStop,
    speak,
  ]);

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
      setMicNote('Voice input is not supported in this browser. Type your answer or use the quick buttons below.');
      return;
    }
    setMicNote('');
    setInterimTranscript('');
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    const mySessionId = ++sessionIdRef.current;
    let sessionCommitted = false;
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

  const currentFieldKey = step.kind === 'field' ? FEEDBACK_FIELDS[step.fieldIdx] : null;
  const isEmptySymptomStep = Boolean(
    currentFieldKey && currentFieldKey.startsWith('scale') && !getSymptomNameAtField(currentFieldKey, symptomNames),
  );

  const locationLabel =
    step.kind === 'field' && currentFieldKey
      ? `Row ${step.rowIdx + 1} of ${progress.totalRows} · ${getFieldLabel(currentFieldKey, symptomNames)}`
      : step.kind === 'confirm_date'
        ? `Row ${step.rowIdx + 1} of ${progress.totalRows} · Confirm Healing Date`
        : step.kind === 'continue_row'
          ? `Row ${step.completedRowIdx + 1} completed`
          : 'All 12 rows finished';

  const statusBadge =
    status === 'paused'
      ? { label: 'Paused', cls: 'border-amber-300 bg-amber-50 text-amber-800' }
      : status === 'stopped'
        ? { label: 'Stopped', cls: 'border-rose-300 bg-rose-50 text-rose-800' }
        : status === 'completed'
          ? { label: 'Completed', cls: 'border-emerald-300 bg-emerald-50 text-emerald-800' }
          : { label: 'Active', cls: 'border-blue-200 bg-blue-50 text-blue-800' };

  return (
    <section
      aria-label="Guided Feedback Assistant"
      className="no-print scroll-mb-28 rounded-xl border border-indigo-200 bg-gradient-to-b from-indigo-50/70 to-white p-3.5 sm:p-4 shadow-sm space-y-3"
    >
      {/* Header & Controls */}
      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-indigo-100 pb-2.5">
        <div className="min-w-0 space-y-0.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs font-bold uppercase tracking-wider text-indigo-950">
              Feedback Assistant
            </span>
            <span className="rounded-full border border-indigo-200 bg-white px-2 py-0.5 text-[10px] font-semibold text-indigo-800">
              {sheetLabel}
            </span>
            <span className={`rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase ${statusBadge.cls}`}>
              {statusBadge.label}
            </span>
            {loadingRemote && (
              <span className="text-[10px] text-slate-500">Syncing history…</span>
            )}
          </div>
          <p className="text-xs font-semibold text-slate-900">{locationLabel}</p>
          <p className="text-[11px] text-slate-600">
            Progress: <strong>{progress.completedRows} of {progress.totalRows}</strong> rows completed
            {history.updatedAt ? ` · Last updated ${formatTimeShort(history.updatedAt)}` : ''}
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
            {voiceEnabled ? <Volume2 className="h-3.5 w-3.5 text-indigo-700" /> : <VolumeX className="h-3.5 w-3.5 text-slate-400" />}
          </button>
          <button
            type="button"
            onClick={() => setShowHistoryDrawer((v) => !v)}
            className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1.5 text-[11px] font-semibold ${
              showHistoryDrawer
                ? 'border-indigo-600 bg-indigo-600 text-white'
                : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            <History className="h-3 w-3" />
            View Previous History
            {history.sessions.length > 1 ? ` (${history.sessions.length})` : ''}
          </button>
          <button
            type="button"
            onClick={() => (isPausedOrStopped ? handleResume() : handlePause())}
            className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
          >
            {isPausedOrStopped ? <Play className="h-3 w-3 text-emerald-700" /> : <Pause className="h-3 w-3 text-amber-700" />}
            {isPausedOrStopped ? 'Resume' : 'Pause'}
          </button>
          <button
            type="button"
            onClick={() => handleStop()}
            className="inline-flex items-center gap-1 rounded-md border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-[11px] font-semibold text-rose-700 hover:bg-rose-100"
          >
            <Square className="h-3 w-3" />
            Stop
          </button>
          <button
            type="button"
            onClick={() => handleFinish()}
            className="inline-flex items-center gap-1 rounded-md border border-emerald-300 bg-emerald-50 px-2.5 py-1.5 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100"
          >
            <CheckCircle2 className="h-3 w-3" />
            Finish
          </button>
          <button
            type="button"
            onClick={() => {
              stopListening();
              if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
                window.speechSynthesis.cancel();
              }
              if (dirtyHistoryRef.current && persistedRef.current && recordIdRef.current) {
                void flushHistoryToServer(recordIdRef.current, sheetRef.current.id, historyRef.current);
              }
              onClose();
            }}
            aria-label="Close Feedback Assistant"
            title="Close Feedback Assistant"
            className="rounded-md border border-slate-300 bg-white p-1.5 text-slate-600 hover:bg-slate-50"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Progress bar */}
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
        <div
          className="h-full bg-indigo-600 transition-all duration-300"
          style={{ width: `${progress.totalRows > 0 ? Math.round((progress.completedRows / progress.totalRows) * 100) : 0}%` }}
        />
      </div>

      {/* Session management bar (Resume Previous / Start New) */}
      {(hasAnyPriorHistory || isPausedOrStopped || step.kind === 'done') && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50/90 px-3 py-2 text-[11px]">
          <span className="text-slate-600">
            Session {history.sessions.length}
            {currentSession ? ` · ${currentSession.events.length} field event${currentSession.events.length === 1 ? '' : 's'} recorded` : ''}
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            {isPausedOrStopped && (
              <button
                type="button"
                onClick={() => handleResume()}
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

      {/* Previous History Drawer */}
      {showHistoryDrawer && (
        <div
          aria-label="Previous Feedback Assistant History"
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
                <div className="flex items-center gap-2 text-slate-500">
                  <span className="rounded border border-slate-300 bg-white px-1.5 py-0.5 text-[10px] font-semibold uppercase text-slate-700">
                    {sess.status}
                  </span>
                  <span>Updated {formatTimeShort(sess.updatedAt)}</span>
                </div>
              </div>

              {sess.events.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {sess.events.map((ev, evIdx) => (
                    <span
                      key={evIdx}
                      className={`rounded border px-2 py-0.5 text-[10px] font-medium ${
                        ev.skipped
                          ? 'border-amber-200 bg-amber-50 text-amber-800'
                          : 'border-indigo-100 bg-white text-slate-800'
                      }`}
                    >
                      R{ev.rowIdx + 1}{ev.healingNo ? ` (#${ev.healingNo})` : ''} · {ev.label}:{' '}
                      <strong>{ev.skipped ? 'Skipped' : (ev.display ?? ev.value)}</strong>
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

      {/* Active Conversation Transcript */}
      <div
        ref={messagesBoxRef}
        className="max-h-48 overflow-y-auto rounded-lg border border-slate-200 bg-white p-2.5 space-y-2 text-xs"
      >
        {(currentSession?.messages ?? []).map((m) => (
          <div key={m.id} className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
            <div
              className={`max-w-[90%] rounded-lg px-2.5 py-1.5 leading-relaxed ${
                m.role === 'user'
                  ? 'bg-indigo-700 text-white font-medium'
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

      {/* Quick-select controls */}
      {!isPausedOrStopped && step.kind === 'confirm_date' && (
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => handleSubmit('Yes')}
            className="rounded-md border border-indigo-700 bg-indigo-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-800"
          >
            Yes, {step.ambiguous ? `${step.spoken} (${step.dmy})` : `Correct (${step.dmy})`}
          </button>
          {step.ambiguous && step.altSpoken && step.altDmy && (
            <button
              type="button"
              onClick={() => handleSubmit('other')}
              className="rounded-md border border-indigo-300 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-900 hover:bg-indigo-100"
            >
              Use {step.altSpoken} ({step.altDmy})
            </button>
          )}
          <button
            type="button"
            onClick={() => handleSubmit('No')}
            className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            No, Change Date
          </button>
        </div>
      )}

      {!isPausedOrStopped && step.kind === 'continue_row' && (
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => handleSubmit('Yes')}
            className="rounded-md border border-indigo-700 bg-indigo-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-800"
          >
            Yes, Continue to Row {step.completedRowIdx + 2}
          </button>
          <button
            type="button"
            onClick={() => handleSubmit('No')}
            className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            No, Stop Here
          </button>
        </div>
      )}

      {!isPausedOrStopped && currentFieldKey && currentFieldKey.startsWith('scale') && !isEmptySymptomStep && (
        <div className="flex flex-wrap items-center gap-1" aria-label="Quick rating selector 0 to 10">
          {SCALE_BUTTONS.map((num) => (
            <button
              key={num}
              type="button"
              onClick={() => handleSubmit(num)}
              className="min-w-[32px] rounded-md border border-indigo-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-indigo-900 hover:border-indigo-500 hover:bg-indigo-50"
            >
              {num}
            </button>
          ))}
        </div>
      )}

      {!isPausedOrStopped && isEmptySymptomStep && (
        <div className="flex flex-wrap items-center gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          <span>This symptom is blank on Page 1.</span>
          <button
            type="button"
            onClick={() => handleSkip('Skip (blank symptom)')}
            className="rounded border border-amber-400 bg-white px-2.5 py-1 text-[11px] font-semibold text-amber-900 hover:bg-amber-100"
          >
            Skip (Leave Blank)
          </button>
        </div>
      )}

      {/* Input Row */}
      {!isPausedOrStopped && step.kind !== 'done' && (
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
            onFocus={(e) => {
              if (listening) stopListening();
              if (typeof window !== 'undefined' && window.innerWidth < 768) {
                const target = e.currentTarget;
                window.setTimeout(() => target.scrollIntoView({ block: 'nearest' }), 150);
              }
            }}
            onChange={(e) => setInput(e.target.value)}
            placeholder={
              step.kind === 'confirm_date'
                ? 'Type Yes, No, or the correct date…'
                : step.kind === 'continue_row'
                  ? 'Type Yes or No…'
                  : currentFieldKey === 'healingNo'
                    ? 'Healing number (e.g. 1)…'
                    : currentFieldKey === 'healingDate'
                      ? 'Date (e.g. 12 12 2026 or 12 December 2026)…'
                      : isEmptySymptomStep
                        ? 'Type Skip to leave blank…'
                        : 'Rating from 0 to 10 (e.g. 6)…'
            }
            aria-label="Feedback Assistant response"
            className="min-w-0 flex-1 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-indigo-600 focus:outline-none focus:ring-1 focus:ring-indigo-600"
          />
          <button
            type="button"
            onClick={toggleMic}
            title={listening ? 'Stop listening' : speechSupported ? 'Speak feedback answer' : 'Voice input unavailable'}
            aria-label={listening ? 'Stop listening' : 'Speak feedback answer'}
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
            aria-label="Send feedback answer"
            className="inline-flex shrink-0 items-center gap-1 rounded-md bg-indigo-700 px-3 py-2 text-xs font-semibold text-white hover:bg-indigo-800"
          >
            <Send className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Send</span>
          </button>
        </form>
      )}

      {listening && (
        <p className="text-[11px] italic text-indigo-700" role="status" aria-live="polite">
          {interimTranscript ? `Hearing: “${interimTranscript}”…` : 'Listening… speak your answer once.'}
        </p>
      )}

      {micNote && <p className="text-[11px] text-amber-800">{micNote}</p>}

      {/* Secondary step commands */}
      <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
        <button
          type="button"
          onClick={() => handlePrevious()}
          disabled={step.kind === 'field' && step.rowIdx === 0 && step.fieldIdx === 0}
          className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
        >
          <ChevronLeft className="h-3.5 w-3.5" />
          Previous
        </button>
        <button
          type="button"
          onClick={handleRepeat}
          className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
        >
          <RotateCcw className="h-3 w-3" />
          Repeat
        </button>
        <button
          type="button"
          onClick={() => handleCorrectLast()}
          disabled={!history.lastEnteredStep && (step.kind === 'field' && step.rowIdx === 0 && step.fieldIdx === 0)}
          className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
        >
          <Undo2 className="h-3 w-3" />
          Correct Last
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
      </div>
    </section>
  );
};
