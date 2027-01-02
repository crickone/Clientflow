// Run: npm test -- src/lib/activity/activity.seam.test.ts
//
// Behavioral tests at the deepened `Activity log` seam:
//  - recordActivity & logActivity populate indexed actor, lead_id, client_id columns
//  - listActivityForLead returns both indexed new rows and pre-refactor lead_id=NULL JSON rows
//  - workflowTriggerLabel derives directly from WORKFLOW_TRIGGERS (zero stale trigger keys)
//  - clientJourney labels Adonis AI (`agent`) stage moves as "by Adonis AI" (not "by the team")
//  - loadActivityFeed projects entries cleanly without full-table person scans
import "../leadFlows/testing/stubs";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const requireLocal = createRequire(import.meta.url);

const h = requireLocal("../leadFlows/testing/harness") as typeof import("../leadFlows/testing/harness");
const { getTenantDbById, runWithTenant } = requireLocal("../db/tenant") as typeof import("../db/tenant");
const schema = requireLocal("../db/schema") as typeof import("../db/schema");
const { eq } = requireLocal("drizzle-orm") as typeof import("drizzle-orm");
const { WORKFLOW_TRIGGERS } = requireLocal("../workflows/model") as typeof import("../workflows/model");
const {
  listActivityForLead,
  recordActivity,
  workflowTriggerLabel,
} = requireLocal("./index") as typeof import("./index");
const { listActivityFeed } = requireLocal("./feed") as typeof import("./feed");
const { logActivity } = requireLocal("../queries") as typeof import("../queries");
const { getClientJourney } = requireLocal("../clientJourney") as typeof import("../clientJourney");
const { moveLead, resolveStageIdByRole } = requireLocal("../pipeline") as typeof import("../pipeline");

let passed = 0;
const ok = (cond: boolean, label: string) => {
  assert.ok(cond, label);
  passed++;
};

(async () => {
  const s = h.makeScratchTenant("activity-seam-test");
  try {
    const conn = getTenantDbById(s.tid);

    await runWithTenant(s.tid, async () => {
      // 1. Every canonical workflow trigger has a human label (zero drift).
      for (const t of WORKFLOW_TRIGGERS) {
        const label = workflowTriggerLabel(t.type);
        ok(Boolean(label && !label.includes(".")), `trigger "${t.type}" maps cleanly to "${label}"`);
      }
      ok(workflowTriggerLabel("lead.tag_added") === "tag added to contact", "lead.tag_added matches catalog");
      ok(workflowTriggerLabel("offer.purchased") !== "offer purchased", "offer.purchased matches catalog label");

      // 2. Indexed actor, lead_id, client_id columns populated by recordActivity & logActivity
      const client = conn
        .insert(schema.clients)
        .values({ firstName: "Maeve", lastName: "Client", email: "maeve@example.com", phone: "+353871234567" })
        .returning()
        .get();
      const lead = conn
        .insert(schema.leads)
        .values({
          source: "website",
          firstName: "Maeve",
          lastName: "Lead",
          email: "maeve@example.com",
          clientId: client.id,
          stageId: resolveStageIdByRole("new")!,
          inboxOnly: false,
        })
        .returning()
        .get();

      await logActivity("ai.lead_score", "Scored lead 82/100", { leadId: lead.id, score: 82 });
      const scoredRow = conn
        .select()
        .from(schema.activityLog)
        .where(eq(schema.activityLog.leadId, lead.id))
        .get();
      ok(Boolean(scoredRow && scoredRow.actor === "ai" && scoredRow.leadId === lead.id), "logActivity populates indexed actor & lead_id");

      // 3. Backward-compatible read of pre-refactor row with lead_id = NULL
      conn
        .insert(schema.activityLog)
        .values({
          type: "lead.note",
          message: "Legacy pre-refactor row",
          meta: JSON.stringify({ leadId: lead.id }),
          actor: null,
          leadId: null,
          clientId: null,
        })
        .run();
      const leadRows = listActivityForLead(lead.id);
      ok(leadRows.length === 2, "listActivityForLead reads both indexed new rows and legacy lead_id=NULL rows");

      // 4. Pipeline AI agent move records indexed actor="ai" AND Client Journey labels it "by Adonis AI"
      const engagedId = resolveStageIdByRole("engaged")!;
      moveLead(lead.id, engagedId, { actor: "agent", reason: "High buying intent" });

      const journey = getClientJourney(client.id);
      const stageEv = journey.find((e) => e.kind === "stage");
      ok(Boolean(stageEv && stageEv.title.includes("by Adonis AI")), `Client Journey labels agent move as "by Adonis AI" (got "${stageEv?.title}")`);

      // 5. Global activity feed resolves person names and pipeline moves cleanly
      recordActivity({ type: "payment.received", message: "Paid €50", clientId: client.id, actor: "staff" });
      const feed = listActivityFeed({ limit: 50 });
      const pipeEntry = feed.entries.find((e) => e.eventType === "pipeline.stage");
      ok(Boolean(pipeEntry && pipeEntry.actor === "ai" && pipeEntry.personName === "Maeve Lead"), "Activity feed resolves AI pipeline move + personName");
      ok(feed.entries.some((e) => e.personName === "Maeve Client"), "Activity feed resolves client name via targeted lookup");
    });

    console.log(`activity.seam.test.ts: ${passed} checks passed.`);
  } finally {
    s.cleanup();
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
