// Run: npm test -- src/lib/people/samePersonModel.test.ts
//
// The same-person rule: a shared email (any case) or phone (local or
// international form) AND compatible first names (equal ignoring case,
// accents, spaces and punctuation; either empty or a placeholder; one a
// prefix of the other, the shorter at least 3 letters). Different first names
// are different people even with the same email or phone. Also the
// re-enquiry rules (reenquiryModel): the column, contact-derived source ids,
// and a lead ad paired with its Messenger copy.
import assert from "node:assert/strict";

import { enquirySourceLabel, isContactDerivedRef, isPairedReenquiry, isParkedColumn, reenquiryMove } from "../leads/reenquiryModel";
import { findSamePerson, firstNameKey, firstNamesCompatible, isBlankValue, isSamePerson, personIndex, personPhoneKey, phoneTail, sharedContact } from "./samePersonModel";

let n = 0;
const eq = (a: unknown, b: unknown, msg: string) => {
  assert.deepEqual(a, b, msg);
  n++;
};

// ── first names ──
eq(firstNameKey("  Mary-Kate O'Neill "), "marykateoneill", "case, spaces and punctuation go");
eq(firstNameKey("Seán"), "sean", "accents go");
eq(firstNameKey("Online"), "", "a placeholder the app writes is empty");
eq(firstNameKey("Unknown"), "", "Unknown is empty");
eq(firstNameKey(null), "", "null is empty");
eq(firstNamesCompatible("Cath", "Catherine"), true, "a prefix is compatible");
eq(firstNamesCompatible("Catherine", "cath"), true, "either way round");
eq(firstNamesCompatible("Sean", "Seán"), true, "accents do not separate people");
eq(firstNamesCompatible("", "Tom"), true, "an empty name is compatible");
eq(firstNamesCompatible("Online", "Tom"), true, "a placeholder is compatible");
eq(firstNamesCompatible("Tom", "Mary"), false, "different names are different people");
eq(firstNamesCompatible("Ann", "Mary Ann"), false, "a name inside another is not a prefix");
eq(firstNamesCompatible("J", "John"), false, "an initial is not a prefix");
eq(firstNamesCompatible("Jo", "John"), false, "two letters are not enough");
eq(firstNamesCompatible("Joh", "John"), true, "three letters are");
eq(firstNamesCompatible("J", "j"), true, "equal short names still match");

// ── contact keys ──
eq(sharedContact({ email: " A@Example.TEST " }, { email: "a@example.test" }), "email", "email any case, trimmed");
eq(sharedContact({ phone: "087 000 0031" }, { phone: "+353 87 000 0031" }), "phone", "local and international phone forms");
eq(sharedContact({ email: "a@example.test" }, { email: "b@example.test" }), null, "different contact details");
eq(personPhoneKey("000 000 0000"), "", "a filler number tells nobody apart");
eq(personPhoneKey("—"), "", "the dash the app writes for no phone");
eq(personPhoneKey("12"), "", "too short");
eq([isBlankValue(" n/A "), isBlankValue("—"), isBlankValue("-"), isBlankValue(""), isBlankValue("0870000031")], [true, true, true, true, false], "placeholder values are blank");
eq(phoneTail("+353 87 000 0031"), "0000031", "the tail for the SQL pre-filter");

// ── the rule ──
eq(isSamePerson({ firstName: "Mary", email: "m@example.test" }, { firstName: "mary", email: "M@example.test" }), true, "same email, same name");
eq(isSamePerson({ firstName: "Tom", email: "m@example.test" }, { firstName: "Mary", email: "m@example.test" }), false, "a partner using the same email is someone else");
eq(isSamePerson({ firstName: "Jack", phone: "0870000031" }, { firstName: "Jill", phone: "+353870000031" }), false, "a family phone shared by two people");
eq(isSamePerson({ firstName: "Mary", phone: "0870000031" }, { firstName: null, phone: "+353870000031" }), true, "a record with no name matches on the phone");
eq(isSamePerson({ firstName: "Mary" }, { firstName: "Mary" }), false, "a name alone is never enough");

// ── several candidates ──
const people = [
  { id: 1, firstName: "Mary", email: "family@example.test", phone: null },
  { id: 2, firstName: "Tom", email: "family@example.test", phone: null },
  { id: 3, firstName: null, email: null, phone: "0870000032" },
  { id: 4, firstName: "Thomas", email: null, phone: "0870000032" },
];
eq(findSamePerson({ firstName: "Tom", email: "family@example.test" }, people)?.id, 2, "the household member with the same name");
eq(findSamePerson({ firstName: "Anne", email: "family@example.test" }, people), null, "nobody in the household is Anne");
eq(findSamePerson({ firstName: "Thomas", phone: "+353870000032" }, people)?.id, 4, "an exact name beats an empty one");
eq(findSamePerson({ firstName: "Tom", phone: "+353870000032" }, people)?.id, 3, "Tom is not a prefix of Thomas, the unnamed record matches");
eq(findSamePerson({ firstName: "Mary" }, people), null, "no contact details, no match");

