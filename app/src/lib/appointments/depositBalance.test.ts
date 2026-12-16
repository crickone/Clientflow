// Run: npm test -- src/lib/appointments/depositBalance.test.ts
import assert from "node:assert/strict";

import { compactEur, depositStatusOf } from "./depositBalance";
import { bookingEntries, bookingProblem, EMPTY_NEW_PACKAGE, type BookingDraft } from "../booking/bookingPayload";
import { summaryMoney } from "../booking/summaryModel";

let passed = 0;
const ok = (name: string, cond: boolean) => {
  assert.ok(cond, name);
  passed++;
};

// 1. depositStatusOf
{
  const partial = depositStatusOf({
    status: "scheduled",
    totalPriceEur: 80,
    paidEur: 20,
  });
  ok("deposit partial: isPartial true", partial.isPartial === true);
  ok("deposit partial: balance 60", partial.balanceDueEur === 60);

  const settled = depositStatusOf({
    status: "scheduled",
    totalPriceEur: 80,
    paidEur: 80,
  });
  ok("deposit paid in full: isPartial false", settled.isPartial === false && settled.balanceDueEur === 0);

  const cancelled = depositStatusOf({
    status: "cancelled",
    totalPriceEur: 80,
    paidEur: 20,
  });
  ok("cancelled deposit: isPartial false", cancelled.isPartial === false);

  const normalUnpaid = depositStatusOf({
    status: "scheduled",
    totalPriceEur: 80,
    paidEur: 0,
  });
  ok("unpaid / prepaid package (paidEur 0): isPartial false", normalUnpaid.isPartial === false);

  ok("compactEur integer", compactEur(50) === "€50");
  ok("compactEur cents", compactEur(42.5) === "€42.50");
}

// 2. bookingProblem + bookingEntries + summaryMoney for deposit
{
  const baseDraft: BookingDraft = {
    clientMode: "existing",
    clientId: 7,
    walkIn: { firstName: "", lastName: "", email: "", phone: "" },
    therapyIds: [1],
    date: "2026-12-20",
    startTime: "10:00",
    durationMinutes: 60,
    priceEur: 80,
    paymentMethod: "deposit",
    packageMode: "existing",
    packageId: null,
    newPackage: EMPTY_NEW_PACKAGE,
    voucherCode: "",
    secondaryPaymentMethod: null,
    depositAmountEur: 25,
    depositMethod: "card",
    notes: "",
  };
  const vocab = { service: "Therapy", member: "Client" };

  ok("valid deposit has no problem", bookingProblem(baseDraft, vocab) === null);
  ok("zero deposit is rejected", bookingProblem({ ...baseDraft, depositAmountEur: 0 }, vocab) !== null);
  ok("deposit >= price is rejected", bookingProblem({ ...baseDraft, depositAmountEur: 80 }, vocab) !== null);

  const entries = new Map(bookingEntries(baseDraft));
  ok("entries keeps full totalPriceEur", entries.get("totalPriceEur") === "80");
  ok("entries sends paymentMethod=deposit", entries.get("paymentMethod") === "deposit");
  ok("entries sends depositAmountEur", entries.get("depositAmountEur") === "25");
  ok("entries sends depositMethod", entries.get("depositMethod") === "card");

  const money = summaryMoney({
    listPrice: 80,
    price: 80,
    paymentMethod: "deposit",
    packageMode: "existing",
    pkg: null,
    newPackage: null,
    voucher: null,
    secondaryMethod: "card",
    depositAmountEur: 25,
    depositMethod: "card",
  });
  ok("summaryMoney deposit shows full price", money.value === 80);
  ok("summaryMoney deposit note mentions paid and balance", money.note.includes("€25") && money.note.includes("€55"));
}

console.log(`depositBalance.test.ts: all ${passed} assertions passed`);
