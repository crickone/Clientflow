"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, Mail, Save, Send, Sparkles } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Input, Textarea, Label } from "@/components/ui/Input";
import { useConfirm } from "@/components/ui/ConfirmDialog";
import {
  createCampaignAction,
  draftCampaignBodyAction,
  sendCampaignAction,
  updateCampaignAction,
  type CampaignFormInput,
  type EmailLibraryPhotoOption,
} from "@/app/campaigns/actions";
import { EmailStudioPanel } from "@/components/campaigns/EmailStudioPanel";
// Type-only — lib/marketing/campaigns.ts is `server-only`; importing just the
// types keeps it out of this client bundle (mirrors DomainConnectCard's
// SendingDomainRecord import).
import type { CampaignAudience, CampaignRecord } from "@/lib/marketing/campaigns";
import type { EmailDesign } from "@/lib/marketing/emailDesignModel";
import { isFromAddressOnDomain, marketingFromEmailForDomain } from "@/lib/marketing/senderAddress";

const STATUS_TONE: Record<CampaignRecord["status"], "neutral" | "amber" | "green" | "red"> = {
  draft: "neutral",
  scheduled: "amber",
  sending: "amber",
  sent: "green",
  paused: "amber",
  failed: "red",
};

interface Props {
  /** null when composing a brand-new campaign; the saved record when editing one. */
  campaign: CampaignRecord | null;
  /** Distinct tags across all contacts, for the "tagged…" audience option. */
  availableTags: string[];
  /** Recipient count as of the campaign's last save (not a live/unsaved preview). Only meaningful when `campaign` is set. */
  recipientCount?: number | null;
  defaultFromName?: string;
  defaultFromEmail?: string;
  /** The tenant's sending domain, if connected — shown as a hint near From. */
  sendingDomain?: string | null;
  /** Whether `sendingDomain` has passed DNS verification. */
  sendingDomainVerified?: boolean;
  /** Inbox address where subscriber replies will be routed via Reply-To. */
  replyToEmail?: string | null;
  /** Optional saved Editorial Email Studio design for this campaign. */
  initialDesign?: EmailDesign | null;
  /** Server-rendered initial inbox HTML preview matching what gets sent. */
  initialPreviewHtml?: string;
  /** Studio Photo Library thumbnails for hero & feature card selection. */
  libraryPhotos?: EmailLibraryPhotoOption[];
  /** Whether AI hero image generation (FLUX.2 Pro) is configured. */
  imageGenEnabled?: boolean;
  /** Default CTA link suggested when starting a new editorial email design. */
  defaultCtaUrl?: string | null;
}

/**
 * The campaign composer (Task 4). One component handles BOTH creating a new
 * campaign and editing an existing draft — a brand-new campaign is really
 * just an edit session with `campaign: null` and nothing saved yet, so
 * there's one form, one Save handler, and no separate "quick create" step.
 * Mirrors DomainConnectCard's shape (useTransition + toast + router
 * navigation per action, never a raw form POST).
 */
