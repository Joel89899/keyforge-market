// Browser checks for the frontend (Stage 5): screenshots at four widths, axe-core (WCAG 2.2 AA +
// best practice), horizontal overflow, touch target sizes, console errors, a keyboard journey
// through the search combobox, reduced motion and a 200% zoom width. Prints a JSON report.
//
// Usage (API on :8081 and `npm run dev` running):
//   PW=<path to the playwright package> AXE=frontend/node_modules/axe-core/axe.min.js \
//   CHROMIUM=/usr/bin/chromium node tools/ui-check.mjs <screenshot dir>
// Stage 7 replaces this with a Playwright test suite in the repo.
import { createRequire } from 'module';
import { mkdirSync } from 'fs';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PW ?? 'playwright');
const AXE = process.env.AXE ?? 'frontend/node_modules/axe-core/axe.min.js';
const base = process.env.BASE_URL ?? 'http://localhost:5173';
const out = process.argv[2] ?? 'ui-check-shots';
mkdirSync(out, { recursive: true });
const pages = [
  ['home', '/'],
  ['search', '/store?q=eldn'],
  ['platform', '/store?platform=xbox'],
  ['empty', '/store?q=zzqqxx'],
  ['product', '/product/baldurs-gate-3-steam-global'],
];
const widths = [1440, 1024, 768, 375];
const b = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
const report = { overflow: [], axe: {}, smallTargets: {}, console: [] };

for (const w of widths) {
  const ctx = await b.newContext({ viewport: { width: w, height: w === 375 ? 812 : 900 } });
  const p = await ctx.newPage();
  p.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') report.console.push(`${w} ${m.type()}: ${m.text()}`) });
  p.on('response', (r) => { if (r.status() >= 400) report.console.push(`${w} HTTP ${r.status()} ${r.url()}`) });
  p.on('pageerror', (e) => report.console.push(`${w} pageerror: ${e.message}`));
  for (const [name, path] of pages) {
    await p.goto(base + path, { waitUntil: 'networkidle' });
    await p.waitForTimeout(500);
    await p.screenshot({ path: `${out}/${name}-${w}.png` });
    if (name === 'home' || name === 'search' || name === 'product') await p.screenshot({ path: `${out}/${name}-${w}-full.png`, fullPage: true });
    const of = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    if (of > 0) report.overflow.push(`${name}@${w}: ${of}px`);
    if (w === 1440 || w === 375) {
      await p.addScriptTag({ path: AXE });
      const r = await p.evaluate(async () => {
        const res = await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] } });
        return { violations: res.violations.map((v) => ({ id: v.id, impact: v.impact, n: v.nodes.length, ex: v.nodes.slice(0, 2).map((n) => n.target.join(' ') + ' :: ' + n.failureSummary.split('\n').slice(1, 2).join(' ')) })), passes: res.passes.length, incomplete: res.incomplete.map((v) => v.id) };
      });
      report.axe[`${name}@${w}`] = r;
    }
    if (w === 375) {
      report.smallTargets[name] = await p.evaluate(() => [...document.querySelectorAll('a,button,input,select,[role=option]')]
        .filter((e) => { const r = e.getBoundingClientRect(); if (!r.width) return false; const inline = e.tagName === 'A' && getComputedStyle(e).display === 'inline'; return !inline && (r.height < 44 || r.width < 24) })
        .map((e) => `${e.tagName}.${e.className} "${(e.textContent||'').trim().slice(0,30)}" ${Math.round(e.getBoundingClientRect().width)}x${Math.round(e.getBoundingClientRect().height)}`).slice(0, 8));
    }
  }
  await ctx.close();
}

// Keyboard journey through the search combobox.
{
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
  const p = await ctx.newPage();
  await p.goto(base + '/', { waitUntil: 'networkidle' });
  await p.keyboard.press('Tab');
  const first = await p.evaluate(() => document.activeElement.textContent.trim());
  await p.keyboard.press('Tab'); await p.keyboard.press('Tab');
  const third = await p.evaluate(() => document.activeElement.getAttribute('role') + ' ' + document.activeElement.getAttribute('aria-expanded'));
  await p.keyboard.type('eldn rng', { delay: 40 });
  await p.waitForSelector('[role=listbox]:not([hidden]) [role=option]');
  const options = await p.$$eval('[role=option]', (els) => els.map((e) => e.textContent));
  const expanded = await p.getAttribute('[role=combobox]', 'aria-expanded');
  await p.screenshot({ path: `${out}/search-suggest-1440.png` });
  await p.keyboard.press('ArrowDown'); await p.keyboard.press('ArrowDown');
  const ad = await p.getAttribute('[role=combobox]', 'aria-activedescendant');
  const sel = await p.$eval('[aria-selected=true]', (e) => e.textContent);
  const status = await p.$eval('[role=status]', (e) => e.textContent);
  await p.keyboard.press('Enter');
  await p.waitForURL(/\/product\//);
  await p.waitForSelector('h1.product-title');
  const url = p.url(); const title = await p.title(); const h1 = await p.$eval('h1.product-title', (e) => e.textContent);
  // Enter with nothing highlighted searches the store.
  await p.click('[role=combobox]'); await p.fill('[role=combobox]', 'gta');
  await p.keyboard.press('Enter'); await p.waitForURL(/\/store\?q=gta/); await p.waitForSelector('.card-title');
  const gta = await p.$$eval('.card-title', (els) => els.map((e) => e.textContent));
  const boxText = await p.inputValue('[role=combobox]');
  // Escape closes, second Escape clears
  await p.fill('[role=combobox]', 'hades'); await p.waitForSelector('[role=listbox]:not([hidden])');
  await p.keyboard.press('Escape'); const afterEsc = await p.getAttribute('[role=combobox]', 'aria-expanded');
  await p.keyboard.press('Escape'); const afterEsc2 = await p.inputValue('[role=combobox]');
  // Sort change and platform chip via keyboard-accessible controls
  await p.goto(base + '/store?platform=xbox', { waitUntil: 'networkidle' });
  await p.selectOption('.sort select', 'price_asc'); await p.waitForURL(/sort=price_asc/); await p.waitForSelector('.card-title');
  const prices = await p.$$eval('.price-now', (els) => els.map((e) => e.textContent));
  const pressed = await p.$$eval('.chip[aria-pressed=true]', (els) => els.map((e) => e.textContent));
  report.keyboard = { firstTab: first, thirdTab: third, options, expanded, activedescendant: ad, selected: sel, status, url, title, h1, gtaResults: gta, boxText, afterEsc, afterEsc2, xboxPriceAsc: prices, pressed };
  // Reduced motion
  const rm = await b.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  const rp = await rm.newPage(); await rp.goto(base + '/', { waitUntil: 'networkidle' });
  report.reducedMotion = await rp.$eval('.featured-cover .cover', (e) => getComputedStyle(e).animationName);
  const np = await ctx.newPage(); await np.goto(base + '/', { waitUntil: 'networkidle' });
  report.normalMotion = await np.$eval('.featured-cover .cover', (e) => getComputedStyle(e).animationName);
  // 200% zoom equivalent: 720 css px wide
  await np.setViewportSize({ width: 640, height: 450 }); await np.goto(base + '/store?q=elden', { waitUntil: 'networkidle' });
  report.zoomOverflow = await np.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  await ctx.close(); await rm.close();
}
await b.close();
console.log(JSON.stringify(report, null, 1));
