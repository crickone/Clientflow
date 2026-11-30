// Run: npm test -- src/lib/payments/redemptionModel.test.ts
import assert from "node:assert/strict";
import { codeEnding, euroShort, packageRedemption, redemptionText, shortDay, voucherRedemption } from "./redemptionModel";

let n = 0;
const ok = (c: boolean, m: string) => {
  assert.ok(c, m);
  n++;
};

ok(shortDay("2026-11-29") === "29 Nov" && shortDay("2026-01-05") === "5 Jan" && shortDay("") === "", "short day");
ok(euroShort(64) === "€64" && euroShort(64.5) === "€64.50" && euroShort(0) === "€0", "whole euros drop the cents");

const online = packageRedemption({ name: "Black Friday: Lymphatic drainage", pricePaidEur: 64, purchaseDate: "2026-11-29", how: "online" });
ok(online.method === "Prepaid session", "method");
ok(redemptionText(online) === "Prepaid session · Black Friday: Lymphatic drainage, €64 paid online 29 Nov", "online package line");
ok(packageRedemption({ name: "5 sessions", pricePaidEur: 250, purchaseDate: "2026-10-02", how: "card" }).detail === "5 sessions, €250 paid by card 2 Oct", "desk package line");
ok(packageRedemption({ name: "5 sessions", pricePaidEur: 250, purchaseDate: "2026-10-02", how: null }).detail === "5 sessions, €250 paid 2 Oct", "unknown method is left out");
ok(redemptionText(packageRedemption(null)) === "Prepaid session", "no package row: just the method");

ok(codeEnding("ABCD-1234") === "1234" && codeEnding("AB") === "AB", "voucher code ending");
ok(
  voucherRedemption({ code: "GV-XXXX-9876", valueEur: 50, purchaseDate: "2026-11-29", how: "online" }).detail === "Gift voucher ending 9876, €50 paid online 29 Nov",
  "voucher line",
);

console.log(`redemptionModel: ${n} checks passed.`);
