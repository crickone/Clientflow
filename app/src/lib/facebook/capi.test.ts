// Run: npm test -- src/lib/facebook/capi.test.ts
//
// Meta Conversions API (server-side events). Before this, conversions reached
// Meta only through the browser Pixel, which ad blockers and phone privacy
// settings stop; leads were never sent at all. Checks:
//   - personal data is normalised and hashed the way Meta asks; raw email
//     never leaves us
//   - NOTHING is queued for a visitor who did not accept advertising cookies
//   - each event goes once (event_key), in one batch per Pixel
//   - Purchase carries the browser's event id, so Meta counts it once
//   - lead-ads leads that book/buy send Meta's lead id only, once per stage
//   - a refusal is kept, retried and shown in Settings
import assert from "node:assert/strict";
import Module from "node:module";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";

type Loader = (request: string, ...rest: unknown[]) => unknown;
const mod = Module as unknown as { _load: Loader };
const realLoad = mod._load;
mod._load = function (this: unknown, request: string, ...rest: unknown[]) {
  if (request === "react") return { cache: (fn: unknown) => fn };
  if (request === "next/navigation") return { redirect: () => { throw new Error("redirect stub"); } };
  return realLoad.call(this, request, ...rest);
};

const requireLocal = createRequire(import.meta.url);

