// Responsive audit: walks every viewport x every screen and reports real layout problems.
// Usage: npm run build; node scripts/validate-responsive.mjs [--shots]
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { chromium } from '@playwright/test';

const PORT = 4181;
const BASE = `http://127.0.0.1:${PORT}`;
const SHOTS = process.argv.includes('--shots');
const SHOT_DIR = 'test-results/responsive';
if (SHOTS) mkdirSync(SHOT_DIR, { recursive: true });

const VIEWPORTS = [
  { name: 'phone-320', width: 320, height: 640, mobile: true },
  { name: 'phone-360', width: 360, height: 800, mobile: true },
  { name: 'iphone-390', width: 390, height: 844, mobile: true },
  { name: 'phone-430', width: 430, height: 932, mobile: true },
  { name: 'landscape-844', width: 844, height: 390, mobile: true },
  { name: 'tablet-768', width: 768, height: 1024, mobile: true },
  { name: 'tablet-1024x768', width: 1024, height: 768, mobile: false },
  { name: 'tablet-1024', width: 1024, height: 1366, mobile: true },
  { name: 'laptop-1366', width: 1366, height: 768, mobile: false },
  { name: 'desktop-1920', width: 1920, height: 1080, mobile: false },
];

const server = spawn(process.execPath, ['server.mjs'], { env: { ...process.env, API_PORT: String(PORT) }, stdio: 'ignore' });
async function waitForServer() {
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(`${BASE}/api/health`)).ok) return; } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('server did not start');
}

/** Runs inside the page: returns layout problems for the current screen. */
function auditPage(isTouch) {
  const vw = document.documentElement.clientWidth;
  const problems = [];
  const docOverflow = document.documentElement.scrollWidth - vw;
  if (docOverflow > 1) problems.push(`page horizontal overflow ${docOverflow}px`);

  const clipsX = (el) => {
    for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
      const ox = getComputedStyle(p).overflowX;
      if (ox === 'auto' || ox === 'scroll' || ox === 'hidden' || ox === 'clip') return true;
    }
    return false;
  };
  const describe = (el) => {
    const id = el.id ? `#${el.id}` : '';
    const label = el.getAttribute('aria-label') || (el.textContent || '').trim().slice(0, 28);
    return `${el.tagName.toLowerCase()}${id}${label ? ` "${label}"` : ''}`;
  };
  const visible = (el) => {
    const s = getComputedStyle(el);
    if (s.display === 'none' || s.visibility === 'hidden') return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };

  const offscreen = [];
  for (const el of document.querySelectorAll('body *')) {
    if (!visible(el)) continue;
    const r = el.getBoundingClientRect();
    if ((r.right > vw + 1 || r.left < -1) && !clipsX(el) && getComputedStyle(el).position !== 'fixed') offscreen.push(describe(el));
  }
  if (offscreen.length) problems.push(`offscreen: ${[...new Set(offscreen)].slice(0, 6).join(' | ')}${offscreen.length > 6 ? ` (+${offscreen.length - 6})` : ''}`);

  if (isTouch) {
    const small = [];
    for (const el of document.querySelectorAll('button, select, a[href], input[type=checkbox], input[type=radio], [role=button]')) {
      if (!visible(el) || el.closest('[aria-hidden=true]')) continue;
      const r = el.getBoundingClientRect();
      // checkbox/radio are measured through their label hit-area
      const target = (el.matches('input[type=checkbox],input[type=radio]') && el.closest('label')) ? el.closest('label').getBoundingClientRect() : r;
      if (target.height < 40 || target.width < 40) small.push(`${describe(el)} ${Math.round(target.width)}x${Math.round(target.height)}`);
    }
    if (small.length) problems.push(`small tap targets (${small.length}): ${small.slice(0, 5).join(' | ')}`);

    const zoomy = [];
    for (const el of document.querySelectorAll('input:not([type=checkbox]):not([type=radio]):not([type=range]), textarea, select')) {
      if (!visible(el)) continue;
      const fs = parseFloat(getComputedStyle(el).fontSize);
      if (fs < 16) zoomy.push(`${describe(el)} ${fs}px`);
    }
    if (zoomy.length) problems.push(`inputs <16px trigger iOS zoom (${zoomy.length}): ${zoomy.slice(0, 3).join(' | ')}`);
  }
  return problems;
}

