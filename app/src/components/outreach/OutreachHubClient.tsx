"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  Check,
  Info,
  Mail,
  MapPin,
  Phone,
  Plus,
  ShieldBan,
  Trash2,
  X,
} from "lucide-react";
import { toast } from "sonner";

import {
  addSuppressionAction,
  createOutreachCampaignAction,
  deleteOutreachCampaignAction,
  removeSuppressionAction,
} from "@/app/marketing/outreach/actions";
import { PageHeader } from "@/components/layout/PageHeader";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, CardLabel, CardValue } from "@/components/ui/Card";
import { useConfirm } from "@/components/ui/ConfirmDialog";
import { Dialog, DialogContent } from "@/components/ui/Dialog";
import { EmptyState } from "@/components/ui/EmptyState";
import { Input, Label, Textarea } from "@/components/ui/Input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/Tabs";
import type { EmailProvider } from "@/lib/email";
import { OUTREACH_MAX_KEYWORDS } from "@/lib/outreach/model";
import {
  OUTREACH_PRESETS,
  OUTREACH_SUGGESTED_KEYWORDS,
  type OutreachPreset,
} from "@/lib/outreach/presets";
import type {
  OutreachCampaignStats,
  OutreachSuppressionReason,
} from "@/lib/outreach/store";
import { formatDate } from "@/lib/utils";

export interface OutreachHubCampaignRow {
  id: number;
  name: string;
  locationQuery: string;
  radiusKm: number;
  keywords: string[];
  offerPitch: string;
  followUpCount: number;
  followUpGapDays: number;
  dailySendCap: number;
  status: string;
  pauseReason: string | null;
  pipelineId: number | null;
  createdAt: number;
  stats: OutreachCampaignStats;
}

export interface OutreachHubSuppressionRow {
  id: number;
  email: string | null;
  domain: string | null;
  reason: string;
  createdAt: number;
}

export interface OutreachHubClientProps {
  campaigns: OutreachHubCampaignRow[];
  summary: {
    activeCampaigns: number;
    totalCampaigns: number;
    contactedThisWeek: number;
    repliesTotal: number;
    callListRemaining: number;
    sentTodayTenant: number;
    hardDailyCap: number;
    suppressionCount: number;
  };
  suppressions: OutreachHubSuppressionRow[];
  placesConfigured: boolean;
  emailProvider: EmailProvider;
  defaultLocation: string;
}

function clientError(err: unknown, fallback: string): string {
  return err instanceof Error && err.message.trim() ? err.message.trim() : fallback;
}

const CAMPAIGN_STATUS_META: Record<
  string,
  { label: string; tone: "neutral" | "success" | "warning" | "info"; dot?: boolean }
> = {
  draft: { label: "Draft", tone: "neutral" },
  active: { label: "Active", tone: "success", dot: true },
  paused: { label: "Paused", tone: "warning" },
  complete: { label: "Complete", tone: "info" },
};

const SUPPRESSION_REASON_LABEL: Record<string, string> = {
  manual: "Manual",
  unsubscribed: "Unsubscribed",
  replied_no: "Replied opt-out",
  bounced: "Bounced",
};

const SELECT_STYLE: React.CSSProperties = {
  width: "100%",
  minHeight: 40,
  padding: "8px 36px 8px 12px",
  backgroundColor: "var(--field-bg)",
  border: "1px solid var(--field-border)",
  borderRadius: "var(--radius-field)",
  color: "var(--text-primary)",
  fontSize: 13.5,
  outline: "none",
};

function bannerStyle(tone: "warning" | "info"): React.CSSProperties {
  const isWarn = tone === "warning";
  return {
    display: "flex",
    alignItems: "flex-start",
    gap: 12,
    padding: "13px 16px",
    borderRadius: "var(--radius)",
    background: isWarn ? "var(--warning-soft)" : "var(--info-soft)",
    border: `1px solid color-mix(in srgb, ${isWarn ? "var(--warning)" : "var(--info)"} 28%, transparent)`,
    color: "var(--text-primary)",
    fontSize: 13.5,
    lineHeight: 1.5,
  };
}

