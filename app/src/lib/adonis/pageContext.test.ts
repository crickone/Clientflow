// Run: npm test -- src/lib/adonis/pageContext.test.ts
import assert from "node:assert/strict";

import { getVocab } from "@/lib/vocabulary";
import { resolvePageContext } from "./pageContext";

const clinic = getVocab("clinic");
const gym = getVocab("gym");

// Schedule contexts adapt to clinic vs gym vocabulary.
const apptCtx = resolvePageContext("/appointments", clinic);
assert.equal(apptCtx.label, "Schedule");
assert.equal(apptCtx.suggestions.length, 3);
assert.ok(apptCtx.suggestions.some((s) => s.toLowerCase().includes("slot") || s.toLowerCase().includes("no-show")));

const ttCtx = resolvePageContext("/timetable", gym);
assert.equal(ttCtx.label, "Timetable");
assert.equal(ttCtx.suggestions.length, 3);
assert.ok(ttCtx.suggestions.some((s) => s.toLowerCase().includes("class")));

// Inbox & Leads contexts.
const inboxCtx = resolvePageContext("/communication", clinic);
assert.equal(inboxCtx.label, "Inbox");
assert.ok(inboxCtx.suggestions.some((s) => s.toLowerCase().includes("reply") || s.toLowerCase().includes("waiting")));

const leadsCtx = resolvePageContext("/leads", clinic);
assert.equal(leadsCtx.label, "Leads");
assert.ok(leadsCtx.suggestions.some((s) => s.toLowerCase().includes("lead")));

// Ads & Growth contexts.
const adsCtx = resolvePageContext("/marketing/ads", clinic);
assert.equal(adsCtx.label, "Meta Ads");
assert.ok(adsCtx.suggestions.some((s) => s.toLowerCase().includes("ad")));

const csCtx = resolvePageContext("/content-studio/images", clinic);
assert.equal(csCtx.label, "Content Studio");

// People uses venue vocabulary (Clients vs Members).
const clinicPeople = resolvePageContext("/clients/42", clinic);
assert.equal(clinicPeople.label, "Clients");
assert.ok(clinicPeople.suggestions.some((s) => s.toLowerCase().includes("client")));

const gymPeople = resolvePageContext("/clients", gym);
assert.equal(gymPeople.label, "Members");
assert.ok(gymPeople.suggestions.some((s) => s.toLowerCase().includes("member")));

// Commerce & Fallback.
const commerceCtx = resolvePageContext("/vouchers", clinic);
assert.equal(commerceCtx.label, "Commerce");

const homeCtx = resolvePageContext("/dashboard", clinic);
assert.equal(homeCtx.label, "Overview");
assert.equal(homeCtx.suggestions.length, 3);

console.log("pageContext.test.ts: all checks passed.");
