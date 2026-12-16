import { interpretWithGemini } from '../server.mjs';

const maxRequestBytes = 32 * 1024;

export default async function handler(req, res) {
  res.setHeader('cache-control', 'no-store');
  res.setHeader('x-content-type-options', 'nosniff');

  if (req.method !== 'POST') {
    res.setHeader('allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed.' });
  }
  if (!req.headers['content-type']?.includes('application/json')) {
    return res.status(415).json({ error: 'Send JSON only.' });
  }

  try {
    let payload = req.body;
    if (Buffer.isBuffer(payload)) payload = payload.toString('utf8');
    if (typeof payload === 'string') payload = JSON.parse(payload);
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      return res.status(400).json({ error: 'Invalid JSON request.' });
    }
    if (Buffer.byteLength(JSON.stringify(payload), 'utf8') > maxRequestBytes) {
      return res.status(413).json({ error: 'Request is too large.' });
    }
    if (payload.consent !== true) {
      return res.status(403).json({ error: 'Explicit consent is required before sending text to Google Gemini.' });
    }

    const result = await interpretWithGemini(payload);
    return res.status(result.status).json(result.body);
  } catch {
    return res.status(400).json({ error: 'Invalid JSON request.' });
  }
}
