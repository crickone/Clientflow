// Run: npm test -- src/lib/adonis/customRoutinesRunner.test.ts
//
// Proves Custom Plain-English Routines execute through the real runAgentTurn
// loop, NEVER auto-execute write tools, persist proposed pendingWrites into a
// real agent_conversations thread for 1-click approval, and fire scheduled
// slots strictly once per slot.
import assert from "node:assert/strict";
import Module from "node:module";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { eq } from "drizzle-orm";

type Loader = (request: string, ...rest: unknown[]) => unknown;
const mod = Module as unknown as { _load: Loader };
const realLoad = mod._load;
mod._load = function (this: unknown, request: string, ...rest: unknown[]) {
  if (request === "react") return { cache: (fn: unknown) => fn };
  if (request === "next/navigation") {
    return { redirect: () => { throw new Error("redirect stub"); } };
  }
  if (request === "next/cache") return { revalidatePath: () => {} };
  if (request === "next/headers") {
    return { headers: () => { throw new Error("no request"); }, cookies: () => { throw new Error("no request"); } };
  }
  return realLoad.call(this, request, ...rest);
};
const requireLocal = createRequire(import.meta.url);

(async () => {
  const { controlSqlite } = requireLocal("../db/control") as typeof import("../db/control");
  const { getTenantDbById } = requireLocal("../db/tenant") as typeof import("../db/tenant");
  const { agentConversations, leads } = requireLocal("../db/schema") as typeof import("../db/schema");
  const { resolveEntryStageIdOnConn } = requireLocal("../pipeline/stageRepo") as typeof import("../pipeline/stageRepo");
  const store = requireLocal("./customRoutinesStore") as typeof import("./customRoutinesStore");
  const runner = requireLocal("./customRoutinesRunner") as typeof import("./customRoutinesRunner");

  const slug = "custom-routines-runner-test";
  controlSqlite.prepare("DELETE FROM tenants WHERE slug = ?").run(slug);
  const tid = (
    controlSqlite
      .prepare("INSERT INTO tenants (slug, name, db_file, is_active) VALUES (?, ?, ?, 1) RETURNING id")
      .get(slug, "Custom Routines Test", `tenants/${slug}/${slug}.db`) as { id: number }
  ).id;

  const cleanup = () => {
    controlSqlite.prepare("DELETE FROM ai_usage WHERE tenant_id = ?").run(tid);
    controlSqlite.prepare("DELETE FROM tenants WHERE id = ?").run(tid);
    try {
      fs.rmSync(path.join(process.cwd(), "data", "tenants", slug), { recursive: true, force: true });
    } catch {
      // best effort
    }
  };

  try {
    const db = getTenantDbById(tid);
    const entryStageId = resolveEntryStageIdOnConn(db)!;
    const leadRow = db
      .insert(leads)
      .values({ firstName: "Nora", lastName: "Lead", phone: "0871112222", stageId: entryStageId })
      .returning()
      .get();

    // Fake ModelProvider: turn 1 reads business_overview, turn 2 returns summary + proposes set_lead_stage write.
    let callCount = 0;
    const fakeProvider = {
      async streamTurn() {
        callCount++;
        if (callCount === 1) {
          return {
            text: "",
            toolCalls: [{ id: "tu_1", name: "business_overview", input: {} }],
            usage: { inputTokens: 10, outputTokens: 5, cacheReadTokens: 0, cacheCreateTokens: 0 },
            stopReason: "tool_use" as const,
          };
        }
        return {
          text: "Weekly brief ready: 1 lead waiting. Proposing a stage update for Nora.",
          toolCalls: [{ id: "tu_2", name: "set_lead_stage", input: { leadId: leadRow.id, stage: "Hot lead" } }],
          usage: { inputTokens: 12, outputTokens: 8, cacheReadTokens: 0, cacheCreateTokens: 0 },
          stopReason: "tool_use" as const,
        };
      },
    } as any;

    const created = store.createCustomRoutine(
      tid,
      {
        name: "Monday lead check",
        prompt: "Check new leads and propose stage updates for hot ones.",
        cadence: "weekly",
        dayOfWeek: "mon",
        timeHm: "08:00",
        enabled: true,
        notifyAdmin: false,
      },
      42,
    );
    assert.equal(created.ok, true);
    if (!created.ok) throw new Error("failed to create routine");

    // 1. Scheduled dispatch on Monday 08:05 runs once, does NOT execute the write, persists awaiting Approve card.
    const mon0805 = Date.parse("2026-12-07T08:05:00Z");
    const ranFirst = await runner.dispatchDueCustomRoutines(tid, "https://app.adonisagent.ie", mon0805, {
      provider: fakeProvider,
    });
    assert.equal(ranFirst, 1, "due routine runs once");

    // Verify safety: lead stage was NEVER mutated automatically.
    const rereadLead = db.select().from(leads).where(eq(leads.id, leadRow.id)).get();
    assert.equal(rereadLead?.stageId, entryStageId, "SAFETY: write tool proposed by custom routine was NOT auto-executed");

    // Verify outcome metadata + saved conversation thread with awaiting Approve card.
    const after = store.getCustomRoutineById(tid, created.routine.id);
    assert.ok(after);
    assert.equal(after.lastRunStatus, "ok");
    assert.equal(after.lastPendingCount, 1);
    assert.ok(after.lastConversationId, "saved a conversation thread id");

    const conv = db
      .select()
      .from(agentConversations)
      .where(eq(agentConversations.id, after.lastConversationId!))
      .get();
    assert.ok(conv, "conversation row exists in agent_conversations");
    assert.equal(conv.userId, 42, "owned by routine creator");
    const msgs = JSON.parse(conv.messages) as { role: string; content: string; tools: string[]; pending?: { actions: { name: string }[]; status: string } | null }[];
    assert.equal(msgs.length, 2);
    assert.deepEqual(msgs[1].tools, ["business_overview"]);
    assert.equal(msgs[1].pending?.status, "awaiting");
    assert.equal(msgs[1].pending?.actions[0]?.name, "set_lead_stage");

    // 2. Second tick on the same Monday must NOT run again (slot claimed).
    const ranSecond = await runner.dispatchDueCustomRoutines(tid, "https://app.adonisagent.ie", mon0805 + 60_000, {
      provider: fakeProvider,
    });
    assert.equal(ranSecond, 0, "same schedule slot never double-fires");

    console.log("customRoutinesRunner.test.ts: all assertions passed");
  } finally {
    cleanup();
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
