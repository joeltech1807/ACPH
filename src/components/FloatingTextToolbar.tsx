import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { LoaderCircle, Mic, Pause, Sparkles, Square, X } from 'lucide-react';

type Target = HTMLInputElement | HTMLTextAreaElement;
type SpeechResult = { transcript: string };
type SpeechEvent = { resultIndex: number; results: ArrayLike<ArrayLike<SpeechResult>> };
type SpeechRecognitionLike = {
  continuous: boolean; interimResults: boolean; lang: string;
  onresult: ((event: SpeechEvent) => void) | null;
  onerror: (() => void) | null; onend: (() => void) | null;
  start(): void; stop(): void;
};
type FieldContext = { key: string; label: string } | null;

const nativeWindow = window as Window & {
  SpeechRecognition?: new () => SpeechRecognitionLike;
  webkitSpeechRecognition?: new () => SpeechRecognitionLike;
};

function writeTarget(target: Target, text: string) {
  const start = target.selectionStart ?? target.value.length;
  const end = target.selectionEnd ?? target.value.length;
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(target), 'value')?.set;
  setter?.call(target, target.value.slice(0, start) + text + target.value.slice(end));
  target.dispatchEvent(new Event('input', { bubbles: true }));
  const caret = start + text.length;
  target.setSelectionRange(caret, caret);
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

