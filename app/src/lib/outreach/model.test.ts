// Run: npm test -- src/lib/outreach/model.test.ts
import assert from "node:assert/strict";

import {
  OUTREACH_HARD_DAILY_CAP,
  OUTREACH_MAX_CONSECUTIVE_FAILURES,
  OUTREACH_SPACING_MS,
  addBusinessDaysMs,
  classifyInboundReply,
  extractWebsiteIntel,
  isFreeWebmailDomain,
  isPrivateOrReservedIp,
  isWithinBusinessSendWindow,
  normalizeDomain,
  normalizeEmail,
  rankCorporateEmails,
  renderOutreachEmail,
  suppressionKeysForEmail,
  validatePublicUrl,
} from "./model";
import {
  OUTREACH_PRESETS,
  OUTREACH_SUGGESTED_KEYWORDS,
} from "./presets";

// Constants
assert.equal(OUTREACH_HARD_DAILY_CAP, 30);
assert.equal(OUTREACH_SPACING_MS, 10 * 60 * 1000);
assert.equal(OUTREACH_MAX_CONSECUTIVE_FAILURES, 3);

// 1. normalizeDomain
assert.equal(normalizeDomain("https://WWW.AcmeLaw.ie/contact?a=1"), "acmelaw.ie");
assert.equal(normalizeDomain("http://sub.acmelaw.ie:8443/team/"), "sub.acmelaw.ie");
assert.equal(normalizeDomain("www.example-clinic.co.uk"), "example-clinic.co.uk");
assert.equal(normalizeDomain("  ACMELAW.IE. "), "acmelaw.ie");
assert.equal(normalizeDomain(null), null);
assert.equal(normalizeDomain(undefined), null);
assert.equal(normalizeDomain(""), null);
assert.equal(normalizeDomain("   "), null);
assert.equal(normalizeDomain("not-a-domain"), null);
assert.equal(normalizeDomain("ftp://files.acme.ie"), null);
assert.equal(normalizeDomain("info@acmelaw.ie"), null);
assert.equal(normalizeDomain("http://127.0.0.1"), null);

// 2. normalizeEmail, isFreeWebmailDomain, suppressionKeysForEmail
assert.equal(normalizeEmail("  Info@AcmeLaw.IE "), "info@acmelaw.ie");
assert.equal(normalizeEmail("not-an-email"), null);
assert.equal(normalizeEmail("bad@domain"), null);
assert.equal(normalizeEmail("two@@acmelaw.ie"), null);

for (const free of [
  "gmail.com",
  "googlemail.com",
  "outlook.com",
  "hotmail.com",
  "hotmail.co.uk",
  "live.com",
  "live.ie",
  "yahoo.com",
  "yahoo.co.uk",
  "yahoo.ie",
  "icloud.com",
  "me.com",
  "mac.com",
  "eircom.net",
  "proton.me",
  "protonmail.com",
  "aol.com",
]) {
  assert.equal(isFreeWebmailDomain(free), true, `expected ${free} to be free webmail`);
}
assert.equal(isFreeWebmailDomain("acmelaw.ie"), false);
assert.equal(isFreeWebmailDomain(null), false);

assert.deepEqual(suppressionKeysForEmail("info@acmelaw.ie"), {
  email: "info@acmelaw.ie",
  domain: "acmelaw.ie",
});
assert.deepEqual(suppressionKeysForEmail("john@gmail.com"), {
  email: "john@gmail.com",
  domain: null,
});
assert.deepEqual(suppressionKeysForEmail("Owner@Eircom.NET"), {
  email: "owner@eircom.net",
  domain: null,
});

