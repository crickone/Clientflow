// Run: npm test -- src/lib/campaigns/emailMetrics.test.ts
//
// A campaign's Email panel against a scratch tenant: broadcast stats are
// cumulative by send (lib/marketing/sendStatsModel), and the sign-up
// follow-up emails are counted from the automation queue for the
// campaign's own leads.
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
  if (request === "next/navigation") {
    return { redirect: () => { throw new Error("redirect stub called unexpectedly"); } };
  }
  return realLoad.call(this, request, ...rest);
};

const requireLocal = createRequire(import.meta.url);

(async () => {
  const { controlSqlite } = requireLocal("../db/control") as typeof import("../db/control");
  const { runWithTenant } = requireLocal("../db/tenant") as typeof import("../db/tenant");
  const { db, schema } = requireLocal("../db") as typeof import("../db");
  const m = requireLocal("./emailMetrics") as typeof import("./emailMetrics");
  type Asset = import("./store").CampaignAsset;

  const slug = "campaign-email-metrics-test";
  controlSqlite.prepare("DELETE FROM tenants WHERE slug = ?").run(slug);
  const t = controlSqlite
    .prepare("INSERT INTO tenants (slug, name, db_file, is_active) VALUES (?, ?, ?, 1) RETURNING id")
    .get(slug, "Campaign Email Metrics Test", `tenants/${slug}/${slug}.db`) as { id: number };
  const cleanup = () => {
    controlSqlite.prepare("DELETE FROM tenants WHERE id = ?").run(t.id);
    try {
      fs.rmSync(path.join(process.cwd(), "data", "tenants", slug), { recursive: true, force: true });
    } catch {
      // best effort
    }
  };

  try {
    await runWithTenant(t.id, async () => {
      const email = db.insert(schema.emailCampaigns).values({
        name: "Spring email", subject: "s", fromName: "f", fromEmail: "f@example.com", bodyHtml: "<p>x</p>",
        audience: '{"kind":"all_subscribed"}', status: "sent",
      }).returning().get();
      const sends = db.insert(schema.campaignSends).values([
        { campaignId: email.id, email: "a@example.com", providerMessageId: "a", status: "clicked" },
        { campaignId: email.id, email: "b@example.com", providerMessageId: "b", status: "unsubscribed" },
        { campaignId: email.id, email: "c@example.com", providerMessageId: "c", status: "delivered" },
        { campaignId: email.id, email: "d@example.com", providerMessageId: null, status: "failed" },
      ]).returning().all();
      const [a, b, c] = sends;
      db.insert(schema.emailEvents).values([
        { campaignId: email.id, sendId: a.id, event: "delivered" },
        { campaignId: email.id, sendId: a.id, event: "opened" },
        { campaignId: email.id, sendId: a.id, event: "opened" },
        { campaignId: email.id, sendId: a.id, event: "clicked" },
        { campaignId: email.id, sendId: b.id, event: "delivered" },
        { campaignId: email.id, sendId: b.id, event: "opened" },
        { campaignId: email.id, sendId: b.id, event: "unsubscribed" },
        { campaignId: email.id, sendId: c.id, event: "delivered" },
      ]).run();

      const asset = { kind: "email", externalKind: "email_campaign", externalId: email.id } as Asset;
      const got = m.getCampaignEmailMetrics([asset]);
      assert.ok(got);
      assert.equal(got.sent, 3, "the failed send is not sent");
      assert.equal(got.delivered, 3);
      assert.equal(got.opened, 2, "the opened-then-unsubscribed send still counts as opened");
      assert.equal(got.clicked, 1);
      assert.equal(Math.round(got.openRatePct! * 10) / 10, 66.7);
      assert.equal(Math.round(got.clickRatePct! * 10) / 10, 33.3);
      assert.equal(m.getCampaignEmailMetrics([]), null);

      // Follow-up emails: one campaign with its own board, one from before boards.
      const [boarded, legacy] = db.insert(schema.campaigns).values([
        { name: "Boarded", slug: "boarded", status: "active" },
        { name: "Legacy", slug: "legacy", status: "active" },
      ]).returning().all();
      const board = db.insert(schema.pipelines).values({ name: "Boarded", campaignId: boarded.id }).returning().get();
      const [onBoard, labelled, other] = db.insert(schema.leads).values([
        { source: "form", pipelineId: board.id },
        { source: "form", campaign: "Legacy" },
        { source: "form" },
      ]).returning().all();
      const due = new Date();
      const row = (leadId: number, extra: Partial<typeof schema.automationQueue.$inferInsert> = {}) => ({
        triggerKey: "campaign_signup", leadId, channel: "email" as const, body: "x", dueAt: due, status: "sent" as const, ...extra,
      });
      db.insert(schema.automationQueue).values([
        row(onBoard.id),
        row(onBoard.id),
        row(onBoard.id, { status: "queued" }),
        row(onBoard.id, { status: "failed" }),
        row(onBoard.id, { channel: "whatsapp" }),
        row(onBoard.id, { triggerKey: "new_lead" }),
        row(labelled.id),
        row(other.id),
      ]).run();

      assert.equal(m.campaignFollowUpEmailsSent(boarded), 2, "sent sign-up emails only, to the board's leads");
      assert.equal(m.campaignFollowUpEmailsSent(legacy), 1, "name label for a campaign with no board");
    });
    console.log("emailMetrics.test.ts: ok");
  } finally {
    cleanup();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
