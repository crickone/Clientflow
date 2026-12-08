// Run: npm test -- src/middleware.test.ts
//
// A mapped client domain rewrites "/privacy" to "/site/<slug>/privacy". The root
// layout picks the bare public render from the x-pathname request header, so the
// header must carry the REWRITTEN path; with the original one, every signed-out
// visitor on a mapped domain was redirected to /login (2026-09-23 to 2026-10-03).
import assert from "node:assert/strict";
import { NextRequest } from "next/server";

process.env.CMS_SITE_HOSTS = "www.example-client.ie=example";
process.env.SITES_PROXY_SECRET = "a-test-secret-of-some-length";
process.env.APP_URL = "https://app.adonisagent.ie";
process.env.SITE_PREVIEW_HOST = "www.adonisagent.ie";

async function main() {
  const { middleware } = await import("./middleware");

  for (const [path, expected] of [
    ["/", "/site/example"],
    ["/privacy", "/site/example/privacy"],
  ] as const) {
    const res = middleware(new NextRequest(`https://www.example-client.ie${path}`, { headers: { host: "www.example-client.ie" } }));
    assert.ok(res, `${path}: middleware returned a response`);
    assert.equal(res.headers.get("location"), null, `${path}: no redirect`);
    assert.ok(res.headers.get("x-middleware-rewrite")?.endsWith(expected), `${path}: rewritten to ${expected}`);
    assert.equal(res.headers.get("x-middleware-request-x-pathname"), expected, `${path}: x-pathname is the rewritten path`);
  }
  // Site previews never render on the app host (the staff cookie lives there):
  // `/site/<slug>` is sent to the preview origin, query intact, except the
  // Studio canvas and a draft preview, which need the operator's own session.
  {
    const res = middleware(new NextRequest("https://app.adonisagent.ie/site/optimal-health/about?site=optimal-health", { headers: { host: "app.adonisagent.ie" } }));
    assert.equal(res?.headers.get("location"), "https://www.adonisagent.ie/site/optimal-health/about?site=optimal-health", "app host: /site/<slug> goes to the preview origin");
    for (const q of ["?cmsedit=1", "?preview=1"]) {
      const r = middleware(new NextRequest(`https://app.adonisagent.ie/site/optimal-health${q}`, { headers: { host: "app.adonisagent.ie" } }));
      assert.equal(r?.headers.get("location") ?? null, null, `app host: ${q} stays (session-gated on the server)`);
    }
    const onPreview = middleware(new NextRequest("https://www.adonisagent.ie/site/optimal-health/about", { headers: { host: "www.adonisagent.ie" } }));
    assert.equal(onPreview?.headers.get("location") ?? null, null, "preview host: served, no redirect loop");
    assert.equal(onPreview?.headers.get("x-middleware-rewrite") ?? null, null, "preview host: a /site path is not rewritten into the mapped site");
  }

  // Meta fetches post images without a session. Redirecting it to /login
  // handed Meta an HTML page: "The image format is not supported" (2026-10-03).
  for (const path of ["/api/social/render/sometoken", "/api/integrations/meta/webhook", "/api/integrations/meta/data-deletion"]) {
    const res = middleware(new NextRequest(`https://app.adonisagent.ie${path}`, { headers: { host: "app.adonisagent.ie" } }));
    assert.equal(res?.headers.get("location") ?? null, null, `${path}: reachable without a session`);
  }
  // Instagram takes a sent file only by URL, fetched by Meta with no session.
  // The signed link is public; the upload route beside it is not.
  {
    const pub = middleware(new NextRequest("https://app.adonisagent.ie/api/messages/attachments/public/sometoken", { headers: { host: "app.adonisagent.ie" } }));
    assert.equal(pub?.status === 401 || pub?.headers.get("location") ? "blocked" : "open", "open", "instagram file link: reachable without a session");
    const up = middleware(new NextRequest("https://app.adonisagent.ie/api/messages/attachments", { method: "POST", headers: { host: "app.adonisagent.ie" } }));
    assert.ok(up?.status === 401 || !!up?.headers.get("location"), "upload route: still needs a session");
  }
  // A client domain through the Cloudflare Worker: trusted only with the
  // secret, rewritten under the placeholder slug, the domain handed on to the
  // page and the secret never passed further.
  const railway = "https://clientflow-production-ee94.up.railway.app";
  {
    const res = middleware(
      new NextRequest(`${railway}/pricing`, {
        headers: { host: "clientflow-production-ee94.up.railway.app", "x-adonis-site-host": "www.optimalhealthatinspire.ie", "x-adonis-proxy-key": "a-test-secret-of-some-length" },
      }),
    );
    assert.ok(res.headers.get("x-middleware-rewrite")?.endsWith("/site/_host/pricing"), "proxied: rewritten under the placeholder slug");
    assert.equal(res.headers.get("x-middleware-request-x-adonis-site-host"), "www.optimalhealthatinspire.ie", "proxied: the domain reaches the page");
    assert.equal(res.headers.get("x-middleware-request-x-adonis-proxy-key"), null, "proxied: the secret goes no further");
  }
  {
    // Library images inside a page load on the client's domain too (the
    // InBody photo on Inspire 404'd the day it went live).
    const res = middleware(
      new NextRequest(`${railway}/library-media/2`, {
        headers: { host: "clientflow-production-ee94.up.railway.app", "x-adonis-site-host": "www.inspirehealthandfitness.ie", "x-adonis-proxy-key": "a-test-secret-of-some-length" },
      }),
    );
    assert.equal(res.headers.get("x-middleware-rewrite"), null, "library media: not rewritten into the site");
    assert.equal(res.headers.get("location"), null, "library media: no login redirect");
  }
  {
    // A forged header without the secret is stripped and changes nothing.
    const res = middleware(
      new NextRequest(`${railway}/site/x`, {
        headers: { host: "clientflow-production-ee94.up.railway.app", "x-adonis-site-host": "www.victim.ie", "x-adonis-proxy-key": "wrong" },
      }),
    );
    assert.equal(res.headers.get("x-middleware-rewrite"), null, "forged: not rewritten");
    assert.notEqual(res.headers.get("x-middleware-request-x-adonis-site-host"), "www.victim.ie", "forged: the domain does not reach the page");
  }
  {
    // The voucher store and the gift page live on the client's own domain,
    // and the Pay button posts to the platform's checkout route from there.
    for (const [path, expected] of [
      ["/vouchers", "/site/example/vouchers"],
      ["/v/AbCdEfGhIjKlMnOpQrStUvWx", "/site/example/v/AbCdEfGhIjKlMnOpQrStUvWx"],
    ] as const) {
      const res = middleware(new NextRequest(`https://www.example-client.ie${path}`, { headers: { host: "www.example-client.ie" } }));
      assert.ok(res.headers.get("x-middleware-rewrite")?.endsWith(expected), `${path}: rewritten to ${expected}`);
      assert.equal(res.headers.get("location"), null, `${path}: no login redirect`);
    }
    const proxied = middleware(
      new NextRequest(`${railway}/vouchers?paid=4&session_id=cs_test_1`, {
        headers: { host: "clientflow-production-ee94.up.railway.app", "x-adonis-site-host": "www.optimalhealthatinspire.ie", "x-adonis-proxy-key": "a-test-secret-of-some-length" },
      }),
    );
    assert.ok(proxied.headers.get("x-middleware-rewrite")?.includes("/site/_host/vouchers"), "proxied: the store is served from the site");
    for (const host of ["www.example-client.ie", "app.adonisagent.ie"]) {
      const res = middleware(new NextRequest(`https://${host}/api/voucher-store/checkout`, { method: "POST", headers: { host } }));
      assert.equal(res.headers.get("location"), null, `${host}: the checkout route is reachable without a session`);
      assert.equal(res.headers.get("x-middleware-rewrite"), null, `${host}: the checkout route is not rewritten into the site`);
    }
    const staff = middleware(new NextRequest("https://app.adonisagent.ie/vouchers/store", { headers: { host: "app.adonisagent.ie" } }));
    assert.equal(staff.headers.get("location"), "https://app.adonisagent.ie/login", "on the app host /vouchers is still the signed-in staff page");
    for (const host of ["www.example-client.ie", "app.adonisagent.ie"]) {
      const res = middleware(new NextRequest(`https://${host}/api/vouchers/SOME-CODE`, { headers: { host } }));
      assert.equal(res.headers.get("location"), `https://${host}/login`, `${host}: the staff voucher API is not public (no session goes to login)`);
      assert.equal(res.headers.get("x-middleware-rewrite"), null, `${host}: the staff voucher API is not rewritten into the site`);
    }
  }
  {
    // Corporate outreach unsubscribe links are hit by external recipients (GET
    // click or RFC 8058 one-click POST) with no session cookie; the handler
    // verifies a signed HMAC token. Staff outreach API routes remain gated.
    for (const method of ["GET", "POST"] as const) {
      const pub = middleware(
        new NextRequest("https://app.adonisagent.ie/api/outreach/unsubscribe?token=sometoken", {
          method,
          headers: { host: "app.adonisagent.ie" },
        }),
      );
      assert.equal(pub?.headers.get("location") ?? null, null, `${method} /api/outreach/unsubscribe: reachable without a session`);
      assert.notEqual(pub?.status, 401, `${method} /api/outreach/unsubscribe: not rejected with 401`);
    }
    const staff = middleware(
      new NextRequest("https://app.adonisagent.ie/api/outreach/campaigns", {
        headers: { host: "app.adonisagent.ie" },
      }),
    );
    assert.equal(staff.headers.get("location"), "https://app.adonisagent.ie/login", "/api/outreach/campaigns: still needs a session");
  }
  {
    // Membership card-setup links (/m/<token>) are public and self-authorizing
    // on the app host, mapped domains, and Worker-proxied client domains.
    for (const host of ["app.adonisagent.ie", "www.example-client.ie"]) {
      const res = middleware(
        new NextRequest(`https://${host}/m/sometoken`, { headers: { host } }),
      );
      assert.equal(res.headers.get("location"), null, `${host} /m/sometoken: reachable without a session`);
      assert.equal(res.headers.get("x-middleware-rewrite"), null, `${host} /m/sometoken: not rewritten into site`);
    }
    const proxied = middleware(
      new NextRequest(`${railway}/m/sometoken`, {
        headers: {
          host: "clientflow-production-ee94.up.railway.app",
          "x-adonis-site-host": "www.inspirehealthandfitness.ie",
          "x-adonis-proxy-key": "a-test-secret-of-some-length",
        },
      }),
    );
    assert.equal(proxied.headers.get("location"), null, "proxied /m/sometoken: reachable without a session");
    assert.equal(proxied.headers.get("x-middleware-rewrite"), null, "proxied /m/sometoken: not rewritten into site");
    assert.equal(proxied.headers.get("x-middleware-request-x-adonis-site-host"), "www.inspirehealthandfitness.ie", "proxied /m/sometoken: verified domain passed through");
  }
  console.log("middleware: mapped-domain rewrite and public-route checks passed.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
