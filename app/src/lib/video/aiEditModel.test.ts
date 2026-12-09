// Run: npm test -- src/lib/video/aiEditModel.test.ts
import assert from "node:assert/strict";

import type { Transcript, TranscriptWord } from "@/lib/ai/transcribe";
import {
  applyAiVideoEditPlan,
  parseAiVideoEditPlanJson,
  stripFillerSegments,
  type AiVideoEditPlan,
  type ProjectEditableFields,
} from "./aiEditModel";
import { DEFAULT_VIDEO_EDIT_CONFIG, type VideoEditConfig } from "./styleModel";
import { outputDuration, type MainSegment, type TimelineDoc } from "./timeline";

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed++;
}

const sampleTranscript: Transcript = {
  language: "en",
  durationSeconds: 18,
  text: "Hi I'm Aoife. Um welcome to the clinic. Most people feel the difference after three sessions.",
  segments: [
    { id: 0, start: 0.0, end: 4.0, text: "Hi, I'm Aoife." },
    { id: 1, start: 4.0, end: 10.5, text: "Um, welcome to the clinic, uh, today." },
    { id: 2, start: 10.5, end: 17.5, text: "Most people feel the difference after three sessions." },
  ],
  words: [
    { word: "Hi,", start: 0.6, end: 0.9 },
    { word: "I'm", start: 0.95, end: 1.2 },
    { word: "Aoife.", start: 1.25, end: 1.8 },
    { word: "Um,", start: 4.2, end: 4.6 },
    { word: "welcome", start: 4.8, end: 5.3 },
    { word: "to", start: 5.35, end: 5.5 },
    { word: "the", start: 5.55, end: 5.7 },
    { word: "clinic,", start: 5.75, end: 6.2 },
    { word: "uh,", start: 6.4, end: 6.8 },
    { word: "today.", start: 7.0, end: 7.5 },
    { word: "Most", start: 11.0, end: 11.4 },
    { word: "people", start: 11.45, end: 11.9 },
    { word: "feel", start: 12.0, end: 12.3 },
    { word: "the", start: 12.35, end: 12.5 },
    { word: "difference", start: 12.55, end: 13.2 },
    { word: "after", start: 13.3, end: 13.7 },
    { word: "three", start: 13.75, end: 14.1 },
    { word: "sessions.", start: 14.15, end: 14.9 },
  ],
};

const baseFields: ProjectEditableFields = {
  captionFont: "Arial Black",
  musicFilename: null,
  musicVolume: 0.18,
  showIntroOutro: false,
  introDurationSec: 2,
};

const validFonts = ["Arial Black", "Inter", "Georgia", "Clash Display Variable"];
const validMusic = ["ambient-calm.mp3", "upbeat-gym.mp3"];
const validBroll = [
  { id: 10, durationSeconds: 5.0, bestStartSec: 0.5 },
  { id: 11, durationSeconds: 3.0, bestStartSec: 0.2 },
  { id: 12, durationSeconds: 4.0, bestStartSec: 1.0 },
];

// ── stripFillerSegments ────────────────────────────────────────────────────

check("stripFillerSegments removes isolated fillers and keeps real words intact", () => {
  const words: TranscriptWord[] = [
    { word: "Hello", start: 0.1, end: 0.5 },
    { word: "um,", start: 0.7, end: 1.1 },
    { word: "umbrella", start: 1.3, end: 1.8 },
    { word: "human", start: 1.85, end: 2.3 },
    { word: "UH...", start: 2.5, end: 2.9 },
    { word: "after", start: 3.1, end: 3.5 },
    { word: "her", start: 3.55, end: 3.8 },
  ];
  const segs = stripFillerSegments(words, [{ sourceStart: 0, sourceEnd: 4.0 }], 4.0);
  assert.equal(segs.length, 3, "split around two fillers into three kept ranges");
  // Ensure fillers (0.7..1.1 and 2.5..2.9) are excluded from every kept range
  for (const s of segs) {
    assert.ok(!(s.sourceStart < 0.9 && s.sourceEnd > 0.9), "midpoint of 'um' must be cut out");
    assert.ok(!(s.sourceStart < 2.7 && s.sourceEnd > 2.7), "midpoint of 'uh' must be cut out");
  }
  // Real words containing filler substrings ("umbrella", "human", "after", "her") stay covered
  for (const keep of ["Hello", "umbrella", "human", "after", "her"]) {
    const w = words.find((x) => x.word === keep)!;
    const mid = (w.start + w.end) / 2;
    assert.ok(
      segs.some((s) => mid >= s.sourceStart && mid <= s.sourceEnd),
      `real word "${keep}" must remain kept`,
    );
  }
});

