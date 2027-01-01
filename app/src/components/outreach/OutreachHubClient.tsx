"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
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
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { useConfirm } from "@/components/ui/ConfirmDialog";
import { Input, Label, Textarea } from "@/components/ui/Input";
import type { EmailProvider } from "@/lib/email";
import { OUTREACH_MAX_KEYWORDS } from "@/lib/outreach/model";
import { OUTREACH_PRESETS, type OutreachPreset } from "@/lib/outreach/presets";
import type {
  OutreachCampaignStats,
  OutreachSuppressionReason,
} from "@/lib/outreach/store";
import { formatDate } from "@/lib/utils";
import "./outreachHub.css";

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

type HubView = "landing" | "select" | "configure" | "suppressions";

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
  fontSize: 14.5,
  outline: "none",
};

/**
 * Clean 2:1 isometric architectural line-art graphic for the empty state
 * (two crisp isometric office buildings + tree on a dashed isometric pad).
 */
function IsometricBuildingsGraphic() {
  return (
    <svg
      className="oh-empty-graphic"
      viewBox="0 0 200 148"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
    >
      {/* Dashed rounded isometric baseplate */}
      <path
        d="M80 54 Q86 51 92 54 L168 92 Q174 95 168 98 L120 122 Q114 125 108 122 L32 84 Q26 81 32 78 Z"
        stroke="currentColor"
        strokeOpacity="0.22"
        strokeWidth="1.2"
        strokeDasharray="3.5 3.5"
        strokeLinejoin="round"
      />

      {/* Back tall office tower (left face, shaded right face, roof) */}
      <path
        d="M70 25 L90 35 L90 89 L70 79 Z"
        fill="var(--bg)"
        stroke="currentColor"
        strokeOpacity="0.48"
        strokeWidth="1.25"
        strokeLinejoin="round"
      />
      <path
        d="M90 35 L114 23 L114 77 L90 89 Z"
        fill="color-mix(in srgb, var(--text-primary) 4%, var(--bg))"
        stroke="currentColor"
        strokeOpacity="0.48"
        strokeWidth="1.25"
        strokeLinejoin="round"
      />
      <path
        d="M94 13 L114 23 L90 35 L70 25 Z"
        fill="color-mix(in srgb, var(--text-primary) 2%, var(--bg))"
        stroke="currentColor"
        strokeOpacity="0.56"
        strokeWidth="1.25"
        strokeLinejoin="round"
      />
      {/* Subtle parapet line on back tower roof */}
      <path
        d="M94 17.5 L106 23.5 L90 31.5 L78 25.5 Z"
        stroke="currentColor"
        strokeOpacity="0.18"
        strokeWidth="1"
        strokeLinejoin="round"
      />
      {/* Back tower left-face windows */}
      <g stroke="currentColor" strokeOpacity="0.28" strokeWidth="1.05" strokeLinejoin="round">
        <path d="M75 34 L79 36 L79 41 L75 39 Z" />
        <path d="M82 37.5 L86 39.5 L86 44.5 L82 42.5 Z" />
        <path d="M75 44 L79 46 L79 51 L75 49 Z" />
        <path d="M82 47.5 L86 49.5 L86 54.5 L82 52.5 Z" />
        <path d="M75 54 L79 56 L79 61 L75 59 Z" />
        <path d="M82 57.5 L86 59.5 L86 64.5 L82 62.5 Z" />
      </g>

      {/* Minimal isometric tree to the left */}
      <line
        x1="58"
        y1="82"
        x2="58"
        y2="65"
        stroke="currentColor"
        strokeOpacity="0.52"
        strokeWidth="1.25"
        strokeLinecap="round"
      />
      <circle
        cx="58"
        cy="58"
        r="8.5"
        fill="var(--bg)"
        stroke="currentColor"
        strokeOpacity="0.56"
        strokeWidth="1.25"
      />
      <path
        d="M54 55.5 A5.5 5.5 0 0 1 60.5 53"
        stroke="currentColor"
        strokeOpacity="0.25"
        strokeWidth="1.1"
        strokeLinecap="round"
      />

      {/* Foreground medium office building (overlaps back tower cleanly) */}
      <path
        d="M86 55 L110 67 L110 105 L86 93 Z"
        fill="var(--bg)"
        stroke="currentColor"
        strokeOpacity="0.62"
        strokeWidth="1.3"
        strokeLinejoin="round"
      />
      <path
        d="M110 67 L130 57 L130 95 L110 105 Z"
        fill="color-mix(in srgb, var(--text-primary) 5%, var(--bg))"
        stroke="currentColor"
        strokeOpacity="0.62"
        strokeWidth="1.3"
        strokeLinejoin="round"
      />
      <path
        d="M106 45 L130 57 L110 67 L86 55 Z"
        fill="color-mix(in srgb, var(--text-primary) 2.5%, var(--bg))"
        stroke="currentColor"
        strokeOpacity="0.68"
        strokeWidth="1.3"
        strokeLinejoin="round"
      />

      {/* Foreground building left-face isometric windows (3 rows x 2 cols) */}
      <g stroke="currentColor" strokeOpacity="0.38" strokeWidth="1.1" strokeLinejoin="round">
        <path d="M91 64.5 L96 67 L96 72 L91 69.5 Z" />
        <path d="M100 69 L105 71.5 L105 76.5 L100 74 Z" />
        <path d="M91 73.5 L96 76 L96 81 L91 78.5 Z" />
        <path d="M100 78 L105 80.5 L105 85.5 L100 83 Z" />
        <path d="M91 82.5 L96 85 L96 90 L91 87.5 Z" />
        <path d="M100 87 L105 89.5 L105 94.5 L100 92 Z" />
      </g>

      {/* Subtle doorway on right face */}
      <path
        d="M116 102 L116 92 L122 89 L122 99"
        stroke="currentColor"
        strokeOpacity="0.36"
        strokeWidth="1.15"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function mergeKeywordList(current: string[], additions: readonly string[]): { next: string[]; hitCap: boolean } {
  const next = [...current];
  const seen = new Set(current.map((k) => k.toLowerCase()));
  let hitCap = false;
  for (const raw of additions) {
    const clean = raw.replace(/\s+/g, " ").trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    if (next.length >= OUTREACH_MAX_KEYWORDS) {
      hitCap = true;
      break;
    }
    seen.add(key);
    next.push(clean);
  }
  return { next, hitCap };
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

  const [view, setView] = React.useState<HubView>("landing");

  // Step 1 (Select businesses) & Step 2 (Configure campaign) state
  const [selectedPresetIds, setSelectedPresetIds] = React.useState<string[]>([]);
  const [customKeywords, setCustomKeywords] = React.useState<string[]>([]);
  const [customDraft, setCustomDraft] = React.useState("");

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

  // Delete & suppression state
  const [deletingId, setDeletingId] = React.useState<number | null>(null);
  const [supTarget, setSupTarget] = React.useState("");
  const [supReason, setSupReason] = React.useState<OutreachSuppressionReason>("manual");
  const [addingSup, setAddingSup] = React.useState(false);
  const [removingSupId, setRemovingSupId] = React.useState<number | null>(null);

  const selectedPresets = React.useMemo(
    () =>
      selectedPresetIds
        .map((id) => OUTREACH_PRESETS.find((p) => p.id === id))
        .filter((p): p is OutreachPreset => Boolean(p)),
    [selectedPresetIds],
  );

  const combinedSelectionKeywords = React.useMemo(() => {
    const presetKws = selectedPresets.flatMap((p) => [...p.keywords]);
    return mergeKeywordList(presetKws, customKeywords).next;
  }, [selectedPresets, customKeywords]);

  function startBusinessSelection() {
    setSelectedPresetIds([]);
    setCustomKeywords([]);
    setCustomDraft("");
    setLocationQuery(defaultLocation);
    setView("select");
  }

  function togglePreset(presetId: string) {
    setSelectedPresetIds((prev) =>
      prev.includes(presetId) ? prev.filter((id) => id !== presetId) : [...prev, presetId],
    );
  }

  function addCustomKeyword() {
    const parts = customDraft
      .split(",")
      .map((s) => s.replace(/\s+/g, " ").trim())
      .filter(Boolean);
    if (parts.length === 0) return;
    const { next, hitCap } = mergeKeywordList(customKeywords, parts);
    if (hitCap) {
      toast.error(`Up to ${OUTREACH_MAX_KEYWORDS} search keywords per campaign.`);
    }
    setCustomKeywords(next);
    setCustomDraft("");
  }

  function continueToConfigure() {
    const draftParts = customDraft
      .split(",")
      .map((s) => s.replace(/\s+/g, " ").trim())
      .filter(Boolean);
    const allCustom = draftParts.length > 0 ? mergeKeywordList(customKeywords, draftParts).next : customKeywords;
    if (draftParts.length > 0) {
      setCustomKeywords(allCustom);
      setCustomDraft("");
    }

    const presetKws = selectedPresets.flatMap((p) => [...p.keywords]);
    const { next: mergedKws, hitCap } = mergeKeywordList(presetKws, allCustom);
    if (mergedKws.length === 0) {
      toast.error("Select at least one business category or add a business type.");
      return;
    }
    if (hitCap) {
      toast.info(`Using the first ${OUTREACH_MAX_KEYWORDS} search terms. You can edit them below.`);
    }

    const loc = defaultLocation.trim();
    const first = selectedPresets[0];
    const autoName =
      selectedPresets.length === 1
        ? loc
          ? `${first.shortLabel} - ${loc}`
          : first.label
        : selectedPresets.length > 1
          ? loc
            ? `${selectedPresets.slice(0, 2).map((p) => p.shortLabel).join(" & ")} - ${loc}`
            : selectedPresets.slice(0, 2).map((p) => p.shortLabel).join(" & ")
          : loc
            ? `${mergedKws[0]} - ${loc}`
            : mergedKws[0];

    setName(autoName);
    setLocationQuery(loc);
    setRadiusKm(first ? first.defaultRadiusKm : 15);
    setKeywords(mergedKws);
    setKeywordDraft("");
    setOfferPitch(first ? first.starterOfferPitch : "");
    setFollowUpCount(2);
    setFollowUpGapDaysInput("4");
    setDailySendCapInput("15");
    setView("configure");
  }

  function addConfigureKeyword() {
    const parts = keywordDraft
      .split(",")
      .map((s) => s.replace(/\s+/g, " ").trim())
      .filter(Boolean);
    if (parts.length === 0) return;
    const { next, hitCap } = mergeKeywordList(keywords, parts);
    if (hitCap) {
      toast.error(`Up to ${OUTREACH_MAX_KEYWORDS} search keywords per campaign.`);
    }
    setKeywords(next);
    setKeywordDraft("");
  }

  async function handleCreateSubmit(e: React.FormEvent) {
    e.preventDefault();
    const draftParts = keywordDraft
      .split(",")
      .map((s) => s.replace(/\s+/g, " ").trim())
      .filter(Boolean);
    const finalKeywords = draftParts.length > 0 ? mergeKeywordList(keywords, draftParts).next : keywords;

    if (!name.trim()) {
      toast.error("Enter a campaign name.");
      return;
    }
    if (!locationQuery.trim()) {
      toast.error("Enter a target town, address, or Eircode.");
      return;
    }
    if (finalKeywords.length === 0) {
      toast.error("Add at least one business type.");
      return;
    }

    const parsedGap = Number(followUpGapDaysInput.trim());
    if (!followUpGapDaysInput.trim() || !Number.isInteger(parsedGap) || parsedGap < 2 || parsedGap > 14) {
      toast.error("Enter a follow-up gap between 2 and 14 business days.");
      return;
    }

    const parsedCap = Number(dailySendCapInput.trim());
    if (!dailySendCapInput.trim() || !Number.isInteger(parsedCap) || parsedCap < 1 || parsedCap > 30) {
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
      toast.success(`Added ${res.email || res.domain} to the Do-Not-Contact list.`);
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

  // ── Screen 2: Choose target businesses ────────────────────────────────────
  if (view === "select") {
    const selectionCount = combinedSelectionKeywords.length;
    return (
      <div className="oh-shell">
        <header className="oh-topbar">
          <div className="oh-topbar-left">
            <button type="button" className="oh-back-btn" onClick={() => setView("landing")}>
              <ArrowLeft size={14} /> Back
            </button>
            <span className="oh-topbar-sep" aria-hidden />
            <h1 className="oh-topbar-title">Choose businesses</h1>
          </div>
          <div className="oh-topbar-right">
            <span className="oh-step-pill">Step 1 of 2</span>
          </div>
        </header>

        <div className="oh-stage">
          <div className="oh-stage-head">
            <h2 className="oh-stage-title">What businesses do you want to reach?</h2>
            <p className="oh-stage-sub">
              Select one or more local categories below, or add your own business types.
            </p>
          </div>

          <div className="oh-preset-grid" role="group" aria-label="Target business categories">
            {OUTREACH_PRESETS.map((preset) => {
              const selected = selectedPresetIds.includes(preset.id);
              return (
                <button
                  key={preset.id}
                  type="button"
                  aria-pressed={selected}
                  className={`oh-preset-tile${selected ? " is-selected" : ""}`}
                  onClick={() => togglePreset(preset.id)}
                >
                  <div className="oh-preset-top">
                    <span className="oh-preset-name">{preset.shortLabel}</span>
                    <span className="oh-preset-check" aria-hidden>
                      <Check size={11} strokeWidth={2.6} />
                    </span>
                  </div>
                  <span className="oh-preset-kws">
                    {preset.keywords.slice(0, 3).join(", ")}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="oh-custom-box">
            <Label htmlFor="oh-custom-kw">Add another business type</Label>
            <div className="oh-custom-row">
              <Input
                id="oh-custom-kw"
                value={customDraft}
                onChange={(e) => setCustomDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    addCustomKeyword();
                  }
                }}
                placeholder="e.g. dental clinic, pharmacy, accountancy"
                style={{ padding: "9px 12px", minHeight: 38, fontSize: 14.5 }}
              />
              <Button type="button" variant="outline" size="sm" onClick={addCustomKeyword} style={{ height: 38 }}>
                <Plus size={14} /> Add
              </Button>
            </div>
            {customKeywords.length > 0 && (
              <div className="oh-chips">
                {customKeywords.map((kw, idx) => (
                  <span key={`${kw}-${idx}`} className="oh-chip">
                    {kw}
                    <button
                      type="button"
                      aria-label={`Remove ${kw}`}
                      onClick={() => setCustomKeywords((prev) => prev.filter((_, i) => i !== idx))}
                    >
                      <X size={12} />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>

          <div className="oh-stage-foot">
            <span className="oh-foot-meta">
              {selectionCount === 0
                ? "Select at least one business type to continue."
                : `${selectedPresets.length > 0 ? `${selectedPresets.length} ${selectedPresets.length === 1 ? "category" : "categories"} · ` : ""}${selectionCount} search ${selectionCount === 1 ? "term" : "terms"}`}
            </span>
            <div className="oh-foot-actions">
              <Button type="button" variant="ghost" size="sm" onClick={() => setView("landing")}>
                Cancel
              </Button>
              <button
                type="button"
                className="oh-pill-cta"
                disabled={selectionCount === 0 && !customDraft.trim()}
                onClick={continueToConfigure}
              >
                Continue <ArrowRight size={14} />
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // ── Screen 3: Campaign details (location, pitch, schedule) ────────────────
  if (view === "configure") {
    return (
      <div className="oh-shell">
        <header className="oh-topbar">
          <div className="oh-topbar-left">
            <button type="button" className="oh-back-btn" onClick={() => setView("select")}>
              <ArrowLeft size={14} /> Businesses
            </button>
            <span className="oh-topbar-sep" aria-hidden />
            <h1 className="oh-topbar-title">Campaign details</h1>
          </div>
          <div className="oh-topbar-right">
            <span className="oh-step-pill">Step 2 of 2</span>
          </div>
        </header>

        <div className="oh-stage oh-stage--narrow">
          <div className="oh-stage-head">
            <h2 className="oh-stage-title">Set your area and pitch</h2>
            <p className="oh-stage-sub">
              Saves as a draft first. Nothing scrapes or sends until you review and approve.
            </p>
          </div>

          {(!placesConfigured || emailProvider === "none") && (
            <div className="oh-note" role="status">
              <Info size={15} style={{ flexShrink: 0, color: "var(--text-tertiary)" }} />
              <span>
                {!placesConfigured
                  ? "Google Places API key is not configured on the server yet. You can still save this draft now."
                  : (
                    <>
                      Connect an outbound email sender in <Link href="/settings/email">Settings &rarr; Email</Link> before activating sending.
                    </>
                  )}
              </span>
            </div>
          )}

          <form onSubmit={handleCreateSubmit} className="oh-form-card">
            <div className="oh-form-grid-2">
              <div>
                <Label htmlFor="outreach-name">Campaign name</Label>
                <Input
                  id="outreach-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Local Offices - Clonmel"
                  style={{ padding: "9px 12px", minHeight: 40, fontSize: 14.5 }}
                />
              </div>
              <div>
                <Label htmlFor="outreach-location">Target town, address, or Eircode</Label>
                <Input
                  id="outreach-location"
                  value={locationQuery}
                  onChange={(e) => setLocationQuery(e.target.value)}
                  placeholder="e.g. Clonmel, Co. Tipperary"
                  style={{ padding: "9px 12px", minHeight: 40, fontSize: 14.5 }}
                />
              </div>
            </div>

            <div>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 6 }}>
                <Label htmlFor="outreach-radius">Search radius</Label>
                <span style={{ fontSize: 13.5, fontWeight: 600, color: "var(--text-primary)", fontVariantNumeric: "tabular-nums" }}>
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
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12.5, color: "var(--text-tertiary)", marginTop: 2 }}>
                <span>5 km</span>
                <span>25 km</span>
                <span>50 km</span>
              </div>
            </div>

            <div>
              <Label htmlFor="outreach-keyword-input">
                Target business types ({keywords.length}/{OUTREACH_MAX_KEYWORDS})
              </Label>
              <div className="oh-custom-row">
                <Input
                  id="outreach-keyword-input"
                  value={keywordDraft}
                  onChange={(e) => setKeywordDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      addConfigureKeyword();
                    }
                  }}
                  placeholder="Add another business type"
                  style={{ padding: "9px 12px", minHeight: 38, fontSize: 14.5 }}
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={addConfigureKeyword}
                  disabled={keywords.length >= OUTREACH_MAX_KEYWORDS}
                  style={{ height: 38 }}
                >
                  Add
                </Button>
              </div>
              {keywords.length > 0 && (
                <div className="oh-chips" style={{ marginTop: 10 }}>
                  {keywords.map((kw, idx) => (
                    <span key={`${kw}-${idx}`} className="oh-chip">
                      {kw}
                      <button
                        type="button"
                        aria-label={`Remove ${kw}`}
                        onClick={() => setKeywords((prev) => prev.filter((_, i) => i !== idx))}
                      >
                        <X size={12} />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>

            <div>
              <Label htmlFor="outreach-pitch">Offer pitch</Label>
              <Textarea
                id="outreach-pitch"
                value={offerPitch}
                onChange={(e) => setOfferPitch(e.target.value)}
                placeholder="Describe what you offer local businesses (e.g. corporate wellness passes, subsidised staff memberships, team recovery sessions)."
                style={{ minHeight: 104, padding: "10px 12px", fontSize: 14.5 }}
              />
            </div>

            <div className="oh-form-grid-3">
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
                  style={{ padding: "8px 12px", minHeight: 40, fontSize: 14.5 }}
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
                  style={{ padding: "8px 12px", minHeight: 40, fontSize: 14.5 }}
                />
              </div>
            </div>

            <div className="oh-stage-foot">
              <Button type="button" variant="ghost" size="sm" onClick={() => setView("select")}>
                <ArrowLeft size={14} /> Change businesses
              </Button>
              <button type="submit" className="oh-pill-cta" disabled={creating}>
                {creating ? "Creating..." : "Create campaign"}
              </button>
            </div>
          </form>
        </div>
      </div>
    );
  }

  // ── Do-Not-Contact view ───────────────────────────────────────────────────
  if (view === "suppressions") {
    return (
      <div className="oh-shell">
        <header className="oh-topbar">
          <div className="oh-topbar-left">
            <button type="button" className="oh-back-btn" onClick={() => setView("landing")}>
              <ArrowLeft size={14} /> Corporate outreach
            </button>
            <span className="oh-topbar-sep" aria-hidden />
            <h1 className="oh-topbar-title">Do-Not-Contact</h1>
          </div>
        </header>

        <div className="oh-stage">
          <div className="oh-stage-head">
            <h2 className="oh-stage-title">Blocked emails and domains</h2>
            <p className="oh-stage-sub">
              Blocking a company email blocks its whole domain across campaigns. Free webmail addresses block only that exact address.
            </p>
          </div>

          <form
            onSubmit={handleAddSuppression}
            style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "flex-end" }}
          >
            <div style={{ flex: "1 1 240px", minWidth: 0 }}>
              <Label htmlFor="sup-target">Email address or domain</Label>
              <Input
                id="sup-target"
                value={supTarget}
                onChange={(e) => setSupTarget(e.target.value)}
                placeholder="e.g. info@acmelaw.ie or acmelaw.ie"
                style={{ padding: "9px 12px", minHeight: 40, fontSize: 14.5 }}
              />
            </div>
            <div style={{ flex: "0 1 180px", minWidth: 150 }}>
              <Label htmlFor="sup-reason">Reason</Label>
              <select
                id="sup-reason"
                value={supReason}
                onChange={(e) => setSupReason(e.target.value as OutreachSuppressionReason)}
                className="field"
                style={SELECT_STYLE}
              >
                <option value="manual">Manual block</option>
                <option value="unsubscribed">Unsubscribed</option>
                <option value="replied_no">Replied opt-out</option>
                <option value="bounced">Bounced</option>
              </select>
            </div>
            <Button type="submit" loading={addingSup} variant="outline" style={{ minHeight: 40 }}>
              <ShieldBan size={14} /> Add block
            </Button>
          </form>

          {suppressions.length === 0 ? (
            <p className="oh-stage-sub" style={{ paddingTop: 12 }}>
              No blocked emails or domains yet. Unsubscribes, opt-out replies, and hard bounces appear here automatically.
            </p>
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
                      <td className="dt-mono">{row.email || "-"}</td>
                      <td className="dt-mono">{row.domain || "-"}</td>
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
      </div>
    );
  }

  // ── Screen 1: Landing (Macro-clean empty state OR compact campaigns table) ─
  return (
    <div className="oh-shell">
      <header className="oh-topbar">
        <div className="oh-topbar-left">
          <h1 className="oh-topbar-title">Corporate outreach</h1>
        </div>
        <div className="oh-topbar-right">
          <button
            type="button"
            className="oh-tool-btn"
            onClick={() => setView("suppressions")}
          >
            <ShieldBan size={13} />
            <span>Do-Not-Contact</span>
            {suppressions.length > 0 && (
              <span className="oh-tool-count tabular">{suppressions.length}</span>
            )}
          </button>
          <button
            type="button"
            className="oh-tool-btn oh-tool-btn--new"
            onClick={startBusinessSelection}
          >
            <Plus size={13} />
            <span>New</span>
          </button>
        </div>
      </header>

      {campaigns.length === 0 ? (
        <div className="oh-empty">
          <div className="oh-empty-inner">
            <IsometricBuildingsGraphic />
            <h2 className="oh-empty-title">Start corporate outreach</h2>
            <p className="oh-empty-sub">
              Find nearby businesses and send tailored 1-to-1 outreach emails.
            </p>
            <button
              type="button"
              className="oh-pill-cta oh-empty-cta"
              onClick={startBusinessSelection}
            >
              Choose businesses
            </button>
          </div>
        </div>
      ) : (
        <div className="oh-list-wrap">
          <div className="oh-inline-stats">
            <span>
              <strong>{summary.activeCampaigns}</strong> active
            </span>
            <span>
              <strong>{summary.contactedThisWeek}</strong> contacted this week
            </span>
            <span>
              <strong>{summary.repliesTotal}</strong> replies
            </span>
            <span>
              <strong>{summary.callListRemaining}</strong> on call list
            </span>
          </div>

          <div className="dt-wrap">
            <table className="dt">
              <thead>
                <tr>
                  <th>Campaign</th>
                  <th>Area &amp; businesses</th>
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
                          <Link href={`/marketing/outreach/${c.id}`} className="dt-title">
                            {c.name}
                          </Link>
                          <div className="dt-meta">
                            <span>{formatDate(c.createdAt)}</span>
                            <span>{c.dailySendCap}/day</span>
                          </div>
                        </div>
                      </td>
                      <td>
                        <div className="dt-cell">
                          <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                            <MapPin size={13} style={{ color: "var(--text-tertiary)" }} />
                            {c.locationQuery} ({c.radiusKm} km)
                          </span>
                          {c.keywords.length > 0 && (
                            <span className="dt-meta">
                              {c.keywords.slice(0, 3).join(", ")}
                              {c.keywords.length > 3 ? ` +${c.keywords.length - 3}` : ""}
                            </span>
                          )}
                        </div>
                      </td>
                      <td data-sort-value={String(c.stats.totalProspects)}>
                        <div className="dt-cell">
                          <span>{c.stats.totalProspects} found</span>
                          <span className="dt-meta">
                            <span>
                              <Mail size={12} /> {c.stats.emailReadyCount}
                            </span>
                            <span>
                              <Phone size={12} /> {c.stats.callListCount}
                            </span>
                          </span>
                        </div>
                      </td>
                      <td data-sort-value={String(c.stats.emailsSentTotal)}>
                        <div className="dt-cell">
                          <span>
                            {c.stats.emailsSentTotal} sent · {c.stats.repliedCount} replied
                          </span>
                          {c.stats.draftedCount > 0 && (
                            <span className="dt-meta">{c.stats.draftedCount} to review</span>
                          )}
                        </div>
                      </td>
                      <td>
                        <div className="dt-cell">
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
                                fontSize: 13,
                                color: "var(--danger)",
                              }}
                            >
                              <AlertTriangle size={12} />
                              {c.pauseReason}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="dt-num">
                        <div style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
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
        </div>
      )}
    </div>
  );
}