export function FloatingTextToolbar() {
  const [target, setTarget] = useState<Target | null>(null);
  const [position, setPosition] = useState({ top: 0, left: 8 });
  const [listening, setListening] = useState(false);
  const [paused, setPaused] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [consentOpen, setConsentOpen] = useState(false);
  const [review, setReview] = useState<{ original: string; enhanced: string } | null>(null);
  const recognition = useRef<SpeechRecognitionLike | null>(null);
  const targetRef = useRef<Target | null>(null);
  const toolbarRef = useRef<HTMLDivElement | null>(null);
  const spacingTarget = useRef<Target | null>(null);
  const previousMargin = useRef('');
  const listeningRef = useRef(false);
  const busyRef = useRef(false);
  const [revision, setRevision] = useState(0);

  const reposition = useCallback(() => {
    const current = targetRef.current;
    if (!current?.isConnected) return;
    let rect = current.getBoundingClientRect();
    const toolbarRect = toolbarRef.current?.getBoundingClientRect();
    const toolbarHeight = toolbarRect?.height ?? 42;
    const toolbarWidth = toolbarRect?.width ?? Math.min(280, window.innerWidth - 16);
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
      if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) {
        if (el instanceof Element && targetRef.current && !targetRef.current.contains(el)) {
          if (listeningRef.current) recognition.current?.stop();
          restoreTargetSpacing();
          targetRef.current = null; setTarget(null); setReview(null); setConsentOpen(false);
        }
        return;
      }
      const type = el instanceof HTMLInputElement ? el.type : 'textarea';
      if (el.disabled || el.readOnly || !['text', 'search', 'email', 'url', 'tel', 'textarea'].includes(type)) {
        if (listeningRef.current) recognition.current?.stop();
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
      if (node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement) { activate(node); return; }
      if (node !== targetRef.current) {
        if (listeningRef.current) recognition.current?.stop();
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
      recognition.current?.stop();
      restoreTargetSpacing();
    };
  }, [reposition]);

  const startDictation = () => {
    if (!targetRef.current) return;
    const Recognition = nativeWindow.SpeechRecognition ?? nativeWindow.webkitSpeechRecognition;
    if (!Recognition) { setError('Speech recognition is not supported in this browser.'); return; }
    setError('');
    const instance = new Recognition();
    instance.continuous = true; instance.interimResults = false; instance.lang = navigator.language || 'en-US';
    instance.onresult = (event) => {
      const transcript = Array.from({ length: event.results.length - event.resultIndex }, (_, i) => event.results[event.resultIndex + i]?.[0]?.transcript ?? '').join(' ');
      if (transcript && targetRef.current) writeTarget(targetRef.current, `${targetRef.current.value && !/\s$/.test(targetRef.current.value) ? ' ' : ''}${transcript}`);
    };
    instance.onerror = () => { setError('Microphone access or speech recognition failed.'); setListening(false); listeningRef.current = false; };
    instance.onend = () => { setListening(false); listeningRef.current = false; };
    recognition.current = instance;
    try { instance.start(); setListening(true); setPaused(false); listeningRef.current = true; } catch { setError('Could not start speech recognition.'); }
  };

  const requestEnhancement = async () => {
    const active = targetRef.current;
    const context = active ? fieldContext(active) : null;
    const text = active?.value ?? '';
    if (!active || !context || !text.trim()) { setConsentOpen(false); setError('AI enhancement is unavailable for this field or empty text.'); return; }
    setConsentOpen(false); setBusy(true); busyRef.current = true; setError(''); setReview(null);
    try {
      const response = await fetch('/api/openai-enhance', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ fieldKey: context.key, text, consent: true }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error ?? 'OpenAI could not enhance this text.');
      setReview({ original: text, enhanced: result.enhancedText });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'OpenAI could not enhance this text.');
    } finally {
      setBusy(false); busyRef.current = false;
      requestAnimationFrame(reposition);
    }
  };

  const text = target?.value ?? '';
  const context = target ? fieldContext(target) : null;
  const identity = !!target && /patient-name|address/i.test(`${target.id} ${target.getAttribute('aria-label') ?? ''} ${target.labels?.[0]?.textContent ?? ''}`);
  if (!target) return null;

  return createPortal(<>
    <div ref={toolbarRef} data-floating-toolbar data-revision={revision}
      style={{ position: 'fixed', top: position.top, left: position.left, zIndex: 80 }}
      className="flex max-w-[calc(100vw-16px)] flex-wrap items-center gap-1 rounded-md border border-blue-400 bg-sky-50 p-1 shadow-md">
      <button type="button" onClick={() => listening ? recognition.current?.stop() : startDictation()}
        className="inline-flex items-center gap-1 rounded px-2 py-1.5 text-xs font-semibold text-slate-800 hover:bg-sky-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
        aria-label={listening ? 'Stop dictation' : paused ? 'Resume dictation' : 'Dictate'}>
        {listening ? <Square className="h-3.5 w-3.5 text-red-600" /> : <Mic className="h-3.5 w-3.5 text-blue-700" />}{listening ? 'Stop' : paused ? 'Resume' : 'Dictate'}
      </button>
      {listening && <button type="button" onClick={() => { recognition.current?.stop(); setPaused(true); }} className="inline-flex items-center gap-1 rounded px-2 py-1.5 text-xs font-semibold text-slate-700 hover:bg-sky-100" aria-label="Pause dictation"><Pause className="h-3.5 w-3.5" />Pause</button>}
      <button type="button" disabled={!text.trim() || !context || identity || busy} onClick={() => { setError(''); setConsentOpen(true); }}
        className="inline-flex items-center gap-1 rounded px-2 py-1.5 text-xs font-semibold text-blue-800 hover:bg-sky-100 focus:outline-none focus:ring-2 focus:ring-blue-600 disabled:cursor-not-allowed disabled:opacity-40"
        aria-label="Enhance with AI" title={identity ? 'AI rewriting is disabled for personal identity fields.' : undefined}><Sparkles className="h-3.5 w-3.5 text-blue-700" />Enhance with AI</button>
      {busy && <span className="inline-flex items-center gap-1 px-2 text-xs text-blue-800" role="status"><LoaderCircle className="h-3.5 w-3.5 animate-spin" />Enhancing</span>}
      {listening && <span className="px-1 text-[10px] text-red-700" aria-live="polite">Listening</span>}
      <button type="button" onClick={() => { if (busyRef.current) return; restoreTargetSpacing(); targetRef.current = null; setTarget(null); }} className="rounded p-1 text-slate-500 hover:bg-sky-100" aria-label="Close toolbar"><X className="h-3.5 w-3.5" /></button>
    </div>
    {error && <div role="alert" className="fixed z-[81] max-w-xs rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950 shadow" style={{ top: Math.min(position.top + 44, window.innerHeight - 72), left: position.left }}>{error}</div>}

    {consentOpen && createPortal(<div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/50 p-4" role="dialog" aria-modal="true" aria-labelledby="openai-consent-title">
      <div className="w-full max-w-xl rounded-xl bg-white p-5 shadow-2xl">
        <div className="flex items-start justify-between gap-3"><div><h2 id="openai-consent-title" className="text-lg font-bold text-slate-900">Send this field to ChatGPT?</h2><p className="mt-1 text-sm text-slate-600">Only “{context?.label}”, its field purpose, and the PDF box capacity are sent. No other record fields, attachments, or patient name are included.</p></div><button type="button" onClick={() => setConsentOpen(false)} aria-label="Cancel" className="rounded p-2 hover:bg-slate-100"><X className="h-4 w-4" /></button></div>
        <div className="mt-4 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm leading-relaxed text-amber-950"><strong>Privacy and cost notice:</strong> OpenAI says API content is not used to train or improve models unless the account opts in. Abuse-monitoring logs may include prompts and responses. This field may contain confidential health information. OpenAI API use is billed separately from ChatGPT subscriptions and may incur charges. Proceed only if you have the patient’s authorization and are permitted to share this text. Do not send information you cannot share with OpenAI.</div>
        <p className="mt-3 text-xs leading-relaxed text-slate-600">Requests use the fixed GPT-6 Luna model with response storage disabled; there is no alternate-model fallback. Review OpenAI’s <a className="font-semibold text-blue-700 underline" href="https://developers.openai.com/api/docs/guides/your-data" target="_blank" rel="noreferrer">API data controls</a>, <a className="font-semibold text-blue-700 underline" href="https://openai.com/policies/services-agreement/" target="_blank" rel="noreferrer">Services Agreement</a>, and <a className="font-semibold text-blue-700 underline" href="https://openai.com/api/pricing/" target="_blank" rel="noreferrer">API pricing</a>. Consent is requested for each enhancement.</p>
        <div className="mt-5 flex flex-wrap justify-end gap-2"><button type="button" onClick={() => setConsentOpen(false)} className="rounded-md border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-700">Cancel</button><button type="button" onClick={() => void requestEnhancement()} className="rounded-md bg-blue-700 px-3 py-2 text-sm font-semibold text-white hover:bg-blue-800">I agree — send this field</button></div>
      </div>
    </div>, document.body)}

    {review && createPortal(<div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/50 p-4" role="dialog" aria-modal="true" aria-labelledby="enhance-title">
      <div className="w-full max-w-3xl rounded-xl bg-white p-5 shadow-2xl"><div className="flex items-center justify-between"><h2 id="enhance-title" className="text-lg font-bold text-slate-900">Review ChatGPT suggestion</h2><button type="button" onClick={() => setReview(null)} aria-label="Cancel" className="rounded p-2 hover:bg-slate-100"><X className="h-4 w-4" /></button></div>
        <p className="mt-1 text-sm text-slate-500">Compare the original with OpenAI’s suggestion. Your field changes only if you accept.</p><div className="mt-4 grid gap-4 md:grid-cols-2"><label className="text-xs font-semibold uppercase text-slate-600">Original<textarea readOnly rows={7} value={review.original} className="mt-1 w-full rounded border border-slate-300 p-3 text-sm font-normal normal-case text-slate-800" /></label><label className="text-xs font-semibold uppercase text-slate-600">ChatGPT suggestion<textarea readOnly rows={7} value={review.enhanced} className="mt-1 w-full rounded border border-blue-300 bg-sky-50 p-3 text-sm font-normal normal-case text-slate-800" /></label></div>
        <p className="mt-3 text-xs text-slate-500">Check that no medical facts or patient-reported details changed.</p><div className="mt-5 flex justify-end gap-2"><button type="button" onClick={() => setReview(null)} className="rounded-md border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-700">Cancel</button><button type="button" onClick={() => { setReview(null); setConsentOpen(true); }} className="rounded-md border border-blue-200 px-3 py-2 text-sm font-semibold text-blue-700">Try Again</button><button type="button" onClick={() => { const el = targetRef.current; if (el) { const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')?.set; setter?.call(el, review.enhanced); el.dispatchEvent(new Event('input', { bubbles: true })); } setReview(null); }} className="rounded-md bg-blue-700 px-3 py-2 text-sm font-semibold text-white">Accept</button></div>
      </div></div>, document.body)}
  </>, document.body);
}
