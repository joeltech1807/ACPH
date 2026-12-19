import { useEffect, useState } from 'react';
import { Type } from 'lucide-react';

export type FontScale = 'sm' | 'md' | 'lg';

const STORAGE_KEY = 'acph_font_scale_v1';

export function getSavedFontScale(): FontScale {
  try {
    const val = localStorage.getItem(STORAGE_KEY);
    if (val === 'sm' || val === 'lg') return val;
  } catch { /* ignore */ }
  return 'md';
}

export function applyFontScale(scale: FontScale): void {
  if (typeof document === 'undefined') return;
  if (scale === 'md') {
    document.documentElement.removeAttribute('data-font-scale');
  } else {
    document.documentElement.setAttribute('data-font-scale', scale);
  }
  try {
    localStorage.setItem(STORAGE_KEY, scale);
  } catch { /* ignore */ }
}

interface FontSizeControlProps {
  compact?: boolean;
  dark?: boolean;
}

export function FontSizeControl({ compact = false, dark = false }: FontSizeControlProps) {
  const [scale, setScale] = useState<FontScale>(() => getSavedFontScale());

  useEffect(() => {
    applyFontScale(scale);
  }, [scale]);

  const options: Array<{ id: FontScale; label: string; title: string }> = [
    { id: 'sm', label: 'A-', title: 'Smaller text' },
    { id: 'md', label: 'A', title: 'Default text size' },
    { id: 'lg', label: 'A+', title: 'Larger text' },
  ];

  return (
    <div
      role="group"
      aria-label="Text size"
      className={`inline-flex items-center gap-1 rounded-lg border p-0.5 ${
        dark
          ? 'border-slate-700 bg-slate-800/80 text-slate-200'
          : 'border-slate-200 bg-slate-50 text-slate-700'
      }`}
    >
      {!compact && (
        <span className={`inline-flex items-center gap-1 pl-2 pr-1 text-[11px] font-semibold ${dark ? 'text-slate-300' : 'text-slate-500'}`}>
          <Type className="h-3.5 w-3.5" />
          Text
        </span>
      )}
      {options.map((opt) => {
        const active = scale === opt.id;
        return (
          <button
            key={opt.id}
            type="button"
            aria-pressed={active}
            title={opt.title}
            onClick={() => setScale(opt.id)}
            className={`rounded-md px-2 py-1 text-xs font-bold transition-colors ${
              active
                ? dark
                  ? 'bg-teal-600 text-white'
                  : 'bg-[#0c1b2e] text-white'
                : dark
                  ? 'text-slate-300 hover:bg-slate-700'
                  : 'text-slate-700 hover:bg-white'
            }`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}
