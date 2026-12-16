export type AsrQualityTier = 'lightweight' | 'balanced' | 'higher_accuracy';

export interface AsrModelProfile {
  tier: AsrQualityTier;
  id: string;
  label: string;
  approxSize: string;
  languages: string;
  description: string;
  mobileSafe: boolean;
}

export const ASR_MODEL_PROFILES: Record<AsrQualityTier, AsrModelProfile> = {
  lightweight: {
    tier: 'lightweight',
    id: 'onnx-community/whisper-base',
    label: 'Lightweight · Whisper Base',
    approxSize: '~73 MB',
    languages: 'Multilingual',
    description: 'Recommended for mobile and low-memory devices. Multilingual with much higher accuracy than Whisper Tiny.',
    mobileSafe: true,
  },
  balanced: {
    tier: 'balanced',
    id: 'onnx-community/distil-small.en',
    label: 'Balanced · Distil-Whisper Small EN',
    approxSize: '~164 MB',
    languages: 'English (166M params)',
    description: 'Recommended desktop default for English interviews. Fast distilled Whisper Small with strong medical & short-word accuracy.',
    mobileSafe: false,
  },
  higher_accuracy: {
    tier: 'higher_accuracy',
    id: 'onnx-community/whisper-small',
    label: 'Higher Accuracy · Whisper Small',
    approxSize: '~237 MB',
    languages: 'Multilingual',
    description: 'Highest accuracy for accented, code-switched, or complex medical speech on capable desktops.',
    mobileSafe: false,
  },
};

export interface DeviceCapability {
  isMobile: boolean;
  deviceMemoryGb: number | null;
  hardwareConcurrency: number | null;
  recommendedAsrTier: AsrQualityTier;
}

export function detectDeviceCapability(): DeviceCapability {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  const isMobile = /android|iphone|ipad|ipod|mobile/i.test(ua);
  const deviceMemoryGb =
    typeof navigator !== 'undefined' && typeof (navigator as Navigator & { deviceMemory?: number }).deviceMemory === 'number'
      ? (navigator as Navigator & { deviceMemory: number }).deviceMemory
      : null;
  const hardwareConcurrency =
    typeof navigator !== 'undefined' && typeof navigator.hardwareConcurrency === 'number'
      ? navigator.hardwareConcurrency
      : null;

  const capableDesktop = !isMobile && (deviceMemoryGb === null || deviceMemoryGb >= 4);
  return {
    isMobile,
    deviceMemoryGb,
    hardwareConcurrency,
    recommendedAsrTier: capableDesktop ? 'balanced' : 'lightweight',
  };
}

const ASR_TIER_KEY = 'acph_assistant_asr_tier_v2';

export function getSavedAsrTier(): AsrQualityTier {
  try {
    const val = localStorage.getItem(ASR_TIER_KEY);
    if (val === 'lightweight' || val === 'balanced' || val === 'higher_accuracy') return val;
  } catch { /* ignore */ }
  return detectDeviceCapability().recommendedAsrTier;
}

export function saveAsrTier(tier: AsrQualityTier): void {
  try { localStorage.setItem(ASR_TIER_KEY, tier); } catch { /* ignore */ }
}
