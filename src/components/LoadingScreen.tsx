import React from 'react';
import { RefreshCw } from 'lucide-react';
import { AcphLogo } from './AcphLogo';
import { AmbientLotusBackdrop } from './Illustrations';

interface LoadingScreenProps {
  message?: string;
  error?: string | null;
  onRetry?: () => void;
}

export const LoadingScreen: React.FC<LoadingScreenProps> = ({
  message = 'Initialising application…',
  error = null,
  onRetry,
}) => {
  return (
    <div
      role="status"
      aria-live="polite"
      className="acph-fade-in acph-canvas relative min-h-[100dvh] w-full flex flex-col items-center justify-center overflow-hidden px-6 py-10 text-center"
    >
      <AmbientLotusBackdrop className="absolute inset-0 h-full w-full object-cover opacity-90" />

      <div className="relative z-10 flex flex-col items-center gap-6 max-w-sm w-full">
        <div className="relative">
          <div className="absolute -inset-3 rounded-3xl bg-teal-600/8 blur-xl" aria-hidden="true" />
          <AcphLogo
            size="xl"
            className={`relative ring-1 ring-amber-700/15 shadow-lg border-white ${error ? '' : 'acph-logo-pulse'}`}
          />
        </div>

        <div className="space-y-2">
          <p className="text-[10px] font-bold uppercase tracking-[0.22em] text-teal-800/80">
            Clinical Wellness Platform
          </p>
          <h1 className="acph-heading text-lg sm:text-xl font-bold text-[#0c1b2e]">
            ACPH Healing Data Management System
          </h1>
          {error ? (
            <p role="alert" className="text-xs sm:text-sm font-medium text-rose-700 leading-relaxed pt-1">
              {error}
            </p>
          ) : (
            <p className="text-xs text-slate-500">{message}</p>
          )}
        </div>

        {error ? (
          onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="acph-btn inline-flex items-center gap-2 rounded-xl bg-[#0c1b2e] px-5 py-2.5 text-xs font-semibold text-white shadow-sm hover:bg-[#152942]"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Retry Connection
            </button>
          )
        ) : (
          <div className="h-1 w-48 overflow-hidden rounded-full bg-slate-200/90" aria-hidden="true">
            <div className="acph-progress-bar h-full w-2/5 rounded-full bg-gradient-to-r from-[#0c1b2e] via-teal-700 to-[#0c1b2e]" />
          </div>
        )}
      </div>
    </div>
  );
};
