import { createServer } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('.', import.meta.url));
if (existsSync(join(root, '.env')) && typeof process.loadEnvFile === 'function') {
  try { process.loadEnvFile(join(root, '.env')); } catch { /* provider-supplied environment still works */ }
}
const model = 'gpt-6-luna';
const maxRequestBytes = 24 * 1024;
const fieldSpecs = {
  medical_condition: { label: 'Medical Condition / Diagnosis', width: 283.5, height: 120, font: 4.5 },
  symptom_1: { label: 'Symptom 1', width: 160, height: 21, font: 5 },
  symptom_2: { label: 'Symptom 2', width: 160, height: 21, font: 5 },
  symptom_3: { label: 'Symptom 3', width: 160, height: 21, font: 5 },
  symptom_4: { label: 'Symptom 4', width: 160, height: 21, font: 5 },
  healing_details: { label: 'Healing Details / Protocol', width: 358, height: 104, font: 4.5 },
  feedback_box_1: { label: "Patient's Feedback – Box 1", width: 185.5, height: 102, font: 4.5 },
  feedback_box_2: { label: "Patient's Feedback – Box 2", width: 185.5, height: 102.5, font: 4.5 },
  feedback_box_3: { label: "Patient's Feedback – Box 3", width: 260, height: 238, font: 4.5 },
  additional_comments: { label: "Healer's Additional Comments", width: 482, height: 622, font: 4.5 },
  protocol_reason: { label: 'Protocol: affected chakra / organ and reason', width: 153.5, height: 38, font: 4 },
  protocol_cleansing: { label: 'Protocol: cleansing colors and properties', width: 153.5, height: 38, font: 4 },
  protocol_energising: { label: 'Protocol: energising colors and properties', width: 153.5, height: 38, font: 4 },
};

function capacity(spec) {
  const lineHeight = spec.font * 1.12;
  const maxLines = Math.max(1, Math.floor((spec.height - spec.font) / lineHeight) + 1);
  const charsPerLine = Math.max(1, Math.floor(spec.width / (spec.font * 0.52)));
  return { maxLines, maxCharacters: maxLines * charsPerLine, boxWidthPt: spec.width, boxHeightPt: spec.height };
}

