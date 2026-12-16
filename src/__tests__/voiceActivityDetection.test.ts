import { describe, expect, it } from 'vitest';
import {
  computeFrameRms,
  computeWaveformBars,
  VoiceActivityDetector,
} from '../utils/voiceActivityDetection';

function makeFrame(amplitude: number, length = 128): Float32Array {
  const buf = new Float32Array(length);
  for (let i = 0; i < length; i += 1) {
    buf[i] = i % 2 === 0 ? amplitude : -amplitude;
  }
  return buf;
}

describe('VoiceActivityDetector (hands-free end-of-answer detection)', () => {
  it('computes RMS and normalized waveform bars from live audio frames', () => {
    const quiet = makeFrame(0.002);
    const loud = makeFrame(0.15);
    expect(computeFrameRms(quiet)).toBeCloseTo(0.002, 4);
    expect(computeFrameRms(loud)).toBeCloseTo(0.15, 4);

    const bars = computeWaveformBars(new Uint8Array([0, 64, 128, 255]), 4);
    expect(bars).toHaveLength(4);
    expect(bars[0]).toBeGreaterThanOrEqual(0.08);
    expect(bars[3]).toBe(1);
  });

  it('allows natural pauses between words without cutting off, then finalizes after 1.5s silence', () => {
    const vad = new VoiceActivityDetector({ silenceThresholdMs: 1500, noResponseTimeoutMs: 10000 });
    vad.reset(0);

    // 250ms of speech ("Joel Anto")
    let snap = vad.processFrame(makeFrame(0.08), 50, 50);
    expect(snap.hasSpeechStarted).toBe(false);
    for (let t = 100; t <= 250; t += 50) {
      snap = vad.processFrame(makeFrame(0.08), t, 50);
    }
    expect(snap.hasSpeechStarted).toBe(true);

    // Natural 700ms pause between words -> must NOT finalize
    for (let t = 300; t <= 950; t += 50) {
      snap = vad.processFrame(makeFrame(0.002), t, 50);
      expect(snap.event).toBe('none');
    }

    // Resume speaking ("Edwin")
    snap = vad.processFrame(makeFrame(0.09), 1000, 50);
    expect(snap.event).toBe('none');

    // Continuous silence for 1450ms -> still waiting
    for (let t = 1050; t <= 2450; t += 50) {
      snap = vad.processFrame(makeFrame(0.002), t, 50);
      expect(snap.event).toBe('none');
    }

    // At 1500ms continuous silence -> finalize-speech!
    snap = vad.processFrame(makeFrame(0.002), 2500, 50);
    expect(snap.event).toBe('finalize-speech');
  });

  it('respects configurable silence threshold up to 2.5 seconds', () => {
    const vad = new VoiceActivityDetector({ silenceThresholdMs: 2500 });
    vad.reset(0);
    for (let t = 50; t <= 250; t += 50) {
      vad.processFrame(makeFrame(0.08), t, 50);
    }
    // 2000ms of silence should not finalize when threshold is 2500ms
    for (let t = 300; t <= 2250; t += 50) {
      const s = vad.processFrame(makeFrame(0.002), t, 50);
      expect(s.event).toBe('none');
    }
    const done = vad.processFrame(makeFrame(0.002), 2750, 50);
    expect(done.event).toBe('finalize-speech');
  });

  it('ignores steady background noise and emits no-response-timeout when silent', () => {
    const vad = new VoiceActivityDetector({ silenceThresholdMs: 1500, noResponseTimeoutMs: 5000 });
    vad.reset(0);

    // Steady low-level background hum (0.008 RMS) should not trigger speech
    let timeoutSeen = false;
    for (let t = 50; t <= 5100; t += 50) {
      const snap = vad.processFrame(makeFrame(0.008), t, 50);
      expect(snap.hasSpeechStarted).toBe(false);
      if (snap.event === 'no-response-timeout') timeoutSeen = true;
    }
    expect(timeoutSeen).toBe(true);
  });
});
