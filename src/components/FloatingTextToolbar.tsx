import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Mic, Sparkles, Square, X } from 'lucide-react';

type Target = HTMLInputElement | HTMLTextAreaElement;
type SpeechResult = { transcript: string };
type SpeechEvent = { resultIndex: number; results: ArrayLike<ArrayLike<SpeechResult>> };
type SpeechRecognitionLike = {
  continuous: boolean; interimResults: boolean; lang: string;
  onresult: ((event: SpeechEvent) => void) | null;
  onerror: (() => void) | null; onend: (() => void) | null;
  start(): void; stop(): void;
};

const nativeWindow = window as Window & {
  SpeechRecognition?: new () => SpeechRecognitionLike;
  webkitSpeechRecognition?: new () => SpeechRecognitionLike;
};

function writeTarget(target: Target, text: string) {
  const start = target.selectionStart ?? target.value.length;
  const end = target.selectionEnd ?? target.value.length;
  const value = target.value.slice(0, start) + text + target.value.slice(end);
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(target), 'value')?.set;
  setter?.call(target, value);
  target.dispatchEvent(new Event('input', { bubbles: true }));
  const caret = start + text.length;
  target.setSelectionRange(caret, caret);
}

function polish(text: string, target: Target) {
  let result = text.replace(/\s+/g, ' ').trim();
  if (!result) return result;
  result = result.charAt(0).toLocaleUpperCase() + result.slice(1);
  if (!/[.!?]$/.test(result)) result += '.';
  const limit = Number(target.getAttribute('maxlength'));
  if (limit > 0 && result.length > limit) {
    result = `${result.slice(0, limit - 1).trimEnd()}…`;
  }
  return result;
}

