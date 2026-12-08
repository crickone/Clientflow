// Run: npm test -- src/lib/stripe/membershipsModel.test.ts
import assert from "node:assert/strict";

import {
  applicationFeePercentFromBps,
  computeMigrationTrialEnd,
  formatBillingCycleShort,
  invoiceSubscriptionId,
  MIN_TRIAL_LEAD_SEC,
  subscriptionPeriodEndIso,
  unixSecToDublinIso,
} from "./membershipsModel";

// ── computeMigrationTrialEnd (GMT winter & IST summer) ───────────────────────

// Winter (GMT, UTC+0): 2027-01-15 09:00 Europe/Dublin == 2027-01-15T09:00:00Z
{
  const nowMs = Date.parse("2027-01-01T12:00:00Z");
  const expectedSec = Math.floor(Date.parse("2027-01-15T09:00:00Z") / 1000);
  assert.equal(computeMigrationTrialEnd("2027-01-15", nowMs), expectedSec, "GMT 09:00 Dublin equals 09:00 UTC");
}

// Summer (IST, UTC+1): 2027-07-15 09:00 Europe/Dublin == 2027-07-15T08:00:00Z
{
  const nowMs = Date.parse("2027-07-01T12:00:00Z");
  const expectedSec = Math.floor(Date.parse("2027-07-15T08:00:00Z") / 1000);
  assert.equal(computeMigrationTrialEnd("2027-07-15", nowMs), expectedSec, "IST 09:00 Dublin equals 08:00 UTC");
}

// Exact 48h + 60s boundary check
{
  const targetSec = Math.floor(Date.parse("2027-01-15T09:00:00Z") / 1000);
  const exactNowMs = (targetSec - MIN_TRIAL_LEAD_SEC) * 1000;
  assert.equal(computeMigrationTrialEnd("2027-01-15", exactNowMs), targetSec, "exactly MIN_TRIAL_LEAD_SEC ahead is accepted");
  const tooCloseNowMs = (targetSec - MIN_TRIAL_LEAD_SEC + 1) * 1000;
  assert.equal(computeMigrationTrialEnd("2027-01-15", tooCloseNowMs), null, "1 second inside minimum lead window returns null");
}

// Too close (<48h), today, past, missing, invalid calendar dates -> null
{
  const nowMs = Date.parse("2027-01-14T10:00:00Z");
  assert.equal(computeMigrationTrialEnd("2027-01-15", nowMs), null, "<48h away returns null");
  assert.equal(computeMigrationTrialEnd("2027-01-14", nowMs), null, "today returns null");
  assert.equal(computeMigrationTrialEnd("2027-01-10", nowMs), null, "past date returns null");
  assert.equal(computeMigrationTrialEnd(null, nowMs), null, "null returns null");
  assert.equal(computeMigrationTrialEnd(undefined, nowMs), null, "undefined returns null");
  assert.equal(computeMigrationTrialEnd("", nowMs), null, "empty string returns null");
  assert.equal(computeMigrationTrialEnd("2027-02-30", nowMs), null, "non-existent calendar date returns null");
  assert.equal(computeMigrationTrialEnd("15-01-2027", nowMs), null, "non-ISO format returns null");
}

// ── applicationFeePercentFromBps ─────────────────────────────────────────────

assert.equal(applicationFeePercentFromBps(0), undefined);
assert.equal(applicationFeePercentFromBps(-100), undefined);
assert.equal(applicationFeePercentFromBps(150), 1.5);
assert.equal(applicationFeePercentFromBps(250), 2.5);
assert.equal(applicationFeePercentFromBps(1500), 15);
assert.equal(applicationFeePercentFromBps(2000), 15, "clamped to MAX_CONNECT_FEE_BPS (15%)");

// ── subscriptionPeriodEndIso ─────────────────────────────────────────────────

{
  const t1 = Math.floor(Date.parse("2027-02-10T09:00:00Z") / 1000);
  const t2 = Math.floor(Date.parse("2027-03-10T09:00:00Z") / 1000);
  const t3 = Math.floor(Date.parse("2027-04-10T09:00:00Z") / 1000);

  assert.equal(subscriptionPeriodEndIso({ current_period_end: t1 }), "2027-02-10");
  assert.equal(subscriptionPeriodEndIso({ current_period_end: t1, trial_end: t2 }), "2027-03-10", "picks latest between current_period_end and trial_end");
  assert.equal(
    subscriptionPeriodEndIso({
      current_period_end: t1,
      items: { data: [{ current_period_end: t3 }] },
    }),
    "2027-04-10",
    "supports Stripe 2025+ per-item current_period_end",
  );
  assert.equal(subscriptionPeriodEndIso({}), null);
  assert.equal(unixSecToDublinIso(null), null);
  assert.equal(unixSecToDublinIso(0), null);
}

// ── invoiceSubscriptionId ────────────────────────────────────────────────────

assert.equal(invoiceSubscriptionId({ subscription: "sub_classic_1" }), "sub_classic_1");
assert.equal(
  invoiceSubscriptionId({
    subscription: null,
    parent: { subscription_details: { subscription: "sub_2025_2" } },
  }),
  "sub_2025_2",
);
assert.equal(
  invoiceSubscriptionId({
    subscription: "sub_classic_win",
    parent: { subscription_details: { subscription: "sub_2025_fallback" } },
  }),
  "sub_classic_win",
);
assert.equal(invoiceSubscriptionId({}), null);

// ── formatBillingCycleShort ──────────────────────────────────────────────────

assert.equal(formatBillingCycleShort("month", 1), "month");
assert.equal(formatBillingCycleShort("week", 4), "4 weeks");
assert.equal(formatBillingCycleShort("year", 2), "2 years");
assert.equal(formatBillingCycleShort("day", 14), "14 days");

console.log("stripe/membershipsModel: all checks passed.");
