import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { chromium } from '@playwright/test';

const PORT = 4183;
const BASE = `http://127.0.0.1:${PORT}`;
const SHOT_DIR = 'test-results/section1-alignment';
mkdirSync(SHOT_DIR, { recursive: true });

const CASES = [
  { name: '1920x1080', width: 1920, height: 1080, states: ['closed', 'open', 'minimized'], expectSideBySideClosed: true, expectOneRowAgeClosed: true },
  { name: '1440x900', width: 1440, height: 900, states: ['closed', 'open'], expectSideBySideClosed: true, expectOneRowAgeClosed: true },
  { name: '1366x768', width: 1366, height: 768, states: ['closed', 'open'], expectSideBySideClosed: true, expectOneRowAgeClosed: true },
  { name: '1280x800', width: 1280, height: 800, states: ['closed', 'open'], expectSideBySideClosed: true, expectOneRowAgeClosed: true },
  { name: '1024x768', width: 1024, height: 768, states: ['closed', 'open'], expectSideBySideClosed: false, expectOneRowAgeClosed: false },
  { name: '768x1024', width: 768, height: 1024, states: ['closed', 'open'], expectSideBySideClosed: false, expectOneRowAgeClosed: false },
  { name: '390x844', width: 390, height: 844, states: ['closed', 'open'], expectSideBySideClosed: false, expectOneRowAgeClosed: false },
  { name: '320x640', width: 320, height: 640, states: ['closed'], expectSideBySideClosed: false, expectOneRowAgeClosed: false },
];

const server = spawn(process.execPath, ['server.mjs'], { env: { ...process.env, API_PORT: String(PORT) }, stdio: 'ignore' });
async function waitForServer() {
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(`${BASE}/api/health`)).ok) return; } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('Server did not start');
}

