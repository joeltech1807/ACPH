export type ModelProfileId = 'lightweight' | 'balanced' | 'high_accuracy';
export type AsrQualityTier = 'lightweight' | 'balanced' | 'higher_accuracy';
export type ChatQualityTier = 'standard' | 'higher_accuracy';

export interface AsrModelProfile {
  tier: AsrQualityTier;
  id: string;
  label: string;
  approxSize: string;
  approxBytes: number;
  languages: string;
  license: string;
  englishOnly: boolean;
  dtype: { encoder_model: string; decoder_model_merged: string };
  description: string;
  mobileSafe: boolean;
}

export interface ChatModelProfile {
  tier: ChatQualityTier;
  id: string;
  fallbackId?: string;
  label: string;
  approxSize: string;
  approxBytes: number;
  license: string;
  description: string;
  desktopRecommendedOnly: boolean;
}

export interface CombinedModelProfile {
  id: ModelProfileId;
  label: string;
  summary: string;
  asrTier: AsrQualityTier;
  chatTier: ChatQualityTier;
  approxTotalSize: string;
  mobileSafe: boolean;
}

export const ASR_MODEL_PROFILES: Record<AsrQualityTier, AsrModelProfile> = {
  lightweight: {
    tier: 'lightweight',
    id: 'onnx-community/moonshine-base-ONNX',
    label: 'Moonshine Base ONNX',
    approxSize: '~61 MB',
    approxBytes: 61 * 1024 * 1024,
    languages: 'English (variable-length)',
    license: 'MIT',
    englishOnly: true,
    dtype: { encoder_model: 'quantized', decoder_model_merged: 'quantized' },
    description: 'Fastest local English ASR (~270 ms avg in benchmark, 10/10 semantic accuracy). Ideal for mobile and instant hands-free turns.',
    mobileSafe: true,
  },
  balanced: {
    tier: 'balanced',
    id: 'onnx-community/whisper-base',
    label: 'Whisper Base (Multilingual)',
    approxSize: '~73 MB',
    approxBytes: 73 * 1024 * 1024,
    languages: 'Multilingual (Indian English + regional)',
    license: 'Apache-2.0',
    englishOnly: false,
    dtype: { encoder_model: 'q8', decoder_model_merged: 'quantized' },
    description: 'Balanced multilingual ASR (~1.55 s avg in benchmark, 10/10 semantic accuracy). Strong Indian English & medical terminology support.',
    mobileSafe: true,
  },
  higher_accuracy: {
    tier: 'higher_accuracy',
    id: 'onnx-community/distil-small.en',
    label: 'Distil-Whisper Small EN',
    approxSize: '~164 MB',
    approxBytes: 164 * 1024 * 1024,
    languages: 'English (166M params)',
    license: 'MIT',
    englishOnly: true,
    dtype: { encoder_model: 'q8', decoder_model_merged: 'quantized' },
    description: 'High-accuracy 166M-parameter English ASR for capable desktops and WebGPU devices.',
    mobileSafe: false,
  },
};

export const CHAT_MODEL_PROFILES: Record<ChatQualityTier, ChatModelProfile> = {
  standard: {
    tier: 'standard',
    id: 'onnx-community/SmolLM2-360M-Instruct-ONNX',
    fallbackId: 'onnx-community/Qwen3-0.6B-ONNX',
    label: 'SmolLM2 360M Instruct (Fast)',
    approxSize: '~272–386 MB',
    approxBytes: 363 * 1024 * 1024,
    license: 'Apache-2.0',
    description: 'Lightweight 360M-parameter instruction model optimised for fast local rewriting (Q4F16 ~272 MB on WebGPU, Q8 ~363 MB / Q4 ~386 MB on WASM).',
    desktopRecommendedOnly: false,
  },
  higher_accuracy: {
    tier: 'higher_accuracy',
    id: 'onnx-community/Qwen3-0.6B-ONNX',
    fallbackId: 'onnx-community/SmolLM2-360M-Instruct-ONNX',
    label: 'Qwen3 0.6B ONNX (Higher Quality)',
    approxSize: '~570–919 MB',
    approxBytes: 618 * 1024 * 1024,
    license: 'Apache-2.0',
    description: 'Larger 600M-parameter model for richer rewriting on capable desktops (Q4F16 on WebGPU, Q8/Q4 on WASM).',
    desktopRecommendedOnly: true,
  },
};

export const COMBINED_PROFILES: Record<ModelProfileId, CombinedModelProfile> = {
  lightweight: {
    id: 'lightweight',
    label: 'Lightweight (Mobile / Fast)',
    summary: 'Moonshine Base (~61 MB) + SmolLM2 360M Instruct (~272–386 MB)',
    asrTier: 'lightweight',
    chatTier: 'standard',
    approxTotalSize: '~333–447 MB',
    mobileSafe: true,
  },
  balanced: {
    id: 'balanced',
    label: 'Balanced (Recommended Desktop)',
    summary: 'Whisper Base (~73 MB) + SmolLM2 360M Instruct (~272–386 MB)',
    asrTier: 'balanced',
    chatTier: 'standard',
    approxTotalSize: '~345–459 MB',
    mobileSafe: true,
  },
  high_accuracy: {
    id: 'high_accuracy',
    label: 'High Accuracy (Capable Desktop)',
    summary: 'Distil-Whisper Small EN (~164 MB) + Qwen3 0.6B (~570–919 MB)',
    asrTier: 'higher_accuracy',
    chatTier: 'higher_accuracy',
    approxTotalSize: '~734 MB–1.08 GB',
    mobileSafe: false,
  },
};

export interface DeviceCapability {
  isMobile: boolean;
  deviceMemoryGb: number | null;
  hardwareConcurrency: number | null;
  wasmSupported: boolean;
  webGpuSupported: boolean;
  storageAvailableMb: number | null;
  recommendedProfile: ModelProfileId;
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
  const wasmSupported = typeof WebAssembly === 'object';
  const webGpuSupported = typeof navigator !== 'undefined' && 'gpu' in navigator;

  let recommendedProfile: ModelProfileId = 'balanced';
  if (isMobile || (deviceMemoryGb !== null && deviceMemoryGb <= 4)) {
    recommendedProfile = 'lightweight';
  }

  return {
    isMobile,
    deviceMemoryGb,
    hardwareConcurrency,
    wasmSupported,
    webGpuSupported,
    storageAvailableMb: null,
    recommendedProfile,
  };
}

export async function estimateStorageAvailableMb(): Promise<number | null> {
  try {
    const est = await navigator.storage?.estimate?.();
    if (est?.quota && est.usage !== undefined) {
      return Math.round((est.quota - est.usage) / (1024 * 1024));
    }
  } catch { /* ignore */ }
  return null;
}

const PROFILE_KEY = 'acph_local_ai_profile_v3';

export function getSavedModelProfile(): ModelProfileId {
  try {
    const val = localStorage.getItem(PROFILE_KEY);
    if (val === 'lightweight' || val === 'balanced' || val === 'high_accuracy') return val;
  } catch { /* ignore */ }
  return detectDeviceCapability().recommendedProfile;
}

export function saveModelProfile(profile: ModelProfileId): void {
  try { localStorage.setItem(PROFILE_KEY, profile); } catch { /* ignore */ }
}
