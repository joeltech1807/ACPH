import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  HardDrive,
  LoaderCircle,
  RotateCcw,
  RefreshCw,
  Scissors,
  Sparkles,
  Wand2,
  X,
  Zap,
} from 'lucide-react';
import {
  cancelAssistantRequest,
  enhanceFieldTextLocally,
  getAssistantModelCache,
  getLoadedChatModelInfo,
  isLocalChatModelLoaded,
  loadAssistantModel,
  type AssistantModelProgress,
  type EnhanceMetrics,
  type EnhanceMode,
} from '../utils/assistantModels';
import {
  CHAT_MODEL_PROFILES,
  COMBINED_PROFILES,
  getSavedModelProfile,
} from '../utils/assistantModelConfig';
import {
  runQuickCorrection,
  warmupQuickCorrection,
  type FactPreservationResult,
} from '../utils/quickCorrection';

export type EnhancementUiMode = 'quick' | EnhanceMode;

export type EnhanceStatusLabel =
  | 'Quick Correction – Ready'
  | 'Local Model – Download Required'
  | 'Loading Model'
  | 'Model Ready'
  | 'Generating'
  | 'Enhancement Complete'
  | 'Enhancement Failed';

export interface EnhanceFieldContext {
  key: string;
  label: string;
  boxWidthPt: number;
  boxHeightPt: number;
  maxLines: number;
  maxCharacters: number;
}

interface EnhanceTextModalProps {
  context: EnhanceFieldContext;
  originalText: string;
  canRestore: boolean;
  onApply: (enhancedText: string) => void;
  onRestoreOriginal: () => void;
  onClose: () => void;
}

const MODE_OPTIONS: Array<{
  id: EnhancementUiMode;
  label: string;
  subtitle: string;
  badge: string;
  icon: typeof Zap;
}> = [
  {
    id: 'quick',
    label: 'Quick Correction',
    subtitle: 'Spelling, grammar, capitalisation & punctuation',
    badge: 'Instant · Harper WASM',
    icon: Zap,
  },
  {
    id: 'rewrite',
    label: 'Professional Rewrite',
    subtitle: 'Clear, polished clinical wording',
    badge: 'Local AI',
    icon: Wand2,
  },
  {
    id: 'concise',
    label: 'Make Concise',
    subtitle: 'Shorter, tighter text without losing facts',
    badge: 'Local AI',
    icon: Scissors,
  },
];

