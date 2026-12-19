import React from 'react';

export type AmbientBlobIntensity = 'subtle' | 'moderate' | 'expressive';

interface AmbientBlobsProps {
  intensity?: AmbientBlobIntensity;
  dark?: boolean;
  className?: string;
}

const OPACITY_BY_INTENSITY: Record<AmbientBlobIntensity, { primary: string; secondary: string; tertiary: string }> = {
  subtle: {
    primary: 'opacity-35 sm:opacity-45',
    secondary: 'opacity-30 sm:opacity-40',
    tertiary: 'opacity-25 sm:opacity-35',
  },
  moderate: {
    primary: 'opacity-55 sm:opacity-65',
    secondary: 'opacity-45 sm:opacity-55',
    tertiary: 'opacity-40 sm:opacity-50',
  },
  expressive: {
    primary: 'opacity-75 sm:opacity-85',
    secondary: 'opacity-65 sm:opacity-75',
    tertiary: 'opacity-55 sm:opacity-70',
  },
};

/**
 * Reusable organic liquid-gold & pearl ambient background layer.
 * Uses pure CSS transform + border-radius morphing (18-34s cycles),
 * respects prefers-reduced-motion, and never intercepts pointer events.
 */
export const AmbientBlobs: React.FC<AmbientBlobsProps> = ({
  intensity = 'moderate',
  dark = false,
  className = '',
}) => {
  const op = OPACITY_BY_INTENSITY[intensity];

  const grad1 = dark
    ? 'radial-gradient(circle at 35% 35%, rgba(255, 226, 138, 0.24) 0%, rgba(241, 181, 1, 0.12) 48%, transparent 74%)'
    : 'radial-gradient(circle at 35% 35%, rgba(255, 226, 138, 0.62) 0%, rgba(255, 192, 4, 0.22) 48%, transparent 74%)';

  const grad2 = dark
    ? 'radial-gradient(circle at 60% 45%, rgba(191, 155, 48, 0.24) 0%, rgba(255, 226, 138, 0.09) 52%, transparent 76%)'
    : 'radial-gradient(circle at 60% 45%, rgba(241, 181, 1, 0.22) 0%, rgba(255, 226, 138, 0.34) 50%, transparent 76%)';

  const grad3 = dark
    ? 'radial-gradient(circle at 50% 50%, rgba(255, 192, 4, 0.16) 0%, rgba(191, 155, 48, 0.08) 54%, transparent 78%)'
    : 'radial-gradient(circle at 50% 50%, rgba(191, 155, 48, 0.22) 0%, rgba(255, 255, 255, 0.45) 55%, transparent 78%)';

  return (
    <div
      aria-hidden="true"
      className={`pointer-events-none absolute inset-0 overflow-hidden select-none ${className}`}
    >
      {/* Top-left organic champagne cloud */}
      <div
        className={`acph-blob acph-blob-1 -top-20 -left-16 h-[230px] w-[260px] sm:-top-28 sm:-left-20 sm:h-[430px] sm:w-[490px] blur-2xl sm:blur-3xl ${op.primary}`}
        style={{ background: grad1 }}
      />
      {/* Top-right / mid-right organic imperial gold cloud */}
      <div
        className={`acph-blob acph-blob-2 top-[16%] -right-16 h-[220px] w-[250px] sm:top-[10%] sm:-right-24 sm:h-[420px] sm:w-[470px] blur-2xl sm:blur-3xl ${op.secondary}`}
        style={{ background: grad2 }}
      />
      {/* Bottom-center organic pearl-to-muted-gold cloud (desktop/tablet) */}
      <div
        className={`acph-blob acph-blob-3 hidden sm:block -bottom-28 left-[28%] h-[380px] w-[460px] blur-3xl ${op.tertiary}`}
        style={{ background: grad3 }}
      />
    </div>
  );
};