// 3. validatePublicUrl (SSRF URL guard)
for (const bad of [
  "",
  "not a url",
  "file:///etc/passwd",
  "ftp://acmelaw.ie/file.txt",
  "javascript:alert(1)",
  "http://localhost",
  "http://localhost:3000/test",
  "http://sub.localhost/api",
  "http://printer.local",
  "http://metadata.google.internal/computeMetadata/v1/",
  "http://127.0.0.1",
  "http://0.0.0.0",
  "http://169.254.169.254/latest/meta-data",
  "http://10.0.0.5",
  "http://172.16.0.1",
  "http://192.168.1.1",
  "http://192.88.99.1",
  "http://100.64.0.1",
  "http://[::1]",
  "http://[::ffff:127.0.0.1]",
  "http://[::ffff:7f00:1]",
  "http://[::ffff:0:127.0.0.1]",
  "http://0177.0.0.1",
  "http://0x7f.0.0.1",
  "http://127.1",
  "http://2130706433",
  "http://localhost.",
  "https://user:pass@acmelaw.ie/about",
]) {
  const res = validatePublicUrl(bad);
  assert.equal(res.ok, false, `expected validatePublicUrl(${bad}) to reject`);
}

const okUrl = validatePublicUrl("https://acmelaw.ie/about");
assert.equal(okUrl.ok, true);
if (okUrl.ok) {
  assert.equal(okUrl.url.hostname, "acmelaw.ie");
  assert.equal(okUrl.url.pathname, "/about");
}

// 4. isPrivateOrReservedIp
for (const badIp of [
  "127.0.0.1",
  "127.255.0.1",
  "10.1.2.3",
  "172.16.0.1",
  "172.31.255.254",
  "192.168.1.1",
  "192.88.99.1",
  "169.254.169.254",
  "100.64.0.1",
  "100.127.255.254",
  "0.0.0.0",
  "224.0.0.1",
  "255.255.255.255",
  "::",
  "::1",
  "fc00::1",
  "fd12:3456:789a::1",
  "fe80::1",
  "ff02::1",
  "::ffff:127.0.0.1",
  "::ffff:7f00:1",
  "::ffff:169.254.169.254",
  "::ffff:a9fe:a9fe",
  "::ffff:0a00:0001",
  "::ffff:0:127.0.0.1",
  "::ffff:0:93.184.216.34",
  "::ffff:0:7f00:1",
]) {
  assert.equal(isPrivateOrReservedIp(badIp), true, `expected ${badIp} to be flagged`);
}
for (const goodIp of [
  "93.184.216.34",
  "172.32.0.1",
  "100.128.0.1",
  "2606:2800:220:1::1",
  "2a00:1450:4009:81f::200e",
]) {
  assert.equal(isPrivateOrReservedIp(goodIp), false, `expected ${goodIp} to be allowed`);
}

// 5. extractWebsiteIntel
const longFiller = "Trusted corporate legal and workplace wellbeing advice across Dublin and Meath. ".repeat(15);
const sampleHtml = `
<!doctype html>
<html>
<head>
  <title>Acme Law &amp; Partners</title>
  <meta content="Commercial solicitors supporting local employers." name="description" />
  <style>.hero { background: url('logo@2x.png'); } /* fake@example.com */</style>
  <script>
    const dsn = "https://abc@sentry.io/123";
    const internal = "dev@wixpress.com";
  </script>
</head>
<body>
  <!-- hidden@wordpress.org -->
  <noscript>Enable JS or email webmaster@acmelaw.ie</noscript>
  <header>
    <a data-href="/wrong-contact" href="/contact-us">Contact</a>
    <a href="https://acmelaw.ie/about">About</a>
    <a href="https://otherfirm.ie/contact">Partner contact</a>
    <a href="https://www.facebook.com/sharer/sharer.php?u=https://acmelaw.ie">Share</a>
    <a href="https://www.instagram.com/acmelaw_ie/">Instagram</a>
    <a href="https://www.linkedin.com/company/acme-law/">LinkedIn</a>
    <a href="https://www.facebook.com/acmelaw">Facebook</a>
  </header>
  <main>
    <img src="logo@2x.png" alt="logo@2x.png" />
    <img src="hero@2x.avif" alt="hero@2x.avif" />
    <p>Reach HR at <a href="mailto:hr@acmelaw.ie?subject=Wellness">HR Team</a> or info&#64;acmelaw.ie.</p>
    <p>Sanitized entities: &#xD800;&#57343;&#x7f;&#128;&#x9f;clean.</p>
    <p>Automated notices come from noreply@acmelaw.ie and abuse@acmelaw.ie.</p>
    <p>${longFiller}</p>
  </main>
</body>
</html>
`;

