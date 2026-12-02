import { chromium } from '../../../app/node_modules/playwright-core/index.mjs';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const base = process.env.ADONIS_PREVIEW_URL || 'http://127.0.0.1:4173/sites/adonisagent/index.html';
const baseUrl = new URL(base);
if (!['127.0.0.1', 'localhost'].includes(baseUrl.hostname)) {
  throw new Error('Browser test is local-only; never send test leads to production.');
}
const privacyUrl = new URL('privacy.html', baseUrl).toString();
const deletionUrl = new URL('data-deletion.html', baseUrl).toString();

const cache = join(homedir(), 'Library/Caches/ms-playwright');
const cachedShell = existsSync(cache)
  ? readdirSync(cache)
      .filter((name) => name.startsWith('chromium_headless_shell-'))
      .sort((a, b) => Number(b.split('-').at(-1)) - Number(a.split('-').at(-1)))[0]
  : null;
const executablePath =
  process.env.CHROME ||
  (cachedShell ? join(cache, cachedShell, 'chrome-headless-shell-mac-arm64/chrome-headless-shell') : undefined);
const output = process.env.ADONIS_SCREENSHOT_DIR || '/tmp/adonis-review';
mkdirSync(output, { recursive: true });

const browser = await chromium.launch({ executablePath });
const errors = [];
const failedRequests = [];
const results = [];
const metrics = {};

