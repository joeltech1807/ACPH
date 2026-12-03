import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { chromium } from '@playwright/test';

const workerFile = readdirSync('dist/assets').find((name) => /^assistantWorker-.*\.js$/.test(name));
if (!workerFile) throw new Error('Build the app first so the assistant worker exists in dist/assets.');
const browser = await chromium.launchPersistentContext(join(tmpdir(), 'acph-assistant-browser-preview'), { headless: true });
try {
  const page = browser.pages()[0];
  await page.goto('http://127.0.0.1:4173');
  const response = await page.evaluate(async (asset) => {
    const worker = new Worker(`/assets/${asset}`, { type: 'module' });
    const diagnostics = [];
    const prompt = `You are the private on-device ACPH form answer interpreter. Never diagnose, invent, or rewrite medical facts. Return ONLY valid JSON with keys reply (string), updates (array of objects with field_path, value, confidence), and needs_clarification (boolean). Confidence is a number from 0 to 1. For explicit, clear facts provide confidence of at least 0.8; use lower confidence only for uncertain or ambiguous facts. For a clear name answer, an example is {"reply":"Thank you, Alice.","updates":[{"field_path":"patientSection.patientName","value":"Alice","confidence":0.95}],"needs_clarification":false}; replace example values with the actual answer and exact candidate path below.\nCurrent question: What is the patient's full name?\nCandidates: [{"path":"patientSection.patientName","key":"patientName","label":"Patient Name"}]\nRecent conversation:\nuser: My name is Alice.\nLatest user answer: My name is Alice.`;
    return await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Browser Qwen inference timed out.')), 360_000);
      worker.addEventListener('message', (event) => {
        const message = event.data;
        if (message.type === 'status' && message.diagnostic) diagnostics.push(message.diagnostic);
        if (message.type === 'error') { clearTimeout(timer); reject(new Error(message.error)); }
        if (message.type === 'ready' && message.requestId === 'browser-load') {
          diagnostics.push(message.diagnostic);
          worker.postMessage({ type: 'understand', requestId: 'browser-answer', prompt });
        }
        if (message.type === 'result' && message.requestId === 'browser-answer') {
          clearTimeout(timer);
          resolve({ diagnostic: diagnostics.at(-1), text: message.text });
        }
      });
      worker.postMessage({ type: 'load', model: 'chat', requestId: 'browser-load' });
    });
  }, workerFile);

  const start = response.text.indexOf('{');
  const end = response.text.lastIndexOf('}');
  const output = JSON.parse(response.text.slice(start, end + 1));
  const update = output.updates?.[0];
  if (response.diagnostic?.backend !== 'wasm' || response.diagnostic?.dtype !== 'q4' || response.diagnostic?.inferenceTestStatus !== 'passed') {
    throw new Error(`Unexpected browser model diagnostic: ${JSON.stringify(response.diagnostic)}`);
  }
  if (update?.field_path !== 'patientSection.patientName' || update?.value !== 'Alice' || update?.confidence < 0.8) {
    throw new Error(`Browser ACPH structured inference failed validation: ${response.text}`);
  }
  console.log(JSON.stringify({ diagnostic: response.diagnostic, interviewAnswer: 'My name is Alice.', structuredResponse: output }));
} finally {
  await browser.close();
}