const intel = extractWebsiteIntel(sampleHtml, "https://acmelaw.ie/");
assert.ok(intel.emails.includes("hr@acmelaw.ie"));
assert.ok(intel.emails.includes("info@acmelaw.ie"));
assert.equal(intel.emails.includes("logo@2x.png"), false);
assert.equal(intel.emails.includes("hero@2x.avif"), false);
assert.equal(intel.emails.includes("noreply@acmelaw.ie"), false);
assert.equal(intel.emails.includes("abuse@acmelaw.ie"), false);
assert.equal(intel.emails.includes("webmaster@acmelaw.ie"), false);
assert.equal(intel.emails.includes("abc@sentry.io"), false);
assert.equal(intel.emails.includes("dev@wixpress.com"), false);
assert.equal(intel.emails.includes("fake@example.com"), false);
assert.equal(intel.emails.includes("hidden@wordpress.org"), false);

assert.deepEqual(intel.contactUrls, ["https://acmelaw.ie/contact-us"]);
assert.deepEqual(intel.aboutUrls, ["https://acmelaw.ie/about"]);
assert.equal(intel.socialLinks.instagram, "https://www.instagram.com/acmelaw_ie/");
assert.equal(intel.socialLinks.linkedin, "https://www.linkedin.com/company/acme-law/");
assert.equal(intel.socialLinks.facebook, "https://www.facebook.com/acmelaw");

assert.ok(intel.summaryText.includes("Acme Law & Partners"));
assert.ok(intel.summaryText.includes("Commercial solicitors supporting local employers."));
assert.ok(intel.summaryText.includes("Sanitized entities: clean."));
assert.equal(/[\u007f-\u009f\ud800-\udfff]/.test(intel.summaryText), false);
assert.equal(intel.summaryText.includes("sentry.io"), false);
assert.equal(intel.summaryText.includes(".hero"), false);
assert.equal(intel.summaryText.includes("hidden@wordpress.org"), false);
assert.ok(intel.summaryText.length <= 600);

// 6. rankCorporateEmails
assert.deepEqual(
  rankCorporateEmails(
    ["acmelaw@gmail.com", "sarah@acmelaw.ie", "info@acmelaw.ie", "hr@acmelaw.ie"],
    "https://www.acmelaw.ie/",
  ),
  ["hr@acmelaw.ie", "info@acmelaw.ie", "sarah@acmelaw.ie", "acmelaw@gmail.com"],
);
assert.deepEqual(
  rankCorporateEmails(
    ["owner@gmail.com", "partner@othercorp.ie", "info@acmelaw.ie", "wellness@acmelaw.ie"],
    "acmelaw.ie",
  ),
  ["wellness@acmelaw.ie", "info@acmelaw.ie", "partner@othercorp.ie", "owner@gmail.com"],
);