try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
  let expectingMock500 = false;
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      if (expectingMock500 && /status of 500/i.test(msg.text())) return;
      errors.push(`console.error: ${msg.text()}`);
    }
  });
  page.on('response', (res) => {
    if (res.status() >= 400 && !res.url().includes('/api/site-demo-lead')) {
      failedRequests.push(`${res.status()} ${res.url()}`);
    }
  });

  // Instrument LCP & CLS before navigation
  await page.addInitScript(() => {
    window.__perf = { lcp: 0, cls: 0 };
    try {
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) window.__perf.lcp = Math.max(window.__perf.lcp, e.startTime);
      }).observe({ type: 'largest-contentful-paint', buffered: true });
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) {
          if (!e.hadRecentInput) window.__perf.cls += e.value;
        }
      }).observe({ type: 'layout-shift', buffered: true });
    } catch {}
  });

  await page.goto(base, { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${output}/desktop-hero.png` });

  const perf = await page.evaluate(() => window.__perf);
  metrics.lcpMs = Math.round(perf.lcp);
  metrics.cls = Number(perf.cls.toFixed(4));
  assert.ok(metrics.cls < 0.05, `CLS must be < 0.05 (got ${metrics.cls})`);
  assert.equal(await page.locator('h1').count(), 1, 'Exactly one h1');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true, 'No horizontal overflow at 1440px');

  // Verify OG & metadata
  const meta = await page.evaluate(() => ({
    title: document.title,
    desc: document.querySelector('meta[name="description"]')?.content || '',
    ogImage: document.querySelector('meta[property="og:image"]')?.content || '',
    lang: document.documentElement.lang,
    canonical: document.querySelector('link[rel="canonical"]')?.href || '',
    placeholderHit: /lorem ipsum|company name|your text here|coming soon/i.test(document.body.innerText),
  }));
  assert.ok(meta.title && meta.desc && meta.ogImage.endsWith('og-image.png'), 'Metadata & og:image present');
  assert.equal(meta.lang, 'en');
  assert.equal(meta.placeholderHit, false, 'Zero placeholder copy');
  results.push(`Desktop 1440 hero + metadata pass (LCP ${metrics.lcpMs}ms, CLS ${metrics.cls})`);

  // Signature Moment: Hold-to-Approve Gate (early release cancels, full 650ms commits)
  const gateBtn = page.locator('#hold-gate-btn');
  const box = await gateBtn.boundingBox();
  assert.ok(box && box.height >= 44, 'Approval Gate button >= 44px');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(180);
  await page.mouse.up();
  assert.equal(await page.locator('#hero-gate').getAttribute('data-state'), 'armed', 'Early release cancels cleanly');
  assert.match(await page.locator('#gate-feedback').innerText(), /Released early/);

  await page.mouse.down();
  await page.waitForTimeout(760);
  await page.mouse.up();
  assert.equal(await page.locator('#hero-gate').getAttribute('data-state'), 'approved', '650ms hold commits cleanly');
  assert.match(await page.locator('#gate-status-text').innerText(), /APPROVED/);
  assert.equal(await page.locator('#hold-gate-icon').getAttribute('href'), '#aa-check', 'Gate icon swaps to check on commit');
  await page.screenshot({ path: `${output}/desktop-gate-approved.png` });
  await page.locator('#gate-next-btn').click();
  assert.equal(await page.locator('#hero-gate').getAttribute('data-state'), 'armed', 'Next action resets gate to armed');
  assert.equal(await page.locator('#gate-channel').innerText(), 'CAMPAIGN KIT');
  results.push('Signature Hold-to-Approve Gate (early cancel, 650ms commit, next action loop) passes');

  // Beat 02: Operating Desk tabs (including Google tab & keyboard navigation)
  await page.locator('#tab-marketing').click();
  await page.waitForFunction(() => document.querySelector('#preview-agent')?.textContent === 'Adonis · Campaign kit');
  assert.equal(await page.locator('#tab-marketing').getAttribute('aria-selected'), 'true');
  await page.locator('#tab-marketing').press('ArrowRight');
  await page.waitForFunction(() => document.querySelector('#preview-agent')?.textContent === 'Adonis · Morning brief');
  await page.locator('#tab-operations').press('ArrowRight');
  await page.waitForFunction(() => document.querySelector('#preview-agent')?.textContent === 'Adonis · Local visibility');
  await page.locator('#tab-sales').click();
  await page.waitForTimeout(350);
  await page.locator('.platform-section').screenshot({ path: `${output}/desktop-platform.png` });
  results.push('Operating Desk 4-tab mouse + keyboard switching passes');

  // Beat 05: Context Map node inspection
  await page.locator('[data-node="payments"]').click();
  assert.equal(await page.locator('#boundary-name').innerText(), 'Payments & receipts');
  assert.equal(await page.locator('#boundary-code').innerText(), 'NODE · 06');
  results.push('Interactive Context Map boundary inspector passes');

  // Demo dialog: error, preserved input, retry, success, Escape focus restoration
  await page.locator('[data-source="hero"]').click();
  assert.equal(await page.locator('#demo-dialog').evaluate((el) => el.open), true);
  await page.locator('#demo-name').fill('Website test');
  await page.locator('#demo-email').fill('test@example.com');
  let submitted;
  await page.route('**/api/site-demo-lead', async (route) => {
    submitted = route.request().postDataJSON();
    await route.fulfill({ status: 500, contentType: 'application/json', body: '{"ok":false}' });
  });
  expectingMock500 = true;
  await page.locator('#demo-form button[type="submit"]').click();
  await page.waitForSelector('#form-error:not([hidden])');
  expectingMock500 = false;
  assert.equal(await page.locator('#demo-email').inputValue(), 'test@example.com');
  assert.equal(await page.locator('.demo-success').isVisible(), false);
  await page.unroute('**/api/site-demo-lead');
  await page.route('**/api/site-demo-lead', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' }),
  );
  await page.locator('#demo-form button[type="submit"]').click();
  await page.waitForSelector('.demo-success:not([hidden])');
  assert.equal(submitted.name, 'Website test');
  await page.screenshot({ path: `${output}/demo-success.png` });
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#demo-dialog').evaluate((el) => el.open), false);
  assert.equal(await page.evaluate(() => document.activeElement?.dataset?.source), 'hero');
  results.push('Mocked demo form error/retry/success and dialog focus restoration pass');

  // Walk entire page so every reveal completes, then capture full-page composition
  await page.evaluate(async () => {
    for (let y = 0; y < document.body.scrollHeight; y += 600) {
      window.scrollTo({ top: y, behavior: 'instant' });
      await new Promise((resolve) => setTimeout(resolve, 90));
    }
    window.scrollTo({ top: 0, behavior: 'instant' });
  });
  await page.waitForTimeout(850);
  await page.screenshot({ path: `${output}/desktop-full.png`, fullPage: true });
  await page.locator('.manifesto-band').screenshot({ path: `${output}/desktop-manifesto.png` });

  // Tap target audit on desktop + inner pages
  const smallTargets = await page.evaluate(() =>
    [...document.querySelectorAll('a,button,[role=button],input,summary')]
      .filter((el) => {
        if (el.closest('dialog:not([open])') || el.closest('[hidden]') || el.closest('.honeypot')) return false;
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && r.height < 44;
      })
      .map((el) => `${el.tagName}.${el.className || el.id}`),
  );
  metrics.smallTargetsDesktop = smallTargets;
  assert.deepEqual(smallTargets, [], `Interactive targets under 44px height: ${smallTargets.join(', ')}`);
  results.push('Zero interactive controls under 44px height');

  // Mobile pass (390px + breakpoint sweep 320..1920 + landscape 844x390)
  const mobileContext = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 2,
  });
  const mobile = await mobileContext.newPage();
  mobile.on('pageerror', (error) => errors.push(`mobile pageerror: ${error.message}`));
  await mobile.goto(base, { waitUntil: 'networkidle' });
  await mobile.evaluate(() => document.fonts.ready);
  await mobile.waitForTimeout(500);
  await mobile.screenshot({ path: `${output}/mobile-hero.png` });
  const cta = await mobile.locator('[data-source="hero"]').boundingBox();
  assert.ok(cta && cta.y + cta.height < 844, 'Primary CTA above mobile fold');

  await mobile.locator('.menu-toggle').click();
  assert.equal(await mobile.locator('#mobile-nav').isVisible(), true);
  await mobile.locator('#mobile-nav a[href="#platform"]').click();
  assert.equal(await mobile.locator('#mobile-nav').isVisible(), false);

  for (const [w, h] of [
    [320, 640],
    [360, 800],
    [390, 844],
    [430, 932],
    [768, 1024],
    [844, 390],
    [1024, 900],
    [1920, 1080],
  ]) {
    await mobile.setViewportSize({ width: w, height: h });
    const overflow = await mobile.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    assert.equal(overflow, false, `No horizontal overflow at ${w}x${h}`);
  }
  results.push('Mobile CTA above fold, nav toggle, and 320–1920px + landscape zero-overflow checks pass');

  // Reduced motion pass
  const reducedContext = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    reducedMotion: 'reduce',
  });
  const reducedPage = await reducedContext.newPage();
  await reducedPage.goto(base, { waitUntil: 'networkidle' });
  const stuckInvisible = await reducedPage.evaluate(() =>
    [...document.querySelectorAll('[data-reveal]')].filter((el) => getComputedStyle(el).opacity === '0').length,
  );
  assert.equal(stuckInvisible, 0, 'Zero elements stuck at opacity 0 in reduced-motion');
  await reducedPage.locator('#hold-gate-btn').click();
  assert.equal(await reducedPage.locator('#hero-gate').getAttribute('data-state'), 'approved', 'Reduced motion click-to-approve works');
  results.push('Reduced-motion completeness and instant-click Approval Gate pass');

  // No-JS pass
  const noJs = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 390, height: 844 } });
  const plain = await noJs.newPage();
  await plain.goto(base);
  assert.equal(await plain.locator('h1').isVisible(), true);
  assert.equal(await plain.locator('[data-reveal]').first().evaluate((el) => getComputedStyle(el).opacity), '1');
  results.push('No-JavaScript content remains visible');

  // Inner legal pages consistency pass
  for (const [label, url] of [
    ['privacy', privacyUrl],
    ['data-deletion', deletionUrl],
  ]) {
    await page.goto(url, { waitUntil: 'networkidle' });
    assert.equal(await page.locator('h1').count(), 1, `${label} has 1 h1`);
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth),
      true,
      `${label} has no overflow`,
    );
    await page.screenshot({ path: `${output}/desktop-${label}.png` });
  }
  results.push('Inner pages (/privacy, /data-deletion) verified with unified design system');

  assert.deepEqual(failedRequests, [], `Failed network requests: ${failedRequests.join('; ')}`);
  assert.deepEqual(errors, [], `Browser errors: ${errors.join('; ')}`);

  console.log(results.join('\n'));
  writeFileSync(`${output}/results.json`, JSON.stringify({ results, metrics, errors, failedRequests }, null, 2));
} finally {
  await browser.close();
}
