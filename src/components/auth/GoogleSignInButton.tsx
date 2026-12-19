import { useEffect, useRef, useState } from 'react';
import { authApi } from '../../api/client';

declare global {
  interface Window {
    google?: {
      accounts?: {
        id?: {
          initialize: (config: {
            client_id: string;
            callback: (response: { credential?: string }) => void;
            use_fedcm_for_button?: boolean;
            auto_select?: boolean;
          }) => void;
          renderButton: (
            parent: HTMLElement,
            options: {
              theme?: 'outline' | 'filled_blue' | 'filled_black';
              size?: 'large' | 'medium' | 'small';
              text?: 'signin_with' | 'signup_with' | 'continue_with' | 'signin';
              shape?: 'rectangular' | 'pill' | 'circle' | 'square';
              width?: number;
              logo_alignment?: 'left' | 'center';
            },
          ) => void;
        };
      };
    };
  }
}

let gsiScriptPromise: Promise<void> | null = null;

function loadGsiScript(): Promise<void> {
  if (typeof window === 'undefined') return Promise.reject(new Error('No window'));
  if (window.google?.accounts?.id) return Promise.resolve();
  if (gsiScriptPromise) return gsiScriptPromise;
  gsiScriptPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>('script[src="https://accounts.google.com/gsi/client"]');
    if (existing) {
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener('error', () => reject(new Error('Failed to load Google Sign-In script.')), { once: true });
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('Failed to load Google Sign-In script.'));
    document.head.appendChild(script);
  });
  return gsiScriptPromise;
}

interface GoogleSignInButtonProps {
  portalLabel: string;
  disabled?: boolean;
  onCredential: (credential: string) => void | Promise<void>;
  onConfigStatus?: (configured: boolean) => void;
}

export function GoogleSignInButton({ portalLabel, disabled, onCredential, onConfigStatus }: GoogleSignInButtonProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const callbackRef = useRef(onCredential);
  callbackRef.current = onCredential;

  const [clientId, setClientId] = useState<string>(() => (import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined)?.trim() || '');
  const [configLoaded, setConfigLoaded] = useState<boolean>(Boolean(clientId));
  const [scriptReady, setScriptReady] = useState<boolean>(false);
  const [scriptError, setScriptError] = useState<string | null>(null);
  const [showUnconfiguredNote, setShowUnconfiguredNote] = useState(false);

  useEffect(() => {
    let active = true;
    authApi
      .googleConfig()
      .then((cfg) => {
        if (!active) return;
        const resolved = cfg.clientId?.trim() || clientId;
        setClientId(resolved);
        setConfigLoaded(true);
        onConfigStatus?.(Boolean(resolved));
      })
      .catch(() => {
        if (!active) return;
        setConfigLoaded(true);
        onConfigStatus?.(Boolean(clientId));
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!clientId) return;
    let active = true;
    loadGsiScript()
      .then(() => {
        if (!active || !window.google?.accounts?.id || !containerRef.current) return;
        window.google.accounts.id.initialize({
          client_id: clientId,
          use_fedcm_for_button: true,
          auto_select: false,
          callback: (resp) => {
            if (resp?.credential) {
              void callbackRef.current(resp.credential);
            }
          },
        });
        containerRef.current.innerHTML = '';
        const width = Math.min(360, Math.max(240, containerRef.current.clientWidth || 320));
        window.google.accounts.id.renderButton(containerRef.current, {
          theme: 'outline',
          size: 'large',
          text: 'continue_with',
          shape: 'rectangular',
          width,
          logo_alignment: 'left',
        });
        setScriptReady(true);
        setScriptError(null);
      })
      .catch((err) => {
        if (!active) return;
        setScriptError(err instanceof Error ? err.message : 'Google Sign-In unavailable.');
      });
    return () => {
      active = false;
    };
  }, [clientId, portalLabel]);

  if (!configLoaded) {
    return (
      <div className="w-full h-11 rounded-xl border border-[#dfcf9d] bg-[#fdfbf5] flex items-center justify-center text-xs text-[#6f6655]">
        Checking Google Sign-In configuration…
      </div>
    );
  }

  if (!clientId) {
    return (
      <div className="space-y-2">
        <button
          type="button"
          disabled={disabled}
          onClick={() => setShowUnconfiguredNote((v) => !v)}
          data-testid="google-signin-unconfigured-btn"
          className="w-full py-2.5 px-4 rounded-xl border border-[#dfcf9d] bg-white hover:bg-[#fdfaf2] text-[#1d1a14] text-sm font-semibold flex items-center justify-center gap-2.5 shadow-sm transition-colors cursor-pointer disabled:opacity-60"
        >
          <GoogleMark />
          <span>Continue with Google ({portalLabel})</span>
        </button>
        {showUnconfiguredNote && (
          <div className="rounded-xl border border-[#e7d49c] bg-[#fffaf0] px-3 py-2 text-[11px] text-[#705315] leading-relaxed">
            Google Sign-In requires <code className="font-mono font-semibold">GOOGLE_CLIENT_ID</code> in server environment variables. Authorised accounts are verified on the backend before access is granted.
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <div
        ref={containerRef}
        data-testid="google-signin-button-host"
        className={`w-full flex justify-center min-h-[44px] ${disabled ? 'pointer-events-none opacity-60' : ''}`}
      />
      {!scriptReady && !scriptError && (
        <div className="text-center text-[11px] text-[#6f6655]">Loading Google Sign-In…</div>
      )}
      {scriptError && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] text-rose-700">
          {scriptError}
        </div>
      )}
    </div>
  );
}

function GoogleMark() {
  return (
    <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
      <path fill="#4285F4" d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z" />
      <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z" />
      <path fill="#FBBC05" d="M5.27 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.98-3.09z" />
      <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z" />
    </svg>
  );
}
