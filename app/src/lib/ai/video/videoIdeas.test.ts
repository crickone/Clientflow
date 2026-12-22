// Run: npm test -- src/lib/ai/video/videoIdeas.test.ts
import assert from "node:assert/strict";
import Database from "better-sqlite3";

import {
  coerceVideoIdea,
  dedupeVideoIdeas,
  extractVideoIdeaObjects,
  formatInventoryForPrompt,
  similarVideoHooks,
  videoIdeaToTopic,
  type VideoIdea,
} from "./videoIdeas.model";
import {
  deleteVideoIdea,
  deleteVideoIdeaBatch,
  listUsedVideoHooks,
  listVideoIdeaBatches,
  listVideoIdeas,
  markVideoIdeaUsed,
  recordVideoIdeaBatch,
  saveVideoIdea,
  videoHooksToAvoid,
} from "@/lib/content-studio/videoIdeaLibrary";
import type { TenantDb } from "@/lib/db/tenant";

// 1. Extraction handles fenced & truncated JSON
{
  const truncated =
    '```json\n{"ideas":[{"pillar":"HBOT","hook":"What 60 minutes in a chamber actually does","teaches":"Pressure dissolves oxygen into plasma.","visualPlan":"HBOT chamber arrival and interior clips","basis":"Henry\'s law","style":"voiceover","targetSeconds":32},{"pillar":"Infrared","hook":"Cut mid-way';
  const raw = extractVideoIdeaObjects(truncated);
  assert.equal(raw.length, 1, "salvages complete object before truncation");
  const idea = coerceVideoIdea(raw[0]);
  assert.ok(idea);
  assert.equal(idea.style, "voiceover");
  assert.equal(idea.targetSeconds, 30, "rounds to nearest 5s");
}

// 2. Dedupe catches near-rephrases and respects avoid list
{
  assert.equal(
    similarVideoHooks(
      "Why cold plunge timing matters after heavy lifting",
      "Cold plunge timing after heavy lifting: what actually matters",
    ),
    true,
  );
  const sample: VideoIdea[] = [
    {
      pillar: "Strength",
      hook: "Why bracing beats exhaling on heavy lifts",
      teaches: "Intra-abdominal pressure stabilises the spine.",
      visualPlan: "Deadlift and squat clips from Gym folder",
      basis: "Spinal biomechanics",
      style: "text_music",
      targetSeconds: 20,
    },
    {
      pillar: "Recovery",
      hook: "What actually happens inside a 45-minute HBOT session",
      teaches: "Step-by-step arrival, pressurisation, and relaxation.",
      visualPlan: "HBOT folder arrival and chamber shots",
      basis: "Hyperbaric physiology",
      style: "voiceover",
      targetSeconds: 30,
    },
  ];
  const kept = dedupeVideoIdeas(
    sample,
    ["Why bracing beats exhaling on heavy lifts"],
    6,
  );
  assert.equal(kept.length, 1);
  assert.equal(kept[0].pillar, "Recovery");
}

// 3. videoIdeaToTopic formats rich editable brief
{
  const brief = videoIdeaToTopic({
    hook: "Infrared vs HBOT: which suits sore legs?",
    teaches: "Infrared widens surface vessels; HBOT raises dissolved oxygen.",
    visualPlan: "Split between Infrared and HBOT folders",
    basis: "Vascular vs plasma oxygen mechanisms",
  });
  assert.ok(brief.includes("Infrared vs HBOT"));
  assert.ok(brief.includes("Visuals from library:"));
}

// 4. Inventory prompt formatting
{
  const text = formatInventoryForPrompt({
    videoCount: 14,
    photoCount: 20,
    videoFolders: [{ name: "HBOT", count: 8, samples: ["HBOT - 01", "HBOT - 02"] }],
    photoFolders: [{ name: "Clinic", count: 20, samples: ["Reception"] }],
  });
  assert.ok(text.includes("14 video clips, 20 photos"));
  assert.ok(text.includes("- HBOT: 8 clips"));
}

// 5. SQLite persistence (batches, saved, used hooks, avoid ledger)
{
  const sqlite = new Database(":memory:");
  const fakeDb = { $client: sqlite } as unknown as TenantDb;
  const idea: VideoIdea = {
    pillar: "HBOT",
    hook: "First-timer guide to hyperbaric oxygen",
    teaches: "Shows arrival, ear-popping equalisation, and reading inside.",
    visualPlan: "HBOT folder clips",
    basis: "Clinic walkthrough",
    style: "voiceover",
    targetSeconds: 30,
  };

  const batch = recordVideoIdeaBatch([idea], fakeDb);
  assert.ok(batch && batch.id > 0);
  assert.equal(listVideoIdeaBatches(fakeDb).length, 1);
  assert.ok(videoHooksToAvoid(20, fakeDb).includes(idea.hook));

  const saved = saveVideoIdea(idea, fakeDb);
  assert.ok(saved && saved.status === "saved");
  assert.equal(listVideoIdeas(fakeDb).length, 1);

  markVideoIdeaUsed(idea.hook, fakeDb);
  assert.ok(listUsedVideoHooks(fakeDb).includes(idea.hook));
  assert.equal(listVideoIdeas(fakeDb)[0].status, "used");

  deleteVideoIdea(saved.id, fakeDb);
  assert.equal(listVideoIdeas(fakeDb).length, 0);

  deleteVideoIdeaBatch(batch.id, fakeDb);
  assert.equal(listVideoIdeaBatches(fakeDb).length, 0);
  sqlite.close();
}

console.log("ai/video/videoIdeas.test.ts: all assertions passed");
