import { env, ModelRegistry, pipeline } from '@huggingface/transformers';

const modelId = 'onnx-community/Qwen3-0.6B-ONNX';
const revision = '79346d370dfae34801d26993fda9ae2372900fd0';
env.allowRemoteModels = true;
env.allowLocalModels = true;
env.useBrowserCache = false;
env.cacheDir = 'C:/Users/JOEL/AppData/Local/Temp/acph-qwen-validation';

const availableDtypes = await ModelRegistry.get_available_dtypes(modelId, { revision });
console.log(JSON.stringify({ modelId, revision, runtime: 'onnxruntime-node CPU validation', availableDtypes }));
if (!availableDtypes.includes('q4')) throw new Error('The pinned model revision does not provide the q4 graph required for portable fallback validation.');

const generator = await pipeline('text-generation', modelId, { device: 'cpu', dtype: 'q4', revision });
const interview = await generator([
  { role: 'system', content: 'You are a warm, concise patient interviewer. Ask one question only.' },
  { role: 'user', content: 'We are beginning a patient interview. Ask the patient to share their name. /no_think' },
], { max_new_tokens: 48, do_sample: false });
const interviewText = interview[0]?.generated_text?.at(-1)?.content;
if (typeof interviewText !== 'string' || !/(name|patient)/i.test(interviewText)) {
  throw new Error(`Interview prompt validation failed: ${String(interviewText)}`);
}
console.log(JSON.stringify({ test: 'interview prompt', output: interviewText }));

const structured = await generator([
  { role: 'system', content: 'You are the private on-device ACPH form answer interpreter. Never invent medical facts. Return ONLY valid JSON with keys reply (string), updates (array of objects with field_path, value, confidence), and needs_clarification (boolean). Confidence is a number from 0 to 1. For explicit, clear facts provide confidence of at least 0.8. Example for a clear name answer: {"reply":"Thank you, Alice.","updates":[{"field_path":"patientSection.patientName","value":"Alice","confidence":0.95}],"needs_clarification":false}. Replace example values with the actual answer and an exact candidate path.' },
  { role: 'user', content: 'Current question: What is the patient\'s full name? Candidates: [{"path":"patientSection.patientName","key":"patientName","label":"Patient Name"}]. Recent conversation: user: My name is Alice. Latest user answer: My name is Alice. /no_think' },
], { max_new_tokens: 128, do_sample: false });
const structuredText = structured[0]?.generated_text?.at(-1)?.content;
if (typeof structuredText !== 'string') throw new Error('Structured prompt returned no text.');
const jsonText = structuredText.slice(structuredText.indexOf('{'), structuredText.lastIndexOf('}') + 1);
const parsed = JSON.parse(jsonText);
if (typeof parsed.reply !== 'string' || !Array.isArray(parsed.updates) || typeof parsed.needs_clarification !== 'boolean' || parsed.updates[0]?.field_path !== 'patientSection.patientName' || parsed.updates[0]?.value !== 'Alice' || parsed.updates[0]?.confidence < 0.8) {
  throw new Error(`Structured ACPH schema validation failed: ${structuredText}`);
}
console.log(JSON.stringify({ test: 'ACPH structured answer schema', output: parsed }));
await generator.model.dispose?.();
