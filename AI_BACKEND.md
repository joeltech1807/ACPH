# OVH AI Endpoints text-enhancement backend

The web app calls `/api/ovh-enhance`. `server.mjs` calls OVHcloud's OpenAI-compatible API at `https://oai.endpoints.kepler.ai.cloud.ovh.net/v1` using the fixed `Olala-v1.0-summarise` model. The backend sends only the active field text and its field label/capacity. Consent is required on every request.

## Local development

1. Copy `.env.example` to `.env`.
2. Optionally set `OVH_AI_ENDPOINTS_ACCESS_TOKEN` to an OVH AI Endpoints token. Without it, anonymous access is used and is limited to 2 requests per minute per IP and model.
3. Run `npm run dev`. Vite proxies `/api` requests to the local Node backend.

## Production

Deploy this as a Node application, not as static-only GitHub Pages. Set `OVH_AI_ENDPOINTS_ACCESS_TOKEN` in the hosting provider's server environment for the documented authenticated quota (currently 400 requests per minute per Public Cloud project and model). Never expose the token to frontend build variables or client-side code. The server does not switch models; HTTP 429 is reported as a free request-limit error.

Ovhcloud currently lists Olala-v1.0-summarise as free. The model is specialised for summarisation, so review its suggestions carefully for omitted details. OVHcloud describes AI Endpoints as retaining only data required for billing; review the provider's current [AI Endpoints documentation](https://docs.ovh.com/gb/en/public-cloud/ai-endpoints/) and [terms](https://www.ovhcloud.com/en/terms-and-conditions/) before sending confidential health information. User consent is still required.

# Google Gemini conversational assistant backend

The conversational AI Assistant uses local browser Whisper for speech-to-text and calls `/api/gemini-assistant` (`server.mjs` and `api/gemini-assistant.js`) for natural-language understanding, corrections, multi-field extraction, and summarisation.

- Set `GEMINI_API_KEY` in `.env` (local) or your hosting provider's server environment (production). Never expose `GEMINI_API_KEY` via `VITE_` variables.
- Optionally set `GEMINI_MODEL` (defaults to `gemini-3.5-flash-lite`).
- Explicit user consent is required before sending transcripts to Google Gemini. Only the active transcript, active field context, and recent interview turns are sent—never attachments or full patient records.