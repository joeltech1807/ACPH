import React from 'react';

interface VoiceWaveformProps {
  active: boolean;
  tone?: 'gold' | 'teal' | 'indigo' | 'blue';
  className?: string;
}

const BAR_COLOR: Record<NonNullable<VoiceWaveformProps['tone']>, string> = {
  gold: 'bg-gradient-to-t from-[#BF9B30] via-[#F1B501] to-[#FFC004]',
  teal: 'bg-gradient-to-t from-[#BF9B30] via-[#F1B501] to-[#FFC004]',
  indigo: 'bg-gradient-to-t from-[#BF9B30] via-[#F1B501] to-[#FFC004]',
  blue: 'bg-gradient-to-t from-[#BF9B30] via-[#F1B501] to-[#FFC004]',
};

/** Compact 5-bar animated golden listening indicator for the voice assistants. */
export const VoiceWaveform: React.FC<VoiceWaveformProps> = ({
  active,
  tone = 'gold',
  className = '',
}) => {
  if (!active) return null;
  const delays = ['0ms', '140ms', '280ms', '180ms', '80ms'];
  return (
    <span className={`inline-flex h-4 items-center gap-[3px] ${className}`} aria-hidden="true">
      {delays.map((delay, idx) => (
        <span
          key={idx}
          className={`acph-wave-bar w-[2.5px] rounded-full ${BAR_COLOR[tone]}`}
          style={{ animationDelay: delay }}
        />
      ))}
    </span>
  );
};
