"use server";

import { revalidatePath } from "next/cache";

import { getCurrentMembership, requireAdmin } from "@/lib/auth";
import { logActivity } from "@/lib/queries";
import {
  createCampaign,
  getCampaign,
  updateCampaign,
  type CampaignAudience,
  type CampaignRecord,
} from "@/lib/marketing/campaigns";
import { markCampaignSending, precheckCampaign, runCampaignSend } from "@/lib/marketing/send";
import { scheduleEmailCampaign, unscheduleEmailCampaign } from "@/lib/marketing/schedule";
import { runWithTenant } from "@/lib/db/tenant";
import { getAppBaseUrl } from "@/lib/appUrl";
import { getBusinessProfile } from "@/lib/businessProfile";
import { draftCampaignEmail } from "@/lib/ai/draftCampaign";
import { designEmailWithAi } from "@/lib/ai/designEmail";
import { isImageGenConfigured } from "@/lib/ai/image/falClient";
import { generatePostImage } from "@/lib/ai/image/generatePostImage";
import { defaultImageStyle } from "@/lib/ai/image/prompt";
import { AiCapError } from "@/lib/ai/usage";
import {
  normalizeEmailDesign,
  type EmailDesign,
  type EmailLayoutId,
} from "@/lib/marketing/emailDesignModel";
import { setEmailDesign } from "@/lib/marketing/emailDesignStore";
import { emailMediaUrl } from "@/lib/marketing/emailMediaToken";
import { compileCampaignEmail } from "@/lib/marketing/emailRender";

/**
 * Server actions for the campaign composer (Task 4). Mirrors
 * campaigns/domains/actions.ts's gating exactly: every action is admin-only,
 * and the tenant is always the SERVER's idea of "current membership" — never
 * a value the client supplies. Draft-only editing is enforced one layer down
 * (lib/marketing/campaigns.ts's updateCampaign, which throws
 * CampaignNotDraftError); these actions just translate that guard — and any
 * other failure — into a clean {ok:false,error} result instead of letting a
 * thrown Error reach the client as a generic Server Actions error digest.
 */

export interface CampaignFormInput {
  name: string;
  subject: string;
  preheader?: string | null;
  fromName: string;
  fromEmail: string;
  bodyHtml?: string;
  audience?: CampaignAudience;
  /** Optional Editorial Email Studio design; omit to leave unchanged, pass null to clear. */
  design?: EmailDesign | null;
}

export type CampaignActionResult =
  | { ok: true; campaign: CampaignRecord }
  | { ok: false; error: string };

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/** The current session's tenant — NEVER read from client input. Throws if unauthenticated. */
function tenantId(): number {
  const m = getCurrentMembership();
  if (!m) throw new Error("UNAUTHENTICATED");
  return m.tenant.id;
}

function normalizeAudience(a: CampaignAudience | undefined): CampaignAudience {
  if (a && a.kind === "tag" && a.tag.trim()) return { kind: "tag", tag: a.tag.trim() };
  return { kind: "all_subscribed" };
}

interface CleanCampaignInput {
  name: string;
  subject: string;
  preheader: string | null;
  fromName: string;
  fromEmail: string;
  bodyHtml: string;
  audience: CampaignAudience;
}

/** Shared field validation for create + update — re-checked server-side, never trusts the client's own form validation. */
function validate(
  input: CampaignFormInput,
): { ok: true; value: CleanCampaignInput } | { ok: false; error: string } {
  const name = String(input?.name ?? "").trim();
  const subject = String(input?.subject ?? "").trim();
  const fromName = String(input?.fromName ?? "").trim();
  const fromEmail = String(input?.fromEmail ?? "").trim().toLowerCase();
  const preheader = input?.preheader ? String(input.preheader).trim() : null;
  const bodyHtml = typeof input?.bodyHtml === "string" ? input.bodyHtml : "";
  const audience = normalizeAudience(input?.audience);

  if (!name) return { ok: false, error: "Give the campaign a name." };
  if (!subject) return { ok: false, error: "Add a subject line." };
  if (!fromName) return { ok: false, error: "Add a from name." };
  if (!fromEmail || !EMAIL_RE.test(fromEmail)) {
    return { ok: false, error: "Enter a valid from address." };
  }

  return { ok: true, value: { name, subject, preheader, fromName, fromEmail, bodyHtml, audience } };
}

