import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  clearLocalWhisperCache,
  detectPreferredDevice,
  formatElapsedTime,
  isModelCachedLocally,
  loadLocalWhisperModel,
  resampleMonoTo16k,
  WHISPER_MODELS,
} from '../utils/audioTranscription';

describe('Local Whisper Transcription Engine', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('defines quantized Base (default) and Small Whisper models without paid APIs', () => {
    expect(WHISPER_MODELS.base.id).toBe('onnx-community/whisper-base');
    expect(WHISPER_MODELS.small.id).toBe('onnx-community/whisper-small');
    expect(WHISPER_MODELS.base.label).toMatch(/Base/i);
    expect(WHISPER_MODELS.small.label).toMatch(/Small/i);
  });

  it('formats elapsed recording time as MM:SS', () => {
    expect(formatElapsedTime(0)).toBe('00:00');
    expect(formatElapsedTime(65)).toBe('01:05');
    expect(formatElapsedTime(600)).toBe('10:00');
  });

  it('downmixes stereo audio and resamples to 16 kHz mono Float32Array', () => {
    const fakeBuffer = {
      numberOfChannels: 2,
      sampleRate: 48000,
      length: 48000,
      getChannelData: (ch: number) => {
        const arr = new Float32Array(48000);
        arr.fill(ch === 0 ? 0.4 : 0.2);
        return arr;
      },
    } as unknown as AudioBuffer;

    const resampled = resampleMonoTo16k(fakeBuffer);
    expect(resampled).toBeInstanceOf(Float32Array);
    expect(resampled.length).toBe(16000);
    expect(resampled[0]).toBeCloseTo(0.3, 4);
  });

  it('falls back to CPU WASM when WebGPU is unavailable', async () => {
    const device = await detectPreferredDevice();
    expect(device).toBe('wasm');
  });

  it('requires internet only if model is not cached locally, and supports cache cleanup', async () => {
    vi.stubGlobal('navigator', { onLine: false });
    expect(await isModelCachedLocally('base')).toBe(false);
    await expect(loadLocalWhisperModel('base')).rejects.toThrow(/not downloaded yet/i);
    await clearLocalWhisperCache();
    expect(await isModelCachedLocally('base')).toBe(false);
  });
});
