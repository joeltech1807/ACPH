export interface TranscriptionLanguageOption {
  code: string;
  label: string;
}

export const TRANSCRIPTION_LANGUAGES: readonly TranscriptionLanguageOption[] = [
  { code: 'en', label: 'English (India / Global)' },
  { code: 'hi', label: 'Hindi' },
  { code: 'ta', label: 'Tamil' },
  { code: 'te', label: 'Telugu' },
  { code: 'kn', label: 'Kannada' },
  { code: 'ml', label: 'Malayalam' },
  { code: 'mr', label: 'Marathi' },
  { code: 'bn', label: 'Bengali' },
  { code: 'gu', label: 'Gujarati' },
];

const MAX_SINGLE_UPLOAD_BYTES = 3_500_000; // Safe margin below Vercel's 4.5 MB limit
const TARGET_SAMPLE_RATE = 16000;
const CHUNK_SECONDS = 85; // ~2.72 MB per 16 kHz mono 16-bit WAV chunk

export function pickSupportedAudioMimeType(): string {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
  ];
  for (const mime of candidates) {
    if (typeof MediaRecorder.isTypeSupported === 'function' && MediaRecorder.isTypeSupported(mime)) {
      return mime;
    }
  }
  return '';
}

export function formatElapsedTime(totalSeconds: number): string {
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function encodeWav16BitMono(samples: Float32Array, sampleRate: number): Blob {
  const byteLength = samples.length * 2;
  const buffer = new ArrayBuffer(44 + byteLength);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i += 1) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + byteLength, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM
  view.setUint16(20, 1, true);  // Linear PCM
  view.setUint16(22, 1, true);  // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, byteLength, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i += 1) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
    offset += 2;
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

function mixAndResampleTo16k(audioBuffer: AudioBuffer): Float32Array {
  const numChannels = audioBuffer.numberOfChannels;
  const srcLen = audioBuffer.length;
  const mono = new Float32Array(srcLen);
  for (let ch = 0; ch < numChannels; ch += 1) {
    const channelData = audioBuffer.getChannelData(ch);
    for (let i = 0; i < srcLen; i += 1) {
      mono[i] += channelData[i] / numChannels;
    }
  }

  if (audioBuffer.sampleRate === TARGET_SAMPLE_RATE) return mono;

  const ratio = audioBuffer.sampleRate / TARGET_SAMPLE_RATE;
  const outLen = Math.max(1, Math.floor(srcLen / ratio));
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i += 1) {
    const srcPos = i * ratio;
    const idx = Math.floor(srcPos);
    const frac = srcPos - idx;
    const a = mono[idx] ?? 0;
    const b = mono[Math.min(idx + 1, srcLen - 1)] ?? a;
    out[i] = a + (b - a) * frac;
  }
  return out;
}

/** Find a low-energy pause near targetIndex so chunks do not split mid-word. */
function findQuietSplitIndex(samples: Float32Array, targetIndex: number, sampleRate: number): number {
  const searchRadius = sampleRate * 5;
  const windowSize = Math.floor(sampleRate * 0.1);
  const start = Math.max(sampleRate, targetIndex - searchRadius);
  const end = Math.min(samples.length - sampleRate, targetIndex + searchRadius);
  if (end <= start) return targetIndex;

  let bestIdx = targetIndex;
  let lowestEnergy = Number.POSITIVE_INFINITY;
  for (let pos = start; pos <= end - windowSize; pos += windowSize) {
    let energy = 0;
    for (let i = 0; i < windowSize; i += 1) {
      const v = samples[pos + i];
      energy += v * v;
    }
    if (energy < lowestEnergy) {
      lowestEnergy = energy;
      bestIdx = pos + Math.floor(windowSize / 2);
    }
  }
  return bestIdx;
}

async function splitLongAudioIntoChunks(blob: Blob): Promise<Array<{ blob: Blob; filename: string }>> {
  if (blob.size <= MAX_SINGLE_UPLOAD_BYTES) {
    const ext = blob.type.includes('mp4') ? 'm4a' : blob.type.includes('ogg') ? 'ogg' : 'webm';
    return [{ blob, filename: `recording.${ext}` }];
  }

  const AudioCtx = window.AudioContext ?? (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) {
    throw new Error('This long recording exceeds the single-upload size limit and audio chunking is unavailable in this browser.');
  }

  const ctx = new AudioCtx();
  try {
    const arrayBuffer = await blob.arrayBuffer();
    const decoded = await ctx.decodeAudioData(arrayBuffer);
    const samples = mixAndResampleTo16k(decoded);

    const chunkSamples = CHUNK_SECONDS * TARGET_SAMPLE_RATE;
    const chunks: Array<{ blob: Blob; filename: string }> = [];
    let cursor = 0;
    let index = 1;

    while (cursor < samples.length) {
      let nextEnd = Math.min(samples.length, cursor + chunkSamples);
      if (nextEnd < samples.length) {
        nextEnd = findQuietSplitIndex(samples, nextEnd, TARGET_SAMPLE_RATE);
      }
      const slice = samples.subarray(cursor, nextEnd);
      chunks.push({
        blob: encodeWav16BitMono(slice, TARGET_SAMPLE_RATE),
        filename: `recording-part-${index}.wav`,
      });
      cursor = nextEnd;
      index += 1;
    }

    return chunks;
  } finally {
    await ctx.close().catch(() => {});
  }
}

export interface TranscribeOptions {
  language: string;
  consent: true;
  signal?: AbortSignal;
  onProgress?: (current: number, total: number) => void;
}

export async function transcribeAudioBlob(
  audioBlob: Blob,
  options: TranscribeOptions,
): Promise<{ text: string; chunkCount: number }> {
  if (!navigator.onLine) {
    throw new Error('Cloud transcription requires an internet connection. Your local record is unchanged.');
  }
  if (audioBlob.size < 256) {
    throw new Error('No audio was captured. Please check your microphone and try again.');
  }

  const chunks = await splitLongAudioIntoChunks(audioBlob);
  const parts: string[] = [];

  for (let i = 0; i < chunks.length; i += 1) {
    options.onProgress?.(i + 1, chunks.length);
    const { blob, filename } = chunks[i];
    const formData = new FormData();
    formData.append('audio', blob, filename);
    formData.append('language', options.language || 'en');
    formData.append('consent', 'true');

    const response = await fetch('/api/transcribe', {
      method: 'POST',
      body: formData,
      signal: options.signal,
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(data.error ?? `Speech-to-text transcription failed (HTTP ${response.status}).`);
    }

    const chunkText = typeof data.text === 'string' ? data.text.trim() : '';
    if (chunkText) {
      parts.push(chunkText);
    }
  }

  return {
    text: parts.join(' ').trim(),
    chunkCount: chunks.length,
  };
}
