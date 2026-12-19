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
  const [updating, setUpdating] = useState(false);
  const [offlineReady, setOfflineReady] = useState(false);
  const [mobilePillDismissed, setMobilePillDismissed] = useState(false);
  const updateSW = useRef<((reloadPage?: boolean) => Promise<void>) | null>(null);
  const registrationStarted = useRef(false);
  const pendingReloadRef = useRef(false);
  const reloadingRef = useRef(false);
  const blockUpdateRef = useRef(blockUpdate);
  const cleanupUpdateCheck = useRef<(() => void) | null>(null);

  useEffect(() => {
    blockUpdateRef.current = blockUpdate;
    if (!blockUpdate && pendingReloadRef.current && !reloadingRef.current) {
      reloadingRef.current = true;
      window.location.reload();
    }
  }, [blockUpdate]);

  useEffect(() => {
    let sawInitialController = Boolean(navigator.serviceWorker?.controller);
    const triggerReload = () => {
      if (reloadingRef.current) return;
      if (blockUpdateRef.current) {
        pendingReloadRef.current = true;
        setUpdating(true);
        return;
      }
      reloadingRef.current = true;
      setUpdating(true);
      window.location.reload();
    };
    const onControllerChange = () => {
      if (sawInitialController) {
        triggerReload();
      } else {
        // First-ever SW claim on a fresh visit; subsequent claims will trigger mandatory reload
        sawInitialController = true;
      }
    };
    navigator.serviceWorker?.addEventListener('controllerchange', onControllerChange);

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
        onNeedRefresh: () => {
          // Mandatory automatic update: activate immediately without prompting the user
          setUpdating(true);
          if (blockUpdateRef.current) {
            pendingReloadRef.current = true;
            void updateSW.current?.(false);
          } else {
            reloadingRef.current = true;
            void updateSW.current?.(true);
          }
        },
        onOfflineReady: () => setOfflineReady(true),
        onRegisterError: (error) => console.error('ACPH service worker registration failed:', error),
        onRegisteredSW: (_swUrl, registration) => {
          if (registration) {
            const checkForUpdate = () => {
              if (navigator.onLine && document.visibilityState === 'visible') {
                void registration
                  .update()
                  .then(() => {
                    if (registration.waiting) {
                      setUpdating(true);
                      if (blockUpdateRef.current) {
                        pendingReloadRef.current = true;
                        void updateSW.current?.(false);
                      } else {
                        reloadingRef.current = true;
                        void updateSW.current?.(true);
                      }
                    }
                  })
                  .catch((error) => console.error('ACPH service worker update check failed:', error));
              }
            };
            checkForUpdate();
            const interval = window.setInterval(checkForUpdate, 30 * 1000);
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
      navigator.serviceWorker?.removeEventListener('controllerchange', onControllerChange);
      window.removeEventListener('online', setOnlineStatus);
      window.removeEventListener('offline', setOnlineStatus);
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onInstalled);
      displayMode.removeEventListener?.('change', syncInstalled);
    };
  }, []);

  useEffect(() => {
    if (!offlineReady || updating) return;
    const t = window.setTimeout(() => setOfflineReady(false), 4500);
    return () => window.clearTimeout(t);
  }, [offlineReady, updating]);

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

  const isAppleMobile = /iphone|ipad|ipod/i.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

  const showMobileBanner = !mobilePillDismissed && (!online || (Boolean(installPrompt) && !installed));

  return (
    <>
      {/* Desktop: subtle bottom-left status & install pill. Mobile (< md): only show when offline or installable, with dismiss button so it never obstructs buttons or inputs. */}
      <div
        className={`no-print fixed bottom-2 left-2 z-[60] max-w-[calc(100vw-16px)] items-center gap-1.5 rounded-full border border-slate-200 bg-white/95 px-2.5 py-1 shadow-md backdrop-blur sm:bottom-3 sm:left-3 md:flex md:rounded-lg md:p-2 ${showMobileBanner ? 'flex' : 'hidden md:flex'}`}
        style={{ bottom: 'max(0.5rem, env(safe-area-inset-bottom))', left: 'max(0.5rem, env(safe-area-inset-left))' }}
      >
        <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${online ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-900'}`} role="status" aria-live="polite">
          {online ? <Wifi className="h-3 w-3" /> : <WifiOff className="h-3 w-3" />}
          {online ? 'Online' : 'Offline'}
        </span>
        {online
          ? <span className="hidden md:inline px-1 text-[11px] text-slate-600">Records stay on this device.</span>
          : <span className="max-w-[180px] sm:max-w-[260px] truncate sm:whitespace-normal px-1 text-[11px] leading-4 text-slate-700">Cached offline mode</span>}
        {installed
          ? <span className="hidden md:inline-flex items-center gap-1 px-2 text-[11px] font-semibold text-slate-600"><Download className="h-3.5 w-3.5" />Installed</span>
          : <button type="button" onClick={() => void install()} className="inline-flex shrink-0 items-center justify-center gap-1 rounded-full md:rounded-md bg-slate-900 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-slate-800"><Download className="h-3 w-3 md:h-3.5 md:w-3.5" /><span>Install</span><span className="hidden md:inline"> App</span></button>}
        <button
          type="button"
          onClick={() => setMobilePillDismissed(true)}
          aria-label="Dismiss status bar"
          className="md:hidden inline-flex items-center justify-center rounded-full p-1 text-slate-500 hover:bg-slate-100"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      {(updating || offlineReady) && (
        <div className="no-print fixed bottom-16 left-3 z-[75] w-[min(22rem,calc(100vw-24px))] rounded-lg border border-blue-200 bg-white px-4 py-3 shadow-xl" role="status" aria-live="polite">
          <div className="flex items-center gap-2.5">
            {updating ? (
              <>
                <RefreshCw className="h-4 w-4 shrink-0 animate-spin text-blue-700" />
                <p className="text-xs font-semibold text-slate-900">
                  {blockUpdate ? 'Saving changes and updating to the latest version…' : 'Updating to the latest version…'}
                </p>
              </>
            ) : (
              <>
                <p className="flex-1 text-xs font-semibold text-slate-900">ACPH is ready to work offline.</p>
                <button type="button" onClick={() => setOfflineReady(false)} aria-label="Dismiss" className="rounded p-1 text-slate-500 hover:bg-slate-100"><X className="h-3.5 w-3.5" /></button>
              </>
            )}
          </div>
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