check("stripFillerSegments tightens silences >= 0.45s to ~0.12s breaths and preserves shorter pauses", () => {
  const words: TranscriptWord[] = [
    { word: "First", start: 0.1, end: 0.5 },
    { word: "line", start: 0.8, end: 1.2 }, // 0.30s pause (< 0.45s) -> kept intact
    { word: "Second", start: 2.2, end: 2.6 }, // 1.00s pause (>= 0.45s) -> tightened
    { word: "line", start: 2.7, end: 3.1 },
  ];
  const segs = stripFillerSegments(words, [{ sourceStart: 0, sourceEnd: 3.3 }], 3.3);
  assert.equal(segs.length, 2, "only the >= 0.45s silence splits the segment");
  assert.equal(segs[0].sourceStart, 0);
  assert.equal(segs[0].sourceEnd, 1.26, "0.06s trailing breath after 'line'");
  assert.equal(segs[1].sourceStart, 2.14, "0.06s leading breath before 'Second'");
  assert.equal(segs[1].sourceEnd, 3.3);
});

check("stripFillerSegments trims leading and trailing dead air >= 0.45s and opening fillers", () => {
  const words: TranscriptWord[] = [
    { word: "Er,", start: 0.9, end: 1.2 },
    { word: "welcome", start: 1.4, end: 1.9 },
    { word: "back", start: 2.0, end: 2.4 },
  ];
  const segs = stripFillerSegments(words, [{ sourceStart: 0, sourceEnd: 5.0 }], 5.0);
  assert.equal(segs.length, 1);
  assert.ok(segs[0].sourceStart >= 1.2, "opening filler 'Er' removed");
  assert.ok(segs[0].sourceStart <= 1.4, "does not clip 'welcome'");
  assert.ok(segs[0].sourceEnd >= 2.4 && segs[0].sourceEnd <= 2.6, "trailing dead air trimmed");
});

check("stripFillerSegments keeps fillers that heavily overlap adjacent real words", () => {
  const words: TranscriptWord[] = [
    { word: "Start", start: 0.2, end: 0.8 },
    { word: "um", start: 0.65, end: 0.95 }, // overlaps Start by 0.15s
    { word: "finish", start: 1.0, end: 1.5 },
  ];
  const segs = stripFillerSegments(words, [{ sourceStart: 0, sourceEnd: 1.6 }], 1.6);
  assert.equal(segs.length, 1, "overlapping filler is not unsafely cut");
  assert.deepEqual(segs[0], { sourceStart: 0, sourceEnd: 1.6 });
});

check("stripFillerSegments is idempotent and never returns empty for all-filler input", () => {
  const onlyFillers: TranscriptWord[] = [
    { word: "um", start: 0.2, end: 0.6 },
    { word: "uh", start: 1.0, end: 1.4 },
  ];
  const base: MainSegment[] = [{ sourceStart: 0, sourceEnd: 2 }];
  const fallback = stripFillerSegments(onlyFillers, base, 2);
  assert.equal(fallback.length, 1, "falls back cleanly instead of returning empty");

  const once = stripFillerSegments(
    sampleTranscript.words,
    [{ sourceStart: 0, sourceEnd: 18 }],
    18,
  );
  const twice = stripFillerSegments(sampleTranscript.words, once, 18);
  assert.deepEqual(twice, once, "second pass produces identical segments");
});

// ── applyAiVideoEditPlan: sentenceOrder & removeFillers ────────────────────