// 7. isWithinBusinessSendWindow (Europe/Dublin)
// 2026-12-07 is Monday (winter GMT = UTC)
assert.equal(isWithinBusinessSendWindow(Date.parse("2026-12-07T10:00:00Z")), true);
assert.equal(isWithinBusinessSendWindow(Date.parse("2026-12-07T08:30:00Z")), true);
assert.equal(isWithinBusinessSendWindow(Date.parse("2026-12-07T17:29:00Z")), true);
assert.equal(isWithinBusinessSendWindow(Date.parse("2026-12-07T17:30:00Z")), false);
assert.equal(isWithinBusinessSendWindow(Date.parse("2026-12-07T07:30:00Z")), false);
assert.equal(isWithinBusinessSendWindow(Date.parse("2026-12-07T18:00:00Z")), false);
// 2026-12-05 is Saturday
assert.equal(isWithinBusinessSendWindow(Date.parse("2026-12-05T11:00:00Z")), false);
// Summer IST (UTC+1): 2026-07-06 Monday 07:30 UTC == 08:30 Dublin
assert.equal(isWithinBusinessSendWindow(Date.parse("2026-07-06T07:30:00Z")), true);
assert.equal(isWithinBusinessSendWindow(Date.parse("2026-07-06T07:29:00Z")), false);

// 8. addBusinessDaysMs
// Thursday 2026-12-03 10:15 Dublin + 2 business days = Monday 2026-12-07 10:15 Dublin
assert.equal(
  addBusinessDaysMs(Date.parse("2026-12-03T10:15:00Z"), 2),
  Date.parse("2026-12-07T10:15:00Z"),
);
// Across Spring DST (Sun 2026-03-29 01:00 UTC -> +1h IST): Friday 10:15 GMT + 1 business day = Monday 10:15 IST (09:15 UTC)
assert.equal(
  addBusinessDaysMs(Date.parse("2026-03-27T10:15:00Z"), 1),
  Date.parse("2026-03-30T09:15:00Z"),
);
// Across Autumn DST (Sun 2026-10-25 01:00 UTC -> 0h GMT): Friday 10:15 IST (09:15 UTC) + 1 business day = Monday 10:15 GMT (10:15 UTC)
assert.equal(
  addBusinessDaysMs(Date.parse("2026-10-23T09:15:00Z"), 1),
  Date.parse("2026-10-26T10:15:00Z"),
);

// 9. classifyInboundReply
assert.equal(
  classifyInboundReply({
    fromEmail: "mailer-daemon@googlemail.com",
    subject: "Delivery Status Notification (Failure)",
    bodyText: "Address not found",
  }),
  "bounce",
);
assert.equal(
  classifyInboundReply({
    fromEmail: "sarah@acmelaw.ie",
    subject: "Re: Corporate wellness",
    bodyText: "Thanks for reaching out.\n\n> Opt out: https://app.example.com/unsub",
    isAutoReplyFlag: true,
  }),
  "ooo",
);
assert.equal(
  classifyInboundReply({
    fromEmail: "sarah@acmelaw.ie",
    subject: "Re: Corporate wellness",
    bodyText: "Please remove us from your list.",
  }),
  "opt_out",
);
assert.equal(
  classifyInboundReply({
    fromEmail: "sarah@acmelaw.ie",
    subject: "Re: Corporate wellness",
    bodyText: "Sounds interesting, can you send pricing?",
  }),
  "human_reply",
);
assert.equal(
  classifyInboundReply({
    fromEmail: "sarah@acmelaw.ie",
    subject: "Re: Corporate wellness",
    bodyText:
      "Sounds great, let us chat Thursday.\n\n-----Original Message-----\nPrefer not to hear from Studio? Unsubscribe: https://app.example.com/u",
  }),
  "human_reply",
);
assert.equal(
  classifyInboundReply({
    fromEmail: "sarah@acmelaw.ie",
    subject: "Re: Corporate wellness",
    bodyText:
      "Yes, send over details please.\n\nFrom: Optimal Health <hello@optimalhealth.ie>\nSent: Monday, December 7, 2026 9:15 AM\nTo: sarah@acmelaw.ie\n\n---\nPrefer not to hear from Optimal Health? Unsubscribe: https://app.example.com/u",
  }),
  "human_reply",
);
assert.equal(
  classifyInboundReply({
    fromEmail: "sarah@acmelaw.ie",
    subject: "Re: Corporate wellness",
    bodyText:
      "Happy to review pricing next week.\n\nOn Mon, Dec 7, 2026 at 9:15 AM, Optimal Health\n<hello@optimalhealth.ie> wrote:\nPrefer not to hear from Optimal Health? Unsubscribe: https://app.example.com/u",
  }),
  "human_reply",
);
assert.equal(
  classifyInboundReply({
    fromEmail: "sarah@acmelaw.ie",
    subject: "Re: Corporate wellness",
    bodyText:
      "> Thanks for reaching out.\n> Prefer not to hear from Studio? Unsubscribe: https://app.example.com/u",
  }),
  "human_reply",
);
assert.equal(
  classifyInboundReply({
    fromEmail: "sarah@acmelaw.ie",
    subject: "Re: Corporate wellness",
    bodyText:
      "Happy to meet Thursday.\n\n> Note: I am currently out of the office.",
  }),
  "human_reply",
);

