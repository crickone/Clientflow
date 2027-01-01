// Run: npm test -- src/lib/cms/bundledSites.test.ts
//
// A site bundle that ships in the build but is not in BUNDLED_SITES is never
// applied: the deploy succeeds and the site silently stays on whatever the
// last import left behind. Healthwise's first end-to-end run hit exactly
// that. This reads the source and the shipped bundles and refuses the pair
// to drift. Same idea for the public route list in middleware.ts: a public
// form whose route is not listed 307s every visitor to /login, while the
// route's own tests (which call the handler directly) stay green.
// To stop syncing a shipped site later, delete its bundle files from public/sites/<slug>/ rather than removing the slug here; the module's opt-in policy protects Studio-authored sites, and this test only insists that what ships is applied.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

let passed = 0;
function check(name: string, cond: boolean) {
  assert.ok(cond, name);
  passed++;
  console.log("  ✓", name);
}

const root = process.cwd(); // app/
const sync = fs.readFileSync(path.join(root, "src/lib/cms/syncBundledSite.ts"), "utf8");
const stripComments = (s: string) => s.replace(/\/\/.*$/gm, "");
const listSrc = stripComments(/const BUNDLED_SITES[^=]*=\s*\[([\s\S]*?)\];/.exec(sync)?.[1] ?? "");
const bundled = [...listSrc.matchAll(/"([a-z0-9-]+)"/g)].map((m) => m[1]);
check("BUNDLED_SITES parsed from source", bundled.length > 0);

const sitesDir = path.join(root, "public/sites");
const shipped = fs
  .readdirSync(sitesDir)
  .filter((slug) => fs.existsSync(path.join(sitesDir, slug, "_pages.json")) || fs.existsSync(path.join(sitesDir, slug, "_posts.json")));
check("at least one bundle ships", shipped.length > 0);
for (const slug of shipped) {
  check(`shipped bundle "${slug}" is in BUNDLED_SITES`, bundled.includes(slug));
}

const middleware = fs.readFileSync(path.join(root, "src/middleware.ts"), "utf8");
const prefixesSrc = stripComments(/const PUBLIC_API_PREFIXES\s*=\s*\[([\s\S]*?)\];/.exec(middleware)?.[1] ?? "");
const prefixes = [...prefixesSrc.matchAll(/"([^"]+)"/g)].map((m) => m[1]);
check("PUBLIC_API_PREFIXES parsed from source", prefixes.length > 0);
for (const p of ["/api/site/enquiry", "/api/campaigns/signup", "/api/leads/inbound"]) {
  check(`public form route ${p} is reachable without a session`, prefixes.includes(p));
}