check("applyAiVideoEditPlan reorders sentences hook-first with word alignment and maxSeconds cap", () => {
  const currentTimeline: TimelineDoc = {
    mainSegments: [{ sourceStart: 0, sourceEnd: 18 }],
    brollInserts: [{ startSec: 12, endSec: 15, brollAssetId: 10, brollStartSec: 0 }],
  };
  const plan: AiVideoEditPlan = {
    summary: "Put the hook sentence first and capped to 6s.",
    changes: ["Hook first"],
    sentenceOrder: [2, 0, 999],
    maxSeconds: 6,
  };
  const res = applyAiVideoEditPlan({
    currentTimeline,
    currentEditConfig: DEFAULT_VIDEO_EDIT_CONFIG,
    currentFields: baseFields,
    transcript: sampleTranscript,
    mainDurationSec: 18,
    mainAssetId: 1,
    validBrollAssets: validBroll,
    validCaptionFonts: validFonts,
    validMusicFilenames: validMusic,
    plan,
  });

  assert.ok(res.timeline.mainSegments.length >= 1);
  // First segment comes from sentence 2 (starts near 11.0 - 0.08 = 10.92)
  assert.equal(res.timeline.mainSegments[0].sourceStart, 10.92);
  assert.ok(outputDuration(res.timeline.mainSegments) <= 6.05);
  // Existing B-roll at 12..15s was out of bounds of the new <=6s timeline -> dropped cleanly
  assert.equal(res.timeline.brollInserts.length, 0);
  assert.ok(res.appliedChanges.some((c) => c.includes("story cut")));
});

check("applyAiVideoEditPlan falls back to current mainSegments when sentenceOrder has only unknown IDs", () => {
  const currentTimeline: TimelineDoc = {
    mainSegments: [{ sourceStart: 0, sourceEnd: 10 }],
    brollInserts: [],
  };
  const res = applyAiVideoEditPlan({
    currentTimeline,
    currentEditConfig: DEFAULT_VIDEO_EDIT_CONFIG,
    currentFields: baseFields,
    transcript: sampleTranscript,
    mainDurationSec: 18,
    mainAssetId: 1,
    validBrollAssets: validBroll,
    validCaptionFonts: validFonts,
    validMusicFilenames: validMusic,
    plan: {
      summary: "No valid sentence IDs.",
      changes: [],
      sentenceOrder: [999, 1000],
    },
  });
  assert.deepEqual(res.timeline.mainSegments, currentTimeline.mainSegments);
});

check("applyAiVideoEditPlan combines sentenceOrder and removeFillers cleanly", () => {
  const currentTimeline: TimelineDoc = {
    mainSegments: [{ sourceStart: 0, sourceEnd: 18 }],
    brollInserts: [],
  };
  const res = applyAiVideoEditPlan({
    currentTimeline,
    currentEditConfig: DEFAULT_VIDEO_EDIT_CONFIG,
    currentFields: baseFields,
    transcript: sampleTranscript,
    mainDurationSec: 18,
    mainAssetId: 1,
    validBrollAssets: validBroll,
    validCaptionFonts: validFonts,
    validMusicFilenames: validMusic,
    plan: {
      summary: "Cleaned filler words from sentence 1.",
      changes: ["Removed fillers"],
      sentenceOrder: [1],
      removeFillers: true,
    },
  });
  // Sentence 1 has "Um," (4.2..4.6) and "uh," (6.4..6.8) -> both excised, leaving 2 clean runs
  assert.equal(res.timeline.mainSegments.length, 2);
  for (const s of res.timeline.mainSegments) {
    assert.ok(!(s.sourceStart < 4.4 && s.sourceEnd > 4.4), "'Um' removed");
    assert.ok(!(s.sourceStart < 6.6 && s.sourceEnd > 6.6), "'uh' removed");
  }
});

// ── applyAiVideoEditPlan: B-roll clamping, dedupe & overlap resolution ─────

