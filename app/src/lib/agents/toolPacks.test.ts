// Run: npm test -- src/lib/agents/toolPacks.test.ts
import assert from "node:assert/strict";
import type Anthropic from "@anthropic-ai/sdk";

import {
  ENABLE_TOOL_PACK_NAME,
  TOOL_PACKS,
  applyEnableToolPack,
  detectRelevantPacks,
  partitionToolsForTurn,
  type ToolPackKey,
} from "./toolPacks";

function fakeTool(name: string): Anthropic.Tool {
  return { name, description: `Tool ${name}`, input_schema: { type: "object", properties: {} } };
}

// 1. Small tool slices (<40 tools) are left completely untouched (preserves narrow tests/specialists).
{
  const small = [fakeTool("business_overview"), fakeTool("list_ad_campaigns")];
  const res = partitionToolsForTurn(small, new Set());
  assert.equal(res.activeTools.length, 2);
  assert.deepEqual(res.deferredPacks, []);
  assert.equal(res.promptNote, "");
}

// 2. Full tool list defers all 5 specialist packs when none are matched.
{
  const coreNames = Array.from({ length: 45 }, (_, i) => `core_tool_${i}`);
  const packTools = TOOL_PACKS.flatMap((p) => [...p.toolNames]);
  const all = [...coreNames, ...packTools].map(fakeTool);

  const relevant = detectRelevantPacks([{ role: "user", content: "Who is booked in tomorrow morning?" }]);
  assert.equal(relevant.size, 0, "booking question should not pre-load heavy packs");

  const part = partitionToolsForTurn(all, relevant);
  assert.equal(part.activeTools.length, 46, "45 core tools + 1 enable_tool_pack");
  assert.equal(part.activeTools[part.activeTools.length - 1].name, ENABLE_TOOL_PACK_NAME);
  assert.deepEqual(part.deferredPacks, ["ads", "campaigns", "website", "video_sandbox", "coaching"]);
  assert.ok(part.promptNote.includes("enable_tool_pack"));

  // 3. Calling enable_tool_pack unlocks ONLY requested pack tools that exist in allTools.
  const enabled = new Set<ToolPackKey>(relevant);
  const unlock = applyEnableToolPack(all, enabled, { packs: ["website"] });
  assert.ok(unlock.newlyUnlocked.includes("edit_website_text"));
  assert.ok(!unlock.newlyUnlocked.includes("launch_ad_campaign"));

  const part2 = partitionToolsForTurn(all, enabled);
  assert.ok(part2.activeTools.some((t) => t.name === "edit_website_text"));
  assert.ok(!part2.activeTools.some((t) => t.name === "launch_ad_campaign"));
  assert.deepEqual(part2.deferredPacks, ["ads", "campaigns", "video_sandbox", "coaching"]);
}

// 4. Keyword pre-loading activates only matching pack(s) with zero extra round-trip.
{
  const adsMatch = detectRelevantPacks([{ role: "user", content: "Check our Facebook ads ROAS this week" }]);
  assert.equal(adsMatch.has("ads"), true);
  assert.equal(adsMatch.has("website"), false);
  assert.equal(adsMatch.has("coaching"), false);

  const videoMatch = detectRelevantPacks([{ role: "user", content: "Cut a 45s reel using clinic B-roll" }]);
  assert.equal(videoMatch.has("video_sandbox"), true);
  assert.equal(videoMatch.has("ads"), false);

  const coachMatch = detectRelevantPacks([{ role: "user", content: "Build a 4-day hypertrophy workout program" }]);
  assert.equal(coachMatch.has("coaching"), true);
  assert.equal(coachMatch.has("campaigns"), false);
}

console.log("agents/toolPacks.test.ts: all assertions passed");
