// Run: npm test -- src/app/api/site/view-content/route.test.ts
//
// The campaign page's server ViewContent, sent when the visitor clicks Accept
// on the cookie banner. A visitor from an ad arrives without consent, so the
// render can never send it; before this, a first click from an ad never
// counted on the server. Real route, real scratch tenant, nothing reaches
// Meta (events are only queued; fetch is faked). Checks:
//   - nothing without the consent cookie (a Decline sends nothing)
//   - with it: queued once per page view (the token's event id), with the
//     browser's id, the page address and an fbc built from the ad's fbclid
//   - a token for another site, a tampered or expired one, and an unknown
//     host send nothing
//   - the page address is origin, path and fbclid only; one on another
//     host is dropped (no referer fallback)
//   - a known visitor (signed up earlier, consented) carries hashed email and
//     our lead id; the known cookie is ignored once consent is gone or after
//     30 days, and a response to a visitor without consent clears it
import assert from "node:assert/strict";
import Module from "node:module";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";

let currentHeaders = new Headers();
type Loader = (request: string, ...rest: unknown[]) => unknown;
const mod = Module as unknown as { _load: Loader };
const realLoad = mod._load;
mod._load = function (this: unknown, request: string, ...rest: unknown[]) {
  if (request === "react") return { cache: (fn: unknown) => fn };
  if (request === "next/navigation") return { redirect: () => { throw new Error("redirect stub"); } };
  if (request === "next/headers") return { headers: () => currentHeaders, cookies: () => { throw new Error("no cookies here"); } };
  return realLoad.call(this, request, ...rest);
};

const requireLocal = createRequire(import.meta.url);
const originalSecret = process.env.EMAIL_TOKEN_SECRET;
process.env.EMAIL_TOKEN_SECRET = "test-view-content-route-secret";

