// Run: npm test -- src/lib/design/archetypes.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";

import {
  SLIDE_ARCHETYPE_IDS,
  archetypePhotoGrade,
  compileArchetypeSlide,
  contrastRatio,
  resolveBrandKit,
  stripAiDashes,
  type ArchetypeSlideSpec,
  type BrandFooterMeta,
} from "./archetypes";
import { composeDesignSystem, defaultPalette } from "./direction";
import { DESIGN_DIRECTIONS } from "./directions";
import { parseDesignSystem } from "./parse";
import { INSPIRE_DESIGN_SYSTEM, OPTIMAL_HEALTH_DESIGN_SYSTEM } from "./presets";
import { computeFocalCropRect, logoBox } from "./renderDesign";
import { renderDesignedSlide } from "./renderDesignedSlide";

let passed = 0;
function check(name: string, cond: boolean) {
  assert.ok(cond, name);
  passed++;
  console.log("  ✓", name);
}

const INSPIRE_BRAND: BrandFooterMeta = {
  businessName: "Inspire Health & Fitness",
  shortLocation: "Clonmel",
  website: "https://www.inspirehealthandfitness.ie",
  phone: "086 242 2388",
};

const OH_BRAND: BrandFooterMeta = {
  businessName: "Optimal Health & Recovery at Inspire",
  shortLocation: "Clonmel",
  website: "https://www.optimalhealthatinspire.ie",
  phone: "083 867 2844",
};

const SAMPLE_SPECS: ArchetypeSlideSpec[] = [
  {
    archetype: "photo-poster-cover",
    kicker: "Optimal Health · Clonmel",
    heading: "Feeling sluggish",
    accentLine: "after Christmas week?",
    body: "Late nights, heavy meals, and days on the sofa leave most people feeling foggy and stiff. Two calm ways to reset before New Year.",
  },
  {
    archetype: "numbered-list",
    kicker: "How we do it differently",
    heading: "Three things that",
    accentLine: "keep you going.",
    items: [
      {
        title: "Small groups capped at 8.",
        detail: "A coach knows your name, checks your form, and scales every weight to your starting level.",
      },
      {
        title: "Real progress on InBody.",
        detail: "A 60-second body composition scan tracks lean muscle and body fat beyond the scales.",
      },
      {
        title: "Practical nutrition support.",
        detail: "A realistic plan built around work, family, and food you actually eat, with weekly check-ins.",
      },
    ],
  },
  {
    archetype: "comparison-cards",
    kicker: "Two calm ways to reset",
    heading: "Quiet sessions.",
    accentLine: "Zero downtime afterwards.",
    items: [
      {
        title: "Hyperbaric Oxygen",
        meta: "60 min · €80",
        detail: "Sit fully clothed in our pressurised chamber breathing oxygen-rich air while you read or rest.",
      },
      {
        title: "Red Light & Infrared Bed",
        meta: "12 min · €50",
        detail: "Twelve minutes of gentle warmth on your own in a private room with five wavelengths of red light.",
      },
    ],
  },
  {
    archetype: "dossier-callout",
    kicker: "How HBOT works",
    heading: "Pressure plus oxygen,",
    accentLine: "explained simply.",
    body: "Inside the chamber, gentle pressure helps oxygen dissolve into your blood plasma more efficiently than normal breathing alone. You stay fully clothed and can read, listen to a podcast, or rest.",
    callout: {
      title: "Why we suggest starting with a block of 5",
      body: "Most clients notice steadier energy and clearer focus over regular visits rather than a single one-off session.",
    },
  },
  {
    archetype: "review-spotlight",
    kicker: "Member review",
    heading: "What locals say",
    review: {
      quote: "Started here completely new to lifting weights and felt welcome from day one. Small classes mean the coaches actually watch your form.",
      reviewer: "Aoife M.",
      source: "Google Review",
      rating: 5,
    },
  },
  {
    archetype: "myth-vs-fact",
    kicker: "Common question",
    heading: "Wait until you're fit?",
    mythFact: {
      myth: "I need to get fit on my own first before joining a coached strength gym.",
      fact: "Every movement and weight is scaled to where you are starting today. Most new members join specifically to build a solid base with a coach.",
    },
  },
  {
    archetype: "schedule-hours",
    kicker: "Holiday hours",
    heading: "Open between",
    accentLine: "Christmas & New Year.",
    body: "Drop in for a quiet session before January gets busy.",
    items: [
      { title: "Tue 29 Dec", detail: "", meta: "10am to 4pm" },
      { title: "Wed 30 Dec", detail: "", meta: "9am to 5pm" },
      { title: "Thu 31 Dec to Sun 3 Jan", detail: "", meta: "Closed" },
      { title: "Mon 4 Jan", detail: "", meta: "Normal hours" },
    ],
    callout: {
      body: "Book online via link in bio or call 083 867 2844.",
    },
  },
  {
    archetype: "framed-photo-cta",
    heading: "Start January",
    accentLine: "with a real plan.",
    body: "We are open Tue 29 Dec (10am to 4pm) and Wed 30 Dec (9am to 5pm), then back from Mon 4 Jan. Free parking right outside.",
    callout: {
      title: "Our 6-Week Transformation Program is open for January.",
      body: "Send us a DM, tap the link in bio, or call 086 242 2388.",
    },
  },
  {
    archetype: "single-poster",
    kicker: "Inspire · Clonmel",
    heading: "January spots",
    accentLine: "are filling fast.",
    body: "Small-group coaching capped at 8 people, InBody scans, and realistic nutrition support under one roof.",
    callout: {
      title: "Book a free intro chat",
      body: "Tap the link in bio or call 086 242 2388.",
    },
  },
];