// A bundle carries its pages' HTML, but NOT the images that HTML points at:
// those are files under public/sites/<slug>/assets/, copied there by the
// importer. Add a photograph to a site's source folder, rebuild the bundle
// and deploy, and the page ships referencing a file that was never copied —
// the deploy is green, every check passes, and the visitor sees a broken
// image. Studio 60 shipped exactly that. So: every asset any shipped bundle
// references must exist on disk.
for (const slug of shipped) {
  const bundleFile = path.join(sitesDir, slug, "_pages.json");
  if (!fs.existsSync(bundleFile)) continue;
  const bundle = JSON.parse(fs.readFileSync(bundleFile, "utf8")) as { pages?: Array<{ path: string; body: string }> };
  const missing = new Set<string>();
  for (const page of bundle.pages ?? []) {
    // src="/sites/<slug>/assets/x.jpg", and the same inside url(...) in styles.
    for (const m of page.body.matchAll(/\/sites\/[a-z0-9-]+\/[^"')\s]+\.(?:jpg|jpeg|png|webp|svg|avif)/gi)) {
      const rel = m[0].replace(/^\/sites\//, "");
      if (!fs.existsSync(path.join(sitesDir, rel))) missing.add(m[0]);
    }
  }
  check(`bundle "${slug}" references no missing asset${missing.size ? ` (${[...missing].join(", ")})` : ""}`, missing.size === 0);
}

// The cookie notice renders on the client's own page and may take the site's
// colours, but only through names reserved for it. Reading a generic token
// like --surface or --ink is the bug that made the panel near-black text on a
// near-black ground everywhere: every bespoke site defines --ink and none
// defines --surface, so one half resolved to the site and the other to the
// fallback. Namespaced names cannot split like that.
// Comments go first: the note above the colours names the old tokens, and a
// scan that counted those would fail on the explanation of the fix.
const tracking = stripComments(fs.readFileSync(path.join(root, "src/components/cms/SiteTracking.tsx"), "utf8"));
const genericVars = [...tracking.matchAll(/var\(\s*(--[a-z0-9-]+)/gi)].map((m) => m[1]).filter((v) => !v.startsWith("--cms-consent-"));
check(
  `cookie notice reads only --cms-consent-* custom properties${genericVars.length ? ` (found ${[...new Set(genericVars)].join(", ")})` : ""}`,
  genericVars.length === 0,
);
const consentVars = new Set([...tracking.matchAll(/var\(\s*(--cms-consent-[a-z-]+)\s*,\s*([^)]+)\)/g)].map((m) => m[1]));
check("cookie notice names its own colours", consentVars.size >= 2);
for (const m of tracking.matchAll(/var\(\s*--cms-consent-[a-z-]+\s*,\s*([^)]+)\)/g)) {
  check(`cookie notice colour "${m[1].trim()}" has a fallback`, m[1].trim().length > 0);
}

// Every public page of a client's site must carry the tracking component:
// it is what fires their pixel and analytics, and what asks for consent
// first. The site's HOME page shipped without it — the busiest page on every
// site, the one advertising lands on, silently untracked and with no cookie
// notice — because nothing tied the routes together. Redirect-only routes
// have nothing to track, and the campaign landing page is deliberately
// outside the site's chrome and excluded by name.
const siteRoutes = (function walk(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) return walk(full);
    return e.name === "page.tsx" ? [full] : [];
  });
})(path.join(root, "src/app/(public)/site"));
check("public site routes found", siteRoutes.length > 0);
for (const file of siteRoutes) {
  const src = fs.readFileSync(file, "utf8");
  const rel = path.relative(path.join(root, "src/app/(public)"), file);
  // A route that only redirects renders nothing to track.
  if (/permanentRedirect|\bredirect\(/.test(src) && !/pc\.template|<T /.test(src)) continue;
  // The campaign landing page renders its own surface, outside site chrome.
  if (rel.includes("[campaignSlug]")) continue;
  // Block comments too: the exempt pages explain themselves in comments that name the tags.
  const code = stripComments(src.replace(/\/\*[\s\S]*?\*\//g, ""));
  // EXEMPTION 1: the voucher gift page. Its URL is the voucher's secret and it shows the
  // spendable code; <SiteTracking> (Meta Pixel / Google tag) and <SiteBeacon> both report
  // the full URL, so this page must render neither.
  if (rel.split(path.sep).join("/") === "site/[siteSlug]/v/[token]/page.tsx") {
    check(`${rel} renders neither <SiteTracking> nor <SiteBeacon> (voucher secret in the URL)`, !/<SiteTracking\b|<SiteBeacon\b/.test(code));
    check(`${rel} sends no referrer`, /referrer:\s*"no-referrer"/.test(code));
    continue;
  }
  // EXEMPTION 2: the voucher store's thank-you view (?paid / session_id) shows the code and
  // gift link. Tracking is required on the store form view, and must be switched off on the
  // thank-you view: it renders only under `!thankYou`.
  if (rel.split(path.sep).join("/") === "site/[siteSlug]/vouchers/page.tsx") {
    check(`${rel} renders <SiteTracking> on the store form view`, /<SiteTracking\b/.test(code));
    check(`${rel} renders <SiteBeacon> on the store form view`, /<SiteBeacon\b/.test(code));
    check(
      `${rel} keeps tracking and beacon off the thank-you view`,
      /\{!thankYou && \(\s*<>\s*<SiteTracking\b[^>]*\/>\s*<SiteBeacon \/>\s*<\/>\s*\)\}/.test(code),
    );
    check(`${rel} sends no referrer on the thank-you view`, /referrer:\s*"no-referrer"/.test(code));
    continue;
  }
  check(`${rel} renders <SiteTracking>`, /<SiteTracking\b/.test(code));
}

console.log(`bundledSites.test.ts: ${passed} checks passed`);
