import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chromium } from '@playwright/test';

const preview = spawn(
  process.execPath,
  ['node_modules/vite/bin/vite.js', 'preview', '--host', '127.0.0.1', '--port', '4173', '--strictPort'],
  { stdio: 'pipe' },
);

async function waitForServer(url, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch { /* wait */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Preview server did not start at ${url}`);
}

try {
  await waitForServer('http://127.0.0.1:4173');
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ serviceWorkers: 'block' });

  await context.addInitScript(() => {
    window.__hfProbe = {
      micRequests: 0,
      utterances: [],
      transcripts: [
        'Joel Anto Edwin.',
        'Thirty-five.',
        'Me.', // Whisper misrecognition of "Male"
        'Married.',
        'The patient has been experiencing severe lower back pain for three months, especially while bending forward and walking for long distances.',
      ],
      amplitude: 0.002,
      speaking: false,
      transcribeIndex: 0,
      qwenCalls: 0,
    };

    window.SpeechSynthesisUtterance = class MockUtterance {
      constructor(text) { this.text = text; this.rate = 1; this.pitch = 1; this.onend = null; this.onerror = null; }
    };
    Object.defineProperty(window, 'speechSynthesis', {
      configurable: true,
      value: {
        get speaking() { return window.__hfProbe.speaking; },
        get pending() { return false; },
        cancel() { window.__hfProbe.speaking = false; },
        speak(utterance) {
          window.__hfProbe.utterances.push(utterance.text);
          window.__hfProbe.speaking = true;
          setTimeout(() => {
            window.__hfProbe.speaking = false;
            utterance.onend?.();
          }, 150);
        },
      },
    });

    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        async getUserMedia() {
          window.__hfProbe.micRequests += 1;
          return {
            getTracks: () => [{ readyState: 'live', onended: null, stop() {} }],
            getAudioTracks: () => [{ readyState: 'live', enabled: true, onended: null, stop() {} }],
          };
        },
      },
    });

    window.AudioContext = class MockAudioContext {
      constructor() { this.state = 'running'; this.sampleRate = 16000; this.destination = {}; this.onstatechange = null; }
      async resume() {}
      async close() {}
      createMediaStreamSource() { return { connect() {} }; }
      createGain() { return { gain: { value: 0 }, connect() {}, disconnect() {} }; }
      createAnalyser() {
        return {
          fftSize: 128,
          frequencyBinCount: 64,
          smoothingTimeConstant: 0.65,
          connect() {},
          getByteFrequencyData(arr) {
            const val = Math.min(255, Math.round(window.__hfProbe.amplitude * 1000));
            arr.fill(val);
          },
        };
      }
      createScriptProcessor(bufferSize) {
        const node = {
          onaudioprocess: null,
          connect() {},
          disconnect() { clearInterval(timer); },
        };
        const timer = setInterval(() => {
          if (!node.onaudioprocess) return;
          const samples = new Float32Array(bufferSize);
          const amp = window.__hfProbe.amplitude;
          for (let i = 0; i < bufferSize; i += 1) samples[i] = i % 2 === 0 ? amp : -amp;
          node.onaudioprocess({ inputBuffer: { getChannelData: () => samples } });
        }, 50);
        return node;
      }
    };

    window.Worker = class MockAssistantWorker {
      constructor() { this.listeners = new Map(); }
      addEventListener(type, cb) {
        const list = this.listeners.get(type) ?? [];
        list.push(cb);
        this.listeners.set(type, list);
      }
      emit(data) {
        for (const cb of this.listeners.get('message') ?? []) cb({ data });
      }
      postMessage(msg) {
        if (msg.type === 'load') {
          queueMicrotask(() => this.emit({ type: 'ready', requestId: msg.requestId, model: msg.model, device: 'wasm' }));
        } else if (msg.type === 'transcribe') {
          const text = window.__hfProbe.transcripts[window.__hfProbe.transcribeIndex++] ?? '';
          queueMicrotask(() => this.emit({ type: 'result', requestId: msg.requestId, text }));
        } else if (msg.type === 'understand') {
          window.__hfProbe.qwenCalls += 1;
          queueMicrotask(() => this.emit({
            type: 'result',
            requestId: msg.requestId,
            text: JSON.stringify({
              reply: 'I recorded the lower back pain and symptoms.',
              updates: [
                { field_path: 'patientSection.medicalConditionDiagnosis', value: 'Severe lower back pain for three months, especially while bending forward and walking for long distances.', confidence: 0.95 },
                { field_path: 'patientSection.symptom1', value: 'Lower back pain when bending forward', confidence: 0.95 },
              ],
              needs_clarification: false,
            }),
          }));
        }
      }
      terminate() {}
    };
  });

  try {
    const page = await context.newPage();
    page.on('pageerror', (err) => console.error('PAGEERROR:', err));

    let geminiCalls = 0;
    await page.route('**/api/gemini-assistant', async (route) => {
      const body = route.request().postDataJSON();
      assert.equal(body?.consent, true, 'Gemini request must include explicit user consent');
      geminiCalls += 1;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          model: 'gemini-2.5-flash',
          text: JSON.stringify({
            intent: 'update_fields',
            assistant_message: 'I recorded the lower back pain and symptoms.',
            field_updates: [
              { field_id: 'patientSection.medicalConditionDiagnosis', value: 'Severe lower back pain for three months, especially while bending forward and walking for long distances.', source_text: body.transcript, requires_confirmation: false, confidence: 0.95 },
              { field_id: 'patientSection.symptom1', value: 'Lower back pain when bending forward', source_text: body.transcript, requires_confirmation: false, confidence: 0.95 },
            ],
            next_action: 'ask_next_question',
            needs_clarification: false,
          }),
        }),
      });
    });

    await page.goto('http://127.0.0.1:4173');
    await page.getByRole('button', { name: /New Healing Record/ }).click();

    // Verify collapsed AI Assistant launcher is at TOP-RIGHT and does not overlap any form input
    const collapsedLayout = await page.evaluate(() => {
      const btn = document.querySelector('button[aria-label="Open AI Assistant"]')?.getBoundingClientRect();
      const form = document.querySelector('section')?.getBoundingClientRect();
      const addr = document.getElementById('patient-address')?.getBoundingClientRect();
      const header = document.querySelector('header')?.getBoundingClientRect();
      if (!btn || !form || !addr || !header) return null;
      const overlaps = (a, b) => !(a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom);
      return {
        belowHeader: btn.top >= header.bottom - 1,
        atTopRight: btn.left > window.innerWidth / 2,
        overlapsAddress: overlaps(btn, addr),
        overlapsForm: overlaps(btn, form),
      };
    });
    assert.ok(collapsedLayout?.belowHeader, 'Launcher must sit below main header');
    assert.ok(collapsedLayout?.atTopRight, 'Launcher must sit at the top-right of the workspace');
    assert.equal(collapsedLayout?.overlapsAddress, false, 'Launcher must not overlap address field');
    assert.equal(collapsedLayout?.overlapsForm, false, 'Launcher must not overlap form section');

    await page.getByRole('button', { name: 'Open AI Assistant' }).click();
    await page.getByLabel('ACPH AI Assistant').waitFor();

    // Verify expanded AI Assistant panel docks on the RIGHT without overlapping the form or address field
    const expandedLayout = await page.evaluate(() => {
      const panel = document.querySelector('aside[aria-label="ACPH AI Assistant"]')?.getBoundingClientRect();
      const form = document.querySelector('section')?.getBoundingClientRect();
      const addr = document.getElementById('patient-address')?.getBoundingClientRect();
      if (!panel || !form || !addr) return null;
      const overlaps = (a, b) => !(a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom);
      return {
        dockedRightOfForm: panel.left >= form.right - 1,
        overlapsAddress: overlaps(panel, addr),
        overlapsForm: overlaps(panel, form),
      };
    });
    assert.ok(expandedLayout?.dockedRightOfForm, 'Expanded panel must dock on the right side of the form');
    assert.equal(expandedLayout?.overlapsAddress, false, 'Expanded panel must not overlap address field');
    assert.equal(expandedLayout?.overlapsForm, false, 'Expanded panel must not overlap form section');

    await page.getByRole('checkbox', { name: /External AI Disclosure/i }).check();
    await page.getByRole('button', { name: 'Start Interview' }).click();

    async function speakSimulatedAnswer(durationMs = 300) {
      await page.getByText('Listening... Speak your answer.').waitFor({ timeout: 8000 });
      await page.evaluate(() => { window.__hfProbe.amplitude = 0.08; });
      await page.waitForTimeout(durationMs);
      await page.evaluate(() => { window.__hfProbe.amplitude = 0.002; });
    }

    // Turn 1: Name ("Joel Anto Edwin.")
    await speakSimulatedAnswer();
    await page.waitForFunction(() => document.getElementById('patient-name')?.value === 'Joel Anto Edwin', null, { timeout: 8000 });

    // Turn 2: Age ("Thirty-five.")
    await speakSimulatedAnswer();
    await page.waitForFunction(() => document.getElementById('patient-age')?.value === '35', null, { timeout: 8000 });

    // Turn 3: Gender ("Me." -> Male selected without repeating gender question!)
    await speakSimulatedAnswer();
    await page.waitForFunction(
      () => document.querySelector('button[aria-pressed="true"]')?.textContent?.trim() === 'Male',
      null,
      { timeout: 8000 },
    );

    // Turn 4: Marital Status ("Married.")
    await speakSimulatedAnswer();
    await page.waitForFunction(
      () => Array.from(document.querySelectorAll('button[aria-pressed="true"]')).some((b) => b.textContent?.trim() === 'MARRIED'),
      null,
      { timeout: 8000 },
    );

    // Skip contact/address fields to reach medicalConditionDiagnosis
    for (let i = 0; i < 10; i += 1) {
      const text = await page.locator('div[aria-live="polite"]').innerText();
      if (text.includes("What is the patient's main medical condition or diagnosis?")) break;
      const box = page.getByPlaceholder('Type an answer…');
      await box.fill('skip');
      await box.press('Enter');
      await page.waitForTimeout(220);
    }
    await page.getByText("What is the patient's main medical condition or diagnosis?", { exact: false }).waitFor({ timeout: 5000 });

    // Turn 5: Long medical condition -> Qwen updates medical condition + symptom1
    await speakSimulatedAnswer(400);
    const applyBtn = page.getByRole('button', { name: 'Apply' });
    await applyBtn.waitFor({ timeout: 8000 });
    await applyBtn.evaluate((el) => el.click());
    try {
      await page.waitForFunction(
        () => document.getElementById('medical-condition')?.value.includes('Severe lower back pain for three months'),
        null,
        { timeout: 8000 },
      );
    } catch (err) {
      console.log('AFTER_APPLY_DEBUG:', await page.evaluate(() => ({
        medVal: document.getElementById('medical-condition')?.value,
        sym1Val: document.getElementById('symptom1')?.value,
        applyStillThere: !!document.querySelector('button')?.textContent,
        liveText: document.querySelector('div[aria-live="polite"]')?.innerText?.slice(-300),
      })));
      throw err;
    }
    await page.getByText('Listening... Speak your answer.').waitFor({ timeout: 8000 });

    const probe = await page.evaluate(() => window.__hfProbe);
    assert.equal(probe.micRequests, 1, `Expected ONE persistent getUserMedia stream, got ${probe.micRequests}`);
    assert.equal(geminiCalls, 1, 'Simple fields must bypass Gemini; only long medical description should call Gemini');

    console.log(JSON.stringify({
      ok: true,
      micRequests: probe.micRequests,
      geminiCalls,
      utterancesCount: probe.utterances.length,
    }));
  } finally {
    await context.close();
    await browser.close();
  }
} finally {
  preview.kill();
}
