import React from 'react';
import { RefreshCw } from 'lucide-react';
import { AcphLogo } from './AcphLogo';
import { AmbientBlobs } from './AmbientBlobs';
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
      <AmbientBlobs intensity="expressive" />
      <AmbientLotusBackdrop className="absolute inset-0 h-full w-full object-cover opacity-95" />

      <div className="relative z-10 flex flex-col items-center gap-6 max-w-sm w-full">
        <div className="relative">
          <div
            className="absolute -inset-4 rounded-3xl opacity-75 blur-2xl"
            style={{ background: 'radial-gradient(circle, rgba(255,226,138,0.65) 0%, rgba(241,181,1,0.18) 60%, transparent 100%)' }}
            aria-hidden="true"
          />
          <AcphLogo
            size="xl"
            className={`relative ring-1 ring-[#BF9B30]/35 shadow-[0_18px_42px_-12px_rgba(191,155,48,0.34)] ${error ? '' : 'acph-logo-pulse'}`}
          />
        </div>

        <div className="space-y-2">
          <p className="acph-eyebrow">
            Clinical Wellness Suite
          </p>
          <h1 className="acph-heading text-lg sm:text-xl font-bold text-[#181510]">
            ACPH Healing Data Management System
          </h1>
          {error ? (
            <p role="alert" className="text-xs sm:text-sm font-medium text-rose-800 leading-relaxed pt-1">
              {error}
            </p>
          ) : (
            <p className="text-xs text-[#786E5C]">{message}</p>
          )}
        </div>

        {error ? (
          onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="acph-btn acph-btn-gold inline-flex items-center gap-2 rounded-xl px-5 py-2.5 text-xs font-bold"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Retry Connection
            </button>
          )
        ) : (
          <div className="acph-progress-track h-1.5 w-52 overflow-hidden rounded-full" aria-hidden="true">
            <div className="acph-progress-bar acph-progress-fill-gold h-full w-2/5 rounded-full" />
          </div>
        )}
      </div>
    </div>
  );
};
