// Run: npm test -- src/lib/leads/sameEnquiryModel.test.ts
//
// The same-enquiry rule: same email (any case) or same phone (local or
// international form), created in the last 24 hours, on the board unless
// asked, newest first. Older leads and other people never match.
import assert from "node:assert/strict";

import { DM_LEAD_SOURCES, SAME_ENQUIRY_WINDOW_MS, sameEnquiryLead, type EnquiryCandidate } from "./sameEnquiryModel";
// The one email and phone normaliser for people (lib/people/samePersonModel.ts).
import { emailKey, personPhoneKey as phoneKey } from "../people/samePersonModel";

const NOW = Date.parse("2030-03-04T12:00:00Z");
const HOUR = 60 * 60 * 1000;
let n = 0;
const eq = (a: unknown, b: unknown, msg: string) => {
  assert.deepEqual(a, b, msg);
  n++;
};

const lead = (over: Partial<EnquiryCandidate> & { id: number }): EnquiryCandidate => ({
  email: null,
  phone: null,
  inboxOnly: false,
  createdAt: NOW - HOUR,
  source: "facebook",
  ...over,
});

eq(emailKey("  Someone@Example.TEST "), "someone@example.test", "email trimmed and lower case");
eq(emailKey("not an email"), "", "a non-address is no key");
eq(phoneKey("087 000 0021"), phoneKey("+353870000021"), "local and international phone forms match");
eq(phoneKey("12"), "", "a short number is no key");

const form = lead({ id: 1, email: "person@example.test", phone: "+353870000021" });
eq(sameEnquiryLead({ email: "PERSON@example.test" }, [form], { now: NOW })?.id, 1, "same email, any case");
eq(sameEnquiryLead({ phone: "087 000 0021" }, [form], { now: NOW })?.id, 1, "same phone, local form");
eq(sameEnquiryLead({ email: "other@example.test", phone: "087 000 0099" }, [form], { now: NOW }), null, "a different person");
eq(sameEnquiryLead({}, [form], { now: NOW }), null, "no details, no match");
const filler = lead({ id: 5, phone: "000 000 0000" });
eq(sameEnquiryLead({ phone: "0000000000" }, [filler], { now: NOW }), null, "a filler number names nobody, so it pairs nothing");

const old = lead({ id: 2, email: "person@example.test", createdAt: NOW - SAME_ENQUIRY_WINDOW_MS - 1, source: "gohighlevel" });
eq(sameEnquiryLead({ email: "person@example.test" }, [old], { now: NOW }), null, "a lead older than 24 hours does not count");
eq(sameEnquiryLead({ email: "person@example.test" }, [old, form], { now: NOW })?.id, 1, "the recent one wins over an old one");

const newer = lead({ id: 3, phone: "0870000021", createdAt: NOW - 60_000 });
eq(sameEnquiryLead({ email: "person@example.test", phone: "+353 87 000 0021" }, [form, newer], { now: NOW })?.id, 3, "newest wins");
eq(sameEnquiryLead({ phone: "0870000021" }, [newer], { now: NOW, excludeId: 3 }), null, "the lead itself is skipped");

const inbox = lead({ id: 4, email: "dm@example.test", inboxOnly: true, source: "messenger" });
eq(sameEnquiryLead({ email: "dm@example.test" }, [inbox], { now: NOW }), null, "Inbox-only conversations are skipped by default");
eq(sameEnquiryLead({ email: "dm@example.test" }, [inbox], { now: NOW, includeInboxOnly: true, sources: DM_LEAD_SOURCES })?.id, 4, "unless asked for");
eq(sameEnquiryLead({ email: "person@example.test" }, [form], { now: NOW, includeInboxOnly: true, sources: DM_LEAD_SOURCES }), null, "the source filter holds");

console.log(`same enquiry: ${n} checks passed.`);