async function main() {
  // 1. Inspire preset parses cleanly
  const parsedInspire = parseDesignSystem(INSPIRE_DESIGN_SYSTEM);
  check("INSPIRE_DESIGN_SYSTEM passes parseDesignSystem", parsedInspire !== null);

  // 2. stripAiDashes removes em & en dashes
  check(
    "stripAiDashes strips em and en dashes",
    !stripAiDashes("Great gym — real coaches – every day").includes("—") &&
      !stripAiDashes("Great gym — real coaches – every day").includes("–"),
  );

  // 3. Brand kit resolution for Optimal Health, Inspire, and every DesignDirection
  const ohKit = resolveBrandKit(OPTIMAL_HEALTH_DESIGN_SYSTEM);
  check("OH darkGround is ink #24231f", ohKit.darkGround === "#24231f");
  check("OH lightGround is plaster #f2f3ed", ohKit.lightGround === "#f2f3ed");
  check("OH signatureGround is sage #c7d2bb", ohKit.signatureGround === "#c7d2bb");
  check("OH emphasisOnDark respects neverType timber and uses sage", ohKit.emphasisOnDark === "#c7d2bb");
  check("OH emphasisOnLight uses deep-green #5e6b4e", ohKit.emphasisOnLight === "#5e6b4e");

  const inspireKit = resolveBrandKit(INSPIRE_DESIGN_SYSTEM);
  check("Inspire darkGround is black #0b0b0b", inspireKit.darkGround === "#0b0b0b");
  check("Inspire lightGround is paper #f7f7f4", inspireKit.lightGround === "#f7f7f4");
  check("Inspire emphasisOnDark is gold #d4af37", inspireKit.emphasisOnDark === "#d4af37");
  check("Inspire lightEmphasisStyle uses underline on light", inspireKit.lightEmphasisStyle === "underline");
  check("Inspire displayFont is Anton and bodyFont is Inter", inspireKit.displayFont === "Anton" && inspireKit.bodyFont === "Inter");

  for (const dir of DESIGN_DIRECTIONS) {
    const sys = composeDesignSystem(dir, defaultPalette(dir));
    const kit = resolveBrandKit(sys);
    check(
      `direction ${dir.id}: inkOnLight has >=4.5 contrast on lightGround`,
      contrastRatio(kit.inkOnLight, kit.lightGround) >= 4.5,
    );
    check(
      `direction ${dir.id}: inkOnDark has >=4.5 contrast on darkGround`,
      contrastRatio(kit.inkOnDark, kit.darkGround) >= 4.5,
    );
  }

  // 4. Focal crop math stays inside bounds and honours focal shift
  const rectLeft = computeFocalCropRect(2000, 1000, 1000, 1000, { focalX: 0.1, focalY: 0.5, zoom: 1 });
  const rectRight = computeFocalCropRect(2000, 1000, 1000, 1000, { focalX: 0.9, focalY: 0.5, zoom: 1 });
  check("focal crop shifts left for low focalX", rectLeft.left === 0 && rectLeft.width === 1000);
  check("focal crop shifts right for high focalX", rectRight.left === 1000 && rectRight.width === 1000);
  const rectZoom = computeFocalCropRect(2000, 1000, 1000, 1000, { focalX: 0.5, focalY: 0.5, zoom: 1.25 });
  check("focal crop zoom narrows source window cleanly", rectZoom.width === 800 && rectZoom.height === 800);

  // 5. Real Satori + Sharp render check for ALL 9 archetypes on 4:5 (both Inspire & Optimal Health)
  const tmp = mkdtempSync(path.join(tmpdir(), "archetypes-test-"));
  const photoPath = path.join(tmp, "sample.jpg");
  await sharp({
    create: { width: 1200, height: 900, channels: 3, background: { r: 70, g: 85, b: 75 } },
  })
    .jpeg({ quality: 80 })
    .toFile(photoPath);

  const logoPath = path.join(tmp, "logo.png");
  await sharp({
    create: { width: 240, height: 80, channels: 4, background: { r: 30, g: 30, b: 30, alpha: 1 } },
  })
    .png()
    .toFile(logoPath);

  const reserve45 = await logoBox(logoPath, 1080, 1350);
  check("all 9 archetypes covered in SAMPLE_SPECS", SAMPLE_SPECS.length === SLIDE_ARCHETYPE_IDS.length);

  for (const [label, sys, brand] of [
    ["Inspire", INSPIRE_DESIGN_SYSTEM, INSPIRE_BRAND],
    ["OptimalHealth", OPTIMAL_HEALTH_DESIGN_SYSTEM, OH_BRAND],
  ] as const) {
    for (let i = 0; i < SAMPLE_SPECS.length; i++) {
      const spec = SAMPLE_SPECS[i];
      const html = compileArchetypeSlide(spec, {
        system: sys,
        slideIndex: i,
        slideCount: SAMPLE_SPECS.length,
        width: 1080,
        height: 1350,
        brand,
        logoReserve: reserve45,
        hasPhoto: true,
      });
      check(`${label}/${spec.archetype}: no em/en dashes`, !html.includes("—") && !html.includes("–"));
      const rendered = await renderDesignedSlide({
        html,
        aspectRatio: "4:5",
        photos: [{ path: photoPath, focalX: 0.55, focalY: 0.4, zoom: 1.08 }],
        logoPath,
        system: sys,
        gradePerSlot: true,
        photoGradeOverride: archetypePhotoGrade(sys),
      });
      check(
        `${label}/${spec.archetype} (4:5): zero overflow/collisions/logo/safe faults`,
        rendered.overflowPx === 0 &&
          rendered.collisions.length === 0 &&
          rendered.underLogo.length === 0 &&
          rendered.outsideSafe.length === 0,
      );
    }
  }

  // Spot check 1:1 square canvas too on cover, list, cards, and framed CTA
  const reserve11 = await logoBox(logoPath, 1080, 1080);
  for (const spec of [SAMPLE_SPECS[0], SAMPLE_SPECS[1], SAMPLE_SPECS[2], SAMPLE_SPECS[7]]) {
    const html = compileArchetypeSlide(spec, {
      system: OPTIMAL_HEALTH_DESIGN_SYSTEM,
      slideIndex: 0,
      slideCount: 3,
      width: 1080,
      height: 1080,
      brand: OH_BRAND,
      logoReserve: reserve11,
      hasPhoto: true,
    });
    const rendered = await renderDesignedSlide({
      html,
      aspectRatio: "1:1",
      photos: [{ path: photoPath, focalX: 0.5, focalY: 0.5 }],
      logoPath,
      system: OPTIMAL_HEALTH_DESIGN_SYSTEM,
      gradePerSlot: true,
    });
    check(
      `OH/${spec.archetype} (1:1): zero overflow/collisions/logo/safe faults`,
      rendered.overflowPx === 0 &&
        rendered.collisions.length === 0 &&
        rendered.underLogo.length === 0 &&
        rendered.outsideSafe.length === 0,
    );
  }

  console.log(`\narchetypes: ${passed} checks passed`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
