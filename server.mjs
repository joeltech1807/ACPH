import { createServer } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('.', import.meta.url));
if (existsSync(join(root, '.env')) && typeof process.loadEnvFile === 'function') {
  try { process.loadEnvFile(join(root, '.env')); } catch { /* provider-supplied environment still works */ }
}
const model = 'Olala-v1.0-summarise';
const apiBase = 'https://oai.endpoints.kepler.ai.cloud.ovh.net/v1';
const defaultGeminiModel = 'gemini-3.5-flash-lite';
const maxRequestBytes = 32 * 1024;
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
    'Return only the edited text, without analysis, explanation, or markdown.',
  ].join(' ');

  try {
    const headers = { 'content-type': 'application/json' };
    if (process.env.OVH_AI_ENDPOINTS_ACCESS_TOKEN) headers.authorization = `Bearer ${process.env.OVH_AI_ENDPOINTS_ACCESS_TOKEN}`;
    const response = await fetch(`${apiBase}/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: systemInstruction },
          { role: 'user', content: `Field: ${spec.label}\nText to edit:\n${text}` },
        ],
        max_tokens: Math.min(2048, Math.max(1024, Math.ceil(fit.maxCharacters * 2))),
        temperature: 0.1,
        reasoning_effort: 'low',
      }),
      signal: AbortSignal.timeout(30000),
    });

    if (response.status === 429) {
      const data = await response.json().catch(() => ({}));
      console.error('OVH AI Endpoints rate limit response:', data?.error?.code ?? 'rate_limit');
      return { status: 429, body: { code: 'OVH_RATE_LIMIT', error: 'OVH AI Endpoints free request limit reached. Please wait and try again. No paid model was used.' } };
    }
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      if (response.status === 401 || response.status === 403) {
        console.error('OVH AI Endpoints rejected backend credentials (HTTP', response.status, ').');
        return { status: response.status, body: { error: 'OVH AI Endpoints rejected the access token. Check OVH_AI_ENDPOINTS_ACCESS_TOKEN on the backend.' } };
      }
      if (response.status === 404) {
        return { status: 503, body: { error: 'The configured OVH model is unavailable.' } };
      }
      console.error('OVH AI Endpoints returned HTTP', response.status, data?.error?.code ?? 'unknown');
      return { status: 502, body: { error: 'OVH could not enhance this text. Please try again later.' } };
    }

    const data = await response.json();
    const enhancedText = data.choices?.[0]?.message?.content?.trim();
    if (!enhancedText) return { status: 502, body: { error: 'OVH returned no suggested text.' } };
    if (enhancedText.length > fit.maxCharacters) {
      return { status: 422, body: { error: 'The suggestion exceeded this PDF field’s estimated character capacity. Try again with shorter original text.' } };
    }
    return { status: 200, body: { enhancedText, model } };
  } catch (error) {
    if (error?.name === 'TimeoutError') return { status: 504, body: { error: 'OVH took too long to respond. Please try again.' } };
    console.error('OVH request failed:', error?.message ?? 'unknown error');
    return { status: 502, body: { error: 'OVH AI Endpoints could not be reached. Check the backend connection and try again.' } };
  }
}

export async function interpretWithGemini(payload) {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    return {
      status: 503,
      body: { error: 'GEMINI_API_KEY is not configured on the backend server. Manual entry and local dictation remain available.' },
    };
  }
  const transcript = typeof payload?.transcript === 'string' ? payload.transcript.trim() : '';
  if (!transcript || transcript.length > 8000) {
    return { status: 400, body: { error: 'Transcript must be a non-empty string under 8,000 characters.' } };
  }
  const geminiModel = process.env.GEMINI_MODEL?.trim() || defaultGeminiModel;
  const activeField = payload?.activeField && typeof payload.activeField === 'object' ? payload.activeField : null;
  const allowedFields = Array.isArray(payload?.allowedFields) ? payload.allowedFields.slice(0, 20) : [];
  const recentTurns = Array.isArray(payload?.recentTurns) ? payload.recentTurns.slice(-6) : [];
  const capacityHint = typeof payload?.capacityHint === 'number' ? payload.capacityHint : 240;

  const systemInstruction = [
    'You are the conversational AI assistant for an ACPH (Pranic Healing) Confidential Healing Data Sheet.',
    'You receive a speech-to-text transcript from local Whisper ASR along with the active question and allowed field IDs.',
    'Understand natural speech, incomplete sentences, corrections, topic changes, interruptions, and multiple details in one response.',
    'Never diagnose, invent, or alter medical facts, names, dates, numbers, durations, qualifiers (mild, moderate, severe), or negations (no, not, never).',
    'Never guess scanning results (U/O/N/C/D) or approve declarations unless explicitly stated.',
    `When summarizing lengthy medical descriptions, aim for ~${capacityHint} characters, preserve all medically relevant facts, and set requires_confirmation: true if wording is substantially condensed.`,
    'Return ONLY valid JSON matching this schema:',
    '{"intent":"update_fields|correct_field|switch_section|clarify|answer_question","assistant_message":"concise, warm spoken response and next question if appropriate","field_updates":[{"field_id":"exact allowed field_id","value":"string","source_text":"snippet","requires_confirmation":false,"confidence":0.95}],"next_action":"ask_next_question|resume_interrupted|ask_clarification|complete","needs_clarification":false}',
  ].join(' ');

  const userPrompt = JSON.stringify({
    activeField,
    allowedFields,
    recentTurns,
    transcript,
  });

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(geminiModel)}:generateContent?key=${encodeURIComponent(apiKey)}`;

  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemInstruction }] },
        contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
        generationConfig: {
          responseMimeType: 'application/json',
          temperature: 0.1,
          maxOutputTokens: 512,
        },
      }),
      signal: AbortSignal.timeout(30000),
    });

    if (response.status === 429) {
      return { status: 429, body: { error: 'Gemini API rate limit reached. Please wait a moment and try again.' } };
    }
    if (!response.ok) {
      const errData = await response.json().catch(() => ({}));
      const detail = errData?.error?.message ? ` ${errData.error.message}` : '';
      console.error('Gemini API returned HTTP', response.status, errData?.error?.status ?? '');
      return { status: 502, body: { error: `Gemini could not process this response (HTTP ${response.status}).${detail}` } };
    }
    const data = await response.json();
    const text = data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
    if (!text) return { status: 502, body: { error: 'Gemini returned an empty response.' } };
    return { status: 200, body: { text, model: geminiModel } };
  } catch (error) {
    if (error?.name === 'TimeoutError') return { status: 504, body: { error: 'Gemini took too long to respond. Please try again.' } };
    console.error('Gemini request failed:', error?.message ?? 'unknown error');
    return { status: 502, body: { error: 'Gemini API could not be reached. Check the backend connection.' } };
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
    return sendJson(res, 200, {
      ready: true,
      model,
      authenticated: Boolean(process.env.OVH_AI_ENDPOINTS_ACCESS_TOKEN),
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
      geminiModel: process.env.GEMINI_MODEL?.trim() || defaultGeminiModel,
    });
  }
  if (url.pathname === '/api/gemini-assistant') {
    if (req.method !== 'POST') return sendJson(res, 405, { error: 'Method not allowed.' });
    if (!req.headers['content-type']?.includes('application/json')) return sendJson(res, 415, { error: 'Send JSON only.' });
    try {
      const payload = await readJson(req);
      if (payload?.consent !== true) return sendJson(res, 403, { error: 'Explicit consent is required before sending text to Google Gemini.' });
      const result = await interpretWithGemini(payload);
      return sendJson(res, result.status, result.body);
    } catch (error) {
      return sendJson(res, error.message === 'BODY_TOO_LARGE' ? 413 : 400, { error: error.message === 'BODY_TOO_LARGE' ? 'Request is too large.' : 'Invalid JSON request.' });
    }
  }
  if (url.pathname === '/api/ovh-enhance') {
    if (req.method !== 'POST') return sendJson(res, 405, { error: 'Method not allowed.' });
    if (!req.headers['content-type']?.includes('application/json')) return sendJson(res, 415, { error: 'Send JSON only.' });
    try {
      const payload = await readJson(req);
      if (payload?.consent !== true) return sendJson(res, 403, { error: 'Explicit consent is required before sending text to OVH AI Endpoints.' });
      const result = await enhanceText(payload);
      return sendJson(res, result.status, result.body);
    } catch (error) {
      return sendJson(res, error.message === 'BODY_TOO_LARGE' ? 413 : 400, { error: error.message === 'BODY_TOO_LARGE' ? 'Request is too large.' : 'Invalid JSON request.' });
    }
  }

  const dist = join(root, 'dist');
  const requested = normalize(decodeURIComponent(url.pathname)).replace(/^([/\\]|\.\.(?:[/\\]|$))+/, '').replaceAll('\\', '/');
  let filePath = join(dist, requested || 'index.html');
  if (!filePath.startsWith(dist)) return sendJson(res, 404, { error: 'Not found.' });
  if (!existsSync(filePath)) {
    if (requested.startsWith('assets/')) return sendJson(res, 404, { error: 'Build asset not found.' });
    filePath = join(dist, 'index.html');
  }
  if (!existsSync(filePath)) return sendJson(res, 404, { error: 'Build the app with npm run build first.' });
  const contentTypes = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.pdf': 'application/pdf', '.mjs': 'text/javascript; charset=utf-8' };
  const isHashedAsset = /[.-][A-Za-z0-9_-]{8,}\.(?:js|mjs|css|woff2?|ttf|png|svg|webp)$/i.test(filePath);
  const isServiceWorker = requested === 'sw.js' || /^workbox-.*\.js$/i.test(requested);
  const cacheControl = isHashedAsset ? 'public, max-age=31536000, immutable' : isServiceWorker || extname(filePath) === '.html' ? 'no-cache, no-store, must-revalidate' : 'public, max-age=0, must-revalidate';
  res.writeHead(200, { 'content-type': contentTypes[extname(filePath)] ?? 'application/octet-stream', 'cache-control': cacheControl, 'x-acph-build': process.env.ACPH_BUILD_ID || 'static-dist' });
  res.end(readFileSync(filePath));
});

const port = Number(process.env.API_PORT || process.env.PORT || 4174);
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  server.listen(port, '0.0.0.0', () => console.log(`ACPH backend listening on ${port}; OVH model ${model}`));
}
