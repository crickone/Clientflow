// Run: npm test -- src/lib/adonis/outcomeMemoryModel.test.ts
import assert from "node:assert/strict";

import {
  buildOutcomeMemory,
  cleanVerifiedReason,
  formatOutcomeMemoryPromptSection,
  type OutcomeActionLike,
} from "./outcomeMemoryModel";

const NOW = Date.parse("2026-12-03T12:00:00Z");
const DAY = 86_400_000;

// 1. Empty rows -> empty summary and empty prompt section (zero prompt bloat for new studios).
{
  const empty = buildOutcomeMemory([], NOW);
  assert.equal(empty.totalExecuted, 0);
  assert.equal(empty.totalVerifiedCount, 0);
  assert.equal(empty.totalVerifiedValueCents, 0);
  assert.equal(empty.routineStats.length, 0);
  assert.equal(empty.winningExamples.length, 0);
  assert.equal(empty.avoidPatterns.length, 0);
  assert.equal(formatOutcomeMemoryPromptSection(empty), "");
}

// 2. Strips internal anti-double-claim [ref:...] tags cleanly.
{
  assert.equal(cleanVerifiedReason("Booked Sports Massage [ref:appt:99]"), "Booked Sports Massage");
  assert.equal(cleanVerifiedReason("Paid €65 [ref:payment:14]"), "Paid €65");
  assert.equal(cleanVerifiedReason(null), "Verified booking");
}

// 3. Aggregates 60-day verified conversions, redacts PII on winning messages, ignores >60d rows, flags >=40% dismissal over >=4 items.
{
  const rows: OutcomeActionLike[] = [
    // Verified win (uses editedText when edited_approved, redacts email + phone)
    {
      id: 1,
      domain: "slot_fill_outreach",
      status: "edited_approved",
      title: "Offer 4pm slot to Sarah",
      previewText: "Original draft",
      editedText: "Hey Sarah, a 4pm sports massage opened up tomorrow. Call 0871234567 or email sarah@example.com to grab it?",
      verifiedValueCents: 7500,
      verifiedReason: "Booked Sports Massage [ref:appt:101]",
      verifiedAt: NOW - 2 * DAY,
      createdAt: NOW - 3 * DAY,
      executedAt: NOW - 3 * DAY,
    },
    // Second verified win (higher value -> sorts first)
    {
      id: 2,
      domain: "lead_rescue",
      status: "approved",
      title: "Follow up with Liam",
      previewText: "Hey Liam, we have two intro spots left this Thursday evening — want me to hold 6pm for you?",
      verifiedValueCents: 15000,
      verifiedReason: "Converted to 3-pack [ref:payment:55]",
      verifiedAt: NOW - 1 * DAY,
      createdAt: NOW - 2 * DAY,
      executedAt: NOW - 2 * DAY,
    },
    // Executed but not verified yet
    {
      id: 3,
      domain: "slot_fill_outreach",
      status: "auto_executed",
      title: "Offer 2pm slot",
      previewText: "Hey Mark, 2pm opened today.",
      createdAt: NOW - 4 * DAY,
      executedAt: NOW - 4 * DAY,
    },
    // Too old (75 days ago) — must be excluded
    {
      id: 4,
      domain: "slot_fill_outreach",
      status: "approved",
      title: "Old slot win",
      previewText: "Old message",
      verifiedValueCents: 9000,
      verifiedReason: "Old booking [ref:appt:1]",
      verifiedAt: NOW - 70 * DAY,
      createdAt: NOW - 75 * DAY,
      executedAt: NOW - 75 * DAY,
    },
    // High dismissal pattern: 3 dismissed + 2 executed = 60% dismissed across 5 decided (>= 4)
    { id: 5, domain: "churn_recovery", status: "dismissed", title: "Win back A", previewText: "p", createdAt: NOW - 5 * DAY },
    { id: 6, domain: "churn_recovery", status: "dismissed", title: "Win back B", previewText: "p", createdAt: NOW - 6 * DAY },
    { id: 7, domain: "churn_recovery", status: "dismissed", title: "Win back C", previewText: "p", createdAt: NOW - 7 * DAY },
    { id: 8, domain: "churn_recovery", status: "approved", title: "Win back D", previewText: "p", createdAt: NOW - 8 * DAY, executedAt: NOW - 8 * DAY },
    { id: 9, domain: "churn_recovery", status: "approved", title: "Win back E", previewText: "p", createdAt: NOW - 9 * DAY, executedAt: NOW - 9 * DAY },
    // Small dismissal sample: 2 dismissed out of 2 (< 4) -> must NOT trigger avoid pattern
    { id: 10, domain: "review_replies", status: "dismissed", title: "Rev 1", previewText: "p", createdAt: NOW - 2 * DAY },
    { id: 11, domain: "review_replies", status: "dismissed", title: "Rev 2", previewText: "p", createdAt: NOW - 3 * DAY },
  ];

  const summary = buildOutcomeMemory(rows, NOW);
  assert.equal(summary.totalExecuted, 5, "counts only 60d executed actions (excludes 75d row)");
  assert.equal(summary.totalVerifiedCount, 2, "counts 2 verified wins within 60d");
  assert.equal(summary.totalVerifiedValueCents, 22500, "sums verified revenue (7500 + 15000)");

  // Winning examples ordered by verified value desc, PII redacted, [ref:...] stripped.
  assert.equal(summary.winningExamples.length, 2);
  assert.equal(summary.winningExamples[0].id, 2, "highest value win comes first");
  assert.equal(summary.winningExamples[0].verifiedReason, "Converted to 3-pack");
  assert.equal(summary.winningExamples[1].id, 1);
  assert.ok(summary.winningExamples[1].messageSnippet.includes("[phone]"), "phone number redacted");
  assert.ok(summary.winningExamples[1].messageSnippet.includes("[email]"), "email redacted");
  assert.ok(!summary.winningExamples[1].messageSnippet.includes("0871234567"));
  assert.ok(!summary.winningExamples[1].messageSnippet.includes("sarah@example.com"));

  // Avoid pattern triggers for churn_recovery (3/5 = 60%) and NOT review_replies (2/2 < 4).
  assert.equal(summary.avoidPatterns.length, 1);
  assert.equal(summary.avoidPatterns[0].domain, "churn_recovery");
  assert.ok(summary.avoidPatterns[0].note.includes("60%"));

  // Prompt formatting includes verified wins, winning snippets, and dismissal caution.
  const prompt = formatOutcomeMemoryPromptSection(summary);
  assert.ok(prompt.includes("WHAT CONVERTS AT THIS STUDIO"));
  assert.ok(prompt.includes("Lead follow-up: 1 verified booking (EUR 150)"));
  assert.ok(prompt.includes("Open slot fill: 1 verified booking (EUR 75)"));
  assert.ok(prompt.includes("want me to hold 6pm for you?"));
  assert.ok(prompt.includes("Member win-back: Dismissed 60%"));
}

console.log("outcomeMemoryModel.test.ts: all assertions passed");
