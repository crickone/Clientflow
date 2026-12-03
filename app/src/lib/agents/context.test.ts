// Run: npm test -- src/lib/agents/context.test.ts
//
// Verifies Task 6 (4-layer agent context composition): the operator's custom
// instructions (from the Agents tab) are layered in BEFORE the safety rails,
// the safety rails are always present — even with empty instructions — and
// sit last (non-overridable), the tenant-isolation clause is present, and a
// business-context section is present. Exercises the REAL composeAgentSystem
// + getBusinessContext; nothing here is stubbed or mocked.
//
// NOTE: this repo does NOT use vitest — tests are plain node:assert/strict
// scripts run via `npm test -- <path>` (see scripts/test.mjs). This mirrors
// the exact pattern of src/lib/agents/registry.test.ts (Task 5).
import assert from "node:assert/strict";
import Module from "node:module";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";

// context.ts -> @/lib/agents/registry -> @/lib/db/tenant, and separately
// context.ts -> @/lib/ai/businessContext -> @/lib/db (the `db` proxy) ->
// @/lib/db/tenant — both chains import React's server-only `cache` at module
// load. Under the runner's `--conditions=react-server`, npm's react
// "react-server" entry point is a stub that THROWS on load (same issue + fix
// as registry.test.ts / db/agentsTable.test.ts). Shim `react` with an
// identity `cache` BEFORE any of this is required, so the real code path
// loads unchanged. Installed via a dynamic require (below) rather than a
// static import, since a static `import ... from "./context"` would be
// hoisted and evaluated before this shim runs.
//
// Unlike registry.test.ts's narrower graph, `@/lib/db` (index.ts, pulled in
// by getBusinessContext -> `@/lib/db`) also statically imports `@/lib/tenants`
// for its boot-seed side effect, which imports `@/lib/auth` (for
// `hashPassword`), which statically imports `{ redirect } from
// "next/navigation"` at module scope. Loading that pulls in Next's real
// client-router internals (app-router-context.shared-runtime.js), which need
// genuine React (`createContext`, ...) — not just `cache`. `redirect` itself
// is never actually CALLED anywhere in this test's code path (we never hit an
// auth guard), so stub it to throw loudly if that ever changes, rather than
// pull in real next/navigation.
type Loader = (request: string, ...rest: unknown[]) => unknown;
const mod = Module as unknown as { _load: Loader };
const realLoad = mod._load;
mod._load = function (this: unknown, request: string, ...rest: unknown[]) {
  if (request === "react") return { cache: (fn: unknown) => fn };
  if (request === "next/navigation") {
    return {
      redirect: () => {
        throw new Error("next/navigation.redirect() stub called unexpectedly in context.test.ts");
      },
    };
  }
  return realLoad.call(this, request, ...rest);
};

const requireLocal = createRequire(import.meta.url);