// ── the in-memory index ──
type Rec = { id: number; firstName: string | null; email: string | null; phone: string | null };
const ix = personIndex<Rec>([{ id: 1, firstName: "Mary", email: null, phone: "0870000033" }]);
ix.replace({ id: 1, firstName: "Mary", email: "mary@example.test", phone: "0870000033" });
eq(ix.find({ firstName: "Mary", email: "MARY@example.test" })?.email, "mary@example.test", "a filled email is found");
eq(ix.find({ firstName: "Mary", phone: "+353870000033" })?.email, "mary@example.test", "the old key holds the new copy");
ix.add({ id: 2, firstName: "Tom", email: "mary@example.test", phone: null });
eq(ix.find({ firstName: "Tom", email: "mary@example.test" })?.id, 2, "a household member is their own entry");

// ── where a reused lead goes ──
eq(isParkedColumn({ role: "lost", name: "Lost" }, { forCampaign: false }), true, "Lost is not being worked");
eq(isParkedColumn({ role: "lapsed", name: "Lapsed" }, { forCampaign: false }), true, "Lapsed is not being worked");
eq(isParkedColumn({ role: null, systemKey: "nurture", name: "Long-term nurture" }, { forCampaign: false }), true, "Long-term nurture is parked");
eq(isParkedColumn({ role: null, systemKey: "undelivered", name: "Message undelivered" }, { forCampaign: false }), true, "Message undelivered is parked");
eq(isParkedColumn({ role: null, systemKey: null, name: " Holding " }, { forCampaign: false }), true, "the import's Holding column is parked");
eq(isParkedColumn({ role: null, systemKey: "thinking", name: "Thinking about it" }, { forCampaign: false }), false, "Thinking about it is being worked");
eq(isParkedColumn({ role: "engaged", name: "Hot lead" }, { forCampaign: true }), false, "a hot lead is being worked");
eq(isParkedColumn({ role: "won", name: "Sale" }, { forCampaign: false }), false, "a customer enquiring in general stays a customer");
eq(isParkedColumn({ role: "won", name: "Sale" }, { forCampaign: true }), true, "a customer answering a campaign is a new sale to work");
eq(isParkedColumn({ role: "repeat", name: "Repeat customer" }, { forCampaign: true }), true, "a repeat customer too");
eq(reenquiryMove({ stage: { role: "booked", name: "Consultation booked" }, otherBoard: true, forCampaign: true }), "move", "another board than the one asked for: moved");
eq(reenquiryMove({ stage: { role: "booked", name: "Consultation booked" }, otherBoard: false, forCampaign: true }), "stay", "open on the same board: stays");
eq(enquirySourceLabel("facebook"), "a Facebook lead form", "source label");
eq(enquirySourceLabel("zapier"), "zapier", "an unknown source is named as it is");

// ── source ids built from contact details ──
eq(["website:a@example.test", "landing:4:a@example.test", "checkout:2:a@example.test", "wa:353870000031", "email:a@example.test"].map(isContactDerivedRef), [true, true, true, true, true], "contact-derived ids");
eq(["1990000000000001", "123456:987654", "offer:12", "ghl-c-1", null].map(isContactDerivedRef), [false, false, false, false, false], "provider ids");

// ── a lead ad and its Messenger copy ──
const H = 60 * 60 * 1000;
eq(isPairedReenquiry("facebook", { source: "messenger", at: 0 }, 2 * H, 24 * H), true, "a lead ad after its Messenger copy");
eq(isPairedReenquiry("instagram", { source: "facebook", at: 0 }, 2 * H, 24 * H), true, "an Instagram copy after the lead ad");
eq(isPairedReenquiry("facebook", { source: "facebook", at: 0 }, 2 * H, 24 * H), false, "two lead ads are two enquiries");
eq(isPairedReenquiry("website", { source: "messenger", at: 0 }, 2 * H, 24 * H), false, "a website form is its own enquiry");
eq(isPairedReenquiry("facebook", { source: "messenger", at: 0 }, 25 * H, 24 * H), false, "outside the 24 hours");

console.log(`same person: ${n} checks passed.`);
