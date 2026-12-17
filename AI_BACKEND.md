# Local Browser AI Architecture (Zero Cost, No API Keys)

All AI features in ACPH Healing Data Management run **100% locally in the browser** via `@huggingface/transformers` (Transformers.js) and ONNX Runtime Web (WebGPU with WASM fallback) inside a dedicated Web Worker (`src/workers/assistantWorker.ts`).

- **No external AI APIs**: OVH AI Endpoints, Google Gemini, OpenAI, Groq, and Hugging Face hosted inference are not used.
- **No API keys or billing**: Models are downloaded once directly from public Hugging Face repositories and cached persistently in the browser.
- **Privacy & offline support**: Patient data stays on the device. After models are cached, speech recognition, conversational form-filling, and **Enhance with AI** work offline.

## Capabilities & Models

1. **Speech-to-Text** (continuous hands-free interview + direct dictation):
   - Lightweight: `onnx-community/moonshine-base-ONNX`
   - Balanced (default): `onnx-community/whisper-base`
   - High Accuracy: `onnx-community/distil-small.en`
2. **Conversational Interview & Enhance with AI** (reusing the same cached local model):
   - Lightweight / Balanced: `onnx-community/Qwen3-0.6B-ONNX` (verified `q4` on WASM / `q4f16` on WebGPU)
   - High Accuracy (desktop with WebGPU / sufficient RAM): `onnx-community/Qwen3-1.7B-ONNX`

## Local development

Run `npm run dev`. No `.env` API keys are required.