check("applyAiVideoEditPlan validates, clamps, dedupes, and sorts brollInserts", () => {
  const currentTimeline: TimelineDoc = {
    mainSegments: [{ sourceStart: 0, sourceEnd: 10 }],
    brollInserts: [],
  };
  const res = applyAiVideoEditPlan({
    currentTimeline,
    currentEditConfig: DEFAULT_VIDEO_EDIT_CONFIG,
    currentFields: baseFields,
    transcript: sampleTranscript,
    mainDurationSec: 10,
    mainAssetId: 1,
    validBrollAssets: validBroll,
    validCaptionFonts: validFonts,
    validMusicFilenames: validMusic,
    plan: {
      summary: "Placed B-roll.",
      changes: [],
      brollInserts: [
        // Out of order, exceeds output duration (10s) and asset duration (4s)
        { startSec: 7.0, endSec: 25.0, brollAssetId: 12, brollStartSec: 99, reason: "Closing shot" },
        // Unknown asset ID -> dropped
        { startSec: 1.0, endSec: 3.0, brollAssetId: 999, reason: "Ghost clip" },
        // Valid first cutaway
        { startSec: 2.0, endSec: 5.5, brollAssetId: 10, brollStartSec: 0.5, reason: "Opening shot" },
        // Duplicate asset 10 -> dropped
        { startSec: 5.5, endSec: 6.5, brollAssetId: 10, reason: "Duplicate" },
        // Overlaps with 2.0..5.5 -> trimmed start to 5.5..6.8 (1.3s >= 0.5s, fits asset 11 dur 3s)
        { startSec: 4.8, endSec: 6.8, brollAssetId: 11, brollStartSec: 0.2, reason: "Middle shot" },
      ],
    },
  });

  assert.equal(res.timeline.brollInserts.length, 3);
  assert.deepEqual(
    res.timeline.brollInserts.map((b) => b.brollAssetId),
    [10, 11, 12],
    "sorted by startSec and deduplicated",
  );
  // Strictly non-overlapping and within [0, 10]
  for (let i = 0; i < res.timeline.brollInserts.length; i++) {
    const cur = res.timeline.brollInserts[i];
    assert.ok(cur.startSec >= 0 && cur.endSec <= 10);
    assert.ok(cur.endSec - cur.startSec >= 0.5);
    if (i > 0) {
      assert.ok(cur.startSec >= res.timeline.brollInserts[i - 1].endSec, "no overlap");
    }
  }
  // Asset 12 has duration 4s, clipped to 7..10 (3s), so max brollStartSec = 4 - 3 = 1.0
  assert.equal(res.timeline.brollInserts[2].endSec, 10);
  assert.equal(res.timeline.brollInserts[2].brollStartSec, 1);
});

check("applyAiVideoEditPlan allows explicit empty brollInserts array to clear cutaways", () => {
  const currentTimeline: TimelineDoc = {
    mainSegments: [{ sourceStart: 0, sourceEnd: 10 }],
    brollInserts: [{ startSec: 2, endSec: 4, brollAssetId: 10, brollStartSec: 0 }],
  };
  const res = applyAiVideoEditPlan({
    currentTimeline,
    currentEditConfig: DEFAULT_VIDEO_EDIT_CONFIG,
    currentFields: baseFields,
    transcript: sampleTranscript,
    mainDurationSec: 10,
    mainAssetId: 1,
    validBrollAssets: validBroll,
    validCaptionFonts: validFonts,
    validMusicFilenames: validMusic,
    plan: {
      summary: "Removed all cutaways.",
      changes: [],
      brollInserts: [],
    },
  });
  assert.equal(res.timeline.brollInserts.length, 0);
  assert.ok(res.appliedChanges.includes("Cleared B-roll cutaways"));
});

// ── applyAiVideoEditPlan: stylePatch & fieldsPatch ─────────────────────────