/** Create a new draft campaign and return it (the caller redirects into /campaigns/[id]). */
export async function createCampaignAction(input: CampaignFormInput): Promise<CampaignActionResult> {
  const user = await requireAdmin();
  const valid = validate(input);
  if (!valid.ok) return valid;

  try {
    const campaign = createCampaign({ ...valid.value, createdBy: user.id });
    if (input.design !== undefined) {
      setEmailDesign(campaign.id, input.design ? normalizeEmailDesign(input.design) : null);
    }
    await logActivity("campaigns.create", `Created campaign "${campaign.name}"`);
    revalidatePath("/campaigns");
    return { ok: true, campaign };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Couldn't create the campaign." };
  }
}

/** Save changes to an existing DRAFT campaign. Refuses (via CampaignNotDraftError) once it's left draft. */
export async function updateCampaignAction(
  id: number,
  input: CampaignFormInput,
): Promise<CampaignActionResult> {
  await requireAdmin();
  const valid = validate(input);
  if (!valid.ok) return valid;

  try {
    const campaign = updateCampaign(id, valid.value);
    if (input.design !== undefined) {
      setEmailDesign(id, input.design ? normalizeEmailDesign(input.design) : null);
    }
    await logActivity("campaigns.update", `Updated campaign "${campaign.name}"`);
    revalidatePath(`/campaigns/${id}`);
    revalidatePath("/campaigns");
    return { ok: true, campaign };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Couldn't save the campaign." };
  }
}

export interface CampaignDraftFormInput {
  subject: string;
  topic: string;
  tone?: string;
  /** Free-text "who this is going to" hint for the model — distinct from the campaign's structured audience targeting. */
  audience?: string;
  targetWords?: number;
}

export type CampaignDraftActionResult = { ok: true; content: string } | { ok: false; error: string };

/**
 * Draft an email body with AI. draftCampaignEmail self-meters (assertUnderCap +
 * recordUsage inside, via meteredCreate) under its own "campaign_draft"
 * agentKey so the spend breakdown on the Agents page stays meaningful. Never
 * persists anything —
 * the returned content is set into the composer's body field client-side;
 * the operator still has to Save.
 */
export async function draftCampaignBodyAction(
  input: CampaignDraftFormInput,
): Promise<CampaignDraftActionResult> {
  await requireAdmin();
  const tid = tenantId();

  const subject = String(input?.subject ?? "").trim();
  const topic = String(input?.topic ?? "").trim();
  if (!subject) return { ok: false, error: "Add a subject line first." };
  if (!topic) return { ok: false, error: "Describe what this email is about." };
  const targetWordsInput = Number(input?.targetWords);
  const targetWords = Number.isFinite(targetWordsInput) && targetWordsInput > 0 ? Math.round(targetWordsInput) : 150;

  try {
    const result = await draftCampaignEmail(
      {
        subject,
        topic,
        tone: input?.tone?.trim() || null,
        audience: input?.audience?.trim() || null,
        targetWords,
      },
      { tenantId: tid, agentKey: "campaign_draft" },
    );
    return { ok: true, content: result.content };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Couldn't draft the email body." };
  }
}

export type SendCampaignActionResult = { ok: true } | { ok: false; error: string };

/**
 * Send a draft campaign (Task 5). Validates with precheckCampaign, then
 * atomically flips draft -> sending (markCampaignSending), then kicks off
 * the actual throttled batch send as a DETACHED continuation — `void
 * runWithTenant(tenantId, () => runCampaignSend(...))`, the same
 * fire-and-forget shape the agent chat route uses (the request returns
 * immediately; the send survives because Railway runs this app as a
 * persistent `next start` process, not serverless). Credits are metered
 * per BATCH inside runCampaignSend itself, never all-up-front here.
 *
 * Review fix: `baseUrl` is computed ONCE here, IN-REQUEST (this action runs
 * inside the request, so getAppBaseUrl() can read the forwarded host), and
 * reused for both precheckCampaign's production-localhost guard and the
 * detached runCampaignSend call — neither of which may ever compute it
 * themselves (runCampaignSend has no request scope once detached; see
 * send.ts's doc comments on both functions for why that would silently ship
 * broken unsubscribe links in production).
 */
