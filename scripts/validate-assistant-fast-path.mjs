import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ serviceWorkers: 'block' });
await context.addInitScript(() => {
  window.__assistantProbe = { understandCalls: 0, prompts: [] };
  class ProbeWorker {
    listeners = new Map();
    addEventListener(type, callback) {
      const listeners = this.listeners.get(type) ?? [];
      listeners.push(callback); this.listeners.set(type, listeners);
    }
    emit(data) { for (const callback of this.listeners.get('message') ?? []) callback({ data }); }
    postMessage(message) {
      if (message.type === 'load') queueMicrotask(() => this.emit({ type: 'ready', requestId: message.requestId, model: message.model, device: 'test' }));
      if (message.type === 'understand') {
        window.__assistantProbe.understandCalls += 1;
        window.__assistantProbe.prompts.push(message.prompt);
        queueMicrotask(() => this.emit({ type: 'result', requestId: message.requestId, text: JSON.stringify({
          reply: 'I recorded the details.',
          updates: [
            { field_path: 'patientSection.medicalConditionDiagnosis', value: 'Severe lower back pain for three months, worse bending forward, with difficulty walking long distances.', confidence: 0.95 },
            { field_path: 'patientSection.symptom1', value: 'Lower back pain, especially when bending forward', confidence: 0.95 },
            { field_path: 'patientSection.symptom2', value: 'Difficulty walking long distances', confidence: 0.95 },
          ],
          needs_clarification: false,
        }) }));
      }
    }
    terminate() {}
  }
  window.Worker = ProbeWorker;
});

try {
  const page = await context.newPage();
  await page.goto('http://127.0.0.1:4173');
  await page.getByRole('button', { name: /New Healing Record/ }).click();
  await page.getByRole('button', { name: 'Open AI Assistant' }).click();
  await page.getByRole('button', { name: 'Start Interview & Load Models' }).click();
  await page.getByText("What is the patient's full name?", { exact: false }).waitFor();

  async function answer(text) {
    const input = page.getByPlaceholder('Type an answer…');
    await input.fill(text);
    await input.press('Enter');
  }

  await answer('Joel.');
  try { await page.getByText('How old is the patient?', { exact: false }).waitFor({ timeout: 5000 }); }
  catch { console.log('after-name', await page.locator('div[aria-live="polite"]').innerText(), await page.locator('body').innerText()); throw new Error('Age question was not reached after the name fast path.'); }
  assert.equal(await page.getByPlaceholder("Enter patient's full name").inputValue(), 'Joel');
  assert.equal(await page.evaluate(() => window.__assistantProbe.understandCalls), 0, 'name must bypass Qwen');

  await answer('35.');
  await page.getByText("What is the patient's gender?", { exact: false }).waitFor();
  assert.equal(await page.getByPlaceholder('Age').inputValue(), '35');
  assert.equal(await page.evaluate(() => window.__assistantProbe.understandCalls), 0, 'age must bypass Qwen');

  await answer('female');
  await page.getByText("What is the patient's marital status?", { exact: false }).waitFor();
  await answer('married');

  let transcript = '';
  for (let attempt = 0; attempt < 30; attempt += 1) {
    transcript = await page.locator('div[aria-live="polite"]').innerText();
    if (transcript.includes("What is the patient's main medical condition or diagnosis?")) break;
    await answer('skip');
  }
  assert.ok(transcript.includes("What is the patient's main medical condition or diagnosis?"), 'interview should advance to the medical condition field');
  await answer('The patient has experienced severe lower back pain for three months, especially when bending forward, and has difficulty walking for long distances.');
  await page.waitForFunction(() => window.__assistantProbe.understandCalls === 1);
  await page.getByRole('button', { name: 'Apply' }).click();
  assert.equal(await page.getByPlaceholder('Enter medical condition / diagnosis and highlighted report data points...').inputValue(), 'Severe lower back pain for three months, worse bending forward, with difficulty walking long distances.');
  const result = await page.evaluate(() => ({ ...window.__assistantProbe }));
  assert.ok(result.prompts[0].includes('patientSection.medicalConditionDiagnosis'));
  assert.ok(!result.prompts[0].includes('Recent conversation'));
  console.log(JSON.stringify({ name: 'Joel', age: '35', qwenCallsForSimpleAnswers: 0, complexAnswerQwenCalls: result.understandCalls, promptLength: result.prompts[0].length }));
} finally {
  await context.close();
  await browser.close();
}
