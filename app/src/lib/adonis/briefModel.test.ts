// Run: npm test -- src/lib/adonis/briefModel.test.ts
import assert from "node:assert/strict";

import type { ChatExchange } from "@/components/adonis/chat/exchanges";
import { buildMorningBrief, collectCockpitPanel } from "./briefModel";

// 1. Morning Brief with active attention items (admin view).
const activeCards = buildMorningBrief(
  { leadsWaiting: 4, draftsToApprove: 2, salesCents: 14900, salesCount: 3 },
  "Optimal Health",
);
assert.equal(activeCards.length, 3);
assert.equal(activeCards[0].id, "leads");
assert.equal(activeCards[0].tone, "accent");
assert.equal(activeCards[0].metric, "4");
assert.ok(activeCards[0].prompt.includes("4 leads waiting"));
assert.equal(activeCards[1].id, "drafts");
assert.equal(activeCards[1].tone, "warning");
assert.equal(activeCards[1].metric, "2");
assert.ok(activeCards[1].prompt.includes("2 AI drafts"));
assert.equal(activeCards[2].id, "momentum");
assert.ok(activeCards[2].metric.includes("149"));
assert.ok(activeCards[2].subtitle.includes("3 online sales"));

// 2. Morning Brief with zero waiting items + non-admin staff (salesCents: null).
const staffCards = buildMorningBrief(
  { leadsWaiting: 0, draftsToApprove: 0, salesCents: null, salesCount: null },
  "Optimal Health",
);
assert.equal(staffCards.length, 3);
assert.equal(staffCards[0].tone, "neutral");
assert.equal(staffCards[1].tone, "neutral");
assert.equal(staffCards[2].id, "schedule");
assert.ok(staffCards[2].prompt.toLowerCase().includes("today"));

// 3. collectCockpitPanel extracts only open approvals (awaiting/approving) + latest exchange artifacts.
const makeExchange = (overrides: Partial<ChatExchange>): ChatExchange => ({
  key: "q0",
  questionIndex: 0,
  question: "Check leads",
  attached: [],
  replies: [],
  tools: [],
  artifacts: [],
  followups: [],
  startedAt: null,
  durationMs: null,
  ...overrides,
});

const exchanges: ChatExchange[] = [
  makeExchange({
    key: "q0",
    replies: [
      {
        index: 1,
        body: "Done",
        message: {
          role: "assistant",
          content: "Done",
          tools: [],
          artifacts: [],
          pending: { status: "approved", actions: [{ name: "send_dm_reply", input: {}, summary: "Old" }] },
        },
      },
    ],
    artifacts: [{ url: "/api/assistant/download/1", filename: "old.zip", label: "Old posts" }],
  }),
  makeExchange({
    key: "q2",
    replies: [
      {
        index: 3,
        body: "Proposal ready",
        message: {
          role: "assistant",
          content: "Proposal ready",
          tools: ["draft_followup"],
          artifacts: [],
          pending: { status: "awaiting", actions: [{ name: "send_whatsapp", input: {}, summary: "Reply to Sarah" }] },
        },
      },
    ],
    artifacts: [{ url: "/api/assistant/download/2", filename: "winter-hbot.zip", label: "Winter HBOT" }],
  }),
];

const panel = collectCockpitPanel(exchanges);
assert.equal(panel.openApprovals.length, 1);
assert.equal(panel.openApprovals[0].messageIndex, 3);
assert.equal(panel.latestArtifacts.length, 1);
assert.equal(panel.latestArtifacts[0].label, "Winter HBOT");
assert.equal(panel.hasContent, true);

// 4. Stale awaiting cards from earlier exchanges are ignored once a newer exchange exists.
const staleExchanges: ChatExchange[] = [
  makeExchange({
    key: "q0",
    question: "Old turn",
    replies: [
      {
        index: 1,
        body: "Old proposal",
        message: {
          role: "assistant",
          content: "Old proposal",
          tools: [],
          artifacts: [],
          pending: { status: "awaiting", actions: [{ name: "launch_campaign", input: {}, summary: "Old launch" }] },
        },
      },
    ],
  }),
  makeExchange({
    key: "q2",
    question: "Already launched",
    replies: [
      {
        index: 3,
        body: "Campaign is live and scheduled.",
        message: {
          role: "assistant",
          content: "Campaign is live and scheduled.",
          tools: [],
          artifacts: [],
        },
      },
    ],
  }),
];
const settledPanel = collectCockpitPanel(staleExchanges, true);
assert.equal(settledPanel.openApprovals.length, 0, "earlier awaiting proposals do not leak into the rail");
assert.equal(settledPanel.hasContent, true, "campaign checklist still shows in the rail");

// 5. Empty exchanges produce empty panel.
const emptyPanel = collectCockpitPanel([]);
assert.equal(emptyPanel.openApprovals.length, 0);
assert.equal(emptyPanel.latestArtifacts.length, 0);
assert.equal(emptyPanel.hasContent, false);

console.log("briefModel.test.ts: all checks passed.");
