import { afterEach, describe, expect, it, vi } from 'vitest';
import { formatElapsedTime, transcribeAudioBlob } from '../utils/audioTranscription';

describe('Voice Transcription Client Helper', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('formats elapsed recording time as MM:SS', () => {
    expect(formatElapsedTime(0)).toBe('00:00');
    expect(formatElapsedTime(9)).toBe('00:09');
    expect(formatElapsedTime(65)).toBe('01:05');
    expect(formatElapsedTime(600)).toBe('10:00');
  });

  it('rejects offline transcription with a clear message before making network requests', async () => {
    const originalOnLine = navigator.onLine;
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: false });
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    try {
      const blob = new Blob([new Uint8Array(1024)], { type: 'audio/webm' });
      await expect(transcribeAudioBlob(blob, { language: 'en', consent: true })).rejects.toThrow(
        /internet connection/i,
      );
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      Object.defineProperty(navigator, 'onLine', { configurable: true, value: originalOnLine });
    }
  });

  it('sends one single POST /api/transcribe request for a completed recording and preserves verbatim text', async () => {
    const originalOnLine = navigator.onLine;
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: true });
    const expected = 'The patient has diarrhea. The patient has been experiencing it for five days.';
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ text: expected, model: 'gpt-4o-transcribe' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );

    try {
      const blob = new Blob([new Uint8Array(2048)], { type: 'audio/webm' });
      const result = await transcribeAudioBlob(blob, { language: 'en', consent: true });
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      const [url, init] = fetchSpy.mock.calls[0];
      expect(url).toBe('/api/transcribe');
      expect(init?.method).toBe('POST');
      const form = init?.body as FormData;
      expect(form.get('consent')).toBe('true');
      expect(form.get('language')).toBe('en');
      expect(result).toEqual({ text: expected, chunkCount: 1 });
    } finally {
      Object.defineProperty(navigator, 'onLine', { configurable: true, value: originalOnLine });
    }
  });
});

describe('Voice Transcription Backend (server.mjs)', () => {
  const originalKey = process.env.OPENAI_API_KEY;

  afterEach(() => {
    vi.restoreAllMocks();
    if (originalKey === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = originalKey;
  });

  it('returns 503 when OPENAI_API_KEY is not configured', async () => {
    delete process.env.OPENAI_API_KEY;
    // @ts-expect-error server.mjs is untyped ESM
    const { transcribeAudio } = await import('../../server.mjs');
    const res = await transcribeAudio({ audioBuffer: Buffer.alloc(1024, 1), language: 'en' });
    expect(res.status).toBe(503);
    expect(res.body.error).toMatch(/OPENAI_API_KEY/i);
  });

  it('calls OpenAI /v1/audio/transcriptions with verbatim settings and preserves genuine repetition', async () => {
    process.env.OPENAI_API_KEY = 'sk-test-dummy';
    const verbatim = 'The patient has very very severe abdominal pain and diarrhea.';
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ text: verbatim }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );

    // @ts-expect-error server.mjs is untyped ESM
    const { transcribeAudio } = await import('../../server.mjs');
    const res = await transcribeAudio({
      audioBuffer: Buffer.alloc(1024, 7),
      filename: 'note.webm',
      mimeType: 'audio/webm',
      language: 'en-IN',
    });

    expect(res.status).toBe(200);
    expect(res.body.text).toBe(verbatim);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0];
    expect(url).toBe('https://api.openai.com/v1/audio/transcriptions');
    const form = init?.body as FormData;
    expect(form.get('model')).toBe('gpt-4o-transcribe');
    expect(form.get('language')).toBe('en');
    expect(form.get('temperature')).toBe('0');
    expect(String(form.get('prompt'))).toMatch(/diarrhea/i);
  });
});
