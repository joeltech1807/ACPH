import React from 'react';

/** Subtle sacred-geometry / lotus-inspired backdrop for Login and Loading screens. */
export const AmbientLotusBackdrop: React.FC<{ className?: string }> = ({ className = '' }) => (
  <svg
    viewBox="0 0 800 600"
    fill="none"
    aria-hidden="true"
    className={`pointer-events-none select-none ${className}`}
  >
    <defs>
      <radialGradient id="acphGlowTeal" cx="50%" cy="45%" r="50%">
        <stop offset="0%" stopColor="#0f766e" stopOpacity="0.10" />
        <stop offset="65%" stopColor="#0c1b2e" stopOpacity="0.03" />
        <stop offset="100%" stopColor="#0c1b2e" stopOpacity="0" />
      </radialGradient>
      <radialGradient id="acphGlowGold" cx="50%" cy="50%" r="50%">
        <stop offset="0%" stopColor="#c7a96b" stopOpacity="0.12" />
        <stop offset="100%" stopColor="#c7a96b" stopOpacity="0" />
      </radialGradient>
    </defs>
    <circle cx="400" cy="280" r="290" fill="url(#acphGlowTeal)" />
    <circle cx="620" cy="140" r="160" fill="url(#acphGlowGold)" />
    <circle cx="400" cy="280" r="140" stroke="#0c1b2e" strokeOpacity="0.055" strokeWidth="1" />
    <circle cx="400" cy="280" r="205" stroke="#0f766e" strokeOpacity="0.06" strokeWidth="1" strokeDasharray="4 6" />
    <circle cx="400" cy="280" r="270" stroke="#0c1b2e" strokeOpacity="0.04" strokeWidth="1" />
    {/* Minimal 8-petal lotus geometry */}
    {[0, 45, 90, 135].map((deg) => (
      <ellipse
        key={deg}
        cx="400"
        cy="280"
        rx="46"
        ry="128"
        transform={`rotate(${deg} 400 280)`}
        stroke="#0f766e"
        strokeOpacity="0.07"
        strokeWidth="1"
      />
    ))}
  </svg>
);

/** Minimal line illustration for empty healing records list. */
export const EmptyRecordsIllustration: React.FC<{ className?: string }> = ({ className = 'h-24 w-24' }) => (
  <svg viewBox="0 0 120 120" fill="none" aria-hidden="true" className={className}>
    <circle cx="60" cy="60" r="48" fill="#f0fdfa" />
    <circle cx="60" cy="60" r="38" stroke="#0f766e" strokeOpacity="0.14" strokeWidth="1" strokeDasharray="3 4" />
    <rect x="36" y="28" width="48" height="62" rx="8" fill="#ffffff" stroke="#cbd5e1" strokeWidth="1.5" />
    <path d="M46 46h28M46 56h20M46 66h24" stroke="#94a3b8" strokeWidth="2" strokeLinecap="round" />
    <circle cx="79" cy="80" r="14" fill="#0c1b2e" />
    <path d="M79 74v12M73 80h12" stroke="#ffffff" strokeWidth="2" strokeLinecap="round" />
  </svg>
);

/** Minimal line illustration for zero search results. */
export const EmptySearchIllustration: React.FC<{ className?: string }> = ({ className = 'h-24 w-24' }) => (
  <svg viewBox="0 0 120 120" fill="none" aria-hidden="true" className={className}>
    <circle cx="60" cy="60" r="48" fill="#f8fafc" />
    <circle cx="55" cy="54" r="22" fill="#ffffff" stroke="#cbd5e1" strokeWidth="2" />
    <circle cx="55" cy="54" r="14" stroke="#0f766e" strokeOpacity="0.2" strokeWidth="1.25" strokeDasharray="2 3" />
    <path d="M71 70l14 14" stroke="#0c1b2e" strokeWidth="3.5" strokeLinecap="round" />
    <path d="M49 54h12" stroke="#94a3b8" strokeWidth="2" strokeLinecap="round" />
  </svg>
);

/** Subtle decorative corner rings for welcome banners. */
export const WellnessBannerAccent: React.FC<{ className?: string }> = ({ className = '' }) => (
  <svg viewBox="0 0 240 140" fill="none" aria-hidden="true" className={`pointer-events-none select-none ${className}`}>
    <circle cx="195" cy="70" r="88" stroke="#0f766e" strokeOpacity="0.10" strokeWidth="1" />
    <circle cx="195" cy="70" r="62" stroke="#c7a96b" strokeOpacity="0.16" strokeWidth="1" strokeDasharray="3 5" />
    <circle cx="195" cy="70" r="36" stroke="#0f766e" strokeOpacity="0.14" strokeWidth="1" />
    <path d="M195 38c10 12 10 52 0 64-10-12-10-52 0-64Z" stroke="#0f766e" strokeOpacity="0.18" strokeWidth="1" />
    <path d="M163 70c12-10 52-10 64 0-12 10-52 10-64 0Z" stroke="#0f766e" strokeOpacity="0.14" strokeWidth="1" />
  </svg>
);
