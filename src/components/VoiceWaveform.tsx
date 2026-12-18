import React from 'react';

interface VoiceWaveformProps {
  active: boolean;
  tone?: 'teal' | 'indigo' | 'blue';
  className?: string;
}

const BAR_COLOR = {
  teal: 'bg-teal-600',
  indigo: 'bg-indigo-600',
  blue: 'bg-blue-600',
};

/** Compact 5-bar animated listening indicator for the voice assistants. */
export const VoiceWaveform: React.FC<VoiceWaveformProps> = ({
  active,
  tone = 'teal',
  className = '',
}) => {
  if (!active) return null;
  const delays = ['0ms', '140ms', '280ms', '180ms', '80ms'];
  return (
    <span className={`inline-flex h-4 items-center gap-[2.5px] ${className}`} aria-hidden="true">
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
