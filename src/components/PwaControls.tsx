import { useEffect, useRef, useState } from 'react';
import { Download, RefreshCw, Wifi, WifiOff, X } from 'lucide-react';
import { registerSW } from 'virtual:pwa-register';

type InstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
};

interface PwaControlsProps {
  blockUpdate: boolean;
}

function isStandalone(): boolean {
  return window.matchMedia('(display-mode: standalone)').matches
    || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

export function PwaControls({ blockUpdate }: PwaControlsProps) {
  const [online, setOnline] = useState(navigator.onLine);
  const [installed, setInstalled] = useState(isStandalone);
  const [installPrompt, setInstallPrompt] = useState<InstallPromptEvent | null>(null);
  const [installHelp, setInstallHelp] = useState(false);
  const [needRefresh, setNeedRefresh] = useState(false);
  const [offlineReady, setOfflineReady] = useState(false);
  const updateSW = useRef<((reloadPage?: boolean) => Promise<void>) | null>(null);
  const registrationStarted = useRef(false);
  const updateReminder = useRef<number | null>(null);
  const cleanupUpdateCheck = useRef<(() => void) | null>(null);

  useEffect(() => {
    const setOnlineStatus = () => setOnline(navigator.onLine);
    const onBeforeInstall = (event: Event) => {
      event.preventDefault();
      setInstallPrompt(event as InstallPromptEvent);
    };
    const onInstalled = () => {
      setInstalled(true);
      setInstallPrompt(null);
      setInstallHelp(false);
    };
    const displayMode = window.matchMedia('(display-mode: standalone)');
    const syncInstalled = () => setInstalled(isStandalone());

    window.addEventListener('online', setOnlineStatus);
    window.addEventListener('offline', setOnlineStatus);
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onInstalled);
    displayMode.addEventListener?.('change', syncInstalled);

    if (!registrationStarted.current) {
      registrationStarted.current = true;
      updateSW.current = registerSW({
        immediate: true,
        onNeedRefresh: () => setNeedRefresh(true),
        onOfflineReady: () => setOfflineReady(true),
        onRegisterError: (error) => console.error('ACPH service worker registration failed:', error),
        onRegisteredSW: (_swUrl, registration) => {
          if (registration) {
            const checkForUpdate = () => {
              if (navigator.onLine && document.visibilityState === 'visible') {
                void registration.update().catch((error) => console.error('ACPH service worker update check failed:', error));
              }
            };
            const interval = window.setInterval(checkForUpdate, 15 * 60 * 1000);
            window.addEventListener('focus', checkForUpdate);
            window.addEventListener('online', checkForUpdate);
            document.addEventListener('visibilitychange', checkForUpdate);
            cleanupUpdateCheck.current = () => {
              window.clearInterval(interval);
              window.removeEventListener('focus', checkForUpdate);
              window.removeEventListener('online', checkForUpdate);
              document.removeEventListener('visibilitychange', checkForUpdate);
            };
          }
        },
      });
    }

    return () => {
      cleanupUpdateCheck.current?.();
      cleanupUpdateCheck.current = null;
      window.removeEventListener('online', setOnlineStatus);
      window.removeEventListener('offline', setOnlineStatus);
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onInstalled);
      displayMode.removeEventListener?.('change', syncInstalled);
    };
  }, []);

  useEffect(() => {
    if (!offlineReady || needRefresh) return;
    const t = window.setTimeout(() => setOfflineReady(false), 4500);
    return () => window.clearTimeout(t);
  }, [offlineReady, needRefresh]);

  const install = async () => {
    if (!installPrompt) {
      setInstallHelp(true);
      return;
    }
    await installPrompt.prompt();
    const choice = await installPrompt.userChoice;
    setInstallPrompt(null);
    if (choice.outcome === 'accepted') setInstalled(true);
  };

  const deferUpdate = () => {
    setNeedRefresh(false);
    if (updateReminder.current !== null) window.clearTimeout(updateReminder.current);
    updateReminder.current = window.setTimeout(() => setNeedRefresh(true), 30 * 60 * 1000);
  };

  const isAppleMobile = /iphone|ipad|ipod/i.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

  return (
    <>
      <div
        className="no-print fixed bottom-2 left-2 z-[60] flex max-w-[calc(100vw-16px)] items-center gap-1.5 rounded-full border border-slate-200 bg-white/95 px-2.5 py-1 shadow-md backdrop-blur sm:bottom-3 sm:left-3 sm:rounded-lg sm:p-2"
        style={{ bottom: 'max(0.5rem, env(safe-area-inset-bottom))', left: 'max(0.5rem, env(safe-area-inset-left))' }}
      >
        <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${online ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-900'}`} role="status" aria-live="polite">
          {online ? <Wifi className="h-3 w-3" /> : <WifiOff className="h-3 w-3" />}
          {online ? 'Online' : 'Offline'}
        </span>
        {online
          ? <span className="hidden sm:inline px-1 text-[11px] text-slate-600">Records stay on this device.</span>
          : <span className="max-w-[200px] sm:max-w-[260px] truncate sm:whitespace-normal px-1 text-[11px] leading-4 text-slate-700">Cached offline mode</span>}
        {installed
          ? <span className="hidden sm:inline-flex items-center gap-1 px-2 text-[11px] font-semibold text-slate-600"><Download className="h-3.5 w-3.5" />Installed</span>
          : <button type="button" onClick={() => void install()} className="inline-flex shrink-0 items-center justify-center gap-1 rounded-full sm:rounded-md bg-slate-900 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-slate-800"><Download className="h-3 w-3 sm:h-3.5 sm:w-3.5" /><span>Install</span><span className="hidden sm:inline"> App</span></button>}
      </div>

      {(needRefresh || offlineReady) && (
        <div className="no-print fixed bottom-16 left-3 z-[75] w-[min(24rem,calc(100vw-24px))] rounded-lg border border-blue-200 bg-white p-4 shadow-xl" role="status" aria-live="polite">
          <div className="flex items-start gap-3">
            <div className="min-w-0 flex-1">
              {needRefresh ? <>
                <p className="text-sm font-semibold text-slate-900">New version available. Update now?</p>
                {blockUpdate && <p className="mt-1 text-xs text-amber-800">Save or finish your current record before updating.</p>}
              </> : <p className="text-sm font-semibold text-slate-900">ACPH is ready to work offline.</p>}
            </div>
            <button type="button" onClick={() => { deferUpdate(); setOfflineReady(false); }} aria-label="Later" className="rounded p-1 text-slate-500 hover:bg-slate-100"><X className="h-4 w-4" /></button>
          </div>
          {needRefresh && <div className="mt-3 flex justify-end gap-2">
            <button type="button" onClick={deferUpdate} className="rounded-md border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700">Later</button>
            <button type="button" disabled={blockUpdate} onClick={() => { if (updateReminder.current !== null) window.clearTimeout(updateReminder.current); void updateSW.current?.(true); }} className="inline-flex items-center gap-1 rounded-md bg-blue-700 px-3 py-1.5 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"><RefreshCw className="h-3.5 w-3.5" />Update Now</button>
          </div>}
        </div>
      )}

      {installHelp && <div className="no-print fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/40 p-4" role="dialog" aria-modal="true" aria-labelledby="install-help-title">
        <div className="w-full max-w-sm rounded-xl bg-white p-5 shadow-2xl">
          <div className="flex items-start justify-between gap-3"><div><h2 id="install-help-title" className="text-base font-bold text-slate-900">Install ACPH Healing</h2><p className="mt-2 text-sm leading-5 text-slate-600">{isAppleMobile ? 'In Safari, tap Share, then choose “Add to Home Screen”.' : 'Open your browser menu and choose “Install app” or “Add to Home Screen”. The exact wording depends on your browser.'}</p></div><button type="button" onClick={() => setInstallHelp(false)} aria-label="Close instructions" className="rounded p-1 text-slate-500 hover:bg-slate-100"><X className="h-4 w-4" /></button></div>
          <button type="button" onClick={() => setInstallHelp(false)} className="mt-4 w-full rounded-md bg-slate-900 px-3 py-2 text-sm font-semibold text-white">Got it</button>
        </div>
      </div>}
    </>
  );
}
