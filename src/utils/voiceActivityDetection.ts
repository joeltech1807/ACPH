export interface VadConfig {
  /** Continuous silence duration (ms) after speech before finalizing the answer. */
  silenceThresholdMs: number;
  /** Maximum duration (ms) of a single spoken answer before finalizing. */
  maxAnswerDurationMs: number;
  /** Duration (ms) with no detected speech before showing a no-response prompt. */
  noResponseTimeoutMs: number;
  /** Minimum RMS amplitude required to consider a frame as speech. */
  minSpeechRms: number;
  /** Multiplier over adaptive background noise floor for speech detection. */
  noiseFloorMultiplier: number;
  /** Minimum continuous/accumulated speech duration (ms) before speech is confirmed. */
  minSpeechDurationMs: number;
}

export const DEFAULT_VAD_CONFIG: VadConfig = {
  silenceThresholdMs: 1800,
  maxAnswerDurationMs: 45000,
  noResponseTimeoutMs: 10000,
  minSpeechRms: 0.013,
  noiseFloorMultiplier: 2.5,
  minSpeechDurationMs: 160,
};

export const SILENCE_THRESHOLD_MIN_MS = 1000;
export const SILENCE_THRESHOLD_MAX_MS = 2500;
export const DEFAULT_POST_SPEECH_DELAY_MS = 350;

export type VadEvent = 'none' | 'speech-start' | 'finalize-speech' | 'no-response-timeout';

export interface VadSnapshot {
  rms: number;
  noiseFloor: number;
  speechThreshold: number;
  isSpeechFrame: boolean;
  hasSpeechStarted: boolean;
  silenceDurationMs: number;
  listeningDurationMs: number;
  event: VadEvent;
}

/** Computes root-mean-square energy of a time-domain audio frame. */
export function computeFrameRms(samples: Float32Array): number {
  if (samples.length === 0) return 0;
  let sumSq = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const v = samples[i];
    sumSq += v * v;
  }
  return Math.sqrt(sumSq / samples.length);
}

/** Resamples mono Float32 PCM audio from `fromRate` to `toRate` (default 16 kHz) using linear interpolation. */
export function resampleFloat32(
  input: Float32Array,
  fromRate: number,
  toRate = 16000,
): Float32Array {
  if (input.length === 0 || fromRate === toRate) return input;
  const ratio = fromRate / toRate;
  const outLen = Math.max(1, Math.floor(input.length / ratio));
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i += 1) {
    const srcPos = i * ratio;
    const idx = Math.floor(srcPos);
    const frac = srcPos - idx;
    const a = input[idx] ?? 0;
    const b = input[Math.min(idx + 1, input.length - 1)] ?? a;
    out[i] = a + (b - a) * frac;
  }
  return out;
}

/**
 * Removes DC offset and gently normalizes quiet speech segments toward a target
 * peak of 0.7 so Whisper Tiny recognizes short words reliably without clipping.
 */
export function normalizeSpeechPcm(samples: Float32Array): Float32Array {
  if (samples.length === 0) return samples;
  let sum = 0;
  for (let i = 0; i < samples.length; i += 1) sum += samples[i];
  const mean = sum / samples.length;

  const out = new Float32Array(samples.length);
  let peak = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const centered = samples[i] - mean;
    out[i] = centered;
    const abs = Math.abs(centered);
    if (abs > peak) peak = abs;
  }

  if (peak >= 0.015 && peak < 0.65) {
    const gain = Math.min(8, 0.7 / peak);
    for (let i = 0; i < out.length; i += 1) {
      out[i] = Math.max(-0.98, Math.min(0.98, out[i] * gain));
    }
  }
  return out;
}

/** Maps frequency or time-domain samples to normalized bar heights (0..1) for a live waveform. */
export function computeWaveformBars(
  frequencyOrSamples: Uint8Array | Float32Array,
  barCount = 14,
): number[] {
  const bars = new Array<number>(barCount).fill(0.08);
  if (frequencyOrSamples.length === 0 || barCount <= 0) return bars;

  if (frequencyOrSamples instanceof Uint8Array) {
    const step = Math.max(1, Math.floor(frequencyOrSamples.length / barCount));
    for (let i = 0; i < barCount; i += 1) {
      let sum = 0;
      let count = 0;
      const start = i * step;
      for (let j = start; j < Math.min(frequencyOrSamples.length, start + step); j += 1) {
        sum += frequencyOrSamples[j] / 255;
        count += 1;
      }
      const avg = count > 0 ? sum / count : 0;
      bars[i] = Math.max(0.08, Math.min(1, avg * 1.35));
    }
    return bars;
  }

  const step = Math.max(1, Math.floor(frequencyOrSamples.length / barCount));
  for (let i = 0; i < barCount; i += 1) {
    let peak = 0;
    const start = i * step;
    for (let j = start; j < Math.min(frequencyOrSamples.length, start + step); j += 1) {
      const abs = Math.abs(frequencyOrSamples[j]);
      if (abs > peak) peak = abs;
    }
    bars[i] = Math.max(0.08, Math.min(1, peak * 4));
  }
  return bars;
}

