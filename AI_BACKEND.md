# ChatGPT text-enhancement backend

The web app calls `/api/openai-enhance`. `server.mjs` reads `OPENAI_API_KEY` only on the backend. The model is fixed to `gpt-6-luna`; the server does not call other models or use tools, and disables response storage.

## Local development

1. Revoke the API key pasted into chat and create a replacement in the OpenAI Platform.
2. Copy `.env.example` to `.env` and set `OPENAI_API_KEY` to the replacement key.
3. Run `npm run dev`. Vite proxies `/api` requests to the local Node backend.

## Production

Deploy this as a Node application, not as static-only GitHub Pages. Set `OPENAI_API_KEY` in the hosting provider's server environment, run `npm run build`, then `npm start`. Do not add the key to frontend build variables, source files, or client-side hosting configuration.

OpenAI API usage is billed separately from ChatGPT subscriptions. The app uses one fixed model and returns a clear usage-limit error rather than switching models. Set usage limits in the OpenAI Platform to control spend. API content is not used to train models by default, but abuse-monitoring logs may include prompts and responses. Review the [OpenAI API data controls](https://developers.openai.com/api/docs/guides/your-data), [Services Agreement](https://openai.com/policies/services-agreement/), and [API pricing](https://openai.com/api/pricing/).
