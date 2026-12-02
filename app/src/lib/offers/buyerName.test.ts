// Run: npm test -- src/lib/offers/buyerName.test.ts
//
// The buyer's name on an online offer checkout: the typed "Full name" field
// wins, the payment's own name is the fallback, and nothing gives "".
import assert from "node:assert/strict";

import { checkoutBuyerName, NAME_FIELD, NAME_FIELD_KEY } from "./buyerName";

let passed = 0;
function check(name: string, cond: boolean) {
  assert.ok(cond, name);
  passed++;
}

const typed = (value: string | null) => [{ key: NAME_FIELD_KEY, text: { value } }];

check("the typed name wins over the card's", checkoutBuyerName({ custom_fields: typed("Ann Example"), customer_details: { name: "A EXAMPLE" } }) === "Ann Example");
check("a payment with no name (Klarna) uses the typed one", checkoutBuyerName({ custom_fields: typed("Ann Example"), customer_details: { name: null } }) === "Ann Example");
check("a session from before the field falls back to the card's name", checkoutBuyerName({ customer_details: { name: "Ann Example" } }) === "Ann Example");
check("an empty typed value falls back to the card's name", checkoutBuyerName({ custom_fields: typed("  "), customer_details: { name: "Ann Example" } }) === "Ann Example");
check("spaces are tidied", checkoutBuyerName({ custom_fields: typed("  Ann   Example ") }) === "Ann Example");
check("another custom field is ignored", checkoutBuyerName({ custom_fields: [{ key: "other", text: { value: "Not a name" } }] }) === "");
check("no name anywhere gives an empty string", checkoutBuyerName({}) === "");
check("the field is required text with Stripe's key rules", NAME_FIELD.type === "text" && /^[a-zA-Z0-9]+$/.test(NAME_FIELD.key) && !("optional" in NAME_FIELD));
check("the label fits Stripe's 50 characters", NAME_FIELD.label.custom.length <= 50);

console.log(`buyerName: ${passed} checks passed.`);
