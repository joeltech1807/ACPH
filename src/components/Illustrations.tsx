import React from 'react';

/**
 * Luxury Gold, Champagne & Pearl Sacred-Lotus Geometric Backdrop
 * Recoloured strictly to the authoritative ACPH palette (#BF9B30, #F1B501, #FFC004, #FFE28A, #FFFFFF).
 */
export const AmbientLotusBackdrop: React.FC<{ className?: string; dark?: boolean }> = ({
  className = '',
  dark = false,
}) => {
  const strokeMain = dark ? '#FFE28A' : '#BF9B30';
  const strokeSub = dark ? '#FFC004' : '#F1B501';
  return (
    <svg
      viewBox="0 0 800 600"
      fill="none"
      aria-hidden="true"
      className={`pointer-events-none select-none ${className}`}
    >
      <defs>
        <radialGradient id="acphLuxGlowPrimary" cx="50%" cy="46%" r="52%">
          <stop offset="0%" stopColor="#FFE28A" stopOpacity={dark ? '0.18' : '0.32'} />
          <stop offset="55%" stopColor="#FFC004" stopOpacity={dark ? '0.07' : '0.09'} />
          <stop offset="100%" stopColor="#BF9B30" stopOpacity="0" />
        </radialGradient>
        <radialGradient id="acphLuxGlowCorner" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#F1B501" stopOpacity={dark ? '0.16' : '0.18'} />
          <stop offset="100%" stopColor="#BF9B30" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="acphGoldLine" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#FFE28A" />
          <stop offset="50%" stopColor="#FFC004" />
          <stop offset="100%" stopColor="#BF9B30" />
        </linearGradient>
      </defs>
      <circle cx="400" cy="285" r="300" fill="url(#acphLuxGlowPrimary)" />
      <circle cx="660" cy="120" r="185" fill="url(#acphLuxGlowCorner)" />
      <circle cx="140" cy="490" r="165" fill="url(#acphLuxGlowCorner)" />

      {/* Concentric sacred-geometry rings */}
      <circle cx="400" cy="285" r="118" stroke={strokeMain} strokeOpacity={dark ? '0.16' : '0.15'} strokeWidth="1" />
      <circle cx="400" cy="285" r="178" stroke={strokeSub} strokeOpacity={dark ? '0.15' : '0.14'} strokeWidth="1" strokeDasharray="3 7" />
      <circle cx="400" cy="285" r="244" stroke={strokeMain} strokeOpacity={dark ? '0.10' : '0.11'} strokeWidth="1" />
      <circle cx="400" cy="285" r="296" stroke={strokeMain} strokeOpacity={dark ? '0.06' : '0.07'} strokeWidth="0.75" strokeDasharray="1 8" />

      {/* 12-fold fine chakra/lotus petal geometry */}
      {[0, 30, 60, 90, 120, 150].map((deg) => (
        <ellipse
          key={deg}
          cx="400"
          cy="285"
          rx="42"
          ry="136"
          transform={`rotate(${deg} 400 285)`}
          stroke="url(#acphGoldLine)"
          strokeOpacity={dark ? '0.15' : '0.14'}
          strokeWidth="1"
        />
      ))}

      {/* Subtle cardinal diamond points */}
      <path
        d="M400 132 L412 285 L400 438 L388 285 Z"
        stroke={strokeMain}
        strokeOpacity={dark ? '0.14' : '0.12'}
        strokeWidth="0.9"
      />
      <path
        d="M247 285 L400 273 L553 285 L400 297 Z"
        stroke={strokeMain}
        strokeOpacity={dark ? '0.14' : '0.12'}
        strokeWidth="0.9"
      />
    </svg>
  );
};

/** Luxury geometric chakra & lotus medallion for desktop authentication showcase panel. */
export const LuxuryChakraMedallion: React.FC<{ className?: string }> = ({ className = 'h-48 w-48' }) => (
  <svg viewBox="0 0 220 220" fill="none" aria-hidden="true" className={`pointer-events-none select-none ${className}`}>
    <defs>
      <linearGradient id="medallionGold" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stopColor="#FFE28A" />
        <stop offset="45%" stopColor="#FFC004" />
        <stop offset="78%" stopColor="#F1B501" />
        <stop offset="100%" stopColor="#BF9B30" />
      </linearGradient>
      <radialGradient id="medallionCore" cx="50%" cy="50%" r="50%">
        <stop offset="0%" stopColor="#FFE28A" stopOpacity="0.34" />
        <stop offset="70%" stopColor="#F1B501" stopOpacity="0.08" />
        <stop offset="100%" stopColor="#BF9B30" stopOpacity="0" />
      </radialGradient>
    </defs>
    <circle cx="110" cy="110" r="102" fill="url(#medallionCore)" />
    <circle cx="110" cy="110" r="96" stroke="url(#medallionGold)" strokeOpacity="0.32" strokeWidth="1" />
    <circle cx="110" cy="110" r="78" stroke="#FFE28A" strokeOpacity="0.28" strokeWidth="1" strokeDasharray="2 5" />
    <circle cx="110" cy="110" r="56" stroke="url(#medallionGold)" strokeOpacity="0.45" strokeWidth="1.1" />
    {[0, 45, 90, 135].map((deg) => (
      <ellipse
        key={deg}
        cx="110"
        cy="110"
        rx="22"
        ry="68"
        transform={`rotate(${deg} 110 110)`}
        stroke="url(#medallionGold)"
        strokeOpacity="0.42"
        strokeWidth="1.1"
      />
    ))}
    <circle cx="110" cy="110" r="8" fill="url(#medallionGold)" fillOpacity="0.85" />
    <circle cx="110" cy="110" r="16" stroke="#FFE28A" strokeOpacity="0.65" strokeWidth="1" />
  </svg>
);

