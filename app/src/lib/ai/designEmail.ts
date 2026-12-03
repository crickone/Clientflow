import "server-only";

import type Anthropic from "@anthropic-ai/sdk";
import { getBusinessContext } from "@/lib/ai/businessContext";
import { CONTENT_MODEL } from "@/lib/ai/client";
import { meteredCreate, type MeterContext } from "@/lib/ai/metered";
import { getBusinessProfile } from "@/lib/businessProfile";
import { listLibraryAssets } from "@/lib/image/library";
import {
  EMAIL_LAYOUT_META,
  normalizeEmailDesign,
  type EmailDesign,
  type EmailLayoutId,
} from "@/lib/marketing/emailDesignModel";

export interface DesignEmailInput {
  subject: string;
  bodyText: string;
  preferredLayout?: EmailLayoutId | null;
  goalHint?: string | null;
  defaultCtaUrl?: string | null;
}

const SYSTEM_RULES = `You are an editorial art director designing a high-craft HTML email for a local health, recovery, or fitness business (aesthetic reference: Aesop, Kinfolk, Ritual, luxury Irish wellness clinics).

Your job is to transform the provided subject and copy into a structured JSON EmailDesign object.

Rules:
- Return ONLY valid JSON matching the schema below — no markdown fences, no commentary.
- Never use emojis anywhere.
- Never invent prices, discounts, free consultations, medical cure claims, or fake testimonials. Stay strictly faithful to the provided copy and business facts.
- Pick the single best layout from:
  - "editorial_hero": timeless magazine editorial (full-bleed hero image + display headline + clean copy + CTA).
  - "offer_spotlight": bold dark header + hero photo + highlight callout box with key facts + CTA (best for seasonal offers, launches, gift vouchers).
  - "gift_guide": hero header + intro + 2 to 3 visual feature cards side-by-side (best for gift guides, comparing therapies, or multi-item showcases).
  - "split_feature": side-by-side photo & headline intro + concise body + CTA (best for single treatment spotlights or announcements).
  - "personal_letter": intimate founder note with minimal visual chrome (best for personal updates or check-ins).
- Choose real photo IDs from the provided Photo Library list whenever suitable photos exist (heroAssetId, and feature imageAssetId for gift_guide). Pick photos whose labels match the email topic; omit or set null if no photo fits.
- Keep paragraphs crisp and scannable (1 to 3 sentences each, separated by blank lines).
- Set a clear, understated CTA button (ctaLabel + ctaUrl) using the provided link or the business's real website URL.

JSON schema:
{
  "version": 1,
  "layout": "editorial_hero" | "offer_spotlight" | "gift_guide" | "split_feature" | "personal_letter",
  "eyebrow": "SHORT UPPERCASE KICKER (2-4 words)",
  "headline": "Editorial display headline (5-11 words)",
  "subheadline": "Optional 1-sentence standfirst",
  "heroAssetId": 123 | null,
  "heroAlt": "Short descriptive alt text",
  "applyPhotoGrade": true,
  "body": "Refined plain paragraphs separated by blank lines (no markdown, no HTML)",
  "highlight": { "eyebrow": "Optional kicker", "title": "Callout title", "lines": ["Bullet 1", "Bullet 2"] } | null,
  "features": [
    { "title": "Item title", "description": "1-2 short sentences", "imageAssetId": 124 | null, "linkLabel": "Optional short link text", "linkUrl": "https://..." | null }
  ],
  "ctaLabel": "Book a session" | "Buy a gift voucher" | etc,
  "ctaUrl": "https://...",
  "footnote": "Optional 1-sentence closing note or phone number"
}`;

function extractJson(text: string): unknown {
  const cleaned = text
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "")
    .trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(cleaned.slice(start, end + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
}

/**
 * Turn an email's subject and plain copy into a full structured EmailDesign,
 * automatically choosing the best layout, picking matching clinic photography
 * from the Photo Library, and preserving all factual claims.
 */
export async function designEmailWithAi(
  input: DesignEmailInput,
  meter: MeterContext,
): Promise<{ design: EmailDesign; model: string }> {
  const profile = getBusinessProfile();
  const photos = listLibraryAssets()
    .filter((a: { kind?: string | null }) => a.kind !== "video" && a.kind !== "file")
    .slice(0, 60)
    .map((a) => ({
      id: a.id,
      name: a.label || a.originalName || `Photo ${a.id}`,
    }));

  const validPhotoIds = new Set(photos.map((p) => p.id));
  const layoutSummary = EMAIL_LAYOUT_META.map((m) => `- ${m.id}: ${m.description}`).join("\n");
  const photoCatalog =
    photos.length > 0
      ? photos.map((p) => `- id ${p.id}: ${p.name}`).join("\n")
      : "(No clinic photos uploaded yet — set heroAssetId and imageAssetId to null.)";

  const userParts = [
    `Subject: ${input.subject.trim() || "(untitled)"}`,
    input.preferredLayout ? `Preferred layout: ${input.preferredLayout}` : null,
    input.goalHint ? `Campaign context: ${input.goalHint}` : null,
    input.defaultCtaUrl ? `Primary destination link: ${input.defaultCtaUrl}` : profile.website ? `Business website: ${profile.website}` : null,
    `Available layouts:\n${layoutSummary}`,
    `Studio Photo Library (use ONLY these real IDs):\n${photoCatalog}`,
    `Email copy to design:\n${input.bodyText.trim() || "(Write concise, warm editorial copy matching the subject and business.)"}`,
  ]
    .filter(Boolean)
    .join("\n\n");

  const response = await meteredCreate(meter, () => ({
    model: CONTENT_MODEL,
    max_tokens: 2000,
    system: [
      {
        type: "text",
        text: `${getBusinessContext()}\n\n${SYSTEM_RULES}`,
        cache_control: { type: "ephemeral" },
      },
    ],
    messages: [{ role: "user", content: userParts }],
  }));

  const rawText = response.content
    .filter((b): b is Anthropic.TextBlock => b.type === "text")
    .map((b) => b.text)
    .join("\n");

  const parsed = normalizeEmailDesign(extractJson(rawText));
  if (!parsed) {
    throw new Error("Could not build an email layout from that draft. Please try again.");
  }

  // Strip any hallucinated photo IDs not in the tenant's real library.
  if (parsed.heroAssetId && !validPhotoIds.has(parsed.heroAssetId)) {
    parsed.heroAssetId = photos[0]?.id ?? null;
  }
  if (parsed.features?.length) {
    parsed.features = parsed.features.map((f) => ({
      ...f,
      imageAssetId: f.imageAssetId && validPhotoIds.has(f.imageAssetId) ? f.imageAssetId : null,
    }));
  }
  if (!parsed.ctaUrl && input.defaultCtaUrl) {
    parsed.ctaUrl = input.defaultCtaUrl;
  }

  return { design: parsed, model: response.model };
}