export async function sendCampaignAction(id: number): Promise<SendCampaignActionResult> {
  await requireAdmin();
  const tid = tenantId();
  const baseUrl = getAppBaseUrl();

  const pre = await precheckCampaign(tid, id, baseUrl);
  if (!pre.ok) return pre;

  const marked = markCampaignSending(tid, id);
  if (!marked.ok) return marked;

  await logActivity("campaigns.send", `Started sending campaign to ${pre.recipients} recipient(s)`);
  revalidatePath(`/campaigns/${id}`);
  revalidatePath("/campaigns");

  // Fire-and-forget: intentionally not awaited. See the doc comment above.
  void runWithTenant(tid, () => runCampaignSend(tid, id, baseUrl));

  return { ok: true };
}

/** Book a draft's send for a time (an ISO instant from the browser). Admin-only. */
export async function scheduleCampaignAction(id: number, whenIso: string): Promise<SendCampaignActionResult> {
  await requireAdmin();
  const tid = tenantId();
  const when = new Date(String(whenIso ?? ""));
  if (!Number.isFinite(when.getTime())) return { ok: false, error: "Pick a date and time." };
  const res = scheduleEmailCampaign(id, when, { tenantId: tid });
  if (!res.ok) return { ok: false, error: res.error };
  await logActivity("campaigns.send", `Scheduled "${res.campaign.name}" to send at ${when.toISOString()}`);
  revalidatePath(`/campaigns/${id}`);
  revalidatePath("/campaigns");
  revalidatePath("/marketing/schedule");
  return { ok: true };
}

/** Take a scheduled send off the schedule (back to draft). Admin-only. */
export async function unscheduleCampaignAction(id: number): Promise<SendCampaignActionResult> {
  await requireAdmin();
  const res = unscheduleEmailCampaign(id);
  if (!res.ok) return { ok: false, error: res.error };
  revalidatePath(`/campaigns/${id}`);
  revalidatePath("/campaigns");
  revalidatePath("/marketing/schedule");
  return { ok: true };
}

// ── Editorial Email Studio actions ───────────────────────────────────────────

export type SaveEmailDesignResult =
  | { ok: true; design: EmailDesign | null; previewHtml: string }
  | { ok: false; error: string };

/**
 * Save or clear the Editorial Email Studio design on a campaign. Allowed on
 * BOTH `draft` and `scheduled` campaigns so owners can upgrade scheduled emails
 * without unscheduling them.
 */
export async function saveCampaignDesignAction(
  id: number,
  design: EmailDesign | null,
): Promise<SaveEmailDesignResult> {
  await requireAdmin();
  const tid = tenantId();
  const campaign = getCampaign(id);
  if (!campaign) return { ok: false, error: "Campaign not found." };
  if (campaign.status !== "draft" && campaign.status !== "scheduled") {
    return { ok: false, error: `This campaign is ${campaign.status} and its design can no longer be changed.` };
  }
  const clean = design ? normalizeEmailDesign(design) : null;
  if (design && !clean) {
    return { ok: false, error: "Add a headline before saving this email design." };
  }
  setEmailDesign(id, clean);
  await logActivity(
    "campaigns.design",
    clean ? `Saved ${clean.layout} email design on "${campaign.name}"` : `Switched "${campaign.name}" back to plain text`,
  );
  revalidatePath(`/campaigns/${id}`);
  revalidatePath("/campaigns");
  revalidatePath("/marketing/campaigns");
  const compiled = compileCampaignEmail({
    tenantId: tid,
    baseUrl: null,
    subject: campaign.subject,
    preheader: campaign.preheader,
    plainBody: campaign.bodyHtml,
    design: clean,
    unsubscribeUrl: "#unsubscribe",
  });
  return { ok: true, design: clean, previewHtml: compiled.html };
}