export function FloatingTextToolbar() {
  const [target, setTarget] = useState<Target | null>(null);
  const [position, setPosition] = useState({ top: 0, left: 0 });
  const [listening, setListening] = useState(false);
  const [paused, setPaused] = useState(false);
  const [error, setError] = useState('');
  const [review, setReview] = useState<{ original: string; enhanced: string } | null>(null);
  const recognition = useRef<SpeechRecognitionLike | null>(null);
  const targetRef = useRef<Target | null>(null);
  const listeningRef = useRef(false);
  const [revision, setRevision] = useState(0);

  const reposition = useCallback(() => {
    const current = targetRef.current;
    if (!current?.isConnected) return;
    const rect = current.getBoundingClientRect();
    const width = Math.min(310, window.innerWidth - 16);
    const height = 42;
    const gap = 8;
    const roomRight = window.innerWidth - rect.right;
    const roomLeft = rect.left;
    let left = roomRight >= width + gap ? rect.right + gap : roomLeft >= width + gap ? rect.left - width - gap : Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
    let top = rect.top + Math.max(0, (rect.height - height) / 2);
    if (roomRight < width + gap && roomLeft < width + gap) {
      left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
      top = rect.bottom + gap;
    }
    if (top + height > window.innerHeight - 8) top = Math.max(8, rect.top - height - gap);
    setPosition({ top: Math.max(8, Math.min(top, window.innerHeight - height - 8)), left: Math.max(8, Math.min(left, window.innerWidth - width - 8)) });
  }, []);

  useEffect(() => {
    const activate = (el: EventTarget | null) => {
      if (el instanceof Element && el.closest('[data-floating-toolbar], [role="dialog"]')) return;
      if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) {
        if (el instanceof Element && targetRef.current && !targetRef.current.contains(el)) {
          if (listeningRef.current) recognition.current?.stop();
          targetRef.current = null; setTarget(null); setReview(null);
        }
        return;
      }
      const type = el instanceof HTMLInputElement ? el.type : 'textarea';
      if (el.disabled || el.readOnly || !['text', 'search', 'email', 'url', 'tel', 'textarea'].includes(type)) {
        if (listeningRef.current) recognition.current?.stop();
        targetRef.current = null; setTarget(null); setReview(null);
        return;
      }
      targetRef.current = el;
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
      if (node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement) {
        activate(node);
        return;
      }
      if (node !== targetRef.current) {
        if (listeningRef.current) recognition.current?.stop();
        targetRef.current = null; setTarget(null); setReview(null);
      }
    };
    document.addEventListener('focusin', onFocus);
    document.addEventListener('focus', onFocus, true);
    document.addEventListener('input', onInput);
    document.addEventListener('pointerdown', onPointer);
    window.addEventListener('resize', reposition);
    window.addEventListener('scroll', reposition, true);
    return () => {
      document.removeEventListener('focusin', onFocus); document.removeEventListener('input', onInput);
      document.removeEventListener('focus', onFocus, true);
      document.removeEventListener('pointerdown', onPointer); window.removeEventListener('resize', reposition);
      window.removeEventListener('scroll', reposition, true); recognition.current?.stop();
    };
  }, [reposition]);

  const startDictation = () => {
    const current = targetRef.current;
    if (!current) return;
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

  const text = target?.value ?? '';
  const identity = !!target && /patient-name|address/i.test(`${target.id} ${target.getAttribute('aria-label') ?? ''} ${target.labels?.[0]?.textContent ?? ''}`);
  if (!target) return null;
  return createPortal(<>
    <div data-floating-toolbar data-revision={revision} style={{ position: 'fixed', top: position.top, left: position.left, zIndex: 80 }} className="flex max-w-[calc(100vw-16px)] items-center gap-1 rounded-lg border border-slate-200 bg-white/95 p-1 shadow-lg backdrop-blur">
      <button type="button" onClick={() => listening ? recognition.current?.stop() : startDictation()} className="inline-flex items-center gap-1 rounded-md px-2 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500" aria-label={listening ? 'Stop dictation' : paused ? 'Resume dictation' : 'Dictate'}>
        {listening ? <Square className="h-3.5 w-3.5 text-red-600" /> : <Mic className="h-3.5 w-3.5" />}{listening ? 'Stop' : paused ? 'Resume' : 'Dictate'}
      </button>
      {listening && <button type="button" onClick={() => { recognition.current?.stop(); setPaused(true); }} className="rounded-md px-2 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-100" aria-label="Pause dictation">Pause</button>}
      {!identity && <button type="button" disabled={!text.trim()} onClick={() => { if (targetRef.current?.value.trim()) setReview({ original: targetRef.current.value, enhanced: polish(targetRef.current.value, targetRef.current) }); }} className="inline-flex items-center gap-1 rounded-md px-2 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:cursor-not-allowed disabled:opacity-40" aria-label="Enhance with AI">
        <Sparkles className="h-3.5 w-3.5" /> Enhance
      </button>}
      {listening && <span className="px-1 text-[10px] text-red-700" aria-live="polite">Listening</span>}
      <button type="button" onClick={() => { targetRef.current = null; setTarget(null); }} className="rounded p-1 text-slate-400 hover:bg-slate-100" aria-label="Close toolbar"><X className="h-3.5 w-3.5" /></button>
    </div>
    {error && <div role="status" className="fixed z-[81] rounded bg-slate-900 px-3 py-2 text-xs text-white shadow" style={{ top: position.top + 44, left: position.left }}>{error}</div>}
    {review && createPortal(<div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/50 p-4" role="dialog" aria-modal="true" aria-labelledby="enhance-title">
      <div className="w-full max-w-3xl rounded-xl bg-white p-5 shadow-2xl"><div className="flex items-center justify-between"><h2 id="enhance-title" className="text-lg font-bold text-slate-900">Review enhanced text</h2><button type="button" onClick={() => setReview(null)} aria-label="Cancel" className="rounded p-2 hover:bg-slate-100"><X className="h-4 w-4" /></button></div>
        <p className="mt-1 text-sm text-slate-500">Review the suggestion before replacing the field.</p><div className="mt-4 grid gap-4 md:grid-cols-2"><label className="text-xs font-semibold uppercase text-slate-600">Original<textarea readOnly rows={7} value={review.original} className="mt-1 w-full rounded border border-slate-300 p-3 text-sm font-normal normal-case text-slate-800" /></label><label className="text-xs font-semibold uppercase text-slate-600">Suggested<textarea readOnly rows={7} value={review.enhanced} className="mt-1 w-full rounded border border-slate-300 p-3 text-sm font-normal normal-case text-slate-800" /></label></div>
        <p className="mt-3 text-xs text-amber-700">This local suggestion only tidies spacing and sentence capitalization; it does not use an AI service.</p><div className="mt-5 flex justify-end gap-2"><button type="button" onClick={() => setReview(null)} className="rounded-md border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-700">Cancel</button><button type="button" onClick={() => { const el = targetRef.current; if (el?.value.trim()) setReview({ original: el.value, enhanced: polish(el.value, el) }); }} className="rounded-md border border-blue-200 px-3 py-2 text-sm font-semibold text-blue-700">Try Again</button><button type="button" onClick={() => { if (targetRef.current) { const el = targetRef.current; const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')?.set; setter?.call(el, review.enhanced); el.dispatchEvent(new Event('input', { bubbles: true })); } setReview(null); }} className="rounded-md bg-blue-700 px-3 py-2 text-sm font-semibold text-white">Accept</button></div>
      </div></div>, document.body)}
  </>, document.body);
}