function measureSection1(expectSideBySide, expectOneRowAge, isMobileFullOverlay) {
  const issues = [];
  const vw = document.documentElement.clientWidth;
  if (document.documentElement.scrollWidth > vw + 1) {
    issues.push(`page overflow ${document.documentElement.scrollWidth - vw}px`);
  }
  const headings = [...document.querySelectorAll('h3')];
  const pCard = headings.find((h) => h.textContent?.trim() === 'Patient Information')?.closest('div.rounded-lg');
  const aCard = headings.find((h) => h.textContent?.trim() === 'Address Details')?.closest('div.rounded-lg');
  if (!pCard || !aCard) return { issues: ['Patient Information or Address Details card not found'] };

  const pr = pCard.getBoundingClientRect();
  const ar = aCard.getBoundingClientRect();
  const intersects = (a, b, tol = 1.5) =>
    a.left < b.right - tol && a.right > b.left + tol && a.top < b.bottom - tol && a.bottom > b.top + tol;

  if (intersects(pr, ar)) issues.push(`PatientInfo and Address cards overlap`);
  if (expectSideBySide && Math.abs(pr.top - ar.top) > 4) {
    issues.push(`Expected side-by-side cards when closed (pCard.top=${Math.round(pr.top)}, aCard.top=${Math.round(ar.top)})`);
  }

  const checkCardControls = (card, cardRect, label) => {
    const controls = [...card.querySelectorAll('input, textarea, select, button')].filter((el) => {
      const s = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      return s.display !== 'none' && s.visibility !== 'hidden' && r.width > 0 && r.height > 0;
    });
    const rects = controls.map((el) => ({
      name: el.id || el.textContent?.trim() || el.tagName,
      r: el.getBoundingClientRect(),
      el,
    }));
    for (const item of rects) {
      if (item.r.left < cardRect.left - 1 || item.r.right > cardRect.right + 1 || item.r.top < cardRect.top - 1 || item.r.bottom > cardRect.bottom + 1) {
        issues.push(`${label}: "${item.name}" overflows card border (ctrl ${Math.round(item.r.left)}..${Math.round(item.r.right)} vs card ${Math.round(cardRect.left)}..${Math.round(cardRect.right)})`);
      }
      if (item.el.tagName === 'BUTTON' && item.el.scrollWidth > item.el.clientWidth + 2) {
        issues.push(`${label}: button "${item.name}" text clipped (${item.el.scrollWidth} > ${item.el.clientWidth})`);
      }
    }
    for (let i = 0; i < rects.length; i++) {
      for (let j = i + 1; j < rects.length; j++) {
        if (intersects(rects[i].r, rects[j].r)) {
          issues.push(`${label}: "${rects[i].name}" overlaps "${rects[j].name}"`);
        }
      }
    }
  };

  checkCardControls(pCard, pr, 'PatientInfo');
  checkCardControls(aCard, ar, 'AddressDetails');

  const age = document.getElementById('patient-age')?.getBoundingClientRect();
  const male = [...pCard.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Male')?.getBoundingClientRect();
  const single = [...pCard.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'SINGLE')?.getBoundingClientRect();
  const others = [...pCard.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'OTHERS')?.getBoundingClientRect();
  if (expectOneRowAge && age && male && single && others) {
    const tops = [age.top, male.top, single.top, others.top];
    if (Math.max(...tops) - Math.min(...tops) > 8) {
      issues.push(`Expected Age/Gender/Marital on 1 row when closed (tops: ${tops.map(Math.round).join(',')})`);
    }
  }

  // Check sidebar and assistant panel do not overlap cards on non-overlay layouts
  const aside = document.getElementById('acph-section-drawer');
  if (aside && getComputedStyle(aside).position !== 'fixed') {
    const sr = aside.getBoundingClientRect();
    if (intersects(sr, pr)) issues.push('Sidebar overlaps PatientInfo');
    if (intersects(sr, ar)) issues.push('Sidebar overlaps AddressDetails');
  }
  const assistant = document.querySelector('aside[aria-label="ACPH AI Assistant"]');
  if (assistant && !isMobileFullOverlay) {
    const asr = assistant.getBoundingClientRect();
    if (intersects(asr, pr)) issues.push('Assistant panel overlaps PatientInfo');
    if (intersects(asr, ar)) issues.push('Assistant panel overlaps AddressDetails');
  }

  return {
    issues,
    meta: {
      pCardW: Math.round(pr.width),
      aCardW: Math.round(ar.width),
      sideBySide: Math.abs(pr.top - ar.top) <= 4,
      ageRowSameLine: age && male && single && others ? Math.max(age.top, male.top, single.top, others.top) - Math.min(age.top, male.top, single.top, others.top) <= 8 : false,
    },
  };
}

let failures = 0;
try {
  await waitForServer();
  const browser = await chromium.launch({ headless: true });

  for (const c of CASES) {
    const context = await browser.newContext({ viewport: { width: c.width, height: c.height }, hasTouch: c.width < 900, isMobile: c.width < 768 });
    const page = await context.newPage();
    const consoleErrors = [];
    page.on('pageerror', (e) => consoleErrors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error' && !/favicon|service worker/i.test(m.text())) consoleErrors.push(m.text()); });

    await page.goto(BASE, { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: /New Healing Record/i }).first().click();
    await page.locator('#patient-name').waitFor();

    for (const st of c.states) {
      if (st === 'open') {
        const launcher = page.getByRole('button', { name: 'Open AI Assistant' });
        if (await launcher.isVisible().catch(() => false)) await launcher.click();
        else {
          const exp = page.getByRole('button', { name: 'Expand assistant' });
          if (await exp.isVisible().catch(() => false)) await exp.click();
        }
        await page.waitForTimeout(250);
      } else if (st === 'minimized') {
        const min = page.getByRole('button', { name: 'Minimize assistant' });
        if (await min.isVisible().catch(() => false)) await min.click();
        await page.waitForTimeout(250);
      }

      const res = await page.evaluate(
        ({ sbs, ora, mob }) => {
          return window.__measure(sbs, ora, mob);
        },
        { sbs: st === 'closed' && c.expectSideBySideClosed, ora: st === 'closed' && c.expectOneRowAgeClosed, mob: st === 'open' && c.width < 768 },
      ).catch(async () => {
        return page.evaluate(
          ({ fnSrc, sbs, ora, mob }) => eval(`(${fnSrc})`)(sbs, ora, mob),
          { fnSrc: measureSection1.toString(), sbs: st === 'closed' && c.expectSideBySideClosed, ora: st === 'closed' && c.expectOneRowAgeClosed, mob: st === 'open' && c.width < 768 },
        );
      });

      await page.screenshot({ path: `${SHOT_DIR}/${c.name}-${st}.png`, fullPage: false });
      const status = res.issues.length ? 'FAIL' : 'PASS';
      if (res.issues.length) failures++;
      console.log(`${status} ${c.name.padEnd(10)} ${st.padEnd(10)} pCard=${res.meta?.pCardW}px aCard=${res.meta?.aCardW}px sideBySide=${res.meta?.sideBySide} age1Row=${res.meta?.ageRowSameLine}${res.issues.length ? ' :: ' + res.issues.join(' | ') : ''}`);
    }

    // Functional interaction check with assistant open on 1366x768
    if (c.name === '1366x768') {
      await page.locator('#patient-name').fill('Alignment Test User');
      await page.locator('#patient-age').fill('35');
      await page.getByRole('button', { name: 'Male', exact: true }).click();
      await page.getByRole('button', { name: 'MARRIED', exact: true }).click();
      await page.locator('#patient-contact').fill('+919876543210');
      await page.locator('#patient-occupation').fill('Engineer');
      await page.locator('#patient-address').fill('123 Main Street');
      await page.getByRole('button', { name: /Save Draft/i }).first().click();
      await page.waitForTimeout(400);
      await page.reload({ waitUntil: 'networkidle' });
      const savedCard = page.getByText('Alignment Test User').first();
      if (!(await savedCard.isVisible().catch(() => false))) {
        console.log('FAIL 1366x768   persist    Saved record not visible after reload');
        failures++;
      } else {
        console.log('PASS 1366x768   persist    All Section 1 inputs interactive & persisted to IndexedDB');
      }
    }

    if (consoleErrors.length) {
      console.log(`FAIL ${c.name.padEnd(10)} console    ${consoleErrors.join(' | ')}`);
      failures++;
    }
    await context.close();
  }

  await browser.close();
} finally {
  server.kill();
}

console.log(`\nSection 1 alignment audit complete: ${failures} failing.`);
process.exit(failures ? 1 : 0);
