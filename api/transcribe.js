import { transcribeAudio } from '../server.mjs';

export const config = {
  api: {
    bodyParser: false,
  },
};

const MAX_AUDIO_BYTES = 4_200_000;

async function readRawBody(req) {
  if (Buffer.isBuffer(req.body)) return req.body;
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > MAX_AUDIO_BYTES + 64 * 1024) {
      throw new Error('BODY_TOO_LARGE');
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export default async function handler(req, res) {
  res.setHeader('cache-control', 'no-store');
  res.setHeader('x-content-type-options', 'nosniff');

  if (req.method !== 'POST') {
    res.setHeader('allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed.' });
  }

  const contentType = req.headers['content-type'] ?? '';
  if (!contentType.includes('multipart/form-data')) {
    return res.status(415).json({ error: 'Send audio as multipart/form-data.' });
  }

  try {
    const rawBody = await readRawBody(req);
    const parsedReq = new Request('https://localhost/api/transcribe', {
      method: 'POST',
      headers: { 'content-type': contentType },
      body: rawBody,
    });
    const form = await parsedReq.formData();

    if (form.get('consent') !== 'true') {
      return res.status(403).json({ error: 'Explicit consent is required before sending audio for transcription.' });
    }

    const file = form.get('audio');
    if (!file || typeof file === 'string' || typeof file.arrayBuffer !== 'function') {
      return res.status(400).json({ error: 'Audio recording file is missing.' });
    }

    const audioBuffer = Buffer.from(await file.arrayBuffer());
    if (audioBuffer.byteLength < 256) {
      return res.status(400).json({ error: 'Audio recording is empty or too short.' });
    }
    if (audioBuffer.byteLength > MAX_AUDIO_BYTES) {
      return res.status(413).json({ error: 'Audio chunk exceeds the maximum upload size.' });
    }

    const language = typeof form.get('language') === 'string' ? form.get('language') : 'en';
    const result = await transcribeAudio({
      audioBuffer,
      filename: file.name || 'recording.webm',
      mimeType: file.type || 'audio/webm',
      language,
    });

    return res.status(result.status).json(result.body);
  } catch (error) {
    if (error?.message === 'BODY_TOO_LARGE') {
      return res.status(413).json({ error: 'Audio upload is too large.' });
    }
    return res.status(400).json({ error: 'Invalid audio upload request.' });
  }
}