export async function enhanceText({ fieldKey, text }) {
  if (!process.env.OPENAI_API_KEY) {
    return { status: 503, body: { error: 'OpenAI is not configured. Set OPENAI_API_KEY on the backend.' } };
  }
  if (typeof text !== 'string' || !text.trim() || text.length > 18000) {
    return { status: 400, body: { error: 'Enter non-empty text under 18,000 characters.' } };
  }
  const spec = fieldSpecs[fieldKey];
  if (!spec) return { status: 400, body: { error: 'This field is not eligible for AI enhancement.' } };
  const fit = capacity(spec);
  const systemInstruction = [
    'You edit text for an ACPH healing data sheet. You are a copy editor, not a clinician.',
    'Improve grammar, spelling, clarity, readability, and concision while preserving the writer’s meaning and voice.',
    'Never add, infer, diagnose, correct, or alter medical facts, symptoms, patient-reported experiences, names, dates, quantities, or technical terminology.',
    'If a sentence is ambiguous, preserve its wording instead of guessing. Do not add a disclaimer or commentary.',
    `The destination is “${spec.label}”, an original printed PDF area ${fit.boxWidthPt} by ${fit.boxHeightPt} points, dynamically fitted to about ${fit.maxLines} lines at minimum font size.`,
    `Return a concise version of at most ${fit.maxCharacters} characters and aim for no more than ${fit.maxLines} short lines. Keep explicit line breaks only when useful.`,
    'Return only a JSON object with one string field named enhancedText.',
  ].join(' ');

  try {
    const response = await fetch('https://api.openai.com/v1/responses', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${process.env.OPENAI_API_KEY}` },
      body: JSON.stringify({
        model,
        store: false,
        instructions: systemInstruction,
        input: `Field: ${spec.label}\nText to edit:\n${text}`,
        max_output_tokens: Math.min(2048, Math.max(256, Math.ceil(fit.maxCharacters * 1.5))),
        text: {
          format: {
            type: 'json_schema', name: 'enhanced_field_text', strict: true,
            schema: { type: 'object', properties: { enhancedText: { type: 'string' } }, required: ['enhancedText'], additionalProperties: false },
          },
        },
      }),
      signal: AbortSignal.timeout(30000),
    });

    if (response.status === 429) {
      const data = await response.json().catch(() => ({}));
      console.error('OpenAI API usage limit response:', data?.error?.code ?? 'rate_limit');
      return { status: 429, body: { code: 'OPENAI_USAGE_LIMIT', error: 'OpenAI usage limit or rate limit reached. Check your API usage and billing limits. No alternate model was used.' } };
    }
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      if (response.status === 401 || response.status === 403) {
        console.error('OpenAI rejected the backend key or its permissions (HTTP', response.status, ').');
        return { status: response.status, body: { error: 'OpenAI rejected the backend key or its permissions. Check the OpenAI project and key.' } };
      }
      if (response.status === 404) {
        return { status: 503, body: { error: 'The configured OpenAI model is unavailable to this project.' } };
      }
      console.error('OpenAI API returned HTTP', response.status, data?.error?.code ?? 'unknown');
      return { status: 502, body: { error: 'OpenAI could not enhance this text. Please try again later.' } };
    }

    const data = await response.json();
    const raw = data.output?.flatMap((item) => item.content ?? []).find((item) => item.type === 'output_text')?.text?.trim();
    if (!raw) return { status: 502, body: { error: 'OpenAI returned no suggested text.' } };
    const parsed = JSON.parse(raw);
    if (typeof parsed.enhancedText !== 'string' || !parsed.enhancedText.trim()) {
      return { status: 502, body: { error: 'OpenAI returned an invalid suggestion.' } };
    }
    if (parsed.enhancedText.trim().length > fit.maxCharacters) {
      return { status: 422, body: { error: 'The suggestion exceeded this PDF field’s estimated character capacity. Try again with shorter original text.' } };
    }
    return { status: 200, body: { enhancedText: parsed.enhancedText.trim(), model } };
  } catch (error) {
    if (error?.name === 'TimeoutError') return { status: 504, body: { error: 'OpenAI took too long to respond. Please try again.' } };
    console.error('OpenAI request failed:', error?.message ?? 'unknown error');
    return { status: 502, body: { error: 'OpenAI could not be reached. Check the backend connection and try again.' } };
  }
}

function sendJson(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
  res.end(JSON.stringify(body));
}

async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxRequestBytes) throw new Error('BODY_TOO_LARGE');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  if (url.pathname === '/api/health') {
    if (req.method !== 'GET') return sendJson(res, 405, { error: 'Method not allowed.' });
    return sendJson(res, 200, { ready: Boolean(process.env.OPENAI_API_KEY), model });
  }
  if (url.pathname === '/api/openai-enhance') {
    if (req.method !== 'POST') return sendJson(res, 405, { error: 'Method not allowed.' });
    if (!req.headers['content-type']?.includes('application/json')) return sendJson(res, 415, { error: 'Send JSON only.' });
    try {
      const payload = await readJson(req);
      if (payload?.consent !== true) return sendJson(res, 403, { error: 'Explicit consent is required before sending text to OpenAI.' });
      const result = await enhanceText(payload);
      return sendJson(res, result.status, result.body);
    } catch (error) {
      return sendJson(res, error.message === 'BODY_TOO_LARGE' ? 413 : 400, { error: error.message === 'BODY_TOO_LARGE' ? 'Request is too large.' : 'Invalid JSON request.' });
    }
  }

  const dist = join(root, 'dist');
  const requested = normalize(decodeURIComponent(url.pathname)).replace(/^([/\\]|\.\.(?:[/\\]|$))+/, '');
  let filePath = join(dist, requested || 'index.html');
  if (!filePath.startsWith(dist) || !existsSync(filePath)) filePath = join(dist, 'index.html');
  if (!existsSync(filePath)) return sendJson(res, 404, { error: 'Build the app with npm run build first.' });
  const contentTypes = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.pdf': 'application/pdf', '.mjs': 'text/javascript; charset=utf-8' };
  res.writeHead(200, { 'content-type': contentTypes[extname(filePath)] ?? 'application/octet-stream' });
  res.end(readFileSync(filePath));
});

const port = Number(process.env.API_PORT || process.env.PORT || 4174);
server.listen(port, '0.0.0.0', () => console.log(`ACPH backend listening on ${port}; OpenAI model ${model}`));