check("applyAiVideoEditPlan merges stylePatch, preserves untouched fields, and honours explicit nulls", () => {
  const startConfig: VideoEditConfig = {
    ...DEFAULT_VIDEO_EDIT_CONFIG,
    colorGrade: "clean_clinical",
    captionStyle: "pill_box",
    captionAccentHex: "#123456",
    hookTitle: "Old Hook",
    lowerThird: { title: "Aoife", subtitle: "Coach", startSec: 1, durationSec: 4 },
    endCard: { enabled: true, headline: "Book Now", cta: "Start", contact: "test.ie", durationSec: 3 },
  };
  const res = applyAiVideoEditPlan({
    currentTimeline: { mainSegments: [{ sourceStart: 0, sourceEnd: 10 }], brollInserts: [] },
    currentEditConfig: startConfig,
    currentFields: baseFields,
    transcript: sampleTranscript,
    mainDurationSec: 10,
    mainAssetId: 1,
    validBrollAssets: validBroll,
    validCaptionFonts: validFonts,
    validMusicFilenames: validMusic,
    plan: {
      summary: "Switched grade to warm luxury and cleared banners.",
      changes: [],
      stylePatch: {
        colorGrade: "warm_luxury",
        // Invalid caption style should NOT clobber existing "pill_box"
        captionStyle: "bogus_style" as VideoEditConfig["captionStyle"],
        captionAccentHex: null,
        hookTitle: null,
        lowerThird: null,
        endCard: null,
      },
    },
  });

  assert.equal(res.editConfig.colorGrade, "warm_luxury");
  assert.equal(res.editConfig.captionStyle, "pill_box", "invalid patch value preserves current");
  assert.equal(res.editConfig.captionAccentHex, null, "explicit null clears accent");
  assert.equal(res.editConfig.hookTitle, null, "explicit null clears hookTitle");
  assert.equal(res.editConfig.lowerThird, null, "explicit null clears lowerThird");
  assert.equal(res.editConfig.endCard, null, "explicit null clears endCard");
  assert.equal(res.editConfig.voiceEnhance, startConfig.voiceEnhance, "untouched field preserved");
});

check("applyAiVideoEditPlan validates fieldsPatch and clamps numeric bounds", () => {
  const res = applyAiVideoEditPlan({
    currentTimeline: { mainSegments: [{ sourceStart: 0, sourceEnd: 10 }], brollInserts: [] },
    currentEditConfig: DEFAULT_VIDEO_EDIT_CONFIG,
    currentFields: { ...baseFields, musicFilename: "ambient-calm.mp3" },
    transcript: sampleTranscript,
    mainDurationSec: 10,
    mainAssetId: 1,
    validBrollAssets: validBroll,
    validCaptionFonts: validFonts,
    validMusicFilenames: validMusic,
    plan: {
      summary: "Updated typography and audio fields.",
      changes: [],
      fieldsPatch: {
        captionFont: "Inter",
        musicFilename: null,
        musicVolume: 5.5, // clamps to 1
        showIntroOutro: true,
        introDurationSec: 0.1, // clamps to 0.5
      },
    },
  });

  assert.equal(res.fieldsPatch.captionFont, "Inter");
  assert.equal(res.fieldsPatch.musicFilename, null);
  assert.equal(res.fieldsPatch.musicVolume, 1);
  assert.equal(res.fieldsPatch.showIntroOutro, true);
  assert.equal(res.fieldsPatch.introDurationSec, 0.5);

  // Unknown font and unknown music filename are ignored
  const badRes = applyAiVideoEditPlan({
    currentTimeline: { mainSegments: [{ sourceStart: 0, sourceEnd: 10 }], brollInserts: [] },
    currentEditConfig: DEFAULT_VIDEO_EDIT_CONFIG,
    currentFields: baseFields,
    transcript: sampleTranscript,
    mainDurationSec: 10,
    mainAssetId: 1,
    validBrollAssets: validBroll,
    validCaptionFonts: validFonts,
    validMusicFilenames: validMusic,
    plan: {
      summary: "Unknown font/music.",
      changes: [],
      fieldsPatch: {
        captionFont: "Comic Sans",
        musicFilename: "nonexistent.mp3",
      },
    },
  });
  assert.deepEqual(badRes.fieldsPatch, {});
});

// ── applyAiVideoEditPlan: v2vSuggestion validation ─────────────────────────