(async () => {
  const m = requireLocal("./capiModel") as typeof import("./capiModel");

  // ── normalising and hashing ──
  assert.equal(m.normPhone("083 000 0000"), "353830000000", "an Irish number gets +353");
  assert.equal(m.normPhone("+44 7700 900123"), "447700900123");
  assert.equal(m.normPhone("0044 7700 900123"), "447700900123");
  assert.equal(m.normPhone("123"), null);
  assert.equal(m.normEmail("  Jo@Example.IE "), "jo@example.ie");
  assert.equal(m.normEmail("not an email"), null);
  assert.equal(m.normName(" Siobhán "), "siobhán");
  const ud = m.userData({ email: "Jo@Example.ie", phone: "083 000 0000", firstName: "Jo" }, { ip: "1.2.3.4", userAgent: "UA", fbp: "fb.1.1700000000000.123", fbc: null });
  assert.deepEqual(ud.em, [m.sha256("jo@example.ie")]);
  assert.deepEqual(ud.ph, [m.sha256("353830000000")]);
  assert.equal(ud.client_ip_address, "1.2.3.4", "browser fields are sent as they are");
  assert.equal(ud.fbc, undefined, "empty fields are left out");
  assert.ok(!JSON.stringify(ud).includes("jo@example"), "the raw email never appears");
  assert.equal(m.crmEvent({ stageName: "Booked", leadgenId: "not-a-number" }), null, "only Meta's numeric lead ids");
  assert.equal(m.isMetaCookie("fb.1.1700000000000.AbC-123"), true);
  assert.equal(m.isMetaCookie("<script>"), false);
  assert.equal(m.cookieValue("a=1; aa_ads_consent=1; _fbp=fb.1.1700000000000.9", "aa_ads_consent"), "1");
  assert.equal(m.capiRetryDelayMs(1), 60_000);
  assert.equal(m.capiRetryDelayMs(9), 60 * 60_000);

  // ── conversion-lead stage names, external ids, fbc, Meta's counts ──
  assert.equal(m.crmStageEventName({ role: "booked", name: "Consultation booked" }), "Booked", "a booked column is Booked, whatever it is called");
  assert.equal(m.crmStageEventName({ role: "won", name: "Sale" }), "Converted");
  assert.equal(m.crmStageEventName({ role: "entry", name: "New lead" }), "New lead", "other columns send their own name");
  assert.equal(m.crmStageEventName({ role: null, name: "  Thinking about it?! " }), "Thinking about it");
  assert.equal(m.crmStageEventName({ role: null, name: "!!!" }), null);
  assert.equal(m.crmStageEventName({ role: null, name: "x".repeat(80) })?.length, 50);
  assert.equal(m.externalIdFor(7, "lead", 12), "7-lead-12");
  assert.equal(m.externalIdFor(7, "client", 12), "7-client-12");
  assert.equal(m.fbcFromUrl("https://www.example.ie/c/offer?fbclid=IwAR0abcDEF123_-x&k=1", 1700000000000), "fb.1.1700000000000.IwAR0abcDEF123_-x");
  assert.equal(m.fbcFromUrl("https://www.example.ie/c/offer?fbclid=%3Cscript%3E"), null, "only a well-formed click id");
  assert.equal(m.fbcFromUrl("https://www.example.ie/c/offer"), null);
  assert.equal(m.isMetaCookie(m.fbcFromUrl("https://x.ie/?fbclid=IwAR0abcDEF123", 1700000000000)), true, "the same shape as Meta's own _fbc");
  assert.deepEqual(m.statsCountsByEvent({ data: [{ data: [{ value: "Lead", count: 2 }] }, { data: [{ value: "Lead", count: 1 }, { value: "PageView", count: 5 }] }] }), { Lead: 3, PageView: 5 });
  assert.deepEqual(m.statsCountsByEvent({ error: {} }), {});
  assert.deepEqual(m.missingAtMeta({ Purchase: 3, ViewContent: 4, InitiateCheckout: 2 }, { ViewContent: 10 }), ["InitiateCheckout", "Purchase"]);
  assert.deepEqual(m.carryMissing(["Lead"], {}, {}), { missing: ["Lead"], added: [], removed: [] }, "not sent: the verdict stands");
  assert.deepEqual(m.carryMissing(["Lead"], { Lead: 2, Purchase: 1 }, { Lead: 1 }), { missing: ["Purchase"], added: ["Purchase"], removed: ["Lead"] }, "sent and counted leaves; sent and not counted joins");
  assert.equal(m.missingEventsMessage(["InitiateCheckout", "Purchase"]), "Meta is not counting InitiateCheckout and Purchase events from your site. It may be restricting health-related events.");

  // ── the queue and sender, against a faked Meta ──
  const { controlSqlite } = requireLocal("../db/control") as typeof import("../db/control");
  const { getTenantDbById } = requireLocal("../db/tenant") as typeof import("../db/tenant");
  const schema = requireLocal("../db/schema") as typeof import("../db/schema");
  const { eq } = requireLocal("drizzle-orm") as typeof import("drizzle-orm");
  const capi = requireLocal("./capi") as typeof import("./capi");
  const { installFakeGraph, metaError } = requireLocal("./fakeGraph") as typeof import("./fakeGraph");

  const slug = "capi-test";
  controlSqlite.prepare("DELETE FROM tenants WHERE slug = ?").run(slug);
  const tid = (controlSqlite
    .prepare("INSERT INTO tenants (slug, name, db_file, is_active) VALUES (?, ?, ?, 1) RETURNING id")
    .get(slug, "CAPI Test", `tenants/${slug}/${slug}.db`) as { id: number }).id;
  const cleanup = () => {
    for (const t of ["capi_events", "capi_context", "capi_status"]) controlSqlite.prepare(`DELETE FROM ${t} WHERE tenant_id = ?`).run(tid);
    controlSqlite.prepare("DELETE FROM tenants WHERE id = ?").run(tid);
    try {
      fs.rmSync(path.join(process.cwd(), "data", "tenants", slug), { recursive: true, force: true });
    } catch {
      // best effort
    }
  };

  type Call = import("./fakeGraph").FakeGraphCall;
  const sent: Array<Call & { body: { data: Array<Record<string, unknown>>; test_event_code?: string } }> = [];
  let refuse = false;
  const meta = installFakeGraph((call) => {
    if (refuse) return metaError(190, "Invalid OAuth access token.");
    if (call.path.endsWith("/stats")) {
      statsAsked.push(call);
      assert.equal(call.timeoutMs, 15_000, "the stats read has a 15 s limit");
      if (statsCounts === "error") return metaError(2, "Service temporarily unavailable", { status: 503 });
      // Meta's Pixel stats: hourly buckets of { value: event name, count }.
      const rowsOf = Object.entries(statsCounts).map(([value, count]) => ({ value, count }));
      return { data: [{ start_time: "x", data: rowsOf }, { start_time: "y", data: [{ value: "PageView", count: 1 }] }] };
    }
    assert.equal(call.timeoutMs, 15_000, "the events send has a 15 s limit");
    assert.equal(call.method, "POST", "only the events call writes; everything else is a read");
    const body = call.json as (typeof sent)[number]["body"];
    sent.push({ ...call, body });
    return { events_received: body.data.length, messages: [], fbtrace_id: "TRACE123" };
  });
  const statsAsked: Call[] = [];
  // What Meta's stats say: Lead counted, Purchase missing.
  let statsCounts: Record<string, number> | "error" = { PageView: 9, Lead: 1 };

  const rows = (where = "1=1") => controlSqlite.prepare(`SELECT * FROM capi_events WHERE tenant_id = ? AND ${where}`).all(tid) as Array<Record<string, unknown>>;
  const ctx = (consent: boolean): import("./capiModel").AdContext => ({ consent, fbp: "fb.1.1700000000000.42", fbc: null, ip: "1.2.3.4", userAgent: "Mozilla", url: "https://www.example.ie/contact" });

  try {
    const [site] = getTenantDbById(tid)
      .insert(schema.sites)
      .values({ slug: "capi-test-site", name: "CAPI Test", status: "live", metaPixelId: "1234567890123456", metaCapiToken: capi.sealCapiToken("EAAcapitoken0000000000000000000000000000000"), metaCapiTestCode: "TEST123" } as typeof schema.sites.$inferInsert)
      .returning()
      .all();

    // fbc from an ad click's fbclid when the _fbc cookie is not there yet: consented visitors only.
    const hdrs = (cookie: string) => new Headers({ cookie, referer: "https://www.example.ie/c/offer?fbclid=IwAR0clickid12345", "user-agent": "Mozilla" });
    const withConsent = capi.adContextFromHeaders(hdrs("aa_ads_consent=1"), "1.2.3.4");
    assert.match(String(withConsent.fbc), /^fb\.1\.\d{13}\.IwAR0clickid12345$/);
    assert.equal(withConsent.url, "https://www.example.ie/c/offer?fbclid=IwAR0clickid12345");
    const noisy = new Headers({ cookie: "aa_ads_consent=1", referer: "https://www.example.ie/c/offer?k=SECRET&utm_source=fb&email=jo%40example.ie&fbclid=IwAR0clickid12345" });
    assert.equal(capi.adContextFromHeaders(noisy, null).url, "https://www.example.ie/c/offer?fbclid=IwAR0clickid12345", "origin, path and fbclid only: no access key, UTMs or email");
    assert.equal(capi.adContextFromHeaders(noisy, null, null).url, null, "null page address: no referer either");
    assert.equal(capi.adContextFromHeaders(hdrs(""), "1.2.3.4").fbc, null, "no consent, no click id");
    assert.equal(capi.adContextFromHeaders(hdrs("aa_ads_consent=1; _fbc=fb.1.1700000000000.Own"), "1.2.3.4").fbc, "fb.1.1700000000000.Own", "Meta's own cookie wins");

    // No consent: nothing queued, ever.
    capi.queueWebsiteLead({ tenantId: tid, siteId: site.id, leadId: 1, person: { email: "jo@example.ie" }, ctx: ctx(false), contentName: "Website enquiry" });
    assert.equal(rows().length, 0, "a visitor who did not accept cookies is never sent");

    // Consent: queued once, however often it is asked.
    for (let i = 0; i < 2; i++) {
      capi.queueWebsiteLead({ tenantId: tid, siteId: site.id, leadId: 2, person: { email: "Jo@Example.ie", phone: "083 000 0000", firstName: "Jo" }, ctx: ctx(true), contentName: "Website enquiry" });
    }
    assert.equal(rows().length, 1, "one event per lead");
    assert.ok(!String(rows()[0].payload).includes("jo@example"), "stored already hashed");

    // The same person enquiring again: a Lead event of its own (Meta would drop a repeat of the
    // first id), once per day however often they submit.
    assert.equal(capi.websiteLeadEventId(tid, 2), `lead-${tid}-2`, "a new lead's event id");
    const reAt = Date.parse("2030-03-04T10:00:00Z");
    assert.equal(capi.websiteLeadEventId(tid, 2, reAt), `lead-${tid}-2-20300304`, "a re-enquiry's event id names its day");
    for (let i = 0; i < 2; i++) {
      capi.queueWebsiteLead({ tenantId: tid, siteId: site.id, leadId: 2, person: { email: "jo@example.ie" }, ctx: ctx(true), contentName: "Website enquiry", reenquiryAt: reAt + i * 60_000 });
    }
    assert.equal(rows("event_name = 'Lead'").length, 2, "the re-enquiry is queued once, beside the first event");
    controlSqlite.prepare("DELETE FROM capi_events WHERE tenant_id = ? AND event_key = ?").run(tid, `lead-${tid}-2-20300304`);

    // Purchase: context remembered at checkout, sent with the browser's event id.
    capi.rememberCheckoutContext(tid, 7, ctx(true));
    capi.queuePurchase({ tenantId: tid, orderId: 7, valueCents: 6400, currency: "eur", person: { email: "buyer@example.ie" }, contentName: "Black Friday massage" });
    capi.queuePurchase({ tenantId: tid, orderId: 8, valueCents: 6400, currency: "eur", person: { email: "x@example.ie" }, contentName: "No consent at checkout" });
    assert.equal(rows("event_name = 'Purchase'").length, 1, "a purchase without consent at checkout is not sent");

    // Conversion leads: a lead-ads lead that books, under the fixed name
    // whatever the column is called; a column with no role under its own name.
    const fbLead = { id: 41, source: "facebook", sourceLeadId: "1122334455667788" };
    capi.queueCrmStage(tid, fbLead, { role: "booked", name: "Consultation booked" });
    capi.queueCrmStage(tid, fbLead, { role: "booked", name: "Consultation booked" });
    capi.queueCrmStage(tid, fbLead, { role: null, name: "Long-term nurture!" });
    capi.queueCrmStage(tid, { source: "website", sourceLeadId: "website:jo@example.ie" }, { role: "won", name: "Sale" });
    capi.queueCrmStage(tid, { source: "facebook", sourceLeadId: "ghl-abc" }, { role: "won", name: "Sale" });
    // Reached more than 7 days ago (an import's backdated move): Meta refuses those, so not queued.
    capi.queueCrmStage(tid, fbLead, { role: null, name: "Holding" }, Date.now() - 8 * 24 * 60 * 60 * 1000);
    assert.equal(rows("event_name = 'Booked'").length, 1, "once per lead and stage; only lead-ads leads");
    assert.equal(rows("event_name = 'Long-term nurture'").length, 1, "a column with no role sends its own name, cleaned");
    assert.equal(rows("event_name = 'Holding'").length, 0, "a stage older than 7 days is not sent");
    assert.equal(rows().length, 4);

    // Send: one batch to the Pixel, with the site's own token and test code.
    assert.equal(await capi.processDueCapiEvents(), 4);
    assert.equal(sent.length, 1, "one request per Pixel");
    assert.equal(sent[0].path, "1234567890123456/events");
    assert.match(sent[0].token ?? "", /^EAAcapitoken/);
    assert.equal(sent[0].body.test_event_code, "TEST123");
    const byName = Object.fromEntries(sent[0].body.data.map((e) => [e.event_name, e]));
    assert.equal(byName.Purchase.event_id, "offer-order-7", "the browser Purchase uses this id, so Meta keeps one");
    assert.deepEqual((byName.Purchase.custom_data as { value: number }).value, 64);
    assert.equal((byName.Booked.user_data as { lead_id: number }).lead_id, 1122334455667788);
    assert.equal(byName.Booked.action_source, "system_generated");
    assert.deepEqual(byName.Booked.custom_data, { event_source: "crm", lead_event_source: "AdonisAgent" }, "Meta's conversion-leads fields");
    assert.deepEqual((byName.Booked.user_data as { external_id: string[] }).external_id, [m.sha256(`${tid}-lead-41`)], "our lead id, hashed");
    assert.equal(byName.Booked.event_id, "crm-1122334455667788-booked");
    assert.equal(byName.Lead.action_source, "website");
    assert.deepEqual((byName.Lead.user_data as { external_id: string[] }).external_id, [m.sha256(`${tid}-lead-2`)], "the Lead names our lead, per business");
    assert.equal(rows("status = 'sent' AND payload IS NULL").length, 4, "sent, and the stored copy cleared");
    // Meta's answer is kept on every row of the batch.
    assert.deepEqual(
      rows("status = 'sent'").map((r) => [r.batch_size, r.meta_received, r.meta_trace_id, r.meta_messages]),
      Array(4).fill([4, 4, "TRACE123", null]),
      "events_received beside the batch size, and the trace id",
    );
    assert.ok(capi.capiStatus(tid, "1234567890123456")?.lastOkAt);

    // The daily check: what we sent in the last day against Meta's own counts.
    // Purchase and Lead went; Meta counts Lead but no Purchase. CRM events are
    // not Pixel events, so they are not compared.
    const PIXEL = "1234567890123456";
    const later = Date.now() + 2 * 60 * 60 * 1000;
    // Test events on: Meta's live counts never show them, so nothing is compared.
    const testOn = await capi.checkMetaCounts(tid, PIXEL, later);
    assert.deepEqual(testOn, { missing: [], added: [], removed: [], error: capi.NOT_COMPARED_TEST_EVENTS });
    assert.equal(statsAsked.length, 0, "not even read");
    assert.equal(capi.capiStatus(tid, PIXEL)!.metaCheck!.error, "Not compared: test events are on.");
    getTenantDbById(tid).update(schema.sites).set({ metaCapiTestCode: null }).where(eq(schema.sites.id, site.id)).run();

    const result = await capi.checkMetaCounts(tid, PIXEL, later);
    assert.deepEqual(result, { missing: ["Purchase"], added: ["Purchase"], removed: [], error: null });
    assert.equal(statsAsked.length, 1);
    assert.equal(statsAsked[0].path, "1234567890123456/stats");
    assert.equal(statsAsked[0].params.aggregation, "event");
    assert.match(`${statsAsked[0].params.start_time}:${statsAsked[0].params.end_time}`, /^\d+:\d+$/);
    const check = capi.capiStatus(tid, "1234567890123456")!.metaCheck!;
    assert.deepEqual(check.missing, ["Purchase"]);
    assert.equal(check.message, "Meta is not counting Purchase events from your site. It may be restricting health-related events.");
    const notes = () => getTenantDbById(tid).select().from(schema.notifications).all();
    assert.equal(notes().length, 1, "staff are told");
    assert.equal(notes()[0].body, check.message);
    assert.equal(notes()[0].href, "/cms/capi-test-site/domains", "to the tracking card");
    await capi.checkMetaCounts(tid, PIXEL, later + 1000);
    assert.equal(notes().length, 1, "once per business for the same missing events");
    assert.equal(await capi.checkMetaCountsIfDue(later + 2000), 0, "checked at most once a day");

    // The verdict carries from day to day. Events sent on each later day are
    // written straight to the queue as sent (2 hours before that day's check).
    const DAY = 24 * 60 * 60 * 1000;
    const sendOn = (day: number, ...names: string[]) => {
      const at = later + day * DAY - 2 * 60 * 60 * 1000;
      for (const n of names) {
        controlSqlite
          .prepare("INSERT INTO capi_events (tenant_id, site_id, pixel_id, event_key, event_name, status, next_attempt_at, created_at, sent_at) VALUES (?, ?, ?, ?, ?, 'sent', ?, ?, ?)")
          .run(tid, site.id, PIXEL, `t-${day}-${n}`, n, at, at, at);
      }
    };
    const checkDay = (day: number) => capi.checkMetaCounts(tid, PIXEL, later + day * DAY);
    // Day 2, quiet: nothing sent, so nothing read and the verdict stands.
    const asked = statsAsked.length;
    assert.deepEqual(await checkDay(2), { missing: ["Purchase"], added: [], removed: [], error: null }, "a quiet day changes nothing");
    assert.equal(statsAsked.length, asked, "and Meta is not asked");
    // Day 3: Purchase sent, Meta's counts cannot be read: the verdict stands.
    sendOn(3, "Purchase");
    statsCounts = "error";
    const failedRead = await checkDay(3);
    assert.deepEqual(failedRead.missing, ["Purchase"], "a failed read changes nothing");
    assert.match(String(failedRead.error), /temporarily unavailable/);
    // Day 4: Purchase counted, InitiateCheckout sent and not counted.
    sendOn(4, "Purchase", "InitiateCheckout");
    statsCounts = { Purchase: 1 };
    assert.deepEqual(await checkDay(4), { missing: ["InitiateCheckout"], added: ["InitiateCheckout"], removed: ["Purchase"], error: null });
    assert.equal(notes().length, 2, "a newly missing event is told once");
    assert.match(String(notes().find((n) => /InitiateCheckout/.test(n.body))?.body), /^Meta is not counting InitiateCheckout events/);
    // Day 5: Purchase missing again: back in the verdict, staff not told twice.
    sendOn(5, "Purchase");
    statsCounts = {};
    assert.deepEqual(await checkDay(5), { missing: ["InitiateCheckout", "Purchase"], added: ["Purchase"], removed: [], error: null });
    assert.equal(notes().length, 2, "not on every flip");
    assert.deepEqual(capi.metaUncountedEvents(tid), ["InitiateCheckout", "Purchase"]);
    controlSqlite.prepare("DELETE FROM capi_events WHERE tenant_id = ? AND event_key LIKE 't-%'").run(tid);

    // A refusal: kept for a retry, and shown in Settings with what to do.
    refuse = true;
    capi.queueWebsiteLead({ tenantId: tid, siteId: site.id, leadId: 3, person: { email: "b@example.ie" }, ctx: ctx(true), contentName: "Website enquiry" });
    assert.equal(await capi.processDueCapiEvents(), 0);
    const failed = rows("event_key LIKE 'lead-%-3'")[0];
    assert.equal(failed.status, "pending");
    assert.equal(failed.attempts, 1);
    assert.match(String(capi.capiStatus(tid, "1234567890123456")?.lastError), /Conversions API token/);
    // Given up on: counted as failed beside sent and waiting.
    let status = capi.capiStatus(tid, "1234567890123456")!;
    assert.deepEqual([status.sentLast7Days, status.waiting, status.failed], [4, 1, 0]);
    controlSqlite.prepare("UPDATE capi_events SET status = 'failed' WHERE id = ?").run(failed.id);
    status = capi.capiStatus(tid, "1234567890123456")!;
    assert.deepEqual([status.sentLast7Days, status.waiting, status.failed], [4, 0, 1], "a given-up event is a third count");

    // No Pixel on any site: nothing to send to, nothing queued.
    getTenantDbById(tid).update(schema.sites).set({ metaPixelId: null }).where(eq(schema.sites.id, site.id)).run();
    capi.queueWebsiteLead({ tenantId: tid, siteId: site.id, leadId: 4, person: { email: "c@example.ie" }, ctx: ctx(true), contentName: "Website enquiry" });
    assert.equal(rows("event_key LIKE 'lead-%-4'").length, 0);

    console.log("capi: hashing, consent, once-only, batching, purchase dedup, conversion leads, external ids, fbc from fbclid, Meta's answer, daily count check, refusals, failed count; all checks passed.");
  } finally {
    meta.restore();
    cleanup();
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