(async () => {
  globalThis.fetch = (async () => {
    throw new Error("nothing in this test may call out");
  }) as typeof fetch;

  const { controlSqlite } = requireLocal("../../../../lib/db/control") as typeof import("@/lib/db/control");
  const { getTenantDbById } = requireLocal("../../../../lib/db/tenant") as typeof import("@/lib/db/tenant");
  const schema = requireLocal("../../../../lib/db/schema") as typeof import("@/lib/db/schema");
  const { signViewContentToken, verifyViewContentToken, VIEW_CONTENT_TOKEN_TTL_MS } = requireLocal("../../../../lib/facebook/viewContentToken") as typeof import("@/lib/facebook/viewContentToken");
  const { knownVisitorCookie, knownVisitorLeadId } = requireLocal("../../../../lib/facebook/knownVisitor") as typeof import("@/lib/facebook/knownVisitor");
  const { sha256 } = requireLocal("../../../../lib/facebook/capiModel") as typeof import("@/lib/facebook/capiModel");
  const { POST } = requireLocal("./route") as typeof import("./route");

  const slug = "view-content-test";
  const host = "www.view-content-test.example";
  controlSqlite.prepare("DELETE FROM tenants WHERE slug = ?").run(slug);
  controlSqlite.prepare("DELETE FROM site_domains WHERE host = ?").run(host);
  const tid = (controlSqlite
    .prepare("INSERT INTO tenants (slug, name, db_file, is_active) VALUES (?, ?, ?, 1) RETURNING id")
    .get(slug, "View Content Test", `tenants/${slug}/${slug}.db`) as { id: number }).id;
  const cleanup = () => {
    for (const t of ["capi_events", "capi_context", "capi_status"]) controlSqlite.prepare(`DELETE FROM ${t} WHERE tenant_id = ?`).run(tid);
    controlSqlite.prepare("DELETE FROM site_domains WHERE host = ?").run(host);
    controlSqlite.prepare("DELETE FROM tenants WHERE id = ?").run(tid);
    try {
      fs.rmSync(path.join(process.cwd(), "data", "tenants", slug), { recursive: true, force: true });
    } catch {
      // best effort
    }
    if (originalSecret === undefined) delete process.env.EMAIL_TOKEN_SECRET;
    else process.env.EMAIL_TOKEN_SECRET = originalSecret;
  };

  try {
    const tdb = getTenantDbById(tid);
    const siteId = tdb.insert(schema.sites).values({ slug: "view-content-site", name: "View Content Test", status: "live", metaPixelId: "3234567890123456" } as typeof schema.sites.$inferInsert).returning({ id: schema.sites.id }).get().id;
    const otherSiteId = tdb.insert(schema.sites).values({ slug: "view-content-other", name: "Other" } as typeof schema.sites.$inferInsert).returning({ id: schema.sites.id }).get().id;
    controlSqlite.prepare("INSERT INTO site_domains (host, tenant_id, site_id, is_primary, verified_at) VALUES (?, ?, ?, 1, ?)").run(host, tid, siteId, Date.now());

    const params = { content_name: "Black Friday", content_ids: ["4"], content_type: "product", value: 64, currency: "EUR" };
    const token = (eventId: string, site = siteId) => signViewContentToken({ tenantId: tid, siteId: site, eventId, params })!;
    let ipN = 0;
    const post = async (body: Record<string, unknown>, cookie: string, onHost = host) => {
      currentHeaders = new Headers({ host: onHost });
      const res = await POST(
        new Request(`https://${onHost}/api/site/view-content`, {
          method: "POST",
          headers: { "content-type": "application/json", cookie, "user-agent": "Mozilla/5.0 (iPhone)", "x-forwarded-for": `10.88.0.${++ipN}`, referer: `https://${onHost}/c/black-friday` },
          body: JSON.stringify(body),
        }),
      );
      assert.equal(res.status, 204, "always 204");
      return res;
    };
    const rows = () => controlSqlite.prepare("SELECT event_key, event_name, payload FROM capi_events WHERE tenant_id = ?").all(tid) as Array<{ event_key: string; event_name: string; payload: string }>;
    const page = `https://${host}/c/black-friday?k=abc&fbclid=IwAR0adclick12345`;

    // Declined, or not answered: nothing.
    const e1 = `vc-${randomUUID()}`;
    await post({ token: token(e1), u: page }, "");
    assert.equal(rows().length, 0, "no consent cookie, nothing sent");

    // Accepted: one ViewContent with the browser's id, however often the page posts.
    await post({ token: token(e1), u: page }, "aa_ads_consent=1");
    await post({ token: token(e1), u: page }, "aa_ads_consent=1");
    assert.equal(rows().length, 1, "once per page view");
    const ev = JSON.parse(rows()[0].payload);
    assert.equal(ev.event_name, "ViewContent");
    assert.equal(ev.event_id, e1, "the browser Pixel's id, so Meta keeps one");
    assert.equal(ev.action_source, "website");
    assert.equal(ev.event_source_url, `https://${host}/c/black-friday?fbclid=IwAR0adclick12345`, "origin, path and fbclid only: no access key");
    assert.deepEqual(ev.custom_data, params, "the fields the page signed");
    assert.match(ev.user_data.fbc, /^fb\.1\.\d{13}\.IwAR0adclick12345$/, "fbc from the ad click's fbclid");
    assert.equal(ev.user_data.client_user_agent, "Mozilla/5.0 (iPhone)");

    // Refused: another site's token, a tampered one, an expired one, an unknown host, a page on another host.
    const before = rows().length;
    await post({ token: token(`vc-${randomUUID()}`, otherSiteId), u: page }, "aa_ads_consent=1");
    await post({ token: token(`vc-${randomUUID()}`).replace(/.$/, "x"), u: page }, "aa_ads_consent=1");
    const expired = signViewContentToken({ tenantId: tid, siteId, eventId: `vc-${randomUUID()}`, params }, Date.now() - VIEW_CONTENT_TOKEN_TTL_MS - 1000)!;
    assert.equal(verifyViewContentToken(expired), null);
    await post({ token: expired, u: page }, "aa_ads_consent=1");
    await post({ token: token(`vc-${randomUUID()}`), u: page }, "aa_ads_consent=1", "www.not-registered.example");
    await post({ token: "garbage", u: page }, "aa_ads_consent=1");
    assert.equal(rows().length, before, "nothing for a bad token or host");
    const e2 = `vc-${randomUUID()}`;
    await post({ token: token(e2), u: "https://elsewhere.example/c/black-friday?fbclid=IwAR0other99999" }, "aa_ads_consent=1");
    const ev2 = JSON.parse(rows().find((r) => r.event_key.endsWith(e2))!.payload);
    assert.equal(ev2.event_source_url, undefined, "a page address on another host is dropped, referer and all");
    assert.equal(ev2.user_data.fbc, undefined, "and its fbclid with it");

    // A known visitor: signed up earlier with consent.
    const leadId = tdb.insert(schema.leads).values({ source: "landing", sourceLeadId: "landing:1:ada@example.com", firstName: "Ada", email: "ada@example.com" }).returning({ id: schema.leads.id }).get().id;
    const known = knownVisitorCookie(tid, leadId, true)!.split(";")[0];
    assert.equal(knownVisitorLeadId(known, tid), null, "ignored without consent");
    assert.equal(knownVisitorLeadId(`aa_ads_consent=1; ${known}`, tid + 1), null, "only for its own business");
    assert.equal(knownVisitorLeadId(`aa_ads_consent=1; ${known}`, tid), leadId);
    const e3 = `vc-${randomUUID()}`;
    await post({ token: token(e3), u: page }, `aa_ads_consent=1; ${known}`);
    const ev3 = JSON.parse(rows().find((r) => r.event_key.endsWith(e3))!.payload);
    assert.deepEqual(ev3.user_data.em, [sha256("ada@example.com")], "hashed email");
    assert.deepEqual(ev3.user_data.external_id, [sha256(`${tid}-lead-${leadId}`)], "our lead id, hashed");
    assert.ok(!JSON.stringify(ev3).includes("ada@example.com"), "never the raw email");

    // The claim expires with the cookie (30 days).
    const old = knownVisitorCookie(tid, leadId, true, Date.now() - 31 * 24 * 60 * 60 * 1000)!.split(";")[0];
    assert.equal(knownVisitorLeadId(`aa_ads_consent=1; ${old}`, tid), null, "an expired claim is ignored");
    assert.match(knownVisitorCookie(tid, leadId, true)!, /Max-Age=2592000; HttpOnly; SameSite=Lax; Secure$/);

    // Declined or withdrawn: our response clears the cookie (the browser cannot, it is HttpOnly).
    const withdrawn = await post({ token: token(`vc-${randomUUID()}`), u: page }, known);
    assert.match(String(withdrawn.headers.get("set-cookie")), /^aa_known=; Path=\/; Max-Age=0; HttpOnly/);
    const stillConsented = await post({ token: token(`vc-${randomUUID()}`), u: page }, `aa_ads_consent=1; ${known}`);
    assert.equal(stillConsented.headers.get("set-cookie"), null, "kept while consent stands");

    console.log("view-content: consent only, once per page view, browser id, fbc from fbclid, bad tokens and hosts refused, known visitors matched; all checks passed.");
  } finally {
    cleanup();
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