export function CampaignEditor({
  campaign,
  availableTags,
  recipientCount,
  defaultFromName,
  defaultFromEmail,
  sendingDomain,
  sendingDomainVerified,
  replyToEmail,
  initialDesign = null,
  initialPreviewHtml = "",
  libraryPhotos = [],
  imageGenEnabled = false,
  defaultCtaUrl = null,
}: Props) {
  const router = useRouter();
  const confirm = useConfirm();
  const isNew = campaign === null;
  const locked = campaign !== null && campaign.status !== "draft";
  const canEditDesign = campaign === null || campaign.status === "draft" || campaign.status === "scheduled";

  const [name, setName] = useState(campaign?.name ?? "");
  const [subject, setSubject] = useState(campaign?.subject ?? "");
  const [preheader, setPreheader] = useState(campaign?.preheader ?? "");
  const [fromName, setFromName] = useState(campaign?.fromName ?? defaultFromName ?? "");
  const [fromEmail, setFromEmail] = useState(campaign?.fromEmail ?? defaultFromEmail ?? "");
  const [body, setBody] = useState(campaign?.bodyHtml ?? "");
  const [design, setDesign] = useState<EmailDesign | null>(initialDesign);

  const initialTag = campaign && campaign.audience.kind === "tag" ? campaign.audience.tag : availableTags[0] ?? "";
  const [audienceKind, setAudienceKind] = useState<CampaignAudience["kind"]>(campaign?.audience.kind ?? "all_subscribed");
  const [audienceTag, setAudienceTag] = useState(initialTag);

  // AI-draft inputs — ephemeral, never persisted on the campaign row (the
  // campaign only stores the resulting body text once generated).
  const [topic, setTopic] = useState("");
  const [tone, setTone] = useState("");
  const [aiAudience, setAiAudience] = useState("");
  const [targetWords, setTargetWords] = useState(150);

  const [error, setError] = useState<string | null>(null);
  const [saving, startSave] = useTransition();
  const [drafting, startDraft] = useTransition();
  const [sending, startSend] = useTransition();
  const busy = saving || drafting || sending;

  const canSave = name.trim() && subject.trim() && fromName.trim() && fromEmail.trim();
  const domainMismatch = Boolean(sendingDomain && fromEmail.trim() && !isFromAddressOnDomain(fromEmail, sendingDomain));
  const suggestedFromEmail = sendingDomain ? marketingFromEmailForDomain(fromEmail, sendingDomain) : "";
  const effectiveReplyTo =
    replyToEmail && replyToEmail.trim().toLowerCase() !== fromEmail.trim().toLowerCase()
      ? replyToEmail.trim()
      : null;

  function currentAudience(): CampaignAudience {
    return audienceKind === "tag" && audienceTag ? { kind: "tag", tag: audienceTag } : { kind: "all_subscribed" };
  }

  function save() {
    setError(null);
    const input: CampaignFormInput = {
      name,
      subject,
      preheader: preheader || null,
      fromName,
      fromEmail,
      bodyHtml: body,
      audience: currentAudience(),
      design,
    };
    startSave(async () => {
      const res = isNew ? await createCampaignAction(input) : await updateCampaignAction(campaign!.id, input);
      if (!res.ok) {
        setError(res.error);
        toast.error(res.error);
        return;
      }
      if (isNew) {
        toast.success("Campaign created");
        router.push(`/campaigns/${res.campaign.id}`);
      } else {
        toast.success("Draft saved");
        router.refresh();
      }
    });
  }

  async function draft() {
    if (!subject.trim()) {
      toast.error("Add a subject line first.");
      return;
    }
    if (!topic.trim()) {
      toast.error("Describe what this email is about.");
      return;
    }
    if (
      body.trim() &&
      !(await confirm({
        title: "Replace the current draft?",
        body: "This overwrites your current body with a new AI draft.",
        confirmLabel: "Replace",
        destructive: true,
      }))
    ) {
      return;
    }
    startDraft(async () => {
      const res = await draftCampaignBodyAction({
        subject,
        topic,
        tone: tone || undefined,
        audience: aiAudience || undefined,
        targetWords,
      });
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      setBody(res.content);
      toast.success("Draft generated — review and edit before saving.");
    });
  }

  async function send() {
    if (!campaign) return;
    const who = recipientCount != null ? `${recipientCount.toLocaleString()} recipient${recipientCount === 1 ? "" : "s"}` : "your audience";
    if (
      !(await confirm({
        title: "Send this campaign?",
        body: `This sends "${campaign.name}" to ${who} and can't be undone.`,
        confirmLabel: "Send",
        destructive: true,
      }))
    ) {
      return;
    }
    startSend(async () => {
      const res = await sendCampaignAction(campaign.id);
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      toast.success("Sending — this can take a few minutes for larger lists.");
      router.refresh();
    });
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 24 }}>
      <div className="campaign-editor-grid" style={{ display: "grid", gridTemplateColumns: "1fr 320px", gap: 24, alignItems: "start" }}>
        <div style={{ display: "flex", flexDirection: "column", gap: 20, minWidth: 0 }}>
          <Card style={{ padding: 20, display: "flex", flexDirection: "column", gap: 14 }}>
            <div>
              <Label htmlFor="c-name" srOnly>Campaign name</Label>
              <Input
                id="c-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Campaign name"
                disabled={locked}
              />
            </div>
            <div>
              <Label htmlFor="c-subject" srOnly>Subject line</Label>
              <Input
                id="c-subject"
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="Subject line"
                disabled={locked}
              />
            </div>
            <div>
              <Label htmlFor="c-preheader" srOnly>Preheader (optional)</Label>
              <Input
                id="c-preheader"
                value={preheader}
                onChange={(e) => setPreheader(e.target.value)}
                placeholder="Preheader (optional)"
                disabled={locked}
              />
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14 }}>
              <div>
                <Label htmlFor="c-fromname" srOnly>From name</Label>
                <Input
                  id="c-fromname"
                  value={fromName}
                  onChange={(e) => setFromName(e.target.value)}
                  placeholder="From name"
                  disabled={locked}
                />
              </div>
              <div>
                <Label htmlFor="c-fromemail" srOnly>From address</Label>
                <Input
                  id="c-fromemail"
                  value={fromEmail}
                  onChange={(e) => setFromEmail(e.target.value)}
                  placeholder="From address"
                  disabled={locked}
                />
              </div>
            </div>
            {sendingDomain && (
              domainMismatch ? (
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 12,
                    flexWrap: "wrap",
                    padding: "9px 12px",
                    borderRadius: 8,
                    background: "rgba(245, 158, 11, 0.1)",
                    border: "1px solid rgba(245, 158, 11, 0.3)",
                    fontSize: 12.5,
                    color: "var(--text-secondary)",
                  }}
                >
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                    <AlertTriangle size={14} style={{ color: "var(--warning, #f59e0b)", flexShrink: 0 }} />
                    <span>
                      From address must use <strong style={{ color: "var(--text-primary)" }}>{sendingDomain}</strong> to send.
                      {effectiveReplyTo ? ` Replies still go to ${effectiveReplyTo}.` : ""}
                    </span>
                  </span>
                  {!locked && suggestedFromEmail && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setFromEmail(suggestedFromEmail)}
                    >
                      Use {suggestedFromEmail}
                    </Button>
                  )}
                </div>
              ) : (
                <div style={{ fontSize: 12, color: "var(--text-tertiary)" }}>
                  {sendingDomainVerified === false ? "Sending domain (unverified): " : "Verified sending domain: "}
                  <strong style={{ color: "var(--text-secondary)" }}>{sendingDomain}</strong>
                  {effectiveReplyTo ? (
                    <>
                      {" · Replies go to "}
                      <strong style={{ color: "var(--text-secondary)" }}>{effectiveReplyTo}</strong>
                    </>
                  ) : null}
                </div>
              )
            )}
          </Card>

          {!design && (
            <Card style={{ padding: 20, display: "flex", flexDirection: "column", gap: 14 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <Sparkles size={14} strokeWidth={1.75} />
                <strong style={{ fontSize: 14, color: "var(--text-primary)" }}>Copy &amp; AI draft</strong>
              </div>
              <div>
                <Label htmlFor="ai-topic" srOnly>What&apos;s this email about?</Label>
                <Input
                  id="ai-topic"
                  value={topic}
                  onChange={(e) => setTopic(e.target.value)}
                  placeholder="What's this email about?"
                  disabled={locked}
                />
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 140px", gap: 14 }}>
                <div>
                  <Label htmlFor="ai-tone" srOnly>Tone (optional)</Label>
                  <Input
                    id="ai-tone"
                    value={tone}
                    onChange={(e) => setTone(e.target.value)}
                    placeholder="Tone (optional)"
                    disabled={locked}
                  />
                </div>
                <div>
                  <Label htmlFor="ai-words">Target words</Label>
                  <Input
                    id="ai-words"
                    type="number"
                    min={40}
                    max={600}
                    value={targetWords}
                    onChange={(e) => setTargetWords(Number(e.target.value) || 150)}
                    disabled={locked}
                  />
                </div>
              </div>
              <div>
                <Label htmlFor="ai-audience" srOnly>Who&apos;s this for? (optional)</Label>
                <Input
                  id="ai-audience"
                  value={aiAudience}
                  onChange={(e) => setAiAudience(e.target.value)}
                  placeholder="Who's this for? (optional)"
                  disabled={locked}
                />
              </div>
              <div>
                <Button type="button" variant="secondary" onClick={draft} disabled={busy || locked} loading={drafting}>
                  <Sparkles size={14} /> {drafting ? "Drafting..." : "Write copy with AI"}
                </Button>
              </div>

              <div>
                <Label htmlFor="c-body" srOnly>Body</Label>
                <Textarea
                  id="c-body"
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                  rows={10}
                  placeholder="Plain-text body (or click Design with Adonis below to turn this into an editorial email)"
                  disabled={locked}
                />
              </div>
            </Card>
          )}

          {error && (
            <div
              style={{
                background: "rgba(248,113,113,0.08)",
                border: "1px solid rgba(248,113,113,0.3)",
                borderRadius: "var(--radius)",
                padding: "10px 12px",
                fontSize: 13,
                color: "var(--text-secondary)",
              }}
            >
              {error}
            </div>
          )}
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
          <Card style={{ padding: 20, display: "flex", flexDirection: "column", gap: 14 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <Mail size={16} strokeWidth={1.75} />
              <strong style={{ fontSize: 14, color: "var(--text-primary)" }}>Audience</strong>
              {campaign && (
                <span style={{ marginLeft: "auto" }}>
                  <Badge tone={STATUS_TONE[campaign.status]}>{campaign.status}</Badge>
                </span>
              )}
            </div>

            {locked && (
              <div style={{ fontSize: 12, color: "var(--text-tertiary)", lineHeight: 1.5 }}>
                {campaign!.status === "scheduled"
                  ? "Audience and subject are locked while scheduled, but you can still update the visual design below."
                  : `This campaign is ${campaign!.status} and can no longer be edited.`}
              </div>
            )}

            <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 13, color: "var(--text-secondary)" }}>
              <input
                type="radio"
                name="audience"
                checked={audienceKind === "all_subscribed"}
                onChange={() => setAudienceKind("all_subscribed")}
                disabled={locked}
              />
              All subscribed contacts
            </label>
            <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 13, color: "var(--text-secondary)" }}>
              <input
                type="radio"
                name="audience"
                checked={audienceKind === "tag"}
                onChange={() => setAudienceKind("tag")}
                disabled={locked || availableTags.length === 0}
              />
              Contacts tagged…
            </label>

            {audienceKind === "tag" &&
              (availableTags.length > 0 ? (
                <select
                  className="field"
                  value={audienceTag}
                  onChange={(e) => setAudienceTag(e.target.value)}
                  disabled={locked}
                  style={selectStyle}
                >
                  {availableTags.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              ) : (
                <div style={{ fontSize: 12, color: "var(--text-tertiary)" }}>No tags on any contact yet.</div>
              ))}

            {campaign && recipientCount != null && (
              <div style={{ fontSize: 12, color: "var(--text-tertiary)", borderTop: "1px solid var(--hairline)", paddingTop: 12 }}>
                {recipientCount.toLocaleString()} recipient{recipientCount === 1 ? "" : "s"} as of last save.
              </div>
            )}
          </Card>

          <Card style={{ padding: 20, display: "flex", flexDirection: "column", gap: 12 }}>
            <Button onClick={save} disabled={busy || !canSave || locked} loading={saving}>
              <Save size={14} /> {isNew ? "Create campaign" : "Save draft"}
            </Button>
            <Button
              variant="secondary"
              onClick={send}
              disabled={isNew || locked || busy}
              loading={sending}
              title={
                isNew
                  ? "Save the campaign as a draft first."
                  : locked
                    ? `This campaign is already ${campaign!.status} and can't be sent again.`
                    : undefined
              }
            >
              <Send size={14} /> {sending ? "Sending…" : "Send campaign"}
            </Button>
            <div style={{ fontSize: 11, color: "var(--text-tertiary)", lineHeight: 1.5 }}>
              {isNew
                ? "Save this campaign as a draft first, then come back to send it."
                : locked
                  ? `This campaign is ${campaign!.status} and can't be sent again.`
                  : "Sends immediately to every eligible, subscribed recipient — this can't be undone."}
            </div>
          </Card>
        </div>
      </div>

      <EmailStudioPanel
        campaignId={campaign?.id ?? null}
        campaignStatus={campaign?.status ?? null}
        subject={subject}
        preheader={preheader}
        plainBody={body}
        fromName={fromName}
        fromEmail={fromEmail}
        design={design}
        onChangeDesign={setDesign}
        onSyncPlainBody={setBody}
        initialPreviewHtml={initialPreviewHtml}
        libraryPhotos={libraryPhotos}
        imageGenEnabled={imageGenEnabled}
        defaultCtaUrl={defaultCtaUrl}
        canEditDesign={canEditDesign}
      />
    </div>
  );
}

const selectStyle: React.CSSProperties = {
  width: "100%",
  background: "var(--surface-1)",
  border: "1px solid var(--grid)",
  borderRadius: "var(--radius)",
  padding: "10px 14px",
  color: "var(--text-primary)",
  fontSize: 14,
  outline: "none",
  fontFamily: "inherit",
};
