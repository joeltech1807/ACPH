import React from 'react';

export type AcphLogoSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl';

const SIZE_CLASSES: Record<AcphLogoSize, string> = {
  xs: 'h-7 w-7 rounded-md p-0.5',
  sm: 'h-9 w-9 rounded-lg p-0.5',
  md: 'h-11 w-11 rounded-xl p-1',
  lg: 'h-16 w-16 rounded-2xl p-1.5',
  xl: 'h-24 w-24 sm:h-28 sm:w-28 rounded-2xl p-2',
};

interface AcphLogoProps {
  size?: AcphLogoSize;
  className?: string;
  imgClassName?: string;
  alt?: string;
}

export const AcphLogo: React.FC<AcphLogoProps> = ({
  size = 'md',
  className = '',
  imgClassName = '',
  alt = 'ACPH Healing Data Management System logo',
}) => {
  return (
    <div
      className={`inline-flex shrink-0 items-center justify-center overflow-hidden border border-[#D8C79F] bg-gradient-to-b from-white to-[#FCF9F0] shadow-[0_2px_10px_-2px_rgba(191,155,48,0.25)] ${SIZE_CLASSES[size]} ${className}`.trim()}
    >
      <img
        src="/acph-logo.png"
        alt={alt}
        className={`h-full w-full object-contain ${imgClassName}`.trim()}
        draggable={false}
      />
    </div>
  );
};