check("applyAiVideoEditPlan validates v2vSuggestion against mainAssetId and validBrollAssets", () => {
  const mainValid = applyAiVideoEditPlan({
    currentTimeline: { mainSegments: [{ sourceStart: 0, sourceEnd: 10 }], brollInserts: [] },
    currentEditConfig: DEFAULT_VIDEO_EDIT_CONFIG,
    currentFields: baseFields,
    transcript: sampleTranscript,
    mainDurationSec: 10,
    mainAssetId: 42,
    validBrollAssets: validBroll,
    validCaptionFonts: validFonts,
    validMusicFilenames: validMusic,
    plan: {
      summary: "Suggested relighting via AI pixel transform.",
      changes: [],
      v2vSuggestion: {
        assetId: 42,
        prompt: "Relight the clinic room with warm golden hour sunlight through the window",
        reason: "Pixel-level relighting requires generative video transform.",
      },
    },
  });
  assert.ok(mainValid.v2vSuggestion !== null);
  assert.equal(mainValid.v2vSuggestion?.assetId, 42);

  const brollValid = applyAiVideoEditPlan({
    currentTimeline: { mainSegments: [{ sourceStart: 0, sourceEnd: 10 }], brollInserts: [] },
    currentEditConfig: DEFAULT_VIDEO_EDIT_CONFIG,
    currentFields: baseFields,
    transcript: sampleTranscript,
    mainDurationSec: 10,
    mainAssetId: 42,
    validBrollAssets: validBroll,
    validCaptionFonts: validFonts,
    validMusicFilenames: validMusic,
    plan: {
      summary: "Remove clutter from B-roll.",
      changes: [],
      v2vSuggestion: {
        assetId: 11,
        prompt: "Remove the gym bag on the floor in the background while keeping motion identical",
        reason: "Object removal needs AI video editing.",
      },
    },
  });
  assert.equal(brollValid.v2vSuggestion?.assetId, 11);

  const invalidAsset = applyAiVideoEditPlan({
    currentTimeline: { mainSegments: [{ sourceStart: 0, sourceEnd: 10 }], brollInserts: [] },
    currentEditConfig: DEFAULT_VIDEO_EDIT_CONFIG,
    currentFields: baseFields,
    transcript: sampleTranscript,
    mainDurationSec: 10,
    mainAssetId: 42,
    validBrollAssets: validBroll,
    validCaptionFonts: validFonts,
    validMusicFilenames: validMusic,
    plan: {
      summary: "Bad asset id.",
      changes: [],
      v2vSuggestion: {
        assetId: 777,
        prompt: "Change background to modern studio",
        reason: "Unknown clip",
      },
    },
  });
  assert.equal(invalidAsset.v2vSuggestion, null);
});

// ── parseAiVideoEditPlanJson ───────────────────────────────────────────────

check("parseAiVideoEditPlanJson parses fenced JSON and rejects malformed text without throwing", () => {
  const fenced = [
    "```json",
    JSON.stringify({
      summary: "Applied warm grade and cut fillers.",
      changes: ["Warm Luxury grade", "Removed fillers"],
      removeFillers: true,
      stylePatch: { colorGrade: "warm_luxury" },
    }),
    "```",
  ].join("\n");
  const okRes = parseAiVideoEditPlanJson(fenced);
  assert.equal(okRes.ok, true);
  if (okRes.ok) {
    assert.equal(okRes.plan.removeFillers, true);
    assert.equal(okRes.plan.stylePatch?.colorGrade, "warm_luxury");
  }

  const badRes = parseAiVideoEditPlanJson("not json at all");
  assert.equal(badRes.ok, false);

  const emptyRes = parseAiVideoEditPlanJson("   ");
  assert.equal(emptyRes.ok, false);
});

