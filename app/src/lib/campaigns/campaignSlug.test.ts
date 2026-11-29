// Run: npm test -- src/lib/campaigns/campaignSlug.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { pickFreeSlug } from "./campaignSlug";

test("a free slug is kept as is", () => {
  assert.equal(pickFreeSlug("spring-sale", []), "spring-sale");
  assert.equal(pickFreeSlug("spring-sale", ["summer-sale", "spring-sale-2"]), "spring-sale");
});

test("a taken slug gets the first free number from 2", () => {
  assert.equal(pickFreeSlug("spring-sale", ["spring-sale"]), "spring-sale-2");
  assert.equal(pickFreeSlug("spring-sale", ["spring-sale", "spring-sale-2", "spring-sale-3"]), "spring-sale-4");
});

test("a gap in the numbers is filled", () => {
  assert.equal(pickFreeSlug("spring-sale", ["spring-sale", "spring-sale-3"]), "spring-sale-2");
});

test("a name that already ends in a number is numbered after it", () => {
  assert.equal(pickFreeSlug("summer-2026", ["summer-2026"]), "summer-2026-2");
});