/** Refined gold & pearl line illustration for empty healing records list. */
export const EmptyRecordsIllustration: React.FC<{ className?: string }> = ({ className = 'h-28 w-28' }) => (
  <svg viewBox="0 0 128 128" fill="none" aria-hidden="true" className={className}>
    <defs>
      <linearGradient id="emptyDocGold" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stopColor="#FFE28A" />
        <stop offset="45%" stopColor="#FFC004" />
        <stop offset="100%" stopColor="#BF9B30" />
      </linearGradient>
      <radialGradient id="emptyDocHalo" cx="50%" cy="50%" r="50%">
        <stop offset="0%" stopColor="#FFE28A" stopOpacity="0.42" />
        <stop offset="100%" stopColor="#FFFDF6" stopOpacity="0" />
      </radialGradient>
    </defs>
    <circle cx="64" cy="64" r="54" fill="url(#emptyDocHalo)" />
    <circle cx="64" cy="64" r="46" fill="#FAF6EC" stroke="#E5DCC8" strokeWidth="1" />
    <circle cx="64" cy="64" r="38" stroke="#BF9B30" strokeOpacity="0.32" strokeWidth="1" strokeDasharray="3 4" />
    <rect x="38" y="28" width="50" height="66" rx="9" fill="#FFFFFF" stroke="#D3C5A6" strokeWidth="1.5" />
    <rect x="38" y="28" width="50" height="6" rx="3" fill="url(#emptyDocGold)" />
    <path d="M48 47h30M48 57h22M48 67h26M48 77h16" stroke="#BFA874" strokeWidth="2" strokeLinecap="round" />
    <circle cx="84" cy="84" r="15" fill="url(#emptyDocGold)" stroke="#FFFFFF" strokeWidth="2" />
    <path d="M84 78v12M78 84h12" stroke="#181510" strokeWidth="2.2" strokeLinecap="round" />
  </svg>
);

/** Refined gold & pearl line illustration for zero search results. */
export const EmptySearchIllustration: React.FC<{ className?: string }> = ({ className = 'h-28 w-28' }) => (
  <svg viewBox="0 0 128 128" fill="none" aria-hidden="true" className={className}>
    <defs>
      <linearGradient id="emptySearchGold" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stopColor="#FFE28A" />
        <stop offset="50%" stopColor="#FFC004" />
        <stop offset="100%" stopColor="#BF9B30" />
      </linearGradient>
    </defs>
    <circle cx="64" cy="64" r="48" fill="#FAF6EC" stroke="#E5DCC8" strokeWidth="1" />
    <circle cx="58" cy="57" r="23" fill="#FFFFFF" stroke="#BF9B30" strokeWidth="2" />
    <circle cx="58" cy="57" r="15" stroke="#F1B501" strokeOpacity="0.45" strokeWidth="1.25" strokeDasharray="2 3" />
    <path d="M75 74l15 15" stroke="#181510" strokeWidth="3.5" strokeLinecap="round" />
    <path d="M52 57h12" stroke="url(#emptySearchGold)" strokeWidth="2.2" strokeLinecap="round" />
  </svg>
);

/** Decorative champagne-gold filigree rings for hero & welcome banners. */
export const WellnessBannerAccent: React.FC<{ className?: string }> = ({ className = '' }) => (
  <svg viewBox="0 0 240 140" fill="none" aria-hidden="true" className={`pointer-events-none select-none ${className}`}>
    <defs>
      <linearGradient id="bannerFiligree" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stopColor="#FFE28A" />
        <stop offset="50%" stopColor="#FFC004" />
        <stop offset="100%" stopColor="#BF9B30" />
      </linearGradient>
    </defs>
    <circle cx="195" cy="70" r="92" stroke="url(#bannerFiligree)" strokeOpacity="0.22" strokeWidth="1" />
    <circle cx="195" cy="70" r="65" stroke="#BF9B30" strokeOpacity="0.28" strokeWidth="1" strokeDasharray="3 5" />
    <circle cx="195" cy="70" r="38" stroke="url(#bannerFiligree)" strokeOpacity="0.34" strokeWidth="1.1" />
    <path d="M195 34c11 13 11 59 0 72-11-13-11-59 0-72Z" stroke="#F1B501" strokeOpacity="0.32" strokeWidth="1" />
    <path d="M159 70c13-11 59-11 72 0-13 11-59 11-72 0Z" stroke="#BF9B30" strokeOpacity="0.26" strokeWidth="1" />
  </svg>
);
