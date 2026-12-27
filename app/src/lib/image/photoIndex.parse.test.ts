// Run: npm test -- src/lib/image/photoIndex.parse.test.ts
import assert from "node:assert/strict";

import {
  eligibleLibraryPhotos,
  formatLibraryCatalogForBrief,
  parsePhotoVisionJson,
  pickBestLibraryPhoto,
  type PhotoCatalogAsset,
} from "./photoIndex.parse";

let passed = 0;
function check(name: string, cond: boolean) {
  assert.ok(cond, name);
  passed++;
  console.log("  ✓", name);
}

const parsed = parsePhotoVisionJson(
  '```json\n{"description":"Warm glowing red light therapy bed inside a clean private room.","tags":["Red-Light","Infrared","Bed"],"focalX":0.48,"focalY":0.52,"quality":5}\n```',
);
check("parsePhotoVisionJson extracts fenced JSON cleanly", parsed !== null);
check("tags are lowercased", parsed!.tags.includes("red-light") && parsed!.tags.includes("infrared"));
check("focal coordinates preserved", parsed!.focalX === 0.48 && parsed!.focalY === 0.52);
check("quality preserved", parsed!.quality === 5);

const clamped = parsePhotoVisionJson(
  '{"description":"Test","tags":["gym"],"focalX":1.8,"focalY":-0.4,"quality":9}',
);
check("out-of-range focal/quality clamped safely", clamped!.focalX === 0.95 && clamped!.focalY === 0.05 && clamped!.quality === 5);

const ASSETS: PhotoCatalogAsset[] = [
  {
    id: 1,
    filename: "bad.jpg",
    originalName: "IMG_001.jpg",
    kind: "image",
    label: null,
    folderId: null,
    width: 1200,
    height: 800,
    aiDescription: "Bald man in blue jacket looking away",
    aiTags: '["gym","member"]',
    focalX: 0.5,
    focalY: 0.4,
    aiQuality: 4,
    excludeFromAi: true,
  },
  {
    id: 2,
    filename: "blurry.jpg",
    originalName: "IMG_002.jpg",
    kind: "image",
    label: null,
    folderId: null,
    width: 1200,
    height: 800,
    aiDescription: "Blurry dark corner of room",
    aiTags: '["room"]',
    focalX: 0.5,
    focalY: 0.5,
    aiQuality: 1,
    excludeFromAi: false,
  },
  {
    id: 3,
    filename: "bed.jpg",
    originalName: "infrared.jpg",
    kind: "image",
    label: "Infrared bed",
    folderId: 10,
    width: 1600,
    height: 1066,
    aiDescription: "Glowing red light and near-infrared therapy bed in calm clinic room",
    aiTags: '["infrared","red-light","bed","recovery"]',
    focalX: 0.48,
    focalY: 0.5,
    aiQuality: 5,
    excludeFromAi: false,
  },
  {
    id: 4,
    filename: "hbot.jpg",
    originalName: "chamber.jpg",
    kind: "image",
    label: "HBOT chamber",
    folderId: 10,
    width: 1600,
    height: 1066,
    aiDescription: "Hyperbaric oxygen chamber with comfortable seated interior",
    aiTags: '["hbot","oxygen","chamber"]',
    focalX: 0.52,
    focalY: 0.45,
    aiQuality: 5,
    excludeFromAi: false,
  },
  {
    id: 5,
    filename: "clip.mp4",
    originalName: "clip.mp4",
    kind: "video",
    label: null,
    folderId: null,
    width: 1080,
    height: 1920,
    aiDescription: null,
    aiTags: null,
    focalX: null,
    focalY: null,
    aiQuality: null,
    excludeFromAi: false,
  },
];

const eligible = eligibleLibraryPhotos(ASSETS);
check("eligibleLibraryPhotos excludes videos, excluded photos, and quality-1 photos", eligible.length === 2);
check("excluded photo #1 never appears", !eligible.some((a) => a.id === 1));

const folders = new Map([[10, "Clinic Rooms"]]);
const catalog = formatLibraryCatalogForBrief(ASSETS, folders);
check("catalog includes folder path and tags", catalog.includes("#3 [Clinic Rooms]") && catalog.includes("red-light"));
check("catalog omits excluded photo", !catalog.includes("#1"));

const pickRed = pickBestLibraryPhoto("red light infrared recovery bed", ASSETS, new Set(), folders);
check("matcher picks red-light photo #3", pickRed?.id === 3);

const pickNext = pickBestLibraryPhoto("red light chamber", ASSETS, new Set([3]), folders);
check("matcher skips already-used #3 and picks #4", pickNext?.id === 4);

console.log(`\nphotoIndex.parse: ${passed} checks passed`);