function formatDuration(ms: number | undefined): string {
  if (ms === undefined || Number.isNaN(ms)) return '';
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(2)} s`;
}

function formatBytes(bytes: number | undefined): string {
  if (!bytes || bytes <= 0) return '';
  const mb = bytes / (1024 * 1024);
  return `${mb.toFixed(1)} MB`;
}

export function EnhanceTextModal({
  context,
  originalText,
  canRestore,
  onApply,
  onRestoreOriginal,
  onClose,
}: EnhanceTextModalProps) {
  const [mode, setMode] = useState<EnhancementUiMode>('quick');
  const [statusLabel, setStatusLabel] = useState<EnhanceStatusLabel>('Quick Correction – Ready');
  const [enhancedText, setEnhancedText] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [loadingModel, setLoadingModel] = useState(false);
  const [modelCached, setModelCached] = useState(false);
  const [modelLoaded, setModelLoaded] = useState(() => isLocalChatModelLoaded());
  const [modelProgress, setModelProgress] = useState<AssistantModelProgress | null>(null);
  const [error, setError] = useState('');
  const [infoNote, setInfoNote] = useState('');
  const [factCheck, setFactCheck] = useState<FactPreservationResult | null>(null);
  const [factConfirmed, setFactConfirmed] = useState(false);
  const [elapsedLabel, setElapsedLabel] = useState('');
  const [backendBadge, setBackendBadge] = useState('');
  const [copied, setCopied] = useState(false);
  const [quickBusy, setQuickBusy] = useState(false);

  const activeRequestIdRef = useRef<string | null>(null);
  const mountedRef = useRef(true);

  const profileId = getSavedModelProfile();
  const profile = COMBINED_PROFILES[profileId];
  const chatModel = CHAT_MODEL_PROFILES[profile.chatTier];

  useEffect(() => {
    mountedRef.current = true;
    warmupQuickCorrection();
    void getAssistantModelCache({ profileId }).then((info) => {
      if (!mountedRef.current) return;
      setModelCached(info.chat);
      setModelLoaded(isLocalChatModelLoaded());
    });
    return () => {
      mountedRef.current = false;
      if (activeRequestIdRef.current) {
        cancelAssistantRequest(activeRequestIdRef.current);
        activeRequestIdRef.current = null;
      }
    };
  }, [profileId]);

  const executeQuickCorrection = useCallback(async () => {
    setError('');
    setInfoNote('');
    setFactCheck(null);
    setFactConfirmed(false);
    setQuickBusy(true);
    setStatusLabel('Generating');
    try {
      const res = await runQuickCorrection(originalText);
      if (!mountedRef.current) return;
      setEnhancedText(res.text);
      setFactCheck(res.factCheck);
      setBackendBadge(res.engine === 'harper' ? 'Harper WASM (Local)' : 'Built-in Rules (Local)');
      const timingParts = [formatDuration(res.lintMs || res.totalMs)];
      if (res.initMs > 0) timingParts.push(`init ${formatDuration(res.initMs)}`);
      setElapsedLabel(timingParts.filter(Boolean).join(' · '));
      setInfoNote(
        res.changed
          ? `${res.fixesApplied} grammar/formatting adjustment${res.fixesApplied === 1 ? '' : 's'} suggested. (Quick Correction does not rewrite full sentences.)`
          : 'No spelling, grammar, or punctuation issues found.',
      );
      if (res.note) setInfoNote((prev) => `${prev} ${res.note}`);
      setStatusLabel('Enhancement Complete');
    } catch (err) {
      if (!mountedRef.current) return;
      setError(err instanceof Error ? err.message : 'Quick Correction failed.');
      setStatusLabel('Enhancement Failed');
    } finally {
      if (mountedRef.current) setQuickBusy(false);
    }
  }, [originalText]);

  // Run instant Quick Correction automatically when opening the modal
  useEffect(() => {
    void executeQuickCorrection();
  }, [executeQuickCorrection]);

  const executeLlmEnhancement = useCallback(async (targetMode: EnhanceMode, allowDownload: boolean) => {
    setError('');
    setInfoNote('');
    setFactCheck(null);
    setFactConfirmed(false);

    if (!isLocalChatModelLoaded()) {
      if (!allowDownload) {
        setEnhancedText('');
        setElapsedLabel('');
        setBackendBadge('');
        setStatusLabel('Local Model – Download Required');
        return;
      }
      setLoadingModel(true);
      setStatusLabel('Loading Model');
      setModelProgress(null);
      try {
        await loadAssistantModel('chat', (progress) => {
          if (mountedRef.current) setModelProgress(progress);
        }, { profileId });
        if (!mountedRef.current) return;
        setModelLoaded(true);
        setModelCached(true);
        setStatusLabel('Model Ready');
      } catch (err) {
        if (!mountedRef.current) return;
        setError(err instanceof Error ? err.message : 'Failed to load local AI model. You can still use Quick Correction or edit manually.');
        setStatusLabel('Enhancement Failed');
        setLoadingModel(false);
        return;
      } finally {
        if (mountedRef.current) setLoadingModel(false);
      }
    }

    setEnhancedText('');
    setStreaming(true);
    setStatusLabel('Generating');
    const started = performance.now();
    try {
      const result = await enhanceFieldTextLocally(
        {
          fieldLabel: context.label,
          text: originalText,
          boxWidthPt: context.boxWidthPt,
          boxHeightPt: context.boxHeightPt,
          maxLines: context.maxLines,
          maxCharacters: context.maxCharacters,
          mode: targetMode,
        },
        {
          mode: targetMode,
          onRequestId: (id) => { activeRequestIdRef.current = id; },
          onToken: (partial) => {
            if (mountedRef.current) setEnhancedText(partial);
          },
          onProgress: (progress) => {
            if (mountedRef.current) setModelProgress(progress);
          },
        },
      );
      if (!mountedRef.current) return;
      activeRequestIdRef.current = null;
      setEnhancedText(result.text);
      setFactCheck(result.factCheck);
      const metrics: EnhanceMetrics = result.metrics;
      const totalMs = metrics.modelCallMs ?? Math.round(performance.now() - started);
      const timingParts = [formatDuration(totalMs)];
      if (metrics.ttftMs !== undefined) timingParts.push(`TTFT ${formatDuration(metrics.ttftMs)}`);
      setElapsedLabel(timingParts.join(' · '));
      const info = getLoadedChatModelInfo();
      const shortModel = (metrics.modelId ?? info.modelId ?? chatModel.label).split('/').pop()?.replace(/-ONNX$/i, '') ?? 'Local LLM';
      const backend = (metrics.backend ?? info.backend ?? 'wasm').toUpperCase();
      const dtype = (metrics.dtype ?? info.dtype ?? '').toUpperCase();
      setBackendBadge(`${shortModel} · ${backend}${dtype ? ` ${dtype}` : ''}`);
      setStatusLabel('Enhancement Complete');
    } catch (err) {
      if (!mountedRef.current) return;
      activeRequestIdRef.current = null;
      const cancelled = Boolean((err as { cancelled?: boolean })?.cancelled);
      if (cancelled) {
        setStatusLabel(isLocalChatModelLoaded() ? 'Model Ready' : 'Quick Correction – Ready');
        setInfoNote('Generation cancelled. Your original text is unchanged.');
      } else {
        setError(err instanceof Error ? err.message : 'Local enhancement failed. You can use Quick Correction or edit manually.');
        setStatusLabel('Enhancement Failed');
      }
    } finally {
      if (mountedRef.current) setStreaming(false);
    }
  }, [chatModel.label, context, modelCached, originalText, profileId]);

  const handleSelectMode = (nextMode: EnhancementUiMode) => {
    if (loadingModel) return;
    if (activeRequestIdRef.current) {
      cancelAssistantRequest(activeRequestIdRef.current);
      activeRequestIdRef.current = null;
      setStreaming(false);
    }
    setMode(nextMode);
    if (nextMode === 'quick') {
      void executeQuickCorrection();
    } else if (isLocalChatModelLoaded()) {
      void executeLlmEnhancement(nextMode, true);
    } else {
      setError('');
      setInfoNote('');
      setFactCheck(null);
      setFactConfirmed(false);
      setEnhancedText('');
      setElapsedLabel('');
      setBackendBadge('');
      setStatusLabel('Local Model – Download Required');
    }
  };

  const handleRetry = () => {
    if (mode === 'quick') {
      void executeQuickCorrection();
    } else {
      void executeLlmEnhancement(mode, true);
    }
  };

  const handleCancel = () => {
    if (streaming && activeRequestIdRef.current) {
      cancelAssistantRequest(activeRequestIdRef.current);
      activeRequestIdRef.current = null;
      setStreaming(false);
      setStatusLabel(isLocalChatModelLoaded() ? 'Model Ready' : 'Quick Correction – Ready');
      return;
    }
    if (loadingModel) return;
    onClose();
  };

  const handleCopy = async () => {
    if (!enhancedText) return;
    try {
      await navigator.clipboard.writeText(enhancedText);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch { /* ignore */ }
  };

  const needsLlmLoad = mode !== 'quick' && !modelLoaded && !loadingModel && !streaming;
  const isBusy = quickBusy || loadingModel || streaming;
  const hasFactWarnings = Boolean(factCheck && !factCheck.ok && factCheck.warnings.length > 0);
  const canApply = Boolean(enhancedText.trim()) && !isBusy && (!hasFactWarnings || factConfirmed);

  const downloadPct = modelProgress?.percent ?? (modelProgress?.diagnostic?.inferenceTestStatus === 'passed' ? 100 : 0);

  const statusTone = (() => {
    switch (statusLabel) {
      case 'Quick Correction – Ready':
      case 'Model Ready':
      case 'Enhancement Complete':
        return 'border-emerald-200 bg-emerald-50 text-emerald-800';
      case 'Loading Model':
      case 'Generating':
        return 'border-teal-200 bg-teal-50 text-teal-800';
      case 'Local Model – Download Required':
        return 'border-amber-200 bg-amber-50 text-amber-800';
      case 'Enhancement Failed':
        return 'border-rose-200 bg-rose-50 text-rose-800';
    }
  })();

  return createPortal(
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/55 p-3 backdrop-blur-[2px] sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="enhance-modal-title"
      data-floating-toolbar="ignore"
    >
      <div className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-2xl">
        {/* Header */}
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200/80 bg-[#0c1b2e] px-5 py-4 text-white">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Sparkles className="h-4.5 w-4.5 text-teal-300" />
              <h2 id="enhance-modal-title" className="text-base font-bold tracking-tight sm:text-lg">
                Enhance Text — {context.label}
              </h2>
            </div>
            <p className="mt-1 text-xs text-slate-300">
              100% local &amp; private inside your browser. Zero external AI APIs. Your field updates only when you click Apply.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <span
              role="status"
              aria-live="polite"
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold ${statusTone}`}
            >
              {(statusLabel === 'Loading Model' || statusLabel === 'Generating') && (
                <LoaderCircle className="h-3 w-3 animate-spin" />
              )}
              {(statusLabel === 'Enhancement Complete' || statusLabel === 'Quick Correction – Ready' || statusLabel === 'Model Ready') && (
                <CheckCircle2 className="h-3 w-3" />
              )}
              {statusLabel === 'Enhancement Failed' && <AlertTriangle className="h-3 w-3" />}
              {statusLabel === 'Local Model – Download Required' && <Download className="h-3 w-3" />}
              {statusLabel}
            </span>
            <button
              type="button"
              disabled={loadingModel}
              onClick={handleCancel}
              aria-label="Close"
              className="rounded-lg p-1.5 text-slate-300 transition hover:bg-white/10 hover:text-white disabled:opacity-40"
            >
              <X className="h-4.5 w-4.5" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto bg-slate-50/70 p-4 sm:p-5 space-y-4">
          {/* 3-Mode Selector */}
          <div className="grid gap-2.5 sm:grid-cols-3" role="tablist" aria-label="Enhancement mode">
            {MODE_OPTIONS.map((opt) => {
              const Icon = opt.icon;
              const selected = mode === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  disabled={loadingModel}
                  onClick={() => handleSelectMode(opt.id)}
                  className={`flex flex-col items-start rounded-xl border p-3 text-left transition ${
                    selected
                      ? 'border-teal-600 bg-white shadow-sm ring-2 ring-teal-600/15'
                      : 'border-slate-200 bg-white/80 hover:border-slate-300 hover:bg-white'
                  } disabled:opacity-50`}
                >
                  <div className="flex w-full items-center justify-between gap-2">
                    <span className={`inline-flex items-center gap-1.5 text-xs font-bold ${selected ? 'text-[#0c1b2e]' : 'text-slate-700'}`}>
                      <Icon className={`h-3.5 w-3.5 ${selected ? 'text-teal-700' : 'text-slate-500'}`} />
                      {opt.label}
                    </span>
                    <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                      opt.id === 'quick'
                        ? 'bg-emerald-100 text-emerald-800'
                        : 'bg-slate-100 text-slate-600'
                    }`}>
                      {opt.id !== 'quick' && modelLoaded ? 'Loaded' : opt.badge}
                    </span>
                  </div>
                  <span className="mt-1 text-[11px] leading-snug text-slate-500">{opt.subtitle}</span>
                </button>
              );
            })}
          </div>

          {/* On-demand LLM download/load card */}
          {needsLlmLoad && (
            <div className="rounded-xl border border-amber-200 bg-amber-50/90 p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="text-sm font-bold text-slate-900">
                    {modelCached ? 'Load Cached Local AI Model' : 'One-Time Local AI Model Download'}
                  </p>
                  <p className="text-xs leading-relaxed text-slate-700">
                    <strong>{chatModel.label}</strong> ({chatModel.approxSize}) runs strictly on your device using WebGPU or WebAssembly.{' '}
                    {modelCached
                      ? 'Files are already cached in this browser — no internet download needed.'
                      : 'Downloaded once from Hugging Face and cached offline for future visits. No API keys or billing.'}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleSelectMode('quick')}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    Use Quick Correction
                  </button>
                  <button
                    type="button"
                    onClick={() => void executeLlmEnhancement(mode as EnhanceMode, true)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#0c1b2e] px-3.5 py-2 text-xs font-semibold text-white shadow-sm hover:bg-slate-800"
                  >
                    {modelCached ? <HardDrive className="h-3.5 w-3.5" /> : <Download className="h-3.5 w-3.5" />}
                    {modelCached ? 'Load Model & Enhance' : `Download ${chatModel.approxSize} & Enhance`}
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Model loading progress */}
          {loadingModel && (
            <div className="rounded-xl border border-teal-200 bg-teal-50/80 p-4 space-y-2" role="status">
              <div className="flex items-center justify-between gap-2 text-xs font-semibold text-teal-950">
                <span className="truncate">{modelProgress?.message || 'Downloading and initializing local AI model…'}</span>
                <span className="shrink-0">{downloadPct}%</span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-teal-200/80">
                <div
                  className="h-full bg-teal-700 transition-all duration-200"
                  style={{ width: `${Math.min(100, Math.max(2, downloadPct))}%` }}
                />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-teal-800">
                <span className="truncate">{modelProgress?.file || chatModel.id}</span>
                <span>
                  {modelProgress?.loaded && modelProgress?.total
                    ? `${formatBytes(modelProgress.loaded)} / ${formatBytes(modelProgress.total)}`
                    : ''}
                  {modelProgress?.etaSeconds ? ` · ~${modelProgress.etaSeconds}s left` : ''}
                </span>
              </div>
            </div>
          )}

          {/* Side-by-side Original vs Enhanced */}
          <div className="grid gap-3.5 md:grid-cols-2">
            <div className="flex flex-col">
              <div className="mb-1.5 flex items-center justify-between text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                <span>Original</span>
                <span>{originalText.length} chars</span>
              </div>
              <textarea
                readOnly
                rows={7}
                value={originalText}
                className="w-full flex-1 resize-y rounded-xl border border-slate-300 bg-white p-3 text-sm leading-relaxed text-slate-800 shadow-inner focus:outline-none"
              />
            </div>

            <div className="flex flex-col">
              <div className="mb-1.5 flex flex-wrap items-center justify-between gap-1 text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                <span className="inline-flex items-center gap-1.5">
                  Enhanced Suggestion
                  {streaming && <span className="h-1.5 w-1.5 rounded-full bg-teal-600 animate-pulse" />}
                </span>
                <span className={enhancedText.length > context.maxCharacters ? 'text-rose-700' : 'text-slate-500'}>
                  {enhancedText.length} / {context.maxCharacters} PDF chars
                </span>
              </div>
              <textarea
                readOnly
                rows={7}
                value={enhancedText}
                placeholder={
                  needsLlmLoad
                    ? 'Load the local AI model above to generate a rewrite, or switch to Quick Correction for instant fixes.'
                    : isBusy
                      ? 'Processing locally…'
                      : 'Suggestion will appear here.'
                }
                className={`w-full flex-1 resize-y rounded-xl border p-3 text-sm leading-relaxed text-slate-900 shadow-inner focus:outline-none ${
                  hasFactWarnings
                    ? 'border-amber-400 bg-amber-50/40'
                    : 'border-teal-300 bg-teal-50/25'
                }`}
              />
              {(backendBadge || elapsedLabel) && (
                <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                  <span>{backendBadge}</span>
                  <span>{elapsedLabel}</span>
                </div>
              )}
            </div>
          </div>

          {/* Info note */}
          {infoNote && !error && (
            <p className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-600">
              {infoNote}
            </p>
          )}

          {/* Medical fact-preservation warning */}
          {hasFactWarnings && factCheck && (
            <div role="alert" className="rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-950 space-y-2">
              <div className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                <div>
                  <p className="font-bold">Please verify medical accuracy before applying</p>
                  <ul className="mt-1 list-disc space-y-0.5 pl-4">
                    {factCheck.warnings.map((w, i) => <li key={i}>{w}</li>)}
                  </ul>
                </div>
              </div>
              <label className="inline-flex cursor-pointer items-center gap-2 pl-6 font-semibold text-amber-950">
                <input
                  type="checkbox"
                  checked={factConfirmed}
                  onChange={(e) => setFactConfirmed(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-amber-500 text-teal-700 focus:ring-teal-600"
                />
                I verified the medical facts, numbers, and negations are accurate.
              </label>
            </div>
          )}

          {/* Error banner */}
          {error && (
            <div role="alert" className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-900">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
              <span>{error}</span>
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-white px-5 py-3.5">
          <div className="flex flex-wrap items-center gap-2">
            {canRestore && (
              <button
                type="button"
                disabled={isBusy}
                onClick={onRestoreOriginal}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Restore Original
              </button>
            )}
            <button
              type="button"
              disabled={!enhancedText.trim() || isBusy}
              onClick={() => void handleCopy()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
            >
              {copied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
              {copied ? 'Copied' : 'Copy'}
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={loadingModel}
              onClick={handleCancel}
              className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
            >
              {streaming ? 'Cancel' : 'Close'}
            </button>
            <button
              type="button"
              disabled={isBusy || needsLlmLoad}
              onClick={handleRetry}
              className="inline-flex items-center gap-1.5 rounded-lg border border-teal-200 bg-teal-50 px-3 py-2 text-xs font-semibold text-teal-800 hover:bg-teal-100 disabled:opacity-40"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Retry
            </button>
            <button
              type="button"
              disabled={!canApply}
              onClick={() => onApply(enhancedText)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-teal-800 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Check className="h-3.5 w-3.5" />
              Apply
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
