// Run: npm test -- src/lib/video/overlays.test.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";

import {
  renderBrandedEndCardPng,
  renderCaptionScrimPng,
  renderHookBannerPng,
  renderLowerThirdPng,
} from "./overlays";
import { resolveVideoBrandStyle } from "./brandStyle";
import { OPTIMAL_HEALTH_DESIGN_SYSTEM } from "@/lib/design/presets";

let passed = 0;
function ok(name: string, cond: boolean) {
  assert.ok(cond, name);
  passed++;
}

async function main() {
  // 1. Hook Title Banner (9:16 portrait)
  const hookBuf = await renderHookBannerPng({
    title: "3 Recovery Mistakes Slowing Your Progress",
    accentHex: "#5B95FF",
    width: 1080,
    height: 1920,
    headingFont: "space-grotesk",
  });
  ok("hook banner produces non-empty buffer", hookBuf.length > 1000);
  const hookMeta = await sharp(hookBuf).metadata();
  assert.strictEqual(hookMeta.format, "png", "hook banner is PNG");
  assert.strictEqual(hookMeta.width, 1080, "hook banner width matches 1080");
  assert.strictEqual(hookMeta.height, 1920, "hook banner height matches 1920");
  assert.strictEqual(hookMeta.channels, 4, "hook banner has RGBA channels");
  passed += 4;

  // Verify hook banner has transparent background pixels (top-left corner alpha === 0)
  const hookCorner = await sharp(hookBuf)
    .extract({ left: 0, top: 0, width: 4, height: 4 })
    .raw()
    .toBuffer();
  assert.strictEqual(hookCorner[3], 0, "hook banner background is transparent");
  passed++;

  // 2. Lower-Third Callout (1:1 square + special characters)
  const ltBuf = await renderLowerThirdPng({
    title: "Dr. Ciara O'Brien",
    subtitle: "Sports Physio & Recovery Lead",
    accentHex: "#1F6E5C",
    width: 1080,
    height: 1080,
    headingFont: "playfair",
  });
  ok("lower-third produces non-empty buffer", ltBuf.length > 1000);
  const ltMeta = await sharp(ltBuf).metadata();
  assert.strictEqual(ltMeta.format, "png", "lower-third is PNG");
  assert.strictEqual(ltMeta.width, 1080, "lower-third width matches 1080");
  assert.strictEqual(ltMeta.height, 1080, "lower-third height matches 1080");
  assert.strictEqual(ltMeta.channels, 4, "lower-third has RGBA channels");
  passed += 4;

  // 3. Branded End Card (with a real raster logo file)
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "video-overlays-test-"));
  try {
    const logoPath = path.join(tmpDir, "logo.png");
    await sharp({
      create: {
        width: 240,
        height: 80,
        channels: 4,
        background: { r: 240, g: 130, b: 62, alpha: 1 },
      },
    })
      .png()
      .toFile(logoPath);

    const endBuf = await renderBrandedEndCardPng({
      businessName: "Optimal Health",
      headline: "Book Your Recovery Session Today",
      cta: "Book Now",
      contact: "optimalhealth.ie · 052 612 3456",
      accentHex: "#F0823E",
      logoPath,
      width: 1080,
      height: 1920,
      headingFont: "manrope",
    });
    ok("end card produces non-empty buffer", endBuf.length > 2000);
    const endMeta = await sharp(endBuf).metadata();
    assert.strictEqual(endMeta.format, "png", "end card is PNG");
    assert.strictEqual(endMeta.width, 1080, "end card width matches 1080");
    assert.strictEqual(endMeta.height, 1920, "end card height matches 1920");
    assert.strictEqual(endMeta.channels, 4, "end card has RGBA channels");
    passed += 4;

    // Also render without a logo to verify fallback eyebrow path
    const endNoLogo = await renderBrandedEndCardPng({
      businessName: "Peak Strength Club",
      headline: "Claim Your 7-Day Trial",
      cta: "Join Now",
      contact: "peakstrength.ie",
      accentHex: "#34D399",
      logoPath: null,
      width: 1080,
      height: 1080,
    });
    const endNoLogoMeta = await sharp(endNoLogo).metadata();
    assert.strictEqual(endNoLogoMeta.width, 1080, "end card without logo width matches");
    assert.strictEqual(endNoLogoMeta.height, 1080, "end card without logo height matches");
    assert.strictEqual(endNoLogoMeta.channels, 4, "end card without logo has RGBA channels");
    passed += 3;

    // Light editorial DesignSystem (Optimal Health Sage Field) end card + hook banner
    const sageStyle = resolveVideoBrandStyle({
      designSystem: OPTIMAL_HEALTH_DESIGN_SYSTEM,
      theme: { accent: "#B84B27" },
      venueType: "clinic",
    });
    const whiteLogoPath = path.join(tmpDir, "white-logo.png");
    await sharp({
      create: {
        width: 240,
        height: 80,
        channels: 4,
        background: { r: 255, g: 255, b: 255, alpha: 1 },
      },
    })
      .png()
      .toFile(whiteLogoPath);
    const sageEnd = await renderBrandedEndCardPng({
      businessName: "Optimal Health",
      headline: "Start with 5 guided sessions",
      cta: "Call 083 867 2844",
      contact: "083 867 2844 · optimalhealthatinspire.ie",
      logoPath: whiteLogoPath,
      width: 1080,
      height: 1920,
      brandStyle: sageStyle,
    });
    const sageCorner = await sharp(sageEnd)
      .extract({ left: 10, top: 10, width: 2, height: 2 })
      .raw()
      .toBuffer();
    ok(
      "Optimal Health end card renders on light Plaster ground (#f2f3ed), not dark black",
      sageCorner[0] > 230 && sageCorner[1] > 230 && sageCorner[2] > 225,
    );
    const sageHook = await renderHookBannerPng({
      title: "What happens on your first visit",
      width: 1080,
      height: 1920,
      brandStyle: sageStyle,
    });
    ok("Optimal Health hook banner renders cleanly", sageHook.length > 1000);

    // 4. Bottom caption readability scrim (transparent top, soft dark bottom)
    const scrimBuf = await renderCaptionScrimPng({
      width: 1080,
      height: 1920,
      brandStyle: sageStyle,
    });
    const scrimMeta = await sharp(scrimBuf).metadata();
    assert.strictEqual(scrimMeta.width, 1080, "scrim width matches 1080");
    assert.strictEqual(scrimMeta.height, 1920, "scrim height matches 1920");
    assert.strictEqual(scrimMeta.channels, 4, "scrim has RGBA channels");
    const scrimTop = await sharp(scrimBuf)
      .extract({ left: 10, top: 10, width: 2, height: 2 })
      .raw()
      .toBuffer();
    const scrimBottom = await sharp(scrimBuf)
      .extract({ left: 540, top: 1900, width: 2, height: 2 })
      .raw()
      .toBuffer();
    assert.strictEqual(scrimTop[3], 0, "scrim top is fully transparent");
    ok("scrim bottom has soft readability alpha", scrimBottom[3] > 100 && scrimBottom[3] < 220);
    passed += 4;
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  console.log(`overlays.test.ts: all ${passed} assertions passed`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
