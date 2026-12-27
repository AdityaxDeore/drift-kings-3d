// Headless QA: loads the built game, screenshots menu + drift gameplay +
// mobile menu, reports FPS/tris/score/console errors.
// Usage: serve dist on :8948 first (npx vite preview --port 8948), then
// `node scripts/qa.mjs`. SwiftShader load is slow, so waits key off the
// game's own state (window.__dk) rather than fixed sleeps.
import { chromium } from 'playwright-core';
const exe = process.env.CHROME_EXE || `${process.env.HOME}/.cache/ms-playwright/chromium_headless_shell-1260/chrome-headless-shell-linux64/chrome-headless-shell`;
const base = process.env.QA_URL || 'http://127.0.0.1:8948/';
const browser = await chromium.launch({ executablePath: exe, args: ['--no-sandbox', '--use-angle=swiftshader', '--disable-gpu-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1024, height: 576 } });
const errors = [];
page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); console.log('[console]', m.type(), m.text()); });
page.on('pageerror', e => errors.push(String(e)));
const waitState = (p, want, timeout = 120000) => p.waitForFunction(
  w => window.__dk?.getState().state === w, want, { timeout, polling: 500 });

if (!process.env.RACE_ONLY) {
  await page.goto(base + '?pr=0.65', { waitUntil: 'domcontentloaded', timeout: 120000 });
  await waitState(page, 'menu');
  await page.waitForTimeout(2500);
  await page.screenshot({ path: 'docs/shot-menu.png', timeout: 90000 });
}
if (process.env.MENU_ONLY) { await browser.close(); process.exit(errors.length ? 1 : 0); }
await page.goto(base + '?shot=1&pr=0.5&q=1', { waitUntil: 'domcontentloaded', timeout: 120000 });
await waitState(page, 'race');
// scripted drift pattern: wait until the car is genuinely sliding
await page.waitForFunction(
  () => { const s = window.__dk?.getState(); return s && (s.driftDeg > 16 || s.chain > 300 || s.timer < 78); },
  null, { timeout: 90000, polling: 400 }).catch(() => console.log('[qa] drift wait timed out, shooting anyway'));
await page.screenshot({ path: 'docs/shot-drift.png', timeout: 90000 });
const info = await page.evaluate(() => window.__dk?.getState());
console.log(JSON.stringify({ info, errors }, null, 2));
// mobile viewport menu check
await page.close(); // stop the race page hogging SwiftShader CPU
const mobile = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
mobile.on('pageerror', e => errors.push('mobile: ' + String(e)));
await mobile.goto(base + '?pr=0.5&q=2', { waitUntil: 'domcontentloaded', timeout: 120000 });
await waitState(mobile, 'menu');
await mobile.waitForTimeout(2000);
await mobile.screenshot({ path: 'docs/shot-mobile.png', timeout: 90000 });
await browser.close();
process.exit(errors.length ? 1 : 0);
