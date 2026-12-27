// Headless QA for Drift Kings v2: garage shot per car, arena + autumn runs
// driven by the AI autopilot (?demo=1): start, chase, optional route spots
// (QA_SPOTS json), cockpit, results; mobile garage + drive.
// Collects console errors + renderer stats. Exit 1 on any console error.
// Usage: npx vite preview --port 8948 &  then  node scripts/qa.mjs [garage|arena|autumn|results|mobile ...]
import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';

const exe = process.env.CHROME_EXE || `${process.env.HOME}/.cache/ms-playwright/chromium_headless_shell-1260/chrome-headless-shell-linux64/chrome-headless-shell`;
const base = process.env.QA_URL || 'http://localhost:8948/';
const out = process.env.QA_OUT || 'docs/shots';
const want = new Set(process.argv.slice(2).length ? process.argv.slice(2) : ['garage', 'arena', 'autumn', 'mobile']);
const cars = (process.env.QA_CARS || 'coupe,sedan,muscle,gt3,rally,suv').split(',');
const q = process.env.QA_Q || 'ultra';
mkdirSync(out, { recursive: true });

const browser = await chromium.launch({ executablePath: exe, args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const errors = [];
const watch = (page, tag) => {
  page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') { const t = `[${tag}] ${m.type()}: ${m.text()}`; console.log(t); if (m.type() === 'error') errors.push(t); } });
  page.on('pageerror', e => { const t = `[${tag}] pageerror: ${e}`; console.log(t); errors.push(t); });
};
const state = p => p.evaluate(() => window.__dk?.getState());
const until = (p, fn, arg, timeout = 180000) => p.waitForFunction(fn, arg, { timeout, polling: 500 });

if (want.has('garage')) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  watch(page, 'garage');
  await page.goto(`${base}?q=${q}&pr=1&car=${cars[0]}`, { waitUntil: 'domcontentloaded', timeout: 120000 });
  for (const id of cars) {
    await page.evaluate(i => window.__dk.select(i), ['coupe', 'sedan', 'muscle', 'gt3', 'rally', 'suv'].indexOf(id));
    await until(page, id => { const s = window.__dk?.getState(); return s && s.mode === 'garage' && s.car === id && s.loaded; }, id);
    await page.waitForTimeout(+(process.env.QA_SETTLE || 2500));
    await page.screenshot({ path: `${out}/garage-${id}.png`, timeout: 120000 });
    console.log(JSON.stringify({ shot: `garage-${id}`, ...(await state(page)) }));
  }
  await page.close();
}

for (const world of ['arena', 'autumn']) {
  if (!want.has(world)) continue;
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  watch(page, world);
  const car = process.env.QA_DRIVE_CAR || (world === 'autumn' ? 'rally' : 'coupe');
  await page.goto(`${base}?q=${q}&pr=1&car=${car}&drive=1&demo=1&world=${world}`, { waitUntil: 'domcontentloaded', timeout: 120000 });
  await until(page, () => window.__dk?.getState().mode === 'drive', null, 300000);
  // the fps pill would show SwiftShader's < 1 fps; hide it for screenshots (QA_PERF=1 keeps it)
  if (!process.env.QA_PERF) await page.addStyleTag({ content: '#h-perf{visibility:hidden}' });
  // SwiftShader renders < 1 fps, so the sim is stepped at a fixed dt via __dk.advance
  // and each shot waits for two real frames to present the new state.
  const sim = sec => page.evaluate(t => window.__dk.advance(t), sec);
  const shoot = async name => {
    await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
    await page.screenshot({ path: `${out}/${name}.png`, timeout: 120000 });
    console.log(JSON.stringify({ shot: name, ...(await state(page)) }));
  };
  await sim(3.6);
  if ((await state(page)).run !== 'running') throw new Error(`${world}: run did not start`);
  await shoot(`${world}-start`);
  let drifted = false;
  for (let k = 0; k < 60 && !drifted; k++) { await sim(0.5); const s = await state(page); drifted = s.driftDeg > 14 && s.kmh > 35 && s.surface !== 'grass'; }
  if (!drifted) console.log(`[qa] ${world}: no on-road drift within 30 s sim, shooting anyway`);
  await shoot(`${world}-chase`);
  for (const [frac, tag] of (process.env.QA_SPOTS ? JSON.parse(process.env.QA_SPOTS)[world] ?? [] : [])) {
    await page.evaluate(f => window.__dk.teleport(f), frac);
    await sim(+(process.env.QA_SPOT_SIM || 3));
    await shoot(`${world}-${tag}`);
  }
  await page.evaluate(() => window.__dk.cam('cockpit'));
  await sim(1.5);
  await shoot(`${world}-cockpit`);
  if (want.has('results')) {
    await page.evaluate(() => { window.__dk.cam('chase'); window.__dk.time(0.5); });
    await sim(1);
    await until(page, () => window.__dk.getState().results, null, 60000);
    await shoot(`${world}-results`);
  }
  await page.close();
}

if (want.has('mobile')) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 1 });
  watch(page, 'mobile');
  await page.goto(`${base}?q=smooth&pr=1&car=suv`, { waitUntil: 'domcontentloaded', timeout: 120000 });
  await until(page, () => { const s = window.__dk?.getState(); return s && s.mode === 'garage' && s.loaded; });
  await page.waitForTimeout(2500);
  await page.screenshot({ path: `${out}/mobile-garage.png`, timeout: 120000 });
  await page.evaluate(() => window.__dk.drive());
  await page.waitForTimeout(2500);
  await page.screenshot({ path: `${out}/mobile-drive.png`, timeout: 120000 });
  console.log(JSON.stringify({ shot: 'mobile', ...(await state(page)) }));
  await page.close();
}

await browser.close();
console.log(JSON.stringify({ errors: errors.length, list: errors.slice(0, 10) }));
process.exit(errors.length ? 1 : 0);