export async function previewCampaignDesignAction(input: {
  subject: string;
  preheader?: string | null;
  plainBody: string;
  design: EmailDesign | null;
}): Promise<{ ok: true; html: string; isDesigned: boolean } | { ok: false; error: string }> {
  await requireAdmin();
  const tid = tenantId();
  const clean = input.design ? normalizeEmailDesign(input.design) : null;
  const compiled = compileCampaignEmail({
    tenantId: tid,
    baseUrl: null,
    subject: String(input.subject ?? ""),
    preheader: input.preheader ?? null,
    plainBody: String(input.plainBody ?? ""),
    design: clean,
    unsubscribeUrl: "#unsubscribe",
  });
  return { ok: true, html: compiled.html, isDesigned: compiled.isDesigned };
}

export type DesignEmailActionResult =
  | { ok: true; design: EmailDesign; previewHtml: string }
  | { ok: false; error: string };

/**
 * One-click AI art-direction: turns the subject + copy into a full structured
 * EmailDesign using the studio's real Photo Library and brand rules.
 */
export async function designCampaignEmailAction(input: {
  subject: string;
  preheader?: string | null;
  bodyText: string;
  preferredLayout?: EmailLayoutId | null;
  goalHint?: string | null;
  defaultCtaUrl?: string | null;
}): Promise<DesignEmailActionResult> {
  await requireAdmin();
  const tid = tenantId();
  const subject = String(input.subject ?? "").trim();
  const bodyText = String(input.bodyText ?? "").trim();
  if (!subject && !bodyText) {
    return { ok: false, error: "Add a subject line or some copy first so Adonis knows what to design." };
  }
  try {
    const { design } = await designEmailWithAi(
      {
        subject: subject || "Studio update",
        bodyText,
        preferredLayout: input.preferredLayout ?? null,
        goalHint: input.goalHint ?? null,
        defaultCtaUrl: input.defaultCtaUrl ?? null,
      },
      { tenantId: tid, agentKey: "email_design" },
    );
    const compiled = compileCampaignEmail({
      tenantId: tid,
      baseUrl: null,
      subject: subject || design.headline,
      preheader: input.preheader ?? null,
      plainBody: bodyText || design.body,
      design,
      unsubscribeUrl: "#unsubscribe",
    });
    return { ok: true, design, previewHtml: compiled.html };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof AiCapError
          ? err.message
          : err instanceof Error
            ? err.message
            : "Could not design this email right now.",
    };
  }
}

export interface EmailLibraryPhotoOption {
  id: number;
  label: string;
  thumbUrl: string;
}

export type GenerateEmailHeroResult =
  | { ok: true; photo: EmailLibraryPhotoOption }
  | { ok: false; error: string };

/**
 * Generate a bespoke widescreen (16:9) editorial hero photograph via FLUX.2 Pro
 * and save it directly into the studio's Photo Library so it can be reused.
 */
export async function generateEmailHeroImageAction(input: {
  scene: string;
  subject?: string;
}): Promise<GenerateEmailHeroResult> {
  await requireAdmin();
  const tid = tenantId();
  if (!isImageGenConfigured()) {
    return { ok: false, error: "AI image generation is not enabled on this server." };
  }
  const scene = String(input.scene ?? "").trim();
  if (!scene) {
    return { ok: false, error: "Describe the hero photograph you want to generate." };
  }
  const profile = getBusinessProfile();
  const houseStyle = defaultImageStyle(profile);
  const fullPrompt = [
    scene,
    `Editorial widescreen horizontal photography for ${profile.businessName || "a luxury wellness clinic"}.`,
    houseStyle,
    "Shot on medium format film, natural daylight, serene luxury magazine aesthetic, crisp detail, shallow depth of field. Absolutely NO text, NO words, NO logos, NO watermarks, NO typography anywhere in the image.",
  ].join(" ");

  try {
    const asset = await generatePostImage(
      { prompt: fullPrompt, aspectRatio: "1:1", customDims: { width: 1280, height: 736 } },
      { tenantId: tid, agentKey: "email_design" },
    );
    revalidatePath("/content-studio/library");
    return {
      ok: true,
      photo: {
        id: asset.id,
        label: asset.label || asset.originalName || `Photo ${asset.id}`,
        thumbUrl:
          emailMediaUrl(null, { tenantId: tid, assetId: asset.id, width: 640, graded: false }) ??
          `/api/content-studio/image-library/file/${encodeURIComponent(asset.filename)}`,
      },
    };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof AiCapError
          ? err.message
          : err instanceof Error
            ? err.message
            : "Could not generate the hero photograph.",
    };
  }
}