// 10. renderOutreachEmail
const renderedWithUnsub = renderOutreachEmail({
  bodyText: "Hi <Team> & Co,\n\nWe'd love to offer a \"corporate pass\".\nLine 2.",
  businessName: "Optimal Health <Navan>",
  unsubscribeUrl: "https://app.adonisagent.ie/api/outreach/unsubscribe?token=abc&sig=1",
});
assert.ok(renderedWithUnsub.html.includes("Hi &lt;Team&gt; &amp; Co,"));
assert.ok(renderedWithUnsub.html.includes("&quot;corporate pass&quot;."));
assert.ok(renderedWithUnsub.html.includes("<br/>Line 2.</p>"));
assert.ok(renderedWithUnsub.html.includes("Optimal Health &lt;Navan&gt;"));
assert.ok(
  renderedWithUnsub.html.includes(
    '<a href="https://app.adonisagent.ie/api/outreach/unsubscribe?token=abc&amp;sig=1"',
  ),
);
assert.ok(renderedWithUnsub.text.includes("https://app.adonisagent.ie/api/outreach/unsubscribe?token=abc&sig=1"));

const renderedNoUnsub = renderOutreachEmail({
  bodyText: "Hello there.",
  businessName: "Optimal Health",
  unsubscribeUrl: null,
});
assert.equal(renderedNoUnsub.html.includes("<a "), false);
assert.equal(renderedNoUnsub.text, "Hello there.");

const renderedProtocolRelative = renderOutreachEmail({
  bodyText: "Hello there.",
  businessName: "Optimal Health",
  unsubscribeUrl: "//evil.example/unsub",
});
assert.equal(renderedProtocolRelative.html.includes("<a "), false);
assert.equal(renderedProtocolRelative.text, "Hello there.");

// 11. presets.ts sanity
assert.equal(OUTREACH_PRESETS.length, 12);
const presetIds = new Set<string>();
for (const preset of OUTREACH_PRESETS) {
  assert.ok(preset.id.length > 0);
  assert.ok(!presetIds.has(preset.id), `duplicate preset id: ${preset.id}`);
  presetIds.add(preset.id);
  assert.ok(preset.label.length > 0);
  assert.ok(preset.keywords.length >= 3);
  assert.ok(preset.starterOfferPitch.length > 20);
}
for (const legacyId of [
  "local-offices",
  "sports-gaa-clubs",
  "physios-allied-health",
  "hotels-hospitality",
  "construction-trades",
]) {
  assert.ok(presetIds.has(legacyId), `missing legacy preset id: ${legacyId}`);
}
assert.ok(OUTREACH_SUGGESTED_KEYWORDS.length >= 20);
assert.equal(
  new Set(OUTREACH_SUGGESTED_KEYWORDS.map((k) => k.toLowerCase())).size,
  OUTREACH_SUGGESTED_KEYWORDS.length,
  "suggested keywords must be unique",
);

console.log("model.test.ts: all checks passed.");