export function OutreachHubClient({
  campaigns,
  summary,
  suppressions,
  placesConfigured,
  emailProvider,
  defaultLocation,
}: OutreachHubClientProps) {
  const router = useRouter();
  const confirm = useConfirm();

  const [activeTab, setActiveTab] = React.useState<"campaigns" | "suppressions">(
    "campaigns",
  );
  const [createOpen, setCreateOpen] = React.useState(false);

  // New campaign dialog form state
  const nameInputRef = React.useRef<HTMLInputElement | null>(null);
  const [selectedPresetId, setSelectedPresetId] = React.useState<string | null>(null);
  const [name, setName] = React.useState("");
  const [locationQuery, setLocationQuery] = React.useState(defaultLocation);
  const [radiusKm, setRadiusKm] = React.useState(15);
  const [keywords, setKeywords] = React.useState<string[]>([]);
  const [keywordDraft, setKeywordDraft] = React.useState("");
  const [offerPitch, setOfferPitch] = React.useState("");
  const [followUpCount, setFollowUpCount] = React.useState(2);
  const [followUpGapDaysInput, setFollowUpGapDaysInput] = React.useState("4");
  const [dailySendCapInput, setDailySendCapInput] = React.useState("15");
  const [creating, setCreating] = React.useState(false);

  // Delete loading state
  const [deletingId, setDeletingId] = React.useState<number | null>(null);

  // Suppression form state
  const [supTarget, setSupTarget] = React.useState("");
  const [supReason, setSupReason] = React.useState<OutreachSuppressionReason>("manual");
  const [addingSup, setAddingSup] = React.useState(false);
  const [removingSupId, setRemovingSupId] = React.useState<number | null>(null);

  function resetCreateDialog(preset?: OutreachPreset) {
    const loc = defaultLocation.trim();
    if (preset) {
      setSelectedPresetId(preset.id);
      setName(loc ? `${preset.shortLabel} - ${loc}` : preset.label);
      setLocationQuery(loc);
      setRadiusKm(preset.defaultRadiusKm);
      setKeywords([...preset.keywords]);
      setOfferPitch(preset.starterOfferPitch);
    } else {
      setSelectedPresetId(null);
      setName("");
      setLocationQuery(loc);
      setRadiusKm(15);
      setKeywords([]);
      setOfferPitch("");
    }
    setKeywordDraft("");
    setFollowUpCount(2);
    setFollowUpGapDaysInput("4");
    setDailySendCapInput("15");
  }

  function openNewCampaign(preset?: OutreachPreset) {
    resetCreateDialog(preset);
    setCreateOpen(true);
  }

  function applyPreset(preset: OutreachPreset) {
    const prevPreset = OUTREACH_PRESETS.find((p) => p.id === selectedPresetId);
    setSelectedPresetId(preset.id);
    const trimmedLoc = locationQuery.trim();
    const shouldReplaceName =
      !name.trim() ||
      (prevPreset &&
        (name.trim() === prevPreset.label ||
          name.trim().startsWith(`${prevPreset.shortLabel} -`)));
    if (shouldReplaceName) {
      setName(trimmedLoc ? `${preset.shortLabel} - ${trimmedLoc}` : preset.label);
    }
    setKeywords([...preset.keywords]);
    setRadiusKm(preset.defaultRadiusKm);
    setOfferPitch(preset.starterOfferPitch);
  }

  function mergeKeywordDraft(current: string[], draft: string): { next: string[]; hitCap: boolean } {
    const parts = draft
      .split(",")
      .map((part) => part.replace(/\s+/g, " ").trim())
      .filter(Boolean);
    if (parts.length === 0) return { next: current, hitCap: false };
    const next = [...current];
    const seen = new Set(current.map((k) => k.toLowerCase()));
    let hitCap = false;
    for (const part of parts) {
      const key = part.toLowerCase();
      if (seen.has(key)) continue;
      if (next.length >= OUTREACH_MAX_KEYWORDS) {
        hitCap = true;
        break;
      }
      seen.add(key);
      next.push(part);
    }
    return { next, hitCap };
  }

  function addKeywordChip() {
    if (!keywordDraft.trim()) return;
    const { next, hitCap } = mergeKeywordDraft(keywords, keywordDraft);
    if (hitCap) {
      toast.error(`Up to ${OUTREACH_MAX_KEYWORDS} search keywords per campaign.`);
    }
    setKeywords(next);
    setKeywordDraft("");
  }

  function toggleSuggestedKeyword(kw: string) {
    const key = kw.toLowerCase();
    const exists = keywords.some((k) => k.toLowerCase() === key);
    if (exists) {
      setKeywords((prev) => prev.filter((k) => k.toLowerCase() !== key));
      return;
    }
    if (keywords.length >= OUTREACH_MAX_KEYWORDS) {
      toast.error(`Up to ${OUTREACH_MAX_KEYWORDS} search keywords per campaign.`);
      return;
    }
    setKeywords((prev) => [...prev, kw]);
  }

  function removeKeywordChip(idx: number) {
    setKeywords((prev) => prev.filter((_, i) => i !== idx));
  }

  async function handleCreateSubmit(e: React.FormEvent) {
    e.preventDefault();
    const { next: finalKeywords } = mergeKeywordDraft(keywords, keywordDraft);

    if (!name.trim()) {
      toast.error("Enter a campaign name.");
      return;
    }
    if (!locationQuery.trim()) {
      toast.error("Enter a target town, address, or Eircode.");
      return;
    }
    if (finalKeywords.length === 0) {
      toast.error("Add at least one business keyword or pick a preset.");
      return;
    }

    const parsedGap = Number(followUpGapDaysInput.trim());
    if (
      !followUpGapDaysInput.trim() ||
      !Number.isInteger(parsedGap) ||
      parsedGap < 2 ||
      parsedGap > 14
    ) {
      toast.error("Enter a follow-up gap between 2 and 14 business days.");
      return;
    }

    const parsedCap = Number(dailySendCapInput.trim());
    if (
      !dailySendCapInput.trim() ||
      !Number.isInteger(parsedCap) ||
      parsedCap < 1 ||
      parsedCap > 30
    ) {
      toast.error("Enter a daily send cap between 1 and 30.");
      return;
    }

    setCreating(true);
    try {
      const res = await createOutreachCampaignAction({
        name: name.trim(),
        locationQuery: locationQuery.trim(),
        radiusKm,
        keywords: finalKeywords,
        offerPitch: offerPitch.trim(),
        followUpCount,
        followUpGapDays: parsedGap,
        dailySendCap: parsedCap,
      });
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      toast.success("Outreach campaign created.");
      setCreateOpen(false);
      router.push(`/marketing/outreach/${res.campaignId}`);
    } catch (err) {
      toast.error(clientError(err, "Could not create outreach campaign."));
    } finally {
      setCreating(false);
    }
  }

  async function handleDeleteCampaign(campaign: OutreachHubCampaignRow) {
    const ok = await confirm({
      title: `Delete "${campaign.name}"?`,
      body: "This removes the campaign, all discovered prospects, and any drafted or queued outreach messages. Promoted CRM leads and Do-Not-Contact suppressions are kept.",
      confirmLabel: "Delete campaign",
      destructive: true,
    });
    if (!ok) return;

    setDeletingId(campaign.id);
    try {
      const res = await deleteOutreachCampaignAction(campaign.id);
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      toast.success("Campaign deleted.");
      router.refresh();
    } catch (err) {
      toast.error(clientError(err, "Could not delete campaign."));
    } finally {
      setDeletingId(null);
    }
  }

  async function handleAddSuppression(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = supTarget.trim();
    if (!trimmed) {
      toast.error("Enter an email address or corporate domain.");
      return;
    }
    setAddingSup(true);
    try {
      const res = await addSuppressionAction({
        target: trimmed,
        reason: supReason,
      });
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      toast.success(
        `Added ${res.email || res.domain} to the Do-Not-Contact list.`,
      );
      setSupTarget("");
      setSupReason("manual");
      router.refresh();
    } catch (err) {
      toast.error(clientError(err, "Could not add entry to Do-Not-Contact list."));
    } finally {
      setAddingSup(false);
    }
  }

  async function handleRemoveSuppression(row: OutreachHubSuppressionRow) {
    const label = row.email || row.domain || "this entry";
    const ok = await confirm({
      title: "Remove from Do-Not-Contact?",
      body: `Remove ${label} from your suppression list? Only remove entries added by mistake.`,
      confirmLabel: "Remove",
      destructive: true,
    });
    if (!ok) return;

    setRemovingSupId(row.id);
    try {
      const res = await removeSuppressionAction(row.id);
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      toast.success("Removed from Do-Not-Contact list.");
      router.refresh();
    } catch (err) {
      toast.error(clientError(err, "Could not remove suppression entry."));
    } finally {
      setRemovingSupId(null);
    }
  }

  return (
    <div className="app-page">
      <PageHeader
        eyebrow="Growth"
        title="Corporate outreach"
        subtitle="Discover nearby offices, clubs, clinics, and hotels, draft personalised 1-to-1 emails with human approval, send on a calm weekday schedule, and promote replies to your Corporate & B2B pipeline."
        actions={
          <Button onClick={() => openNewCampaign()}>
            <Plus size={15} /> New outreach campaign
          </Button>
        }
      />

      {/* Setup hints (non-blocking) */}
      {(!placesConfigured || emailProvider === "none" || emailProvider === "resend") && (
        <div style={{ display: "grid", gap: 10, marginBottom: 20 }}>
          {!placesConfigured && (
            <div style={bannerStyle("warning")} role="status">
              <AlertTriangle
                size={17}
                style={{ color: "var(--warning)", flexShrink: 0, marginTop: 2 }}
              />
              <div>
                <strong style={{ fontWeight: 600 }}>Google Places discovery is not configured yet.</strong>{" "}
                Add <code style={{ fontSize: 12.5 }}>GOOGLE_PLACES_API_KEY</code> on the server to discover nearby businesses automatically. You can still create and configure campaigns now.
              </div>
            </div>
          )}
          {emailProvider === "none" && (
            <div style={bannerStyle("warning")} role="status">
              <AlertTriangle
                size={17}
                style={{ color: "var(--warning)", flexShrink: 0, marginTop: 2 }}
              />
              <div style={{ flex: 1 }}>
                <strong style={{ fontWeight: 600 }}>No outbound email sender connected.</strong>{" "}
                Connect Gmail, IMAP/SMTP, or a verified Resend sender in{" "}
                <Link
                  href="/settings/email"
                  style={{ color: "var(--accent)", textDecoration: "underline" }}
                >
                  Settings &rarr; Email
                </Link>{" "}
                before activating sending. Discovery, drafting, and the Call List work right away.
              </div>
            </div>
          )}
          {emailProvider === "resend" && (
            <div style={bannerStyle("info")} role="status">
              <Info
                size={17}
                style={{ color: "var(--info)", flexShrink: 0, marginTop: 2 }}
              />
              <div>
                Sending via your verified Resend domain works today. Connect Gmail or IMAP in{" "}
                <Link
                  href="/settings/email"
                  style={{ color: "var(--accent)", textDecoration: "underline" }}
                >
                  Settings &rarr; Email
                </Link>{" "}
                anytime for automatic reply detection and studio-mailbox threading.
              </div>
            </div>
          )}
        </div>
      )}

      {/* KPI Strip */}
      <div className="ch-kpis" style={{ marginBottom: 24 }}>
        <Card className="ch-kpi">
          <CardLabel style={{ marginBottom: 4 }}>Active campaigns</CardLabel>
          <CardValue style={{ fontSize: 30 }}>{summary.activeCampaigns}</CardValue>
          <div style={{ fontSize: 12, color: "var(--text-tertiary)", marginTop: 4 }}>
            {summary.totalCampaigns} total campaign{summary.totalCampaigns === 1 ? "" : "s"}
          </div>
        </Card>
        <Card className="ch-kpi">
          <CardLabel style={{ marginBottom: 4 }}>Contacted this week</CardLabel>
          <CardValue style={{ fontSize: 30 }}>{summary.contactedThisWeek}</CardValue>
          <div style={{ fontSize: 12, color: "var(--text-tertiary)", marginTop: 4 }}>
            {summary.sentTodayTenant}/{summary.hardDailyCap} account sends today
          </div>
        </Card>
        <Card className="ch-kpi">
          <CardLabel style={{ marginBottom: 4 }}>Replies</CardLabel>
          <CardValue style={{ fontSize: 30 }}>{summary.repliesTotal}</CardValue>
          <div style={{ fontSize: 12, color: "var(--text-tertiary)", marginTop: 4 }}>
            Promoted to Corporate &amp; B2B
          </div>
        </Card>
        <Card className="ch-kpi">
          <CardLabel style={{ marginBottom: 4 }}>Call list open</CardLabel>
          <CardValue style={{ fontSize: 30 }}>{summary.callListRemaining}</CardValue>
          <div style={{ fontSize: 12, color: "var(--text-tertiary)", marginTop: 4 }}>
            Phone-only prospects to follow up
          </div>
        </Card>
      </div>

      {/* Main tabs: Campaigns vs Do-Not-Contact */}
      <Tabs
        value={activeTab}
        onValueChange={(v) => setActiveTab(v as "campaigns" | "suppressions")}
      >
        <TabsList>
          <TabsTrigger value="campaigns">
            <Building2 size={15} />
            Campaigns ({campaigns.length})
          </TabsTrigger>
          <TabsTrigger value="suppressions">
            <ShieldBan size={15} />
            Do-Not-Contact ({suppressions.length})
          </TabsTrigger>
        </TabsList>

        <TabsContent value="campaigns">
          {campaigns.length === 0 ? (
            <div style={{ display: "grid", gap: 20 }}>
              <EmptyState
                icon={<Building2 size={24} />}
                title="No corporate outreach campaigns yet"
                message="Pick a local target group below or create a custom campaign to find nearby businesses, extract public contact emails, and draft tailored 1-to-1 outreach."
                action={
                  <Button onClick={() => openNewCampaign()}>
                    <Plus size={15} /> New outreach campaign
                  </Button>
                }
              />

              <div>
                <div
                  style={{
                    fontSize: 12,
                    fontWeight: 600,
                    textTransform: "uppercase",
                    letterSpacing: "0.08em",
                    color: "var(--text-tertiary)",
                    marginBottom: 12,
                  }}
                >
                  Quick-start presets
                </div>
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))",
                    gap: 12,
                  }}
                >
                  {OUTREACH_PRESETS.map((preset) => (
                    <Card
                      key={preset.id}
                      interactive
                      onClick={() => openNewCampaign(preset)}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          openNewCampaign(preset);
                        }
                      }}
                      style={{
                        padding: 16,
                        display: "grid",
                        gap: 8,
                        alignContent: "space-between",
                      }}
                    >
                      <div>
                        <div
                          style={{
                            fontSize: 14.5,
                            fontWeight: 600,
                            color: "var(--text-primary)",
                            marginBottom: 4,
                          }}
                        >
                          {preset.shortLabel}
                        </div>
                        <p
                          style={{
                            fontSize: 12.5,
                            color: "var(--text-secondary)",
                            lineHeight: 1.45,
                            margin: 0,
                          }}
                        >
                          {preset.description}
                        </p>
                      </div>
                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: 8,
                          paddingTop: 6,
                          fontSize: 12,
                          color: "var(--accent)",
                          fontWeight: 500,
                        }}
                      >
                        <span>{preset.keywords.slice(0, 3).join(", ")}</span>
                        <ArrowRight size={14} />
                      </div>
                    </Card>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <div className="dt-wrap">
              <table className="dt">
                <thead>
                  <tr>
                    <th>Campaign</th>
                    <th>Target area &amp; keywords</th>
                    <th>Prospects</th>
                    <th>Sent / Replied</th>
                    <th>Status</th>
                    <th className="dt-num">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {campaigns.map((c) => {
                    const meta = CAMPAIGN_STATUS_META[c.status] ?? {
                      label: c.status,
                      tone: "neutral" as const,
                    };
                    const isAutoPaused = c.status === "paused" && Boolean(c.pauseReason);
                    return (
                      <tr key={c.id}>
                        <td>
                          <div className="dt-cell">
                            <Link
                              href={`/marketing/outreach/${c.id}`}
                              className="dt-title"
                            >
                              {c.name}
                            </Link>
                            <div className="dt-meta">
                              <span>Created {formatDate(c.createdAt)}</span>
                              <span>Cap {c.dailySendCap}/day</span>
                            </div>
                          </div>
                        </td>
                        <td>
                          <div className="dt-cell">
                            <div
                              style={{
                                display: "inline-flex",
                                alignItems: "center",
                                gap: 5,
                                fontSize: 13.5,
                                color: "var(--text-primary)",
                              }}
                            >
                              <MapPin size={13} style={{ color: "var(--text-tertiary)" }} />
                              <span>
                                {c.locationQuery} ({c.radiusKm} km)
                              </span>
                            </div>
                            {c.keywords.length > 0 && (
                              <div className="dt-meta">
                                {c.keywords.slice(0, 4).join(" · ")}
                                {c.keywords.length > 4
                                  ? ` +${c.keywords.length - 4}`
                                  : ""}
                              </div>
                            )}
                          </div>
                        </td>
                        <td>
                          <div className="dt-cell">
                            <span style={{ fontWeight: 500 }}>
                              {c.stats.totalProspects} found
                            </span>
                            <div className="dt-meta">
                              <span>
                                <Mail size={12} /> {c.stats.emailReadyCount} email
                              </span>
                              <span>
                                <Phone size={12} /> {c.stats.callListCount} call
                              </span>
                            </div>
                          </div>
                        </td>
                        <td>
                          <div className="dt-cell">
                            <span>
                              {c.stats.emailsSentTotal} sent ·{" "}
                              <strong style={{ color: "var(--text-primary)" }}>
                                {c.stats.repliedCount} replied
                              </strong>
                            </span>
                            <div className="dt-meta">
                              {c.stats.draftedCount > 0 && (
                                <span>{c.stats.draftedCount} awaiting approval</span>
                              )}
                              {c.stats.approvedCount > 0 && (
                                <span>{c.stats.approvedCount} queued</span>
                              )}
                              {c.stats.promotedCount > 0 && (
                                <span>{c.stats.promotedCount} in CRM</span>
                              )}
                            </div>
                          </div>
                        </td>
                        <td>
                          <div style={{ display: "grid", gap: 4, justifyItems: "start" }}>
                            <Badge tone={meta.tone} dot={meta.dot}>
                              {meta.label}
                            </Badge>
                            {isAutoPaused && (
                              <span
                                title={c.pauseReason ?? undefined}
                                style={{
                                  display: "inline-flex",
                                  alignItems: "center",
                                  gap: 4,
                                  fontSize: 11.5,
                                  color: "var(--danger)",
                                  maxWidth: 200,
                                  overflow: "hidden",
                                  textOverflow: "ellipsis",
                                  whiteSpace: "nowrap",
                                }}
                              >
                                <AlertTriangle size={12} style={{ flexShrink: 0 }} />
                                {c.pauseReason}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="dt-num">
                          <div
                            style={{
                              display: "inline-flex",
                              alignItems: "center",
                              gap: 6,
                            }}
                          >
                            <Link href={`/marketing/outreach/${c.id}`}>
                              <Button variant="outline" size="sm">
                                Open <ArrowRight size={13} />
                              </Button>
                            </Link>
                            <Button
                              variant="ghost"
                              size="icon"
                              aria-label={`Delete ${c.name}`}
                              loading={deletingId === c.id}
                              onClick={() => handleDeleteCampaign(c)}
                            >
                              <Trash2 size={14} />
                            </Button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </TabsContent>

        <TabsContent value="suppressions">
          <div style={{ display: "grid", gap: 20 }}>
            <Card style={{ padding: 20 }}>
              <div style={{ marginBottom: 14 }}>
                <h2
                  style={{
                    fontSize: 15,
                    fontWeight: 600,
                    color: "var(--text-primary)",
                    margin: 0,
                  }}
                >
                  Add to Do-Not-Contact list
                </h2>
                <p
                  style={{
                    fontSize: 13,
                    color: "var(--text-secondary)",
                    margin: "4px 0 0",
                    lineHeight: 1.5,
                  }}
                >
                  Suppressing a corporate email automatically blocks its entire company domain across all campaigns. Free webmail addresses (Gmail, Outlook, Yahoo, iCloud) block only that exact address.
                </p>
              </div>
              <form
                onSubmit={handleAddSuppression}
                style={{
                  display: "flex",
                  flexWrap: "wrap",
                  gap: 10,
                  alignItems: "flex-end",
                }}
              >
                <div style={{ flex: "1 1 240px", minWidth: 0 }}>
                  <Label htmlFor="sup-target">Email address or corporate domain</Label>
                  <Input
                    id="sup-target"
                    value={supTarget}
                    onChange={(e) => setSupTarget(e.target.value)}
                    placeholder="e.g. info@acmelaw.ie or acmelaw.ie"
                    style={{ padding: "9px 12px", minHeight: 40, fontSize: 13.5 }}
                  />
                </div>
                <div style={{ flex: "0 1 200px", minWidth: 160 }}>
                  <Label htmlFor="sup-reason">Reason</Label>
                  <select
                    id="sup-reason"
                    value={supReason}
                    onChange={(e) =>
                      setSupReason(e.target.value as OutreachSuppressionReason)
                    }
                    className="field"
                    style={SELECT_STYLE}
                  >
                    <option value="manual">Manual block</option>
                    <option value="unsubscribed">Unsubscribed</option>
                    <option value="replied_no">Replied opt-out</option>
                    <option value="bounced">Bounced</option>
                  </select>
                </div>
                <Button type="submit" loading={addingSup} style={{ minHeight: 40 }}>
                  <ShieldBan size={14} /> Add suppression
                </Button>
              </form>
            </Card>

            {suppressions.length === 0 ? (
              <EmptyState
                icon={<ShieldBan size={24} />}
                title="No suppressed emails or domains"
                message="Unsubscribe link clicks, negative replies, hard bounces, and manual Do-Not-Contact entries appear here automatically."
              />
            ) : (
              <div className="dt-wrap">
                <table className="dt">
                  <thead>
                    <tr>
                      <th>Email</th>
                      <th>Domain</th>
                      <th>Reason</th>
                      <th>Added</th>
                      <th className="dt-num">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {suppressions.map((row) => (
                      <tr key={row.id}>
                        <td className="dt-mono">{row.email || "—"}</td>
                        <td className="dt-mono">{row.domain || "—"}</td>
                        <td>
                          <Badge
                            tone={
                              row.reason === "bounced"
                                ? "danger"
                                : row.reason === "manual"
                                  ? "neutral"
                                  : "warning"
                            }
                          >
                            {SUPPRESSION_REASON_LABEL[row.reason] ?? row.reason}
                          </Badge>
                        </td>
                        <td>{formatDate(row.createdAt)}</td>
                        <td className="dt-num">
                          <Button
                            variant="ghost"
                            size="sm"
                            loading={removingSupId === row.id}
                            onClick={() => handleRemoveSuppression(row)}
                          >
                            <Trash2 size={13} /> Remove
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </TabsContent>
      </Tabs>

      {/* New Outreach Campaign Dialog */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent
          title="New outreach campaign"
          description="Pick a quick-start preset to prefill keywords and pitch, or mix and match any local business types below."
          width={720}
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            nameInputRef.current?.focus();
          }}
        >
          <form onSubmit={handleCreateSubmit} style={{ display: "grid", gap: 16 }}>
            {/* One-click presets */}
            <div>
              <Label>Quick-start presets (optional — prefills keywords &amp; pitch)</Label>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 7 }}>
                {OUTREACH_PRESETS.map((preset) => {
                  const active = selectedPresetId === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => applyPreset(preset)}
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 5,
                        padding: "6px 11px",
                        minHeight: 34,
                        borderRadius: "var(--radius)",
                        border: `1px solid ${active ? "var(--accent)" : "var(--hairline-strong)"}`,
                        background: active ? "var(--accent-soft)" : "var(--surface-2)",
                        color: active ? "var(--accent-ink)" : "var(--text-primary)",
                        fontSize: 12.5,
                        fontWeight: 500,
                        cursor: "pointer",
                        transition: "all 120ms ease",
                      }}
                    >
                      {active && <Check size={13} />}
                      {preset.shortLabel}
                    </button>
                  );
                })}
              </div>
            </div>

            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fit, minmax(230px, 1fr))",
                gap: 12,
              }}
            >
              <div>
                <Label htmlFor="outreach-name">Campaign name</Label>
                <Input
                  ref={nameInputRef}
                  id="outreach-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Local Offices - Q1 Corporate Wellness"
                  style={{ padding: "9px 12px", minHeight: 40, fontSize: 14 }}
                />
              </div>
              <div>
                <Label htmlFor="outreach-location">Target town, address, or Eircode</Label>
                <Input
                  id="outreach-location"
                  value={locationQuery}
                  onChange={(e) => setLocationQuery(e.target.value)}
                  placeholder="e.g. Navan, Co. Meath"
                  style={{ padding: "9px 12px", minHeight: 40, fontSize: 14 }}
                />
              </div>
            </div>

            {/* Radius */}
            <div>
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  marginBottom: 6,
                }}
              >
                <Label htmlFor="outreach-radius">Search radius</Label>
                <span
                  style={{
                    fontSize: 12.5,
                    fontWeight: 600,
                    color: "var(--text-primary)",
                    fontVariantNumeric: "tabular-nums",
                  }}
                >
                  {radiusKm} km
                </span>
              </div>
              <input
                id="outreach-radius"
                type="range"
                min={5}
                max={50}
                step={1}
                value={radiusKm}
                onChange={(e) => setRadiusKm(Number(e.target.value))}
                style={{ width: "100%", accentColor: "var(--accent)" }}
              />
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  fontSize: 11.5,
                  color: "var(--text-tertiary)",
                  marginTop: 2,
                }}
              >
                <span>5 km</span>
                <span>25 km</span>
                <span>50 km</span>
              </div>
            </div>

            {/* Keywords chip input */}
            <div>
              <Label htmlFor="outreach-keyword-input">
                Target business keywords ({keywords.length}/{OUTREACH_MAX_KEYWORDS})
              </Label>
              <div style={{ display: "flex", gap: 8 }}>
                <Input
                  id="outreach-keyword-input"
                  value={keywordDraft}
                  onChange={(e) => setKeywordDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      addKeywordChip();
                    }
                  }}
                  placeholder="Type any Google Maps business type (comma-separated, e.g. dental clinic, pharmacy)"
                  style={{ padding: "9px 12px", minHeight: 40, fontSize: 13.5 }}
                />
                <Button
                  type="button"
                  variant="secondary"
                  onClick={addKeywordChip}
                  disabled={keywords.length >= OUTREACH_MAX_KEYWORDS}
                  style={{ minHeight: 40 }}
                >
                  Add
                </Button>
              </div>
              {keywords.length > 0 && (
                <div
                  style={{
                    display: "flex",
                    flexWrap: "wrap",
                    gap: 6,
                    marginTop: 10,
                  }}
                >
                  {keywords.map((kw, idx) => (
                    <span
                      key={`${kw}-${idx}`}
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 6,
                        padding: "5px 10px",
                        borderRadius: 999,
                        background: "var(--accent-soft)",
                        border: "1px solid var(--accent)",
                        fontSize: 12.5,
                        color: "var(--accent-ink)",
                        fontWeight: 500,
                      }}
                    >
                      {kw}
                      <button
                        type="button"
                        onClick={() => removeKeywordChip(idx)}
                        aria-label={`Remove keyword ${kw}`}
                        style={{
                          display: "inline-flex",
                          background: "transparent",
                          border: "none",
                          color: "inherit",
                          opacity: 0.75,
                          cursor: "pointer",
                          padding: 0,
                        }}
                      >
                        <X size={13} />
                      </button>
                    </span>
                  ))}
                </div>
              )}

              {/* One-click business type quick-add chips */}
              <div style={{ marginTop: 10 }}>
                <div
                  style={{
                    fontSize: 11.5,
                    color: "var(--text-tertiary)",
                    marginBottom: 6,
                  }}
                >
                  Quick-add popular business types
                </div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 5 }}>
                  {OUTREACH_SUGGESTED_KEYWORDS.map((kw) => {
                    const selected = keywords.some(
                      (existing) => existing.toLowerCase() === kw.toLowerCase(),
                    );
                    const atCap = !selected && keywords.length >= OUTREACH_MAX_KEYWORDS;
                    return (
                      <button
                        key={kw}
                        type="button"
                        aria-pressed={selected}
                        disabled={atCap}
                        onClick={() => toggleSuggestedKeyword(kw)}
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 4,
                          padding: "4px 9px",
                          minHeight: 28,
                          borderRadius: 999,
                          border: `1px solid ${selected ? "var(--accent)" : "var(--hairline)"}`,
                          background: selected ? "var(--accent-soft)" : "var(--surface-1)",
                          color: selected ? "var(--accent-ink)" : "var(--text-secondary)",
                          fontSize: 12,
                          cursor: atCap ? "not-allowed" : "pointer",
                          opacity: atCap ? 0.45 : 1,
                          transition: "all 120ms ease",
                        }}
                      >
                        {selected ? <Check size={11} /> : <Plus size={11} />}
                        {kw}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Offer pitch */}
            <div>
              <Label htmlFor="outreach-pitch">Corporate offer pitch</Label>
              <Textarea
                id="outreach-pitch"
                value={offerPitch}
                onChange={(e) => setOfferPitch(e.target.value)}
                placeholder="Describe what you offer local businesses (e.g. subsidised staff memberships, lunch-and-learn mobility workshops, corporate passes) and your preferred CTA."
                style={{ minHeight: 96, padding: "10px 12px", fontSize: 13.5 }}
              />
            </div>

            {/* Cadence compact controls */}
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))",
                gap: 12,
              }}
            >
              <div>
                <Label htmlFor="outreach-followups">Follow-ups</Label>
                <select
                  id="outreach-followups"
                  value={followUpCount}
                  onChange={(e) => setFollowUpCount(Number(e.target.value))}
                  className="field"
                  style={SELECT_STYLE}
                >
                  <option value={0}>0 (Initial only)</option>
                  <option value={1}>1 follow-up</option>
                  <option value={2}>2 follow-ups</option>
                </select>
              </div>
              <div>
                <Label htmlFor="outreach-gap">Gap (business days)</Label>
                <Input
                  id="outreach-gap"
                  type="number"
                  min={2}
                  max={14}
                  value={followUpGapDaysInput}
                  onChange={(e) => setFollowUpGapDaysInput(e.target.value)}
                  style={{ padding: "8px 12px", minHeight: 40, fontSize: 13.5 }}
                />
              </div>
              <div>
                <Label htmlFor="outreach-cap">Daily send cap</Label>
                <Input
                  id="outreach-cap"
                  type="number"
                  min={1}
                  max={30}
                  value={dailySendCapInput}
                  onChange={(e) => setDailySendCapInput(e.target.value)}
                  style={{ padding: "8px 12px", minHeight: 40, fontSize: 13.5 }}
                />
              </div>
            </div>

            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                flexWrap: "wrap",
                gap: 10,
                paddingTop: 8,
                borderTop: "1px solid var(--hairline)",
              }}
            >
              <span style={{ fontSize: 12, color: "var(--text-tertiary)" }}>
                Saves as draft — nothing scrapes or emails until you review and approve.
              </span>
              <div style={{ display: "flex", gap: 10 }}>
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => setCreateOpen(false)}
                >
                  Cancel
                </Button>
                <Button type="submit" loading={creating}>
                  Create campaign
                </Button>
              </div>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