const report = [];
let failures = 0;
try {
  await waitForServer();
  const browser = await chromium.launch({ headless: true });
  for (const vp of VIEWPORTS) {
    const context = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, hasTouch: vp.mobile, isMobile: vp.mobile && vp.width < 900 });
    const page = await context.newPage();
    const consoleErrors = [];
    page.on('pageerror', (e) => consoleErrors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error' && !/favicon|service worker/i.test(m.text())) consoleErrors.push(m.text()); });

    const check = async (screen) => {
      await page.waitForTimeout(250);
      const problems = await page.evaluate(auditPage, vp.mobile);
      if (SHOTS) await page.screenshot({ path: `${SHOT_DIR}/${vp.name}-${screen}.png`, fullPage: false });
      report.push({ viewport: vp.name, screen, problems });
      if (problems.length) failures++;
    };

    await page.goto(BASE, { waitUntil: 'networkidle' });
    await check('dashboard');
    await page.getByRole('button', { name: /New Healing Record/i }).first().click();
    await page.locator('#patient-name').waitFor();

    // Form data must survive viewport/orientation changes
    await page.locator('#patient-name').fill('Responsive Test Patient');

    for (let s = 1; s <= 6; s++) {
      const menu = page.getByRole('button', { name: /Sections \(/ });
      if (await menu.isVisible().catch(() => false)) {
        await menu.click();
        await page.getByRole('navigation', { name: 'ACPH Form Sections' }).getByRole('button').nth(s - 1).click();
      } else {
        await page.getByRole('navigation', { name: 'ACPH Form Sections' }).getByRole('button').nth(s - 1).click();
      }
      await check(`section${s}`);
    }

    // Mobile navigation drawer must open and be dismissible
    const menu = page.getByRole('button', { name: /Sections \(/ });
    if (await menu.isVisible().catch(() => false)) {
      await menu.click();
      await check('nav-drawer-open');
      await page.keyboard.press('Escape');
      await page.waitForTimeout(200);
      const stillOpen = await page.getByRole('navigation', { name: 'ACPH Form Sections' }).isVisible();
      if (stillOpen) { report.push({ viewport: vp.name, screen: 'nav-drawer-close', problems: ['drawer did not close with Escape'] }); failures++; }
    }

    // Tablet/Desktop: verify sidebar never overlaps main form
    if (vp.width >= 768) {
      const overlap = await page.evaluate(() => {
        const aside = document.getElementById('acph-section-drawer')?.getBoundingClientRect();
        const form = document.querySelector('section')?.getBoundingClientRect();
        const header = document.querySelector('header')?.getBoundingClientRect();
        const issues = [];
        if (aside && form && aside.right > form.left + 1) issues.push(`sidebar overlaps form (aside.right=${Math.round(aside.right)} > form.left=${Math.round(form.left)})`);
        if (aside && header && aside.top < header.bottom - 1) issues.push(`sidebar tucked under header (aside.top=${Math.round(aside.top)} < header.bottom=${Math.round(header.bottom)})`);
        return issues;
      });
      report.push({ viewport: vp.name, screen: 'sidebar-vs-form', problems: overlap });
      if (overlap.length) failures++;
    }

    // AI assistant launcher position (top-right) and open panel fit
    const launcher = page.getByRole('button', { name: 'Open AI Assistant' });
    await launcher.waitFor({ timeout: 5000 });
    const lb = await launcher.boundingBox();
    const launcherProblems = [];
    if (!lb) launcherProblems.push('launcher not visible');
    else {
      if (lb.x + lb.width < vp.width * 0.6) launcherProblems.push(`launcher not right-aligned (x=${Math.round(lb.x)})`);
      if (lb.y > 260) launcherProblems.push(`launcher not near top (y=${Math.round(lb.y)})`);
      if (vp.mobile && (lb.height < 40)) launcherProblems.push(`launcher too small ${Math.round(lb.width)}x${Math.round(lb.height)}`);
    }
    report.push({ viewport: vp.name, screen: 'assistant-launcher', problems: launcherProblems });
    if (launcherProblems.length) failures++;
    await launcher.click();
    await page.waitForTimeout(300);
    await check('assistant-open');
    const close = page.getByRole('button', { name: /Close assistant|Collapse AI Assistant|Close AI Assistant/i }).first();
    if (await close.isVisible().catch(() => false)) await close.click();

    // Data integrity after a resize / rotation
    await page.setViewportSize({ width: vp.height, height: vp.width });
    await page.waitForTimeout(200);
    await page.setViewportSize({ width: vp.width, height: vp.height });
    const menu2 = page.getByRole('button', { name: /Sections \(/ });
    if (await menu2.isVisible().catch(() => false)) { await menu2.click(); }
    await page.getByRole('navigation', { name: 'ACPH Form Sections' }).getByRole('button').nth(0).click();
    const keptName = await page.locator('#patient-name').inputValue();
    if (keptName !== 'Responsive Test Patient') { report.push({ viewport: vp.name, screen: 'rotation-data', problems: [`form data lost after rotation: "${keptName}"`] }); failures++; }

    // Preview page (via header button on xl, or Export & More menu below xl)
    const directPreview = page.getByRole('button', { name: /Preview Before Export/i }).first();
    if (await directPreview.isVisible().catch(() => false)) {
      await directPreview.click();
    } else {
      await page.getByRole('button', { name: /More actions/i }).click();
      await page.getByRole('menuitem', { name: /Preview Before Export/i }).click();
    }
    await page.waitForTimeout(800);
    await check('preview');

    if (consoleErrors.length) { report.push({ viewport: vp.name, screen: 'console', problems: [...new Set(consoleErrors)].slice(0, 4) }); failures++; }
    await context.close();
  }
  await browser.close();
} finally {
  server.kill();
}

for (const r of report) {
  if (r.problems.length) console.log(`FAIL ${r.viewport.padEnd(14)} ${r.screen.padEnd(20)} ${r.problems.join(' || ')}`);
}
const passed = report.filter((r) => !r.problems.length).length;
console.log(`\nResponsive audit: ${passed}/${report.length} checks passed, ${failures} failing.`);
process.exit(failures ? 1 : 0);
