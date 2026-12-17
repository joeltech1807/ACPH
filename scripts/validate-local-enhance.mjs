import { spawn } from 'node:child_process';
import { chromium } from '@playwright/test';

const PORT = 4179;
const BASE_URL = `http://127.0.0.1:${PORT}`;
const ORIGINAL_TEXT = 'The patient has been experiencing lower back pain for last three months and finding it difficult to bend forward.';
const ENHANCED_TEXT = 'The patient has been experiencing lower back pain for the past three months and finds it challenging to bend forward.';

const server = spawn(process.execPath, ['server.mjs'], {
  env: { ...process.env, API_PORT: String(PORT) },
  stdio: ['ignore', 'pipe', 'pipe'],
});

async function waitForServer(url, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${url}/api/health`);
      if (res.ok) return await res.json();
    } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('Server did not become healthy in time');
}

try {
  const health = await waitForServer(BASE_URL);
  console.log('Health check:', JSON.stringify(health));
  if (health.mode !== 'local-browser-ai' || !health.externalAiDisabled) {
    throw new Error(`Unexpected health payload: ${JSON.stringify(health)}`);
  }

  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1366, height: 820 } });
  const page = await context.newPage();

  const forbiddenRequests = [];
  page.on('request', (req) => {
    const u = req.url();
    if (/ovh|gemini|openai|groq|api-inference\.huggingface\.co/i.test(u)) {
      forbiddenRequests.push(u);
    }
  });
  page.on('pageerror', (err) => console.error('Page error:', err.message));

  // Mock the local Transformers.js Web Worker so browser UI E2E runs deterministically without re-downloading 384 MB
  await page.addInitScript(({ enhancedText }) => {
    window.__enhanceProbe = { initChatCalls: 0, enhanceCalls: 0 };
    const NativeWorker = window.Worker;
    window.Worker = class MockAssistantWorker extends EventTarget {
      constructor(url, options) {
        super();
        if (!String(url).includes('assistantWorker')) {
          return new NativeWorker(url, options);
        }
        this.onmessage = null;
        this.onerror = null;
      }
      emit(data) {
        const event = { data };
        this.onmessage?.(event);
        this.dispatchEvent(new MessageEvent('message', { data }));
      }
      postMessage(msg) {
        if (msg.type === 'load') {
          if (msg.model === 'chat') window.__enhanceProbe.initChatCalls += 1;
          setTimeout(() => this.emit({
            type: 'progress',
            requestId: msg.requestId,
            model: msg.model,
            stage: 'downloading',
            percent: 50,
            file: 'model_q4.onnx',
            message: 'Downloading local AI model…',
          }), 30);
          setTimeout(() => this.emit({
            type: 'ready',
            requestId: msg.requestId,
            model: msg.model,
            device: 'wasm',
          }), 80);
        } else if (msg.type === 'enhance') {
          window.__enhanceProbe.enhanceCalls += 1;
          setTimeout(() => this.emit({
            type: 'result',
            requestId: msg.requestId,
            model: 'chat',
            text: `<think>\n\n</think>\n\n${enhancedText}`,
          }), 60);
        }
      }
      terminate() {}
    };
  }, { enhancedText: ENHANCED_TEXT });

  await page.goto(BASE_URL, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: /New Healing Record/i }).click();

  // 1. Verify identity field (#patient-name) disables Enhance with AI
  const nameInput = page.locator('#patient-name');
  await nameInput.click();
  await nameInput.fill('Joel Anto Edwin');
  const enhanceBtn = page.getByRole('button', { name: /Enhance with AI/i });
  await enhanceBtn.waitFor({ state: 'visible', timeout: 10000 });
  if (!(await enhanceBtn.isDisabled())) {
    throw new Error('Expected Enhance with AI to be disabled for #patient-name');
  }
  console.log('1. Identity field safeguard verified (#patient-name disables Enhance with AI).');

  // 2. Focus #medical-condition and enter the test sentence
  const medInput = page.locator('#medical-condition');
  await medInput.click();
  await medInput.fill(ORIGINAL_TEXT);
  if (await enhanceBtn.isDisabled()) {
    throw new Error('Expected Enhance with AI to be enabled on #medical-condition');
  }
  await enhanceBtn.click();

  // 3. Expect Load Local AI Model modal and click Load AI Model
  const loadBtn = page.getByRole('button', { name: /Load AI Model/i });
  await loadBtn.waitFor({ state: 'visible', timeout: 10000 });
  await loadBtn.click();
  console.log('2. Load Local AI Model modal displayed and triggered.');

  // 4. Wait for Review Local AI Suggestion modal
  const reviewHeading = page.getByText('Review Local AI Suggestion', { exact: false });
  await reviewHeading.waitFor({ state: 'visible', timeout: 15000 });

  const dialog = page.getByRole('dialog', { name: /Review Local AI Suggestion/i });
  const originalBox = dialog.locator('textarea').nth(0);
  const enhancedBox = dialog.locator('textarea').nth(1);
  const displayedOriginal = (await originalBox.inputValue()).trim();
  const displayedEnhanced = (await enhancedBox.inputValue()).trim();

  if (displayedOriginal !== ORIGINAL_TEXT) {
    throw new Error(`Original mismatch: ${displayedOriginal}`);
  }
  if (displayedEnhanced !== ENHANCED_TEXT) {
    throw new Error(`Enhanced mismatch: ${displayedEnhanced}`);
  }

  // Verify Cancel leaves original untouched
  await dialog.getByText('Cancel', { exact: true }).click();
  await reviewHeading.waitFor({ state: 'hidden', timeout: 5000 });
  if ((await medInput.inputValue()) !== ORIGINAL_TEXT) {
    throw new Error('Cancel should leave original textbox untouched');
  }
  console.log('3. Cancel preserved original text.');

  // 5. Click Enhance with AI again — should reuse warm local model without re-showing Load AI Model modal
  await medInput.click();
  await enhanceBtn.click();
  await reviewHeading.waitFor({ state: 'visible', timeout: 10000 });
  await page.getByRole('button', { name: /^Accept$/i }).click();
  await reviewHeading.waitFor({ state: 'hidden', timeout: 5000 });

  if ((await medInput.inputValue()) !== ENHANCED_TEXT) {
    throw new Error(`Expected Accept to update #medical-condition, got: "${await medInput.inputValue()}"`);
  }

  const probe = await page.evaluate(() => window.__enhanceProbe);
  if (probe.initChatCalls !== 1 || probe.enhanceCalls !== 2) {
    throw new Error(`Expected 1 model init and 2 enhance calls (model reuse), got: ${JSON.stringify(probe)}`);
  }

  if (forbiddenRequests.length > 0) {
    throw new Error(`Forbidden external AI requests detected: ${forbiddenRequests.join(', ')}`);
  }

  console.log('4. Accept updated textbox, model session reused (initChatCalls=1, enhanceCalls=2), zero external AI requests.');
  console.log('PASS: Local Enhance with AI UI workflow verified end-to-end.');
  await browser.close();
} finally {
  server.kill();
}
