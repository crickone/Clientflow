// Run: npm test -- src/lib/billing/creditTopup.test.ts
import assert from "node:assert/strict";
import Module from "node:module";

process.env.PAYMENT_PROVIDER = "dev";

// Shim `react` under --conditions=react-server (same pattern as engine.test.ts)
type Loader = (request: string, ...rest: unknown[]) => unknown;
const mod = Module as unknown as { _load: Loader };
const realLoad = mod._load;
mod._load = function (this: unknown, request: string, ...rest: unknown[]) {
  if (request === "react") return { cache: (fn: unknown) => fn };
  return realLoad.call(this, request, ...rest);
};

async function run() {
  const { controlSqlite } = await import("@/lib/db/control");
  const { createBillingRow, saveCard, activateTenant } = await import("@/lib/billing/engine");
  const { DEV_TOKENS } = await import("@/lib/payments/devProvider");
  const { getAiBalanceCents, recordAiSpend, setAiAutoTopup } = await import("@/lib/ai/creditsLedger");
  const { getEmailBalanceCents } = await import("@/lib/email/credits");
  const { getVoiceBalanceCents } = await import("@/lib/voice/credits");
  const { completeCreditTopup, startCreditTopup } = await import("./creditTopup");
  const { estCostCents, MODELS } = await import("@/lib/ai/client");

  const cleanupTenant = (id: number) => {
    for (const table of [
      "credit_topup_sessions",
      "ai_credit_ledger",
      "ai_credits",
      "email_credit_ledger",
      "email_credits",
      "voice_credit_ledger",
      "voice_credits",
      "billing_events",
      "billing_invoice_lines",
      "billing_invoices",
      "tenant_addons",
      "tenant_billing",
    ]) {
      try {
        controlSqlite.prepare(`DELETE FROM ${table} WHERE tenant_id = ?`).run(id);
      } catch {
        // table may not exist in older fixtures
      }
    }
    controlSqlite.prepare("DELETE FROM tenants WHERE id = ?").run(id);
  };

  const prev = controlSqlite
    .prepare("SELECT id FROM tenants WHERE slug = 'topup-test'")
    .get() as { id: number } | undefined;
  if (prev) cleanupTenant(prev.id);

  const inserted = controlSqlite
    .prepare(
      "INSERT INTO tenants (slug, name, db_file, is_active, created_at) VALUES ('topup-test', 'Topup Test Gym', 'tenants/topup-test/void.db', 1, ?) RETURNING id",
    )
    .get(Date.now()) as { id: number };
  const tid = inserted.id;

  try {
    createBillingRow(tid);
    saveCard(tid, { token: DEV_TOKENS.ok, last4: "4242", expiry: "12/29" });
    activateTenant(tid, "dev_init");

    // 1. Self-serve top-up bounds
    const tooSmall = await startCreditTopup(tid, "ai", 500);
    assert.equal(tooSmall.ok, false);

    // 2. Self-serve AI top-up + idempotency
    const started = await startCreditTopup(tid, "ai", 2500);
    assert.equal(started.ok, true);
    if (!started.ok) return;
    assert.equal(getAiBalanceCents(tid), 0, "not credited before completion");

    const done1 = await completeCreditTopup(started.ref, `cs_dev_${started.ref}`);
    assert.equal(done1.ok, true);
    assert.equal(getAiBalanceCents(tid), 2500, "credited once on completion");

    const done2 = await completeCreditTopup(started.ref, `cs_dev_${started.ref}`);
    assert.equal(done2.ok, true);
    assert.equal(getAiBalanceCents(tid), 2500, "duplicate callback must not double-credit");

    // 3. Email and voice self-serve top-ups
    const em = await startCreditTopup(tid, "email", 1000);
    assert.equal(em.ok, true);
    if (em.ok) {
      await completeCreditTopup(em.ref, `cs_dev_${em.ref}`);
      assert.equal(getEmailBalanceCents(tid), 1000);
    }
    const vo = await startCreditTopup(tid, "voice", 2000);
    assert.equal(vo.ok, true);
    if (vo.ok) {
      await completeCreditTopup(vo.ref, `cs_dev_${vo.ref}`);
      assert.equal(getVoiceBalanceCents(tid), 2000);
    }

    // 4. Auto-topup execution when balance crosses threshold
    setAiAutoTopup(tid, { enabled: true, thresholdCents: 1000, amountCents: 3000 });
    recordAiSpend(tid, 1800, "test_spend"); // 2500 -> 700 (<= 1000 threshold)
    // Wait briefly for fire-and-forget async devProvider.chargeToken to complete
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(getAiBalanceCents(tid), 3700, "auto-topup added €30 on threshold crossing");

    // 5. Exact OpenRouter cost + Opus 5.5 0.05x cache read accuracy
    assert.equal(
      estCostCents("openrouter:google/gemini-3.1-pro-preview", {
        inputTokens: 300_000,
        outputTokens: 10_000,
        exactCostCents: 138.5,
      }),
      138.5,
    );
    assert.equal(
      estCostCents(MODELS.opus, { inputTokens: 0, outputTokens: 0, cacheReadTokens: 1_000_000 }),
      20,
      "Opus 5.5 cache reads cost $0.20/M (20c)",
    );

    console.log("creditTopup.test.ts: all assertions passed");
  } finally {
    cleanupTenant(tid);
  }
}

run().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
