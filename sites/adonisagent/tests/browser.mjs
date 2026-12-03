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

  // 1. Desktop Obsidian Dark hero & metadata
  await page.goto(base, { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(350);
  await page.screenshot({ path: `${output}/desktop-dark-hero.png` });

  const perf = await page.evaluate(() => window.__perf);
  metrics.lcpMs = Math.round(perf.lcp);
  metrics.cls = Number(perf.cls.toFixed(4));
  assert.ok(metrics.cls < 0.05, `CLS must be < 0.05 (got ${metrics.cls})`);
  assert.equal(await page.locator('h1').count(), 1, 'Exactly one h1');
  assert.equal(
    await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth),
    true,
    'No horizontal overflow at 1440px',
  );

  const meta = await page.evaluate(() => ({
    title: document.title,
    desc: document.querySelector('meta[name="description"]')?.content || '',
    ogImage: document.querySelector('meta[property="og:image"]')?.content || '',
    lang: document.documentElement.lang,
    placeholderHit: /lorem ipsum|company name|your text here|coming soon/i.test(document.body.innerText),
  }));
  assert.ok(meta.title && meta.desc && meta.ogImage.endsWith('og-image.png'), 'Metadata & og:image present');
  assert.equal(meta.lang, 'en');
  assert.equal(meta.placeholderHit, false, 'Zero placeholder copy');
  results.push(`Desktop 1440 Obsidian Dark hero + metadata pass (LCP ${metrics.lcpMs}ms, CLS ${metrics.cls})`);

  // 2. Hero dual-mode tabs + Obsidian <-> Cream live toggle
  await page.locator('#tab-routines').click();
  await page.waitForTimeout(150);
  assert.match(await page.locator('#hero-shot-dark').getAttribute('src'), /shot-routines-dark\.webp/);

  await page.locator('#theme-toggle-btn').click();
  await page.waitForTimeout(250);
  assert.equal(await page.evaluate(() => document.documentElement.getAttribute('data-theme')), 'light', 'Cream light mode activates');
  assert.equal(await page.locator('#hero-shot-light').isVisible(), true, 'Light screenshot visible in Cream mode');
  assert.equal(await page.locator('#hero-shot-dark').isVisible(), false, 'Dark screenshot hidden in Cream mode');
  await page.screenshot({ path: `${output}/desktop-cream-hero.png` });

  // Switch back to Dark and check Retention & Calculator sections
  await page.locator('#theme-toggle-btn').click();
  await page.waitForTimeout(200);
  assert.equal(await page.evaluate(() => document.documentElement.getAttribute('data-theme')), null, 'Obsidian dark mode restores');
  results.push('Obsidian <-> Cream toggle swaps theme tokens and real app screenshots cleanly');

  // 3. Two-level Macro scroll spy: left overall feature -> right panel swaps subheadings & detail card
  assert.equal(await page.locator('#right-feature-name').innerText(), 'Overview', 'Right panel starts on Overview');
  assert.equal(await page.locator('#right-toc-list .toc-link').count(), 3, 'Overview shows its 3 subheadings');

  await page.locator('#routines').scrollIntoViewIfNeeded();
  await page.evaluate(() => window.scrollBy(0, 120));
  await page.waitForTimeout(250);
  assert.equal(await page.locator('#right-feature-name').innerText(), 'Routines', 'Right panel switches to Routines feature');
  assert.equal(
    await page.locator('#right-toc-list .toc-link').first().innerText(),
    'Shadow, Approve, Autopilot',
    'Right panel renders Routines subheadings',
  );

  await page.locator('#routines-ceilings').scrollIntoViewIfNeeded();
  await page.evaluate(() => {
    const el = document.getElementById('routines-ceilings');
    if (el) window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 200);
  });
  await page.waitForTimeout(260);
  assert.equal(
    await page.locator('#right-toc-list .toc-link.is-active').innerText(),
    'Clinical & Euro caps',
    'Scrolling within feature moves active subheading in right panel',
  );
  assert.equal(
    await page.locator('#right-context-k').innerText().then((s) => s.toLowerCase()),
    'deterministic guardrails',
    'Right panel context card updates to active subheading',
  );
  await page.screenshot({ path: `${output}/desktop-dark-routines-sub.png` });
  results.push('Two-level left feature -> dynamic right subheading panel + context card pass');

  // 4. Live Hold-to-Approve Gate (early cancel, 650ms commit, next proposal)
  await page.locator('#approval-gate').scrollIntoViewIfNeeded();
  await page.waitForTimeout(200);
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
  assert.equal(await page.locator('#hold-gate-icon').getAttribute('href'), '#aa-check', 'Gate icon swaps to check');
  await page.locator('#gate-next-btn').click();
  assert.equal(await page.locator('#hero-gate').getAttribute('data-state'), 'armed', 'Next proposal resets gate');
  results.push('Live Hold-to-Approve Gate (early cancel, 650ms commit, next proposal) passes');

  // 4. Studio Stack Consolidation Calculator
  await page.locator('#calculator').scrollIntoViewIfNeeded();
  await page.waitForTimeout(200);
  assert.equal(await page.locator('#calc-monthly').innerText(), 'EUR 1,037/mo');
  assert.equal(await page.locator('#calc-annual').innerText(), 'EUR 12,444/yr');
  await page.locator('.calc-check').first().uncheck();
  assert.equal(await page.locator('#calc-monthly').innerText(), 'EUR 788/mo');
  await page.screenshot({ path: `${output}/desktop-dark-calc.png` });
  results.push('Stack Consolidation Calculator live math passes');

  // 5. All loaded images intact (scroll full page so lazy images load)
  await page.evaluate(async () => {
    for (let y = 0; y <= document.body.scrollHeight; y += 600) {
      window.scrollTo(0, y);
      await new Promise((r) => setTimeout(r, 80));
    }
    window.scrollTo(0, 0);
  });
  await page.waitForTimeout(350);
  const brokenImgs = await page.evaluate(() =>
    Array.from(document.querySelectorAll('img'))
      .filter((img) => {
        const s = getComputedStyle(img);
        return s.display !== 'none' && (!img.complete || img.naturalWidth === 0);
      })
      .map((img) => img.getAttribute('src')),
  );
  assert.deepEqual(brokenImgs, [], `Broken visible images: ${brokenImgs.join(', ')}`);
  results.push('All visible app screenshots & architectural studio images loaded cleanly');

  // 6. Demo dialog validation, mocked 500 error recovery, and 200 success
  await page.locator('[data-demo][data-source="right-rail"]').click();
  assert.equal(await page.locator('#demo-dialog').evaluate((d) => d.open), true, 'Demo dialog opens');
  await page.locator('#demo-form button[type="submit"]').click();
  assert.equal(await page.locator('#form-error').isVisible(), true, 'Validation blocks empty submit');

  await page.route('**/api/site-demo-lead', (route) =>
    route.fulfill({ status: 500, contentType: 'application/json', body: '{"ok":false}' }),
  );
  await page.fill('#demo-name', 'Alex Murphy');
  await page.fill('#demo-email', 'alex@example.ie');
  expectingMock500 = true;
  await page.locator('#demo-form button[type="submit"]').click();
  await page.waitForTimeout(200);
  expectingMock500 = false;
  assert.equal(await page.locator('#form-error').isVisible(), true, 'Shows error on 500');

  await page.unroute('**/api/site-demo-lead');
  await page.route('**/api/site-demo-lead', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' }),
  );
  await page.locator('#demo-form button[type="submit"]').click();
  await page.waitForTimeout(200);
  assert.equal(await page.locator('.demo-success').isVisible(), true, 'Shows confirmation on 200');
  await page.locator('#demo-dialog .demo-success [data-close]').click();
  results.push('Demo dialog validation, error recovery, and 200 submission pass');

  // 7. Mobile viewport (390x844), small phone (320x640), landscape (844x390), ultrawide (1920x1080)
  for (const vp of [
    { name: '390', width: 390, height: 844 },
    { name: '320', width: 320, height: 640 },
    { name: '844-landscape', width: 844, height: 390 },
    { name: '1920', width: 1920, height: 1080 },
  ]) {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await page.waitForTimeout(200);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    assert.equal(overflow, false, `No horizontal overflow at ${vp.name}`);
    if (vp.name === '390') {
      await page.screenshot({ path: `${output}/mobile-dark-hero.png` });
      // Tap target audit on visible interactive buttons on mobile
      const smallBtns = await page.evaluate(() =>
        Array.from(document.querySelectorAll('.mob-bar button, .mob-bar a, .stage-tab, .hold-btn'))
          .filter((el) => {
            const r = el.getBoundingClientRect();
            return r.width > 0 && r.height > 0 && r.height < 44;
          })
          .map((el) => `${el.tagName}.${el.className} (${Math.round(el.getBoundingClientRect().height)}px)`),
      );
      assert.deepEqual(smallBtns, [], `Mobile tap targets < 44px: ${smallBtns.join(', ')}`);
    }
  }
  results.push('Zero horizontal overflow across 320px–1920px and all mobile tap targets >= 44px');

  // 8. Legal pages load cleanly
  await page.setViewportSize({ width: 1280, height: 900 });
  for (const [label, url] of [
    ['privacy', privacyUrl],
    ['data-deletion', deletionUrl],
  ]) {
    await page.goto(url, { waitUntil: 'networkidle' });
    assert.equal(await page.locator('h1').count(), 1, `${label} has one h1`);
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth),
      true,
      `${label} zero overflow`,
    );
  }
  results.push('/privacy and /data-deletion pages pass');

  // 9. Reduced motion & No-JS check
  const noJsCtx = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 1280, height: 900 } });
  const noJsPage = await noJsCtx.newPage();
  await noJsPage.goto(base, { waitUntil: 'domcontentloaded' });
  assert.equal(await noJsPage.locator('h1').isVisible(), true, 'Hero h1 visible with JS disabled');
  await noJsCtx.close();
  results.push('No-JS progressive fallback passes');

  assert.deepEqual(errors, [], `Console/page errors:\n${errors.join('\n')}`);
  assert.deepEqual(failedRequests, [], `Failed requests:\n${failedRequests.join('\n')}`);

  writeFileSync(`${output}/summary.json`, JSON.stringify({ ok: true, metrics, results }, null, 2));
  console.log('\nPASS — adonisagent.ie rev 16 browser audit:\n - ' + results.join('\n - '));
} finally {
  await browser.close();
}