/**
 * Stateful Voice Activity Detector (VAD) that adapts to background noise,
 * tolerates natural pauses during speech, and triggers end-of-answer only
 * after sustained silence following confirmed speech (or max answer duration).
 */
export class VoiceActivityDetector {
  private config: VadConfig;
  private noiseFloor = 0.005;
  private speechStarted = false;
  private speechStartedAtMs: number | null = null;
  private speechAccumulatedMs = 0;
  private lastSpeechAtMs: number | null = null;
  private listeningStartedAtMs: number | null = null;
  private noResponseEmitted = false;
  private finalized = false;

  constructor(config: Partial<VadConfig> = {}) {
    this.config = { ...DEFAULT_VAD_CONFIG, ...config };
  }

  updateConfig(partial: Partial<VadConfig>): void {
    this.config = { ...this.config, ...partial };
  }

  reset(nowMs = Date.now()): void {
    this.noiseFloor = 0.005;
    this.speechStarted = false;
    this.speechStartedAtMs = null;
    this.speechAccumulatedMs = 0;
    this.lastSpeechAtMs = null;
    this.listeningStartedAtMs = nowMs;
    this.noResponseEmitted = false;
    this.finalized = false;
  }

  processFrame(samples: Float32Array, nowMs = Date.now(), frameDurationMs = 50): VadSnapshot {
    if (this.listeningStartedAtMs === null) {
      this.listeningStartedAtMs = nowMs;
    }

    const rms = computeFrameRms(samples);
    const speechThreshold = Math.max(
      this.config.minSpeechRms,
      this.noiseFloor * this.config.noiseFloorMultiplier,
    );
    const isSpeechFrame = rms >= speechThreshold;

    if (!isSpeechFrame) {
      const alpha = this.speechStarted ? 0.04 : 0.1;
      const clampedRms = Math.min(rms, this.config.minSpeechRms * 1.5);
      this.noiseFloor = Math.max(0.002, Math.min(0.03, this.noiseFloor * (1 - alpha) + clampedRms * alpha));
    }

    let event: VadEvent = 'none';

    if (!this.finalized) {
      if (isSpeechFrame) {
        this.speechAccumulatedMs += frameDurationMs;
        this.lastSpeechAtMs = nowMs;
        if (!this.speechStarted && this.speechAccumulatedMs >= this.config.minSpeechDurationMs) {
          this.speechStarted = true;
          this.speechStartedAtMs = nowMs;
          this.noResponseEmitted = false;
          event = 'speech-start';
        }
      } else if (!this.speechStarted) {
        this.speechAccumulatedMs = Math.max(0, this.speechAccumulatedMs - frameDurationMs * 0.5);
      }

      const silenceDurationMs =
        this.speechStarted && this.lastSpeechAtMs !== null ? Math.max(0, nowMs - this.lastSpeechAtMs) : 0;
      const listeningDurationMs = Math.max(0, nowMs - this.listeningStartedAtMs);
      const speechElapsedMs =
        this.speechStarted && this.speechStartedAtMs !== null ? Math.max(0, nowMs - this.speechStartedAtMs) : 0;

      if (
        this.speechStarted &&
        (silenceDurationMs >= this.config.silenceThresholdMs ||
          speechElapsedMs >= this.config.maxAnswerDurationMs)
      ) {
        this.finalized = true;
        event = 'finalize-speech';
      } else if (
        !this.speechStarted &&
        !this.noResponseEmitted &&
        listeningDurationMs >= this.config.noResponseTimeoutMs
      ) {
        this.noResponseEmitted = true;
        event = 'no-response-timeout';
      }

      return {
        rms,
        noiseFloor: this.noiseFloor,
        speechThreshold,
        isSpeechFrame,
        hasSpeechStarted: this.speechStarted,
        silenceDurationMs,
        listeningDurationMs,
        event,
      };
    }

    return {
      rms,
      noiseFloor: this.noiseFloor,
      speechThreshold,
      isSpeechFrame,
      hasSpeechStarted: this.speechStarted,
      silenceDurationMs:
        this.lastSpeechAtMs !== null ? Math.max(0, nowMs - this.lastSpeechAtMs) : 0,
      listeningDurationMs: Math.max(0, nowMs - this.listeningStartedAtMs),
      event: 'none',
    };
  }
}
