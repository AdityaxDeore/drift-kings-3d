// Dev probe: open a drive URL headless, log state + console every 5 s, optional screenshot (SHOT=path).
import { chromium } from 'playwright-core';
const exe = `${process.env.HOME}/.cache/ms-playwright/chromium_headless_shell-1260/chrome-headless-shell-linux64/chrome-headless-shell`;
const browser = await chromium.launch({ executablePath: exe, args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
page.on('console', m => console.log('console', m.type(), m.text().slice(0, 300)));
page.on('pageerror', e => console.log('pageerror', String(e).slice(0, 500)));
await page.goto(`http://localhost:8948/?q=${process.env.Q||'ultra'}&pr=1&car=coupe&drive=1&demo=1&world=${process.env.W||'arena'}`);
for (let i = 0; i < +(process.env.N||8); i++) {
  await page.waitForTimeout(5000);
  console.log(JSON.stringify(await page.evaluate(() => window.__dk?.getState())));
}
if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
await browser.close();