check("applyAiVideoEditPlan clamps partially-overlapping existing B-roll when timeline shortens", () => {
  const currentTimeline: TimelineDoc = {
    mainSegments: [{ sourceStart: 0, sourceEnd: 18 }],
    brollInserts: [
      { startSec: 1.0, endSec: 6.0, brollAssetId: 10, brollStartSec: 0 }, // endSec gets clamped to ~4s
      { startSec: 12.0, endSec: 15.0, brollAssetId: 11, brollStartSec: 0 }, // fully past end -> dropped
    ],
  };
  const res = applyAiVideoEditPlan({
    currentTimeline,
    currentEditConfig: DEFAULT_VIDEO_EDIT_CONFIG,
    currentFields: baseFields,
    transcript: sampleTranscript,
    mainDurationSec: 18,
    mainAssetId: 1,
    validBrollAssets: validBroll,
    validCaptionFonts: validFonts,
    validMusicFilenames: validMusic,
    plan: {
      summary: "Kept only sentence 2.",
      changes: [],
      sentenceOrder: [2],
      brollInserts: null,
    },
  });
  const newDur = outputDuration(res.timeline.mainSegments);
  assert.ok(newDur > 3 && newDur < 5);
  assert.equal(res.timeline.brollInserts.length, 1);
  assert.equal(res.timeline.brollInserts[0].brollAssetId, 10);
  assert.ok(Math.abs(res.timeline.brollInserts[0].endSec - newDur) <= 0.02);
});

check("applyAiVideoEditPlan merges partial endCard and strips emojis from all text", () => {
  const startConfig: VideoEditConfig = {
    ...DEFAULT_VIDEO_EDIT_CONFIG,
    endCard: {
      enabled: false,
      headline: "Renova",
      cta: "Book now",
      contact: "renova.ie",
      durationSec: 3,
    },
  };
  const res = applyAiVideoEditPlan({
    currentTimeline: { mainSegments: [{ sourceStart: 0, sourceEnd: 10 }], brollInserts: [] },
    currentEditConfig: startConfig,
    currentFields: baseFields,
    transcript: sampleTranscript,
    mainDurationSec: 10,
    mainAssetId: 1,
    validBrollAssets: validBroll,
    validCaptionFonts: validFonts,
    validMusicFilenames: validMusic,
    plan: {
      summary: "Enabled end card and set hook title.",
      changes: [],
      stylePatch: {
        hookTitle: "Stop Skipping Recovery",
        endCard: {
          enabled: true,
          headline: "Visit Renova Today",
          cta: "Book Now",
          contact: "renova.ie",
          durationSec: 3.5,
        },
        lowerThird: {
          title: "Aoife Kelly",
          subtitle: "Lead Therapist",
          startSec: 1.5,
          durationSec: 4,
        },
      },
    },
  });
  assert.equal(res.editConfig.hookTitle, "Stop Skipping Recovery");
  assert.equal(res.editConfig.endCard?.enabled, true);
  assert.equal(res.editConfig.endCard?.headline, "Visit Renova Today");
  assert.equal(res.editConfig.endCard?.durationSec, 3.5);
  assert.equal(res.editConfig.lowerThird?.title, "Aoife Kelly");
  assert.equal(res.editConfig.lowerThird?.subtitle, "Lead Therapist");
});

check("parseAiVideoEditPlanJson strips pictographic emojis from plan text", () => {
  const payload = JSON.stringify({
    summary: `Crisp edit \u{1F525}\u{2728} ready.`,
    changes: [`Warm grade \u{1F3AC}`],
    v2vSuggestion: {
      assetId: 10,
      prompt: `Golden hour light \u{2600}\u{FE0F}`,
      reason: `Needs pixel relight \u{1F4A1}`,
    },
  });
  const parsed = parseAiVideoEditPlanJson(payload);
  assert.equal(parsed.ok, true);
  if (parsed.ok) {
    assert.equal(parsed.plan.summary, "Crisp edit ready.");
    assert.deepEqual(parsed.plan.changes, ["Warm grade"]);
    assert.equal(parsed.plan.v2vSuggestion?.prompt, "Golden hour light");
    assert.equal(parsed.plan.v2vSuggestion?.reason, "Needs pixel relight");
  }
});

console.log(`aiEditModel.test.ts: all ${passed} checks passed`);