// Wrapped in an async IIFE (not top-level await): this project's package.json
// has no "type": "module", so tsx/esbuild compiles .ts files to CJS, where
// top-level await is unsupported (same reasoning as apiKeys.test.ts).
(async () => {
  const { controlSqlite } =
    requireLocal("../db/control") as typeof import("../db/control");
  const { runWithTenant, getTenantDbById } =
    requireLocal("../db/tenant") as typeof import("../db/tenant");
  const { adonisActions } =
    requireLocal("../db/schema") as typeof import("../db/schema");
  const { ensureAgents, updateAgentInstructions } =
    requireLocal("./registry") as typeof import("./registry");
  const { saveStudioMemory } =
    requireLocal("../adonis/studioMemory") as typeof import("../adonis/studioMemory");
  const { recordHumanMessageEdit } =
    requireLocal("../adonis/editLearning") as typeof import("../adonis/editLearning");
  const { composeAgentSystem, SAFETY_RAILS } =
    requireLocal("./context") as typeof import("./context");

  // ── scratch tenant (control row + a real tenant DB file, so
  // getTenantDbById() resolves it, ensureTenantTables() gives us real
  // `agents`/`settings`/`therapies` tables, and getBusinessContext() has a
  // real — if default/empty — business profile + venue type + services list
  // to read, all without stubbing anything) ──
  const slug = "agents-context-test";
  const dbFile = `tenants/${slug}/${slug}.db`;
  controlSqlite.prepare("DELETE FROM tenants WHERE slug = ?").run(slug);
  const t = controlSqlite
    .prepare(
      "INSERT INTO tenants (slug, name, db_file, is_active) VALUES (?, ?, ?, 1) RETURNING id",
    )
    .get(slug, "Agents Context Test", dbFile) as { id: number };
  const tid = t.id;

  const cleanup = () => {
    controlSqlite.prepare("DELETE FROM tenants WHERE id = ?").run(tid);
    try {
      fs.rmSync(path.join(process.cwd(), "data", "tenants", slug), {
        recursive: true,
        force: true,
      });
    } catch {
      // best effort
    }
  };

  try {
    // ensureAgents/updateAgentInstructions take an explicit tenantId and go
    // straight through getTenantDbById — no ambient tenant needed for setup.
    ensureAgents(tid);

    // composeAgentSystem calls getBusinessContext(), which reads the AMBIENT
    // tenant (the @/lib/db request/AsyncLocalStorage proxy) rather than a
    // `tenantId` argument. runWithTenant binds that ambient context for the
    // duration of the synchronous callback — exactly how a detached job (or
    // a request already scoped to this tenant) must call this function per
    // the doc comment on composeAgentSystem.

    // ── (b) rails always present, even with empty (never-edited) instructions ──
    // Uses "orchestrator" (Adonis) — the single-agent product (2026-08-25)
    // retired sales as its own AGENT_CATALOG entry, so it no longer seeds an
    // `agents` row that updateAgentInstructions below could persist to;
    // orchestrator is the only active entry left, and SPECIALISTS still
    // carries its own base playbook (composeAgentSystem's other input) same
    // as it does for the retained sales/marketing/operations specs.
    const withEmpty = runWithTenant(tid, () => composeAgentSystem(tid, "orchestrator"));
    assert.ok(
      withEmpty.includes(SAFETY_RAILS),
      "SAFETY_RAILS is present verbatim even when operator instructions are empty",
    );
    assert.ok(
      !withEmpty.includes("=== OPERATOR INSTRUCTIONS"),
      "no operator-instructions section is emitted when instructions are empty",
    );

    // ── set a distinctive marker as the operator's custom instructions ──
    const marker = "OPERATOR-MARKER-9F2Q-always-mention-the-free-parking-voucher";
    updateAgentInstructions(tid, "orchestrator", marker);

    const out = runWithTenant(tid, () => composeAgentSystem(tid, "orchestrator"));

    // ── (a) the custom-instructions marker appears, and strictly BEFORE the
    // safety rails. Guard both indexOf calls against -1 first: a naive
    // `markerIndex < railsIndex` would spuriously pass if the marker were
    // simply absent (-1 < anyPositiveIndex is true), so this must confirm
    // both are actually present before comparing their order. ──
    const markerIndex = out.indexOf(marker);
    const railsIndex = out.indexOf("NON-NEGOTIABLE");
    assert.notEqual(markerIndex, -1, "operator instructions marker appears in the composed prompt");
    assert.notEqual(railsIndex, -1, "SAFETY_RAILS marker text appears in the composed prompt");
    assert.ok(markerIndex < railsIndex, "operator instructions come BEFORE the safety rails");

    // ── rails are the final layer, verbatim — not overridable by operator text ──
    assert.ok(
      out.endsWith(SAFETY_RAILS),
      "SAFETY_RAILS is the last layer of the composed prompt",
    );

    // ── (c) tenant-isolation clause present ──
    assert.ok(
      out.includes("Never reference or touch another tenant"),
      "tenant-isolation clause is present",
    );

    // ── (d) a business-context section is present ──
    assert.ok(out.includes("BUSINESS CONTEXT"), "business-context section is present");

    // ── (e) plain-Markdown Studio Memory is injected before operator instructions and SAFETY_RAILS ──
    const memoryMarker = "STUDIO-MEM-7K4P-never-discount-intro-packs";
    runWithTenant(tid, () => saveStudioMemory(`## Pricing\n- ${memoryMarker}`, "Test Admin"));
    const withMemory = runWithTenant(tid, () => composeAgentSystem(tid, "orchestrator"));
    const memIndex = withMemory.indexOf(memoryMarker);
    const opIndex = withMemory.indexOf(marker);
    const memRailsIndex = withMemory.indexOf("NON-NEGOTIABLE");
    assert.notEqual(memIndex, -1, "Studio Memory marker appears in the composed prompt");
    assert.ok(memIndex < opIndex, "Studio Memory comes before operator override instructions");
    assert.ok(memIndex < memRailsIndex, "Studio Memory comes strictly before SAFETY_RAILS");
    assert.ok(withMemory.endsWith(SAFETY_RAILS), "SAFETY_RAILS still ends the prompt when Studio Memory is set");

    // ── (f) learned edit preferences inject cleanly before SAFETY_RAILS ──
    runWithTenant(tid, () =>
      recordHumanMessageEdit({
        tenantId: tid,
        channel: "whatsapp",
        aiDraft: "Hi John, our treatments are 60 minutes long. Kind regards, Studio.",
        humanFinal: "Hey John, our sessions are 60 mins — want Tuesday 5pm?",
        editedBy: "Test Admin",
      }),
    );
    const withLearned = runWithTenant(tid, () => composeAgentSystem(tid, "orchestrator"));
    const learnedIndex = withLearned.indexOf("LEARNED FROM THIS TEAM'S PAST EDITS");
    const learnedRailsIndex = withLearned.indexOf("NON-NEGOTIABLE");
    assert.notEqual(learnedIndex, -1, "Learned edits section appears in the composed prompt");
    assert.ok(learnedIndex < learnedRailsIndex, "Learned edits come strictly before SAFETY_RAILS");
    assert.ok(withLearned.endsWith(SAFETY_RAILS), "SAFETY_RAILS remains last even with learned edits");

    // ── (g) closed-loop verified outcome memory injects cleanly before SAFETY_RAILS ──
    const now = Date.now();
    getTenantDbById(tid)
      .insert(adonisActions)
      .values({
        domain: "slot_fill_outreach",
        dedupeKey: "slot-outcome-test-1",
        status: "approved",
        priority: 80,
        confidence: 0.92,
        targetType: "client",
        targetId: "1",
        targetLabel: "Sarah",
        title: "Offer tomorrow 4pm slot",
        rationale: "Empty slot in 18h",
        previewText: "OUTCOME-WIN-4Q8M Hey Sarah, a 4pm massage spot opened tomorrow — want it?",
        payloadJson: JSON.stringify({ kind: "client_message", clientId: 1, text: "hi", channel: "whatsapp" }),
        expectedValueCents: 7500,
        verifiedValueCents: 7500,
        verifiedReason: "Booked Sports Massage [ref:appt:44]",
        verifiedAt: now - 3_600_000,
        minutesSaved: 4,
        autonomyTier: "approve",
        guardrailReasonsJson: "[]",
        createdAt: now - 7_200_000,
        executedAt: now - 7_200_000,
      })
      .run();
    const withOutcomes = runWithTenant(tid, () => composeAgentSystem(tid, "orchestrator"));
    const outcomeIndex = withOutcomes.indexOf("WHAT CONVERTS AT THIS STUDIO");
    const outcomeWinSnippetIndex = withOutcomes.indexOf("OUTCOME-WIN-4Q8M");
    const outcomeRailsIndex = withOutcomes.indexOf("NON-NEGOTIABLE");
    assert.notEqual(outcomeIndex, -1, "Outcome memory heading appears in composed prompt");
    assert.notEqual(outcomeWinSnippetIndex, -1, "Verified winning snippet appears in composed prompt");
    assert.ok(outcomeIndex < outcomeRailsIndex, "Outcome memory comes strictly before SAFETY_RAILS");
    assert.ok(withOutcomes.endsWith(SAFETY_RAILS), "SAFETY_RAILS remains strictly last with outcome memory");

    console.log("context.test.ts: all assertions passed");
  } finally {
    cleanup();
  }
})();
