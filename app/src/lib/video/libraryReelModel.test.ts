// Run: npm test -- src/lib/video/libraryReelModel.test.ts
import assert from "node:assert/strict";

import {
  alignScenesToVoiceover,
  chooseMusicTrack,
  matchMediaToScenes,
  parseReelDirectorPlan,
  type LibraryMediaItem,
} from "./libraryReelModel";

// 1. Parse director plan cleanly & enforce defaults
{
  const raw = JSON.stringify({
    hookTitle: "Inside a 45-minute HBOT session",
    ctaHeadline: "Book your first chamber session",
    ctaSubline: "Link in bio",
    caption: "Ever wondered what happens inside the chamber?",
    musicMood: "calm",
    colorGrade: "clean_clinical",
    captionStyle: "pill_box",
    scenes: [
      { text: "Step inside. Fully clothed.", visualQuery: "arrival at hyperbaric chamber", categoryHint: "HBOT", durationSec: 3.2 },
      { text: "Pressure rises gently.", visualQuery: "inside HBOT chamber", categoryHint: "HBOT", durationSec: 3.5 },
      { text: "More oxygen reaches tired tissue.", visualQuery: "client relaxing in chamber", categoryHint: "HBOT", durationSec: 3.8 },
      { text: "Walk out clear-headed.", visualQuery: "bright clinic reception", categoryHint: "Clinic B-roll", durationSec: 3.0 },
    ],
  });
  const plan = parseReelDirectorPlan(raw, {
    topic: "HBOT walkthrough",
    style: "text_music",
    targetSeconds: 20,
    venueType: "clinic",
    businessName: "Optimal Health",
  });
  assert.ok(plan);
  assert.equal(plan.scenes.length, 4);
  assert.equal(plan.colorGrade, "clean_clinical");
  const totalDur = plan.scenes.reduce((a, s) => a + s.durationSec, 0);
  assert.ok(totalDur >= 15 && totalDur <= 25, `scaled toward 20s target (got ${totalDur})`);
}

// 2. Video-first media matching + deduplication + photo Ken Burns fallback
{
  const library: LibraryMediaItem[] = [
    { kind: "video", assetId: 1, filename: "hbot1.mp4", label: "HBOT - 01", category: "B-roll / HBOT", durationSeconds: 9, width: 1080, height: 1920 },
    { kind: "video", assetId: 2, filename: "hbot2.mp4", label: "HBOT - 02", category: "B-roll / HBOT", durationSeconds: 7, width: 1080, height: 1920 },
    { kind: "video", assetId: 3, filename: "infra1.mp4", label: "Infrared - 01", category: "B-roll / Infrared", durationSeconds: 8, width: 1080, height: 1920 },
    { kind: "photo", assetId: 10, filename: "clinic.jpg", label: "Reception room", category: "Clinic", durationSeconds: null, width: 1600, height: 2000 },
  ];

  const scenes = [
    { sceneIndex: 0, text: "Step into hyperbaric oxygen", visualQuery: "HBOT chamber", categoryHint: "HBOT", startSec: 0, endSec: 3.5, durationSec: 3.5 },
    { sceneIndex: 1, text: "Pressure dissolves oxygen", visualQuery: "inside HBOT chamber", categoryHint: "HBOT", startSec: 3.5, endSec: 7.0, durationSec: 3.5 },
    { sceneIndex: 2, text: "Pair with infrared warmth", visualQuery: "infrared sauna heat", categoryHint: "Infrared", startSec: 7.0, endSec: 10.5, durationSec: 3.5 },
  ];

  const matched = matchMediaToScenes(scenes, library, { aspectRatio: "9:16" });
  assert.equal(matched.length, 3);
  assert.equal(matched[0].media.kind, "video");
  assert.equal(matched[1].media.kind, "video");
  assert.notEqual(matched[0].media.assetId, matched[1].media.assetId, "picks two distinct HBOT clips");
  assert.equal(matched[2].media.assetId, 3, "matches Infrared clip for scene 3");

  // Photo-only library assigns alternating Ken Burns motions
  const photoOnly = library.filter((m) => m.kind === "photo");
  const photoMatched = matchMediaToScenes(scenes.slice(0, 2), photoOnly, { aspectRatio: "9:16" });
  assert.equal(photoMatched[0].media.kind, "photo");
  assert.equal(photoMatched[0].photoMotion, "zoom_in");
  assert.equal(photoMatched[1].photoMotion, "pan_right");
}

// 3. Voiceover alignment places scene cuts on word boundaries
{
  const scenes = [
    { text: "One two three.", visualQuery: "a", categoryHint: null, durationSec: 3 },
    { text: "Four five six.", visualQuery: "b", categoryHint: null, durationSec: 3 },
  ];
  const words = [
    { word: "One", start: 0.0, end: 0.5 },
    { word: "two", start: 0.6, end: 1.1 },
    { word: "three.", start: 1.2, end: 2.0 },
    { word: "Four", start: 2.2, end: 2.8 },
    { word: "five", start: 2.9, end: 3.5 },
    { word: "six.", start: 3.6, end: 4.5 },
  ];
  const aligned = alignScenesToVoiceover(scenes, words, 4.8);
  assert.equal(aligned.length, 2);
  assert.equal(aligned[0].startSec, 0);
  assert.ok(aligned[0].endSec >= 2.0 && aligned[0].endSec <= 2.2, "cuts cleanly after 'three.'");
  assert.equal(aligned[1].startSec, aligned[0].endSec);
  assert.equal(aligned[1].endSec, 4.8);
}

// 4. Music picker selects mood-appropriate track
{
  const tracks = [
    { filename: "RG404 - Victory Lap.mp3", label: "RG404 - Victory Lap" },
    { filename: "Ziv Moran - The Light Within.mp3", label: "Ziv Moran - The Light Within" },
  ];
  assert.equal(chooseMusicTrack(tracks, "calm", "clinic"), "Ziv Moran - The Light Within.mp3");
  assert.equal(chooseMusicTrack(tracks, "energetic", "gym"), "RG404 - Victory Lap.mp3");
}

console.log("video/libraryReelModel.test.ts: all assertions passed");
