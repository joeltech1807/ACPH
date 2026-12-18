import React from 'react';
import { RefreshCw } from 'lucide-react';
import { AcphLogo } from './AcphLogo';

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
      className="acph-fade-in min-h-[100dvh] w-full flex flex-col items-center justify-center bg-gradient-to-b from-slate-50 via-white to-slate-100 px-6 py-10 text-center"
    >
      <div className="flex flex-col items-center gap-5 max-w-sm w-full">
        <AcphLogo
          size="xl"
          className={`shadow-md border-slate-200/90 ${error ? '' : 'acph-logo-pulse'}`}
        />

        <div className="space-y-1.5">
          <h1 className="text-base sm:text-lg font-bold tracking-tight text-slate-900">
            ACPH Healing Data Management System
          </h1>
          {error ? (
            <p role="alert" className="text-xs sm:text-sm font-medium text-rose-700 leading-relaxed">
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
              className="inline-flex items-center gap-2 rounded-md bg-slate-900 px-4 py-2 text-xs font-semibold text-white shadow-xs hover:bg-slate-800 transition-colors"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Retry
            </button>
          )
        ) : (
          <div className="h-1 w-44 overflow-hidden rounded-full bg-slate-200" aria-hidden="true">
            <div className="acph-progress-bar h-full w-2/5 rounded-full bg-slate-800" />
          </div>
        )}
      </div>
    </div>
  );
};
