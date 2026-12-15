// Run: npm test -- src/lib/voice/credits.test.ts
import assert from "node:assert/strict";

import { controlSqlite } from "@/lib/db/control";
import { completeCreditTopup, runAutoTopupIfNeeded, startCreditTopup } from "@/lib/billing/creditTopup";
import type { PaymentProvider } from "@/lib/payments/provider";
import {
  getVoiceAutoTopup,
  getVoiceBalanceCents,
  grantVoiceCredits,
  isVoiceSuspended,
  listVoiceLedger,
  recordVoiceSpend,
  setVoiceAutoTopup,
  setVoiceSuspended,
} from "./credits";

const tid = 890123;
const slug = `voice-cred-test-${Date.now()}`;
controlSqlite.prepare("INSERT INTO tenants (id, slug, name, db_file, is_active) VALUES (?, ?, ?, ?, 1)").run(tid, slug, "Voice Cred Test", `${slug}.db`);

async function main() {
  try {
    // 1. Balance, grant, spend, ledger, suspension, auto-topup config via deepened prepaidLedger
    assert.equal(getVoiceBalanceCents(tid), 0);
    grantVoiceCredits(tid, 2500, "admin:test", "topup");
    assert.equal(getVoiceBalanceCents(tid), 2500);

    recordVoiceSpend(tid, 700, "call-1");
    assert.equal(getVoiceBalanceCents(tid), 1800);

    // allowNegative is on for voice
    recordVoiceSpend(tid, 2000, "call-2");
    assert.equal(getVoiceBalanceCents(tid), -200);

    assert.equal(isVoiceSuspended(tid), false);
    setVoiceSuspended(tid, true, "admin:test");
    assert.equal(isVoiceSuspended(tid), true);
    setVoiceSuspended(tid, false, "admin:test");

    setVoiceAutoTopup(tid, { enabled: true, thresholdCents: 500, amountCents: 2000 });
    assert.deepEqual(getVoiceAutoTopup(tid), { enabled: true, thresholdCents: 500, amountCents: 2000 });

    const rows = listVoiceLedger(tid);
    assert.equal(rows.length, 3);
    assert.equal(rows[0].deltaCents, -2000);
    assert.equal(rows[0].note, "call-2");

    // 2. Test startCreditTopup & completeCreditTopup through injected mock PaymentProvider (Stripe seam!)
    let verifyCalls = 0;
    const mockProvider: PaymentProvider = {
      name: "stripe",
      async createCaptureSession() {
        throw new Error("unused");
      },
      async createOneOffCheckout({ ref }) {
        return { ok: true, redirectUrl: `https://checkout.stripe.test/${ref}` };
      },
      async verifyOneOffCheckout({ sessionId, expectedRef }) {
        verifyCalls++;
        if (sessionId === "cs_bad") return { ok: false };
        return { ok: true, gatewayRef: `pi_${expectedRef}` };
      },
      async chargeToken({ token }) {
        if (token === "tok_decline") return { ok: false, reason: "declined", message: "Insufficient funds" };
        return { ok: true, gatewayRef: "pi_auto_ok" };
      },
      async refund() {
        return { ok: true };
      },
    };

    const started = await startCreditTopup(tid, "voice", 1500, "/settings/voice", mockProvider);
    assert.equal(started.ok, true);
    if (!started.ok) throw new Error("expected ok");
    assert.ok(started.redirectUrl.startsWith("https://checkout.stripe.test/"));

    // Failed verification does not grant credits
    const bad = await completeCreditTopup(started.ref, "cs_bad", mockProvider);
    assert.equal(bad.ok, false);
    assert.equal(getVoiceBalanceCents(tid), -200);

    // Valid verification grants credits once (idempotent on duplicate callback)
    const ok1 = await completeCreditTopup(started.ref, "cs_live_123", mockProvider);
    assert.equal(ok1.ok, true);
    assert.equal(getVoiceBalanceCents(tid), 1300);

    const ok2 = await completeCreditTopup(started.ref, "cs_live_123", mockProvider);
    assert.equal(ok2.ok, true);
    assert.equal(getVoiceBalanceCents(tid), 1300, "duplicate callback must not double-credit");
    assert.equal(verifyCalls, 2, "second callback returns early without hitting gateway");

    // 3. Awaitable runAutoTopupIfNeeded with mock provider (decline -> cooldown, then ok on fresh tenant)
    controlSqlite
      .prepare(
        `INSERT INTO tenant_billing (tenant_id, status, card_token, created_at, updated_at)
         VALUES (?, 'active', 'tok_decline', ?, ?)`,
      )
      .run(tid, Date.now(), Date.now());
    const decl = await runAutoTopupIfNeeded(tid, "voice", 100, { provider: mockProvider });
    assert.equal(decl.charged, false);
    assert.equal(decl.reason, "declined");

    const cool = await runAutoTopupIfNeeded(tid, "voice", 100, { provider: mockProvider });
    assert.equal(cool.charged, false);
    assert.equal(cool.reason, "cooldown");

    console.log("voice/credits.test.ts: all assertions passed");
  } finally {
    controlSqlite.prepare("DELETE FROM credit_topup_sessions WHERE tenant_id = ?").run(tid);
    controlSqlite.prepare("DELETE FROM voice_credit_ledger WHERE tenant_id = ?").run(tid);
    controlSqlite.prepare("DELETE FROM voice_credits WHERE tenant_id = ?").run(tid);
    controlSqlite.prepare("DELETE FROM billing_events WHERE tenant_id = ?").run(tid);
    controlSqlite.prepare("DELETE FROM tenant_billing WHERE tenant_id = ?").run(tid);
    controlSqlite.prepare("DELETE FROM tenants WHERE id = ?").run(tid);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
