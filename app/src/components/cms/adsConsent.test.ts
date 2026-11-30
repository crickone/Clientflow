// Run: npm test -- src/components/cms/adsConsent.test.ts
//
// The page's Meta events wait for the cookie answer by event, not by polling
// (the old 15-second poll gave up on anyone who read the page before
// clicking Accept). Checks, on a stand-in window:
//   - nothing runs before consent; it runs on the Accept signal, once
//   - a visitor who accepted before runs at once
//   - cancelling (the page unmounted) stops it
//   - a withdrawn choice stops later callers
//   - the server copy waits for Meta's script, or the timeout, once
import assert from "node:assert/strict";

const win = new EventTarget() as EventTarget & Record<string, unknown>;
(globalThis as unknown as { window: unknown }).window = win;

(async () => {
  const c = await import("./adsConsent");

  let ran = 0;
  c.whenAdsConsented(() => ran++);
  assert.equal(ran, 0, "nothing before consent");
  c.announceAdsConsent();
  assert.equal(ran, 1, "runs on Accept");
  c.announceAdsConsent();
  assert.equal(ran, 1, "once");

  c.whenAdsConsented(() => ran++);
  assert.equal(ran, 2, "already accepted: at once");

  c.withdrawAdsConsent();
  const cancel = c.whenAdsConsented(() => ran++);
  assert.equal(ran, 2, "withdrawn: waits again");
  cancel();
  c.announceAdsConsent();
  assert.equal(ran, 2, "cancelled: never runs");

  let sent = 0;
  c.whenPixelLoaded(() => sent++, 50);
  assert.equal(sent, 0);
  c.announcePixelLoaded();
  assert.equal(sent, 1, "on Meta's script loading");
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(sent, 1, "not again on the timeout");
  c.whenPixelLoaded(() => sent++, 50);
  assert.equal(sent, 2, "already loaded: at once");

  // Meta's script blocked: the timeout sends it anyway.
  delete win.__aaPixelLoaded;
  let late = 0;
  c.whenPixelLoaded(() => late++, 20);
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(late, 1, "the timeout sends it without the cookies");

  console.log("adsConsent: consent by event, at once when given before, cancel, withdraw, Pixel load or timeout; all checks passed.");
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
