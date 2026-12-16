// Run: npm test -- src/lib/adonis/proactiveStale.test.ts
import assert from "node:assert/strict";
import Module from "node:module";
import { createRequire } from "node:module";

type Loader = (request: string, ...rest: unknown[]) => unknown;
const mod = Module as unknown as { _load: Loader };
const realLoad = mod._load;
mod._load = function (this: unknown, request: string, ...rest: unknown[]) {
  if (request === "react") return { cache: (fn: unknown) => fn };
  if (request === "next/navigation") {
    return {
      redirect: () => { throw new Error("redirect stub"); },
      notFound: () => { throw new Error("notFound stub"); },
    };
  }
  return realLoad.call(this, request, ...rest);
};
const requireLocal = createRequire(import.meta.url);

(async () => {
  const { withScratchTenant } = requireLocal("../adonisMap/testSupport") as typeof import("../adonisMap/testSupport");
  const { getTenantDbById, runWithTenant } = requireLocal("../db/tenant") as typeof import("../db/tenant");
  const { leads, leadMessages } = requireLocal("../db/schema") as typeof import("../db/schema");
  const {
    createProactiveAction,
    expireStaleProactiveActions,
    getProactiveActionById,
  } = requireLocal("./proactiveStore") as typeof import("./proactiveStore");
  const { executeProactiveAction } = requireLocal("./proactiveExecutor") as typeof import("./proactiveExecutor");
  const { clearConversationDraft } = requireLocal("../inbox/triagePipeline") as typeof import("../inbox/triagePipeline");
  const { eq } = requireLocal("drizzle-orm") as typeof import("drizzle-orm");

  await withScratchTenant(`proactive-stale-${Date.now()}`, async (tenantId) => {
    const db = getTenantDbById(tenantId);
    const now = Date.now();
    const hour = 3_600_000;

    // Lead A: inbound message -> backfilled OLD outbound (higher id, earlier sent_at) -> should NOT expire yet
    //         then real NEW outbound reply -> MUST expire action AND clear held status on trigger message!
    const leadA = db
      .insert(leads)
      .values({ firstName: "Josephine", lastName: "Cullen", phone: "+353871111111" })
      .returning()
      .get();
    const msgA = db
      .insert(leadMessages)
      .values({
        leadId: leadA.id,
        direction: "inbound",
        channel: "whatsapp",
        content: "Can I book infrared?",
        autoReplyStatus: "held",
        sentAt: new Date(now - 2 * hour),
      })
      .returning()
      .get();
    // Backfilled older outbound row with a higher id than msgA
    db.insert(leadMessages)
      .values({
        leadId: leadA.id,
        direction: "outbound",
        channel: "whatsapp",
        content: "Old chat from last month",
        status: "sent",
        sentAt: new Date(now - 10 * 86_400_000),
      })
      .run();

    const actA = createProactiveAction(tenantId, {
      domain: "inbox_replies",
      dedupeKey: `inbox:lead:${leadA.id}:${msgA.id}`,
      status: "held",
      targetType: "lead",
      targetId: String(leadA.id),
      targetLabel: "Josephine Cullen",
      title: "Reply to Josephine Cullen (sensitive)",
      rationale: "Needs review",
      previewText: "Please check with your GP first.",
      payload: {
        kind: "inbox_reply",
        ownerType: "lead",
        ownerId: leadA.id,
        messageId: msgA.id,
        text: "Please check with your GP first.",
        channel: "whatsapp",
      },
      autonomyTier: "approve",
      guardrailReasons: ["sensitive_conversation"],
      createdAt: now - 2 * hour,
    });

    assert.equal(
      expireStaleProactiveActions(tenantId, now),
      0,
      "backfilled older outbound message must NOT falsely expire a newer inbound draft",
    );
    assert.equal(getProactiveActionById(tenantId, actA.id)?.status, "held");

    // Now a human replies AFTER msgA
    db.insert(leadMessages)
      .values({
        leadId: leadA.id,
        direction: "outbound",
        channel: "whatsapp",
        content: "Hi Josephine, thanks for messaging us!",
        status: "sent",
        sentAt: new Date(now - 30 * 60_000),
      })
      .run();

    // Pre-send safety guard refuses duplicate send if someone clicks Approve on a stale tab
    let dispatched = 0;
    const blocked = await executeProactiveAction(tenantId, actA.id, {
      mode: "human",
      userId: 1,
      nowMs: now,
      dispatchOverride: async () => {
        dispatched++;
      },
    });
    assert.equal(blocked.ok, false, "already-replied action must refuse duplicate send");
    assert.equal(dispatched, 0, "provider dispatch must not be called");
    assert.equal(getProactiveActionById(tenantId, actA.id)?.status, "expired");

    // Lead B: fresh held draft cleared immediately by clearConversationDraft()
    const leadB = db
      .insert(leads)
      .values({ firstName: "Kevin", lastName: "Fennessy", phone: "+353872222222" })
      .returning()
      .get();
    const msgB = db
      .insert(leadMessages)
      .values({
        leadId: leadB.id,
        direction: "inbound",
        channel: "whatsapp",
        content: "Do you have evening massage slots?",
        autoReplyStatus: "held",
        sentAt: new Date(now - hour),
      })
      .returning()
      .get();
    const actB = createProactiveAction(tenantId, {
      domain: "inbox_replies",
      dedupeKey: `inbox:lead:${leadB.id}:${msgB.id}`,
      status: "held",
      targetType: "lead",
      targetId: String(leadB.id),
      targetLabel: "Kevin Fennessy",
      title: "Reply to Kevin Fennessy",
      rationale: "Evening massage enquiry",
      previewText: "We are open until 7pm.",
      payload: {
        kind: "inbox_reply",
        ownerType: "lead",
        ownerId: leadB.id,
        messageId: msgB.id,
        text: "We are open until 7pm.",
        channel: "whatsapp",
      },
      autonomyTier: "approve",
      createdAt: now - hour,
    });

    runWithTenant(tenantId, () => {
      clearConversationDraft("lead", leadB.id);
    });
    assert.equal(
      db.select().from(leadMessages).where(eq(leadMessages.id, msgB.id)).get()?.autoReplyStatus,
      "approved",
      "clearConversationDraft clears held drafts too (not just drafted)",
    );
    assert.equal(
      getProactiveActionById(tenantId, actB.id)?.status,
      "expired",
      "clearConversationDraft immediately clears open Action Queue items for that person",
    );

    // Lead C: 10-day-old Messenger message expires automatically (Meta 7-day reply window closed)
    const leadC = db
      .insert(leads)
      .values({ firstName: "Old", lastName: "Messenger" })
      .returning()
      .get();
    const msgC = db
      .insert(leadMessages)
      .values({
        leadId: leadC.id,
        direction: "inbound",
        channel: "messenger",
        content: "Hi from 10 days ago",
        autoReplyStatus: "held",
        sentAt: new Date(now - 10 * 86_400_000),
      })
      .returning()
      .get();
    const actC = createProactiveAction(tenantId, {
      domain: "inbox_replies",
      dedupeKey: `inbox:lead:${leadC.id}:${msgC.id}`,
      status: "held",
      targetType: "lead",
      targetId: String(leadC.id),
      targetLabel: "Old Messenger Lead",
      title: "Reply to Old Messenger Lead",
      rationale: "Old DM",
      previewText: "Hi!",
      payload: {
        kind: "inbox_reply",
        ownerType: "lead",
        ownerId: leadC.id,
        messageId: msgC.id,
        text: "Hi!",
        channel: "messenger",
      },
      autonomyTier: "approve",
      createdAt: now - 10 * 86_400_000,
    });

    assert.equal(expireStaleProactiveActions(tenantId, now), 1);
    assert.equal(getProactiveActionById(tenantId, actC.id)?.status, "expired");
  });

  console.log("proactiveStale: all checks passed");
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
