"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowUpRight,
  Ban,
  Building2,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronRight,
  Clock,
  ExternalLink,
  Globe,
  Info,
  Mail,
  MapPin,
  Pause,
  Pencil,
  Phone,
  Play,
  Plus,
  RefreshCw,
  Save,
  Search,
  Send,
  ShieldBan,
  SkipForward,
  Sparkles,
  Star,
  UserPlus,
  X,
} from "lucide-react";
import { toast } from "sonner";

import {
  addSuppressionAction,
  approveAllDraftedAction,
  approveProspectAction,
  discoverAndEnrichAction,
  draftSelectedProspectsAction,
  markProspectRepliedAction,
  promoteProspectAction,
  regenerateProspectDraftAction,
  saveMessageDraftAction,
  setCampaignSendingStatusAction,
  setProspectSelectionAction,
  updateCallProspectAction,
  updateOutreachCampaignAction,
  type DiscoverAndEnrichActionResult,
} from "@/app/marketing/outreach/actions";
import { PageHeader } from "@/components/layout/PageHeader";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, CardLabel, CardValue } from "@/components/ui/Card";
import { useConfirm } from "@/components/ui/ConfirmDialog";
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
  OutreachCallStatus,
  OutreachProspectChannel,
  OutreachSocialLinks,
} from "@/lib/outreach/store";
import { formatDate, formatDateTime } from "@/lib/utils";

export interface OutreachWorkspaceCampaign {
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
  consecutiveFailures: number;
  pauseReason: string | null;
  pipelineId: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface OutreachWorkspaceProspect {
  id: number;
  campaignId: number;
  placeId: string;
  businessName: string;
  category: string;
  address: string;
  distanceKm: number | null;
  rating: number | null;
  reviewCount: number | null;
  phone: string | null;
  websiteUrl: string | null;
  websiteDomain: string | null;
  googleMapsUrl: string | null;
  email: string | null;
  emailCandidates: string[];
  contactPageUrl: string | null;
  socialLinks: OutreachSocialLinks;
  siteSummary: string;
  enrichStatus: string;
  enrichError: string | null;
  channel: string;
  status: string;
  callStatus: string | null;
  callNotes: string;
  promotedLeadId: number | null;
  lastContactedAt: number | null;
  repliedAt: number | null;
  previouslyContacted: boolean;
  isSuppressed: boolean;
}

export interface OutreachWorkspaceMessage {
  id: number;
  campaignId: number;
  prospectId: number;
  step: number;
  subject: string;
  bodyText: string;
  status: string;
  scheduledFor: number | null;
  sentAt: number | null;
  error: string | null;
}

export interface OutreachWorkspaceClientProps {
  campaign: OutreachWorkspaceCampaign;
  prospects: OutreachWorkspaceProspect[];
  messagesByProspect: Record<number, OutreachWorkspaceMessage[]>;
  pacing: {
    sentToday: number;
    tenantSentToday: number;
    hardDailyCap: number;
    withinSendWindow: boolean;
  };
  placesConfigured: boolean;
  emailProvider: EmailProvider;
  initialTab?: "discover" | "draft" | "sending";
}

type DiscoverFilter = "all" | "email_ready" | "call_list" | "already_contacted";
type DraftFilter = "needs_approval" | "approved" | "all";

const SELECT_BASE_STYLE: React.CSSProperties = {
  minHeight: 38,
  padding: "7px 36px 7px 11px",
  backgroundColor: "var(--field-bg)",
  border: "1px solid var(--field-border)",
  borderRadius: "var(--radius-field)",
  color: "var(--text-primary)",
  fontSize: 13,
  outline: "none",
};

const COMPACT_SELECT_STYLE: React.CSSProperties = {
  minHeight: 36,
  padding: "6px 36px 6px 10px",
  backgroundColor: "var(--field-bg)",
  border: "1px solid var(--field-border)",
  borderRadius: "var(--radius-sm)",
  color: "var(--text-primary)",
  fontSize: 12.5,
  outline: "none",
};

const CAMPAIGN_STATUS_META: Record<
  string,
  { label: string; tone: "neutral" | "success" | "warning" | "info"; dot?: boolean }
> = {
  draft: { label: "Draft", tone: "neutral" },
  active: { label: "Active", tone: "success", dot: true },
  paused: { label: "Paused", tone: "warning" },
  complete: { label: "Complete", tone: "info" },
};

const PROSPECT_STATUS_META: Record<
  string,
  {
    label: string;
    tone: "neutral" | "info" | "warning" | "success" | "danger";
  }
> = {
  discovered: { label: "Discovered", tone: "neutral" },
  selected: { label: "Selected", tone: "info" },
  skipped: { label: "Skipped", tone: "neutral" },
  drafted: { label: "Drafted", tone: "warning" },
  approved: { label: "Approved", tone: "info" },
  sending: { label: "Sending", tone: "info" },
  sent: { label: "Sent", tone: "success" },
  replied: { label: "Replied", tone: "success" },
  call_list: { label: "Call list", tone: "neutral" },
  promoted: { label: "In CRM", tone: "success" },
  unsubscribed: { label: "Unsubscribed", tone: "danger" },
  bounced: { label: "Bounced", tone: "danger" },
};

const MESSAGE_STATUS_META: Record<
  string,
  { label: string; tone: "neutral" | "info" | "warning" | "success" | "danger" }
> = {
  draft: { label: "Draft", tone: "warning" },
  approved: { label: "Approved", tone: "info" },
  queued: { label: "Queued", tone: "info" },
  sent: { label: "Sent", tone: "success" },
  cancelled: { label: "Cancelled", tone: "neutral" },
  failed: { label: "Failed", tone: "danger" },
};

const CALL_OUTCOME_OPTIONS: { value: OutreachCallStatus; label: string }[] = [
  { value: "to_call", label: "To call" },
  { value: "left_message", label: "Left message" },
  { value: "spoke", label: "Spoke" },
  { value: "interested", label: "Interested" },
  { value: "not_interested", label: "Not interested" },
];

const CONTACTED_STATUSES = new Set<string>([
  "sending",
  "sent",
  "replied",
  "promoted",
]);

const LOCKED_CHANNEL_STATUSES = new Set<string>([
  "sending",
  "sent",
  "replied",
  "promoted",
  "unsubscribed",
  "bounced",
]);

const LOCKED_EMAIL_STATUSES = new Set<string>([
  "sending",
  "sent",
  "replied",
  "promoted",
  "unsubscribed",
  "bounced",
]);

const APPROVE_BLOCKED_STATUSES = new Set<string>([
  "unsubscribed",
  "bounced",
  "skipped",
  "replied",
  "promoted",
]);

const SKIPPABLE_STATUSES = new Set<string>([
  "discovered",
  "selected",
  "drafted",
  "approved",
  "call_list",
]);

const SELECTABLE_FOR_DRAFT_STATUSES = new Set<string>([
  "discovered",
  "selected",
]);

function clientError(err: unknown, fallback: string): string {
  return err instanceof Error && err.message.trim() ? err.message.trim() : fallback;
}

function isMessageEditable(
  p: OutreachWorkspaceProspect,
  msg: OutreachWorkspaceMessage,
): boolean {
  return (
    !APPROVE_BLOCKED_STATUSES.has(p.status) &&
    (msg.status === "draft" ||
      msg.status === "approved" ||
      msg.status === "queued")
  );
}

function safeExternalUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!/^https?:\/\//i.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function safeTelHref(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const dialable = raw.trim().replace(/(?!^\+)[^\d]/g, "");
  return dialable.replace(/^\+/, "").length >= 5 ? `tel:${dialable}` : null;
}

function calloutStyle(tone: "warning" | "info" | "danger" | "success"): React.CSSProperties {
  const map = {
    warning: { bg: "var(--warning-soft)", color: "var(--warning)" },
    info: { bg: "var(--info-soft)", color: "var(--info)" },
    danger: { bg: "var(--danger-soft)", color: "var(--danger)" },
    success: { bg: "var(--success-soft)", color: "var(--success)" },
  }[tone];
  return {
    display: "flex",
    alignItems: "flex-start",
    gap: 12,
    padding: "13px 16px",
    borderRadius: "var(--radius)",
    background: map.bg,
    border: `1px solid color-mix(in srgb, ${map.color} 30%, transparent)`,
    color: "var(--text-primary)",
    fontSize: 13.5,
    lineHeight: 1.5,
  };
}

function pillButtonStyle(active: boolean): React.CSSProperties {
  return {
    display: "inline-flex",
    alignItems: "center",
    gap: 6,
    minHeight: 34,
    padding: "5px 12px",
    borderRadius: 999,
    border: `1px solid ${active ? "var(--accent)" : "var(--hairline-strong)"}`,
    background: active ? "var(--accent-soft)" : "var(--surface-1)",
    color: active ? "var(--accent-ink)" : "var(--text-secondary)",
    fontSize: 12.5,
    fontWeight: 500,
    cursor: "pointer",
    transition: "all 120ms ease",
  };
}

function stepLabel(step: number, gapDays: number): string {
  if (step === 1) return "Step 1 — Initial email";
  if (step === 2) return `Step 2 — Follow-up 1 (+${gapDays} business days)`;
  return `Step 3 — Final follow-up (+${gapDays} business days)`;
}

export function OutreachWorkspaceClient({
  campaign,
  prospects,
  messagesByProspect,
  pacing,
  placesConfigured,
  emailProvider,
  initialTab = "discover",
}: OutreachWorkspaceClientProps) {
  const router = useRouter();
  const confirm = useConfirm();

  const [activeTab, setActiveTab] = React.useState<"discover" | "draft" | "sending">(
    initialTab,
  );

  React.useEffect(() => {
    setActiveTab(initialTab);
  }, [campaign.id, initialTab]);

  // ── Search settings state (Tab 1) ────────────────────────────────────────
  const [locationQuery, setLocationQuery] = React.useState(campaign.locationQuery);
  const [radiusKm, setRadiusKm] = React.useState(campaign.radiusKm);
  const [keywords, setKeywords] = React.useState<string[]>(campaign.keywords);
  const [keywordDraft, setKeywordDraft] = React.useState("");
  const [savingSearch, setSavingSearch] = React.useState(false);
  const [discovering, setDiscovering] = React.useState(false);
  const [lastDiscoverStats, setLastDiscoverStats] =
    React.useState<DiscoverAndEnrichActionResult | null>(null);

  // ── Pitch & cadence state (Tab 2) ────────────────────────────────────────
  const [offerPitch, setOfferPitch] = React.useState(campaign.offerPitch);
  const [followUpCount, setFollowUpCount] = React.useState(campaign.followUpCount);
  const [followUpGapDaysInput, setFollowUpGapDaysInput] = React.useState(
    String(campaign.followUpGapDays),
  );
  const [dailySendCapInput, setDailySendCapInput] = React.useState(
    String(campaign.dailySendCap),
  );
  const [savingPitch, setSavingPitch] = React.useState(false);

  const keywordsKey = campaign.keywords.join("\0");

  // Sync search settings independently so unrelated refreshes never wipe unsaved edits
  React.useEffect(() => {
    setLocationQuery(campaign.locationQuery);
    setRadiusKm(campaign.radiusKm);
    setKeywords(keywordsKey ? keywordsKey.split("\0") : []);
  }, [campaign.id, campaign.locationQuery, campaign.radiusKm, keywordsKey]);

  // Sync pitch & cadence settings independently from search settings
  React.useEffect(() => {
    setOfferPitch(campaign.offerPitch);
    setFollowUpCount(campaign.followUpCount);
    setFollowUpGapDaysInput(String(campaign.followUpGapDays));
    setDailySendCapInput(String(campaign.dailySendCap));
  }, [
    campaign.id,
    campaign.offerPitch,
    campaign.followUpCount,
    campaign.followUpGapDays,
    campaign.dailySendCap,
  ]);

  // ── Tab 1 filter, selection, inline email & summary expansion ────────────
  const [discoverFilter, setDiscoverFilter] = React.useState<DiscoverFilter>("all");
  const [searchText, setSearchText] = React.useState("");
  const [checkedIds, setCheckedIds] = React.useState<Set<number>>(
    () =>
      new Set(
        prospects
          .filter(
            (p) =>
              p.status === "selected" &&
              p.channel === "email" &&
              Boolean(p.email) &&
              !p.isSuppressed,
          )
          .map((p) => p.id),
      ),
  );
  const [expandedSummaries, setExpandedSummaries] = React.useState<Set<number>>(
    new Set(),
  );
  const [editingEmailId, setEditingEmailId] = React.useState<number | null>(null);
  const [emailInputVal, setEmailInputVal] = React.useState("");
  const [busyProspectId, setBusyProspectId] = React.useState<number | null>(null);
  const [bulkBusy, setBulkBusy] = React.useState(false);
  const [draftingBulk, setDraftingBulk] = React.useState(false);

  // Prune checkedIds when prospects transition out of selectable state (never force-recheck)
  React.useEffect(() => {
    const eligibleSet = new Set(
      prospects
        .filter(
          (p) =>
            SELECTABLE_FOR_DRAFT_STATUSES.has(p.status) &&
            p.channel === "email" &&
            Boolean(p.email) &&
            !p.isSuppressed,
        )
        .map((p) => p.id),
    );
    setCheckedIds((prev) => {
      let changed = false;
      const next = new Set<number>();
      for (const id of prev) {
        if (eligibleSet.has(id)) next.add(id);
        else changed = true;
      }
      return changed ? next : prev;
    });
  }, [prospects]);

  // ── Tab 2 draft review & editing state ───────────────────────────────────
  const [draftFilter, setDraftFilter] = React.useState<DraftFilter>("needs_approval");
  const [expandedDraftIds, setExpandedDraftIds] = React.useState<Set<number>>(() => {
    const firstDrafted = prospects.find((p) => p.status === "drafted");
    return firstDrafted ? new Set([firstDrafted.id]) : new Set();
  });
  const [draftEdits, setDraftEdits] = React.useState<
    Record<number, { subject: string; bodyText: string }>
  >({});
  const [savingMessageId, setSavingMessageId] = React.useState<number | null>(null);
  const [regeneratingId, setRegeneratingId] = React.useState<number | null>(null);
  const [approvingId, setApprovingId] = React.useState<number | null>(null);
  const [approvingAll, setApprovingAll] = React.useState(false);

  // ── Tab 3 sending & call list state ──────────────────────────────────────
  const [statusBusy, setStatusBusy] = React.useState(false);
  const [callEdits, setCallEdits] = React.useState<
    Record<number, { callStatus: OutreachCallStatus; callNotes: string }>
  >({});
  const [savingCallId, setSavingCallId] = React.useState<number | null>(null);
  const [replyingId, setReplyingId] = React.useState<number | null>(null);
  const [promotingId, setPromotingId] = React.useState<number | null>(null);
  const [suppressingId, setSuppressingId] = React.useState<number | null>(null);

  // ── Derived metrics ──────────────────────────────────────────────────────
  const emailReadyProspects = React.useMemo(
    () =>
      prospects.filter(
        (p) =>
          p.channel === "email" &&
          Boolean(p.email) &&
          p.status !== "skipped" &&
          !p.isSuppressed &&
          p.status !== "unsubscribed" &&
          p.status !== "bounced",
      ),
    [prospects],
  );

  const callListProspects = React.useMemo(
    () =>
      prospects.filter(
        (p) =>
          (p.channel === "call" || p.status === "call_list") &&
          p.status !== "skipped",
      ),
    [prospects],
  );

  const alreadyContactedProspects = React.useMemo(
    () =>
      prospects.filter(
        (p) =>
          p.previouslyContacted ||
          p.lastContactedAt != null ||
          CONTACTED_STATUSES.has(p.status),
      ),
    [prospects],
  );

  const eligibleSelectedProspects = React.useMemo(
    () =>
      prospects.filter(
        (p) =>
          p.status === "selected" &&
          p.channel === "email" &&
          Boolean(p.email) &&
          !p.isSuppressed,
      ),
    [prospects],
  );
  const selectedStatusCount = eligibleSelectedProspects.length;

  const needsApprovalProspects = React.useMemo(
    () =>
      prospects.filter((p) => {
        if (p.isSuppressed || APPROVE_BLOCKED_STATUSES.has(p.status)) return false;
        const msgs = messagesByProspect[p.id] ?? [];
        return msgs.some((m) => m.status === "draft");
      }),
    [prospects, messagesByProspect],
  );

  const needsApprovalIdSet = React.useMemo(
    () => new Set(needsApprovalProspects.map((p) => p.id)),
    [needsApprovalProspects],
  );

  const approvedProspects = React.useMemo(
    () => prospects.filter((p) => p.status === "approved"),
    [prospects],
  );

  const repliedCount = React.useMemo(
    () => prospects.filter((p) => p.status === "replied" || p.repliedAt != null).length,
    [prospects],
  );

  const promotedCount = React.useMemo(
    () => prospects.filter((p) => p.promotedLeadId != null).length,
    [prospects],
  );

  const sendingOrSentCount = React.useMemo(
    () =>
      prospects.filter(
        (p) =>
          (p.channel === "email" || p.lastContactedAt != null) &&
          ["sending", "sent", "replied", "promoted"].includes(p.status),
      ).length,
    [prospects],
  );

  const filteredDiscoverProspects = React.useMemo(() => {
    const q = searchText.trim().toLowerCase();
    return prospects.filter((p) => {
      if (discoverFilter === "email_ready") {
        if (
          p.channel !== "email" ||
          !p.email ||
          p.status === "skipped" ||
          p.isSuppressed ||
          p.status === "unsubscribed" ||
          p.status === "bounced"
        ) {
          return false;
        }
      } else if (discoverFilter === "call_list") {
        if (
          (p.channel !== "call" && p.status !== "call_list") ||
          p.status === "skipped"
        ) {
          return false;
        }
      } else if (discoverFilter === "already_contacted") {
        if (
          !p.previouslyContacted &&
          p.lastContactedAt == null &&
          !CONTACTED_STATUSES.has(p.status)
        ) {
          return false;
        }
      }
      if (!q) return true;
      return (
        p.businessName.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q) ||
        (p.email ?? "").toLowerCase().includes(q) ||
        p.address.toLowerCase().includes(q)
      );
    });
  }, [prospects, discoverFilter, searchText]);

  const selectableVisibleIds = React.useMemo(
    () =>
      filteredDiscoverProspects
        .filter(
          (p) =>
            SELECTABLE_FOR_DRAFT_STATUSES.has(p.status) &&
            p.channel === "email" &&
            Boolean(p.email) &&
            !p.isSuppressed,
        )
        .map((p) => p.id),
    [filteredDiscoverProspects],
  );

  const allVisibleSelected =
    selectableVisibleIds.length > 0 &&
    selectableVisibleIds.every((id) => checkedIds.has(id));

  const draftTabProspects = React.useMemo(() => {
    const withMessagesOrDraft = prospects.filter((p) => {
      const msgs = messagesByProspect[p.id] ?? [];
      return msgs.length > 0 || p.status === "drafted" || p.status === "approved";
    });
    const sorted = [...withMessagesOrDraft].sort((a, b) => {
      const rank = (s: string) =>
        s === "drafted" ? 0 : s === "approved" ? 1 : s === "sending" ? 2 : 3;
      return rank(a.status) - rank(b.status) || a.id - b.id;
    });
    if (draftFilter === "needs_approval") {
      return sorted.filter((p) => needsApprovalIdSet.has(p.id));
    }
    if (draftFilter === "approved") {
      return sorted.filter(
        (p) => p.status === "approved" || p.status === "sending",
      );
    }
    return sorted;
  }, [prospects, messagesByProspect, draftFilter, needsApprovalIdSet]);

  const sendingProgressProspects = React.useMemo(() => {
    const activeStatuses = new Set([
      "approved",
      "sending",
      "sent",
      "replied",
      "promoted",
      "unsubscribed",
      "bounced",
    ]);
    return prospects.filter((p) => {
      const msgs = messagesByProspect[p.id] ?? [];
      if (p.channel === "call" && msgs.length === 0) return false;
      if (p.channel === "call" && p.status === "call_list") return false;
      if (activeStatuses.has(p.status)) return true;
      return msgs.some(
        (m) => m.status === "queued" || m.status === "sent" || m.status === "failed",
      );
    });
  }, [prospects, messagesByProspect]);

  const searchDirty =
    locationQuery.trim() !== campaign.locationQuery.trim() ||
    radiusKm !== campaign.radiusKm ||
    JSON.stringify(keywords) !== JSON.stringify(campaign.keywords);

  const parsedFollowUpGapDays = followUpGapDaysInput.trim()
    ? Number(followUpGapDaysInput.trim())
    : NaN;
  const parsedDailySendCap = dailySendCapInput.trim()
    ? Number(dailySendCapInput.trim())
    : NaN;

  const pitchDirty =
    offerPitch.trim() !== campaign.offerPitch.trim() ||
    followUpCount !== campaign.followUpCount ||
    followUpGapDaysInput.trim() !== String(campaign.followUpGapDays) ||
    dailySendCapInput.trim() !== String(campaign.dailySendCap);

  const campaignMeta = CAMPAIGN_STATUS_META[campaign.status] ?? {
    label: campaign.status,
    tone: "neutral" as const,
  };

  // ── Handlers: Search & Discovery ─────────────────────────────────────────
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

  function applyPresetQuickFill(preset: OutreachPreset) {
    setKeywords([...preset.keywords]);
    setRadiusKm(preset.defaultRadiusKm);
    toast.success(`Loaded "${preset.shortLabel}" keywords.`);
  }

  async function handleSaveSearchSettings() {
    const { next: nextKeywords } = mergeKeywordDraft(keywords, keywordDraft);

    setSavingSearch(true);
    try {
      const res = await updateOutreachCampaignAction(campaign.id, {
        locationQuery,
        radiusKm,
        keywords: nextKeywords,
      });
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      setKeywordDraft("");
      toast.success("Search settings saved.");
      router.refresh();
    } catch (err) {
      toast.error(clientError(err, "Could not save search settings."));
    } finally {
      setSavingSearch(false);
    }
  }

  async function handleDiscoverAndEnrich() {
    const { next: nextKeywords } = mergeKeywordDraft(keywords, keywordDraft);

    if (!locationQuery.trim()) {
      toast.error("Enter a target town, address, or Eircode first.");
      return;
    }
    if (nextKeywords.length === 0) {
      toast.error("Add at least one business keyword first.");
      return;
    }

    setDiscovering(true);
    try {
      const res = await discoverAndEnrichAction(campaign.id, {
        locationQuery: locationQuery.trim(),
        radiusKm,
        keywords: nextKeywords,
      });
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      setKeywordDraft("");
      setLastDiscoverStats(res);
      toast.success(
        `Found ${res.discovered} businesses (${res.newCount} new). Enriched ${res.enriched} sites: ${res.emailReady} email-ready, ${res.callList} for Call List.`,
      );
      router.refresh();
    } catch (err) {
      toast.error(clientError(err, "Business discovery failed."));
    } finally {
      setDiscovering(false);
    }
  }

  // ── Handlers: Selection, Email Override & Channel Switch ─────────────────
  function toggleRowChecked(id: number) {
    setCheckedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleAllVisibleChecked() {
    setCheckedIds((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) {
        for (const id of selectableVisibleIds) next.delete(id);
      } else {
        for (const id of selectableVisibleIds) next.add(id);
      }
      return next;
    });
  }

  async function handleBulkSkip() {
    const ids = [...checkedIds];
    if (ids.length === 0) return;
    setBulkBusy(true);
    try {
      const res = await setProspectSelectionAction({
        campaignId: campaign.id,
        mode: "skip",
        prospectIds: ids,
      });
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      setCheckedIds(new Set());
      toast.success(`Skipped ${res.changed} prospect${res.changed === 1 ? "" : "s"}.`);
      router.refresh();
    } catch (err) {
      toast.error(clientError(err, "Could not skip selected prospects."));
    } finally {
      setBulkBusy(false);
    }
  }

  async function handleSingleSkipOrRestore(p: OutreachWorkspaceProspect) {
    setBusyProspectId(p.id);
    try {
      const mode = p.status === "skipped" ? "restore" : "skip";
      const res = await setProspectSelectionAction({
        campaignId: campaign.id,
        mode,
        prospectIds: [p.id],
      });
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      toast.success(
        mode === "skip" ? `Skipped ${p.businessName}.` : `Restored ${p.businessName}.`,
      );
      router.refresh();
    } catch (err) {
      toast.error(clientError(err, "Could not update prospect."));
    } finally {
      setBusyProspectId(null);
    }
  }

  async function handleChannelSwitch(
    p: OutreachWorkspaceProspect,
    channel: OutreachProspectChannel,
  ) {
    setBusyProspectId(p.id);
    try {
      const res = await setProspectSelectionAction({
        campaignId: campaign.id,
        mode: "set_channel",
        prospectId: p.id,
        channel,
      });
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      if (res.changed > 0) {
        toast.success(
          channel === "call"
            ? `Moved ${p.businessName} to Call List.`
            : `Moved ${p.businessName} to Email outreach.`,
        );
      }
      router.refresh();
    } catch (err) {
      toast.error(clientError(err, "Could not switch outreach channel."));
    } finally {
      setBusyProspectId(null);
    }
  }

  async function handleSaveEmailOverride(prospectId: number, email: string) {
    setBusyProspectId(prospectId);
    try {
      const res = await setProspectSelectionAction({
        campaignId: campaign.id,
        mode: "set_email",
        prospectId,
        email,
      });
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      setEditingEmailId(null);
      setEmailInputVal("");
      toast.success("Contact email updated.");
      router.refresh();
    } catch (err) {
      toast.error(clientError(err, "Could not update contact email."));
    } finally {
      setBusyProspectId(null);
    }
  }

  function validatePitchNumbers(): { gap: number; cap: number } | null {
    if (
      !Number.isInteger(parsedFollowUpGapDays) ||
      parsedFollowUpGapDays < 2 ||
      parsedFollowUpGapDays > 14
    ) {
      toast.error("Enter a follow-up gap between 2 and 14 business days.");
      return null;
    }
    if (
      !Number.isInteger(parsedDailySendCap) ||
      parsedDailySendCap < 1 ||
      parsedDailySendCap > 30
    ) {
      toast.error("Enter a daily send cap between 1 and 30.");
      return null;
    }
    return { gap: parsedFollowUpGapDays, cap: parsedDailySendCap };
  }

  async function flushPitchAndCadenceIfDirty(): Promise<boolean> {
    if (!pitchDirty) return true;
    const nums = validatePitchNumbers();
    if (!nums) return false;
    const saveRes = await updateOutreachCampaignAction(campaign.id, {
      offerPitch,
      followUpCount,
      followUpGapDays: nums.gap,
      dailySendCap: nums.cap,
    });
    if (!saveRes.ok) {
      toast.error(saveRes.error);
      return false;
    }
    return true;
  }

  async function flushDirtyEditsForProspects(
    targetProspects: readonly OutreachWorkspaceProspect[],
  ): Promise<boolean> {
    const dirtyItems: {
      msg: OutreachWorkspaceMessage;
      edit: { subject: string; bodyText: string };
    }[] = [];

    for (const p of targetProspects) {
      const msgs = messagesByProspect[p.id] ?? [];
      for (const msg of msgs) {
        if (!isMessageEditable(p, msg)) continue;
        const edit = draftEdits[msg.id];
        if (
          edit &&
          (edit.subject !== msg.subject || edit.bodyText !== msg.bodyText)
        ) {
          dirtyItems.push({ msg, edit });
        }
      }
    }

    for (const { msg, edit } of dirtyItems) {
      const saveRes = await saveMessageDraftAction(campaign.id, msg.id, edit);
      if (!saveRes.ok) {
        toast.error(saveRes.error);
        return false;
      }
      setDraftEdits((prev) => {
        const next = { ...prev };
        delete next[msg.id];
        return next;
      });
    }

    return true;
  }

  async function handleDraftSelected(ids: number[]) {
    if (ids.length === 0) {
      toast.error("Select at least one email-ready business first.");
      return;
    }

    setDraftingBulk(true);
    try {
      if (!(await flushPitchAndCadenceIfDirty())) return;
      const res = await draftSelectedProspectsAction(campaign.id, ids);
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      if (res.drafted > 0) {
        toast.success(
          `Drafted email sequences for ${res.drafted} business${res.drafted === 1 ? "" : "es"}.`,
        );
        setDraftFilter("needs_approval");
        setActiveTab("draft");
      } else if (res.errors.length > 0) {
        toast.error(res.errors[0]);
      } else {
        toast.info("No new drafts were generated.");
      }
      if (res.drafted > 0 && res.errors.length > 0) {
        toast.warning(`${res.errors.length} prospect(s) could not be drafted: ${res.errors[0]}`);
      }
      router.refresh();
    } catch (err) {
      toast.error(clientError(err, "Could not draft outreach emails."));
    } finally {
      setDraftingBulk(false);
    }
  }

  // ── Handlers: Pitch, Draft Review & Approval ─────────────────────────────
  async function handleSavePitchAndCadence() {
    const nums = validatePitchNumbers();
    if (!nums) return;
    setSavingPitch(true);
    try {
      const res = await updateOutreachCampaignAction(campaign.id, {
        offerPitch,
        followUpCount,
        followUpGapDays: nums.gap,
        dailySendCap: nums.cap,
      });
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      toast.success("Pitch and cadence settings saved.");
      router.refresh();
    } catch (err) {
      toast.error(clientError(err, "Could not save pitch and cadence settings."));
    } finally {
      setSavingPitch(false);
    }
  }

  function toggleDraftCard(prospectId: number) {
    setExpandedDraftIds((prev) => {
      const next = new Set(prev);
      if (next.has(prospectId)) next.delete(prospectId);
      else next.add(prospectId);
      return next;
    });
  }

  async function handleSaveMessageDraft(msg: OutreachWorkspaceMessage) {
    const edit = draftEdits[msg.id];
    if (!edit) return;
    setSavingMessageId(msg.id);
    try {
      const res = await saveMessageDraftAction(campaign.id, msg.id, edit);
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      setDraftEdits((prev) => {
        const next = { ...prev };
        delete next[msg.id];
        return next;
      });
      toast.success(
        msg.status === "approved" || msg.status === "queued"
          ? "Changes saved. Re-approve when ready to queue."
          : "Draft updated.",
      );
      router.refresh();
    } catch (err) {
      toast.error(clientError(err, "Could not save draft edits."));
    } finally {
      setSavingMessageId(null);
    }
  }

  async function handleRegenerateProspect(p: OutreachWorkspaceProspect) {
    setRegeneratingId(p.id);
    try {
      if (!(await flushPitchAndCadenceIfDirty())) return;
      const res = await regenerateProspectDraftAction(campaign.id, p.id);
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      const msgs = messagesByProspect[p.id] ?? [];
      setDraftEdits((prev) => {
        const next = { ...prev };
        for (const m of msgs) delete next[m.id];
        return next;
      });
      setExpandedDraftIds((prev) => new Set(prev).add(p.id));
      toast.success(`Regenerated ${res.steps} email step${res.steps === 1 ? "" : "s"} for ${p.businessName}.`);
      router.refresh();
    } catch (err) {
      toast.error(clientError(err, "Could not regenerate email drafts."));
    } finally {
      setRegeneratingId(null);
    }
  }

  async function handleApproveProspect(p: OutreachWorkspaceProspect) {
    setApprovingId(p.id);
    try {
      const flushed = await flushDirtyEditsForProspects([p]);
      if (!flushed) return;
      const res = await approveProspectAction(campaign.id, p.id);
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      toast.success(`Approved and queued emails for ${p.businessName}.`);
      router.refresh();
    } catch (err) {
      toast.error(clientError(err, "Could not approve prospect drafts."));
    } finally {
      setApprovingId(null);
    }
  }

  async function handleApproveAllDrafted() {
    if (needsApprovalProspects.length === 0) return;
    setApprovingAll(true);
    try {
      const flushed = await flushDirtyEditsForProspects(needsApprovalProspects);
      if (!flushed) return;

      const res = await approveAllDraftedAction(campaign.id);
      if (!res.ok) {
        toast.error(res.error);
        return;
      }

      let extraApproved = 0;
      let extraSkipped = 0;
      const nonDraftedNeedsApproval = needsApprovalProspects.filter(
        (p) => p.status !== "drafted",
      );
      for (const p of nonDraftedNeedsApproval) {
        const r = await approveProspectAction(campaign.id, p.id);
        if (r.ok) extraApproved++;
        else extraSkipped++;
      }

      const totalApproved = res.approved + extraApproved;
      const totalSkipped = res.skipped + extraSkipped;
      toast.success(
        `Approved ${totalApproved} prospect${totalApproved === 1 ? "" : "s"}${totalSkipped > 0 ? ` (${totalSkipped} skipped)` : ""}.`,
      );
      router.refresh();
    } catch (err) {
      toast.error(clientError(err, "Could not approve drafted emails."));
    } finally {
      setApprovingAll(false);
    }
  }

  // ── Handlers: Sending Status, Replies, Call List & CRM ───────────────────
  async function handleSetCampaignStatus(nextStatus: "active" | "paused" | "complete") {
    if (nextStatus === "complete") {
      const ok = await confirm({
        title: "Mark campaign complete?",
        body: "This stops any remaining queued outreach sends in this campaign. You can still review results and promote prospects from the Call List.",
        confirmLabel: "Mark complete",
      });
      if (!ok) return;
    }

    setStatusBusy(true);
    try {
      const res = await setCampaignSendingStatusAction(campaign.id, nextStatus);
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      const label =
        nextStatus === "active"
          ? "Sending active on weekday business hours."
          : nextStatus === "paused"
            ? "Campaign sending paused."
            : "Campaign marked complete.";
      toast.success(label);
      router.refresh();
    } catch (err) {
      toast.error(clientError(err, "Could not update campaign sending status."));
    } finally {
      setStatusBusy(false);
    }
  }

  async function handleMarkReplied(p: OutreachWorkspaceProspect) {
    setReplyingId(p.id);
    try {
      const res = await markProspectRepliedAction(campaign.id, p.id);
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      toast.success(
        `${p.businessName} marked replied, follow-ups stopped, and promoted to Corporate & B2B.`,
      );
      router.refresh();
    } catch (err) {
      toast.error(clientError(err, "Could not mark prospect as replied."));
    } finally {
      setReplyingId(null);
    }
  }

  async function handlePromoteProspect(p: OutreachWorkspaceProspect) {
    setPromotingId(p.id);
    try {
      const pendingCallEdit = callEdits[p.id];
      const serverCallStatus = ((p.callStatus as OutreachCallStatus | null) ??
        "to_call") as OutreachCallStatus;
      if (
        pendingCallEdit &&
        (pendingCallEdit.callStatus !== serverCallStatus ||
          pendingCallEdit.callNotes !== p.callNotes)
      ) {
        const saveRes = await updateCallProspectAction(
          campaign.id,
          p.id,
          pendingCallEdit,
        );
        if (!saveRes.ok) {
          toast.error(saveRes.error);
          return;
        }
        setCallEdits((prev) => {
          const next = { ...prev };
          delete next[p.id];
          return next;
        });
      }

      const res = await promoteProspectAction(campaign.id, p.id);
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      toast.success(
        res.created
          ? `Promoted ${p.businessName} to Corporate & B2B pipeline.`
          : `${p.businessName} is linked to Corporate & B2B CRM.`,
      );
      router.refresh();
    } catch (err) {
      toast.error(clientError(err, "Could not promote prospect to Corporate & B2B CRM."));
    } finally {
      setPromotingId(null);
    }
  }

  async function handleSuppressProspect(p: OutreachWorkspaceProspect) {
    const targetLabel = p.email || p.websiteDomain || p.businessName;
    const ok = await confirm({
      title: `Suppress ${p.businessName}?`,
      body: `Add ${targetLabel} to your Do-Not-Contact list and cancel all future outreach emails to this business or corporate domain.`,
      confirmLabel: "Suppress",
      destructive: true,
    });
    if (!ok) return;

    setSuppressingId(p.id);
    try {
      const res = await addSuppressionAction({
        email: p.email,
        domain: p.websiteDomain,
        reason: "manual",
        sourceProspectId: p.id,
        campaignId: campaign.id,
      });
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      toast.success(`${p.businessName} added to Do-Not-Contact.`);
      router.refresh();
    } catch (err) {
      toast.error(clientError(err, "Could not add prospect to Do-Not-Contact."));
    } finally {
      setSuppressingId(null);
    }
  }

  async function handleSaveCallProspect(p: OutreachWorkspaceProspect) {
    const edit = callEdits[p.id];
    const callStatus = (edit?.callStatus ??
      (p.callStatus as OutreachCallStatus | null) ??
      "to_call") as OutreachCallStatus;
    const callNotes = edit?.callNotes ?? p.callNotes;

    setSavingCallId(p.id);
    try {
      const res = await updateCallProspectAction(campaign.id, p.id, {
        callStatus,
        callNotes,
      });
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      setCallEdits((prev) => {
        const next = { ...prev };
        delete next[p.id];
        return next;
      });
      toast.success(`Saved call notes for ${p.businessName}.`);
      router.refresh();
    } catch (err) {
      toast.error(clientError(err, "Could not save call notes."));
    } finally {
      setSavingCallId(null);
    }
  }

  const campaignCapPct = Math.min(
    100,
    Math.round((pacing.sentToday / Math.max(1, campaign.dailySendCap)) * 100),
  );
  const tenantCapPct = Math.min(
    100,
    Math.round((pacing.tenantSentToday / Math.max(1, pacing.hardDailyCap)) * 100),
  );

  return (
    <div className="app-page">
      <PageHeader
        back={{ href: "/marketing/outreach", label: "Corporate outreach" }}
        eyebrow="Corporate outreach"
        title={campaign.name}
        subtitle={`${campaign.locationQuery} · ${campaign.radiusKm} km radius · ${campaign.dailySendCap}/day cap`}
        actions={
          <>
            <Badge tone={campaignMeta.tone} dot={campaignMeta.dot}>
              {campaignMeta.label}
            </Badge>
            {campaign.pipelineId != null && (
              <Link href={`/leads?pipeline=${campaign.pipelineId}`}>
                <Button variant="outline" size="sm">
                  Corporate &amp; B2B board <ArrowUpRight size={14} />
                </Button>
              </Link>
            )}
            {campaign.status === "active" ? (
              <Button
                variant="secondary"
                size="sm"
                loading={statusBusy}
                onClick={() => handleSetCampaignStatus("paused")}
              >
                <Pause size={14} /> Pause sending
              </Button>
            ) : campaign.status !== "complete" ? (
              <Button
                size="sm"
                loading={statusBusy}
                disabled={emailProvider === "none"}
                onClick={() => handleSetCampaignStatus("active")}
              >
                <Play size={14} />{" "}
                {campaign.status === "paused" ? "Resume sending" : "Start sending"}
              </Button>
            ) : null}
          </>
        }
      />

      {/* Auto-pause alert visible at top of workspace */}
      {campaign.status === "paused" && campaign.pauseReason && (
        <div style={{ ...calloutStyle("danger"), marginBottom: 18 }} role="alert">
          <AlertTriangle
            size={18}
            style={{ color: "var(--danger)", flexShrink: 0, marginTop: 2 }}
          />
          <div style={{ flex: 1 }}>
            <strong style={{ fontWeight: 600 }}>
              Sending auto-paused after repeated delivery errors:
            </strong>{" "}
            {campaign.pauseReason}
          </div>
          <Button
            size="sm"
            variant="secondary"
            loading={statusBusy}
            disabled={emailProvider === "none"}
            onClick={() => handleSetCampaignStatus("active")}
          >
            <Play size={13} /> Resume sending
          </Button>
        </div>
      )}

      {/* Workspace KPI strip */}
      <div className="ch-kpis" style={{ marginBottom: 22 }}>
        <Card className="ch-kpi">
          <CardLabel style={{ marginBottom: 4 }}>Prospects</CardLabel>
          <CardValue style={{ fontSize: 28 }}>{prospects.length}</CardValue>
          <div style={{ fontSize: 12, color: "var(--text-tertiary)", marginTop: 4 }}>
            {emailReadyProspects.length} email ready · {callListProspects.length} call list
          </div>
        </Card>
        <Card className="ch-kpi">
          <CardLabel style={{ marginBottom: 4 }}>Drafts &amp; queue</CardLabel>
          <CardValue style={{ fontSize: 28 }}>{needsApprovalProspects.length}</CardValue>
          <div style={{ fontSize: 12, color: "var(--text-tertiary)", marginTop: 4 }}>
            {approvedProspects.length} approved · {sendingOrSentCount} contacted
          </div>
        </Card>
        <Card className="ch-kpi">
          <CardLabel style={{ marginBottom: 4 }}>Sent today</CardLabel>
          <CardValue style={{ fontSize: 28 }}>
            {pacing.sentToday}
            <span className="ch-kpi-of"> / {campaign.dailySendCap}</span>
          </CardValue>
          <div style={{ fontSize: 12, color: "var(--text-tertiary)", marginTop: 4 }}>
            Account: {pacing.tenantSentToday}/{pacing.hardDailyCap} today
          </div>
        </Card>
        <Card className="ch-kpi">
          <CardLabel style={{ marginBottom: 4 }}>Replies &amp; CRM</CardLabel>
          <CardValue style={{ fontSize: 28 }}>{repliedCount}</CardValue>
          <div style={{ fontSize: 12, color: "var(--text-tertiary)", marginTop: 4 }}>
            {promotedCount} in Corporate &amp; B2B
          </div>
        </Card>
      </div>

      {/* 3-Tab Workspace */}
      <Tabs
        value={activeTab}
        onValueChange={(v) => setActiveTab(v as "discover" | "draft" | "sending")}
      >
        <TabsList>
          <TabsTrigger value="discover">
            <Search size={15} />
            1. Discover &amp; Select ({prospects.length})
          </TabsTrigger>
          <TabsTrigger value="draft">
            <Sparkles size={15} />
            2. Draft &amp; Approve ({needsApprovalProspects.length + approvedProspects.length})
          </TabsTrigger>
          <TabsTrigger value="sending">
            <Send size={15} />
            3. Sending &amp; Call List ({sendingProgressProspects.length + callListProspects.length})
          </TabsTrigger>
        </TabsList>

        {/* ══════════════════════════════════════════════════════════════════════ */}
        {/* TAB 1: DISCOVER & SELECT                                              */}
        {/* ══════════════════════════════════════════════════════════════════════ */}
        <TabsContent value="discover">
          <div style={{ display: "grid", gap: 18 }}>
            {!placesConfigured && (
              <div style={calloutStyle("warning")} role="status">
                <AlertTriangle
                  size={17}
                  style={{ color: "var(--warning)", flexShrink: 0, marginTop: 2 }}
                />
                <div>
                  <strong style={{ fontWeight: 600 }}>Google Places key missing.</strong>{" "}
                  Configure <code style={{ fontSize: 12.5 }}>GOOGLE_PLACES_API_KEY</code> to run local business discovery. Existing prospects can still be reviewed and edited below.
                </div>
              </div>
            )}

            {/* Search controls card */}
            <Card style={{ padding: 20, display: "grid", gap: 16 }}>
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))",
                  gap: 16,
                  alignItems: "end",
                }}
              >
                <div>
                  <Label htmlFor="ws-location">Target town, address, or Eircode</Label>
                  <Input
                    id="ws-location"
                    value={locationQuery}
                    onChange={(e) => setLocationQuery(e.target.value)}
                    placeholder="e.g. Navan, Co. Meath"
                    style={{ padding: "9px 12px", minHeight: 40, fontSize: 13.5 }}
                  />
                </div>
                <div>
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      marginBottom: 6,
                    }}
                  >
                    <Label htmlFor="ws-radius">Search radius</Label>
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
                    id="ws-radius"
                    type="range"
                    min={5}
                    max={50}
                    step={1}
                    value={radiusKm}
                    onChange={(e) => setRadiusKm(Number(e.target.value))}
                    style={{ width: "100%", accentColor: "var(--accent)", height: 24 }}
                  />
                </div>
              </div>

              {/* Keywords + presets */}
              <div style={{ display: "grid", gap: 10 }}>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 12,
                    flexWrap: "wrap",
                  }}
                >
                  <Label htmlFor="ws-keyword-input">
                    Target business keywords ({keywords.length}/{OUTREACH_MAX_KEYWORDS})
                  </Label>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    {OUTREACH_PRESETS.map((preset) => (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => applyPresetQuickFill(preset)}
                        style={{
                          padding: "4px 10px",
                          minHeight: 28,
                          borderRadius: 999,
                          border: "1px solid var(--hairline-strong)",
                          background: "var(--surface-2)",
                          color: "var(--text-secondary)",
                          fontSize: 12,
                          cursor: "pointer",
                        }}
                      >
                        {preset.shortLabel}
                      </button>
                    ))}
                  </div>
                </div>

                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  <Input
                    id="ws-keyword-input"
                    value={keywordDraft}
                    onChange={(e) => setKeywordDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        addKeywordChip();
                      }
                    }}
                    placeholder="Type any Google Maps business type (comma-separated, e.g. dental clinic, pharmacy)"
                    style={{
                      flex: "1 1 260px",
                      padding: "9px 12px",
                      minHeight: 40,
                      fontSize: 13.5,
                    }}
                  />
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={addKeywordChip}
                    disabled={keywords.length >= OUTREACH_MAX_KEYWORDS}
                    style={{ minHeight: 40 }}
                  >
                    Add keyword
                  </Button>
                </div>

                {keywords.length > 0 && (
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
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
                          onClick={() =>
                            setKeywords((prev) => prev.filter((_, i) => i !== idx))
                          }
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

                <div>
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

              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 12,
                  flexWrap: "wrap",
                  paddingTop: 10,
                  borderTop: "1px solid var(--hairline)",
                }}
              >
                <span style={{ fontSize: 12.5, color: "var(--text-tertiary)" }}>
                  Searches Google Places within {radiusKm} km, excludes closed venues and your own studio, and scans public business websites for corporate contact emails.
                </span>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  {searchDirty && (
                    <Button
                      variant="outline"
                      loading={savingSearch}
                      onClick={handleSaveSearchSettings}
                    >
                      <Save size={14} /> Save settings
                    </Button>
                  )}
                  <Button
                    loading={discovering}
                    disabled={!placesConfigured || (keywords.length === 0 && !keywordDraft.trim())}
                    onClick={handleDiscoverAndEnrich}
                  >
                    <Search size={14} /> Find &amp; enrich local businesses
                  </Button>
                </div>
              </div>
            </Card>

            {/* Latest discovery result callout */}
            {lastDiscoverStats && (
              <div style={calloutStyle("success")} role="status">
                <Check
                  size={17}
                  style={{ color: "var(--success)", flexShrink: 0, marginTop: 2 }}
                />
                <div style={{ flex: 1 }}>
                  <strong style={{ fontWeight: 600 }}>Discovery complete:</strong>{" "}
                  {lastDiscoverStats.discovered} local businesses checked ({lastDiscoverStats.newCount} new
                  {lastDiscoverStats.skippedClosed > 0
                    ? `, ${lastDiscoverStats.skippedClosed} closed excluded`
                    : ""}
                  ). Enriched {lastDiscoverStats.enriched} website
                  {lastDiscoverStats.enriched === 1 ? "" : "s"} &mdash;{" "}
                  {lastDiscoverStats.emailReady} email-ready and{" "}
                  {lastDiscoverStats.callList} routed to Call List
                  {lastDiscoverStats.failed > 0
                    ? ` (${lastDiscoverStats.failed} site fetch issues)`
                    : ""}
                  {lastDiscoverStats.cappedKeywords > 0
                    ? `. Monthly cap paused ${lastDiscoverStats.cappedKeywords} remaining keyword(s).`
                    : "."}
                </div>
                <button
                  type="button"
                  aria-label="Dismiss summary"
                  onClick={() => setLastDiscoverStats(null)}
                  style={{
                    background: "transparent",
                    border: "none",
                    color: "var(--text-tertiary)",
                    cursor: "pointer",
                    padding: 2,
                  }}
                >
                  <X size={15} />
                </button>
              </div>
            )}

            {/* Filter & Bulk Action Bar */}
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 12,
                flexWrap: "wrap",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <button
                  type="button"
                  style={pillButtonStyle(discoverFilter === "all")}
                  onClick={() => setDiscoverFilter("all")}
                >
                  All ({prospects.length})
                </button>
                <button
                  type="button"
                  style={pillButtonStyle(discoverFilter === "email_ready")}
                  onClick={() => setDiscoverFilter("email_ready")}
                >
                  Email ready ({emailReadyProspects.length})
                </button>
                <button
                  type="button"
                  style={pillButtonStyle(discoverFilter === "call_list")}
                  onClick={() => setDiscoverFilter("call_list")}
                >
                  Call list ({callListProspects.length})
                </button>
                <button
                  type="button"
                  style={pillButtonStyle(discoverFilter === "already_contacted")}
                  onClick={() => setDiscoverFilter("already_contacted")}
                >
                  Already contacted ({alreadyContactedProspects.length})
                </button>
              </div>

              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <Input
                  value={searchText}
                  onChange={(e) => setSearchText(e.target.value)}
                  placeholder="Filter list..."
                  aria-label="Filter prospects"
                  style={{ width: 190, padding: "7px 12px", minHeight: 36, fontSize: 13 }}
                />
                {checkedIds.size > 0 && (
                  <Button
                    variant="outline"
                    size="sm"
                    loading={bulkBusy}
                    onClick={handleBulkSkip}
                    style={{ minHeight: 36 }}
                  >
                    <SkipForward size={13} /> Skip ({checkedIds.size})
                  </Button>
                )}
                <Button
                  size="sm"
                  loading={draftingBulk}
                  disabled={checkedIds.size === 0}
                  onClick={() => handleDraftSelected([...checkedIds])}
                  style={{ minHeight: 36 }}
                >
                  <Sparkles size={13} /> Draft emails for selected ({checkedIds.size})
                </Button>
              </div>
            </div>

            {/* Prospects Table */}
            {filteredDiscoverProspects.length === 0 ? (
              <EmptyState
                icon={<Building2 size={24} />}
                title={
                  prospects.length === 0
                    ? "No businesses discovered yet"
                    : "No prospects match this filter"
                }
                message={
                  prospects.length === 0
                    ? 'Confirm your town, radius, and keywords above, then click "Find & enrich local businesses" to populate your list.'
                    : "Try switching filter pills or clearing the search box."
                }
              />
            ) : (
              <div className="dt-wrap">
                <table className="dt">
                  <thead>
                    <tr>
                      <th style={{ width: 40 }}>
                        <input
                          type="checkbox"
                          aria-label="Select all email-ready prospects"
                          checked={allVisibleSelected}
                          disabled={selectableVisibleIds.length === 0}
                          onChange={toggleAllVisibleChecked}
                          style={{ width: 16, height: 16, accentColor: "var(--accent)", cursor: "pointer" }}
                        />
                      </th>
                      <th>Business &amp; context</th>
                      <th>Contact email</th>
                      <th>Channel</th>
                      <th>Status</th>
                      <th className="dt-num">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredDiscoverProspects.map((p) => {
                      const canCheck =
                        SELECTABLE_FOR_DRAFT_STATUSES.has(p.status) &&
                        p.channel === "email" &&
                        Boolean(p.email) &&
                        !p.isSuppressed;
                      const checked = checkedIds.has(p.id);
                      const statusMeta = PROSPECT_STATUS_META[p.status] ?? {
                        label: p.status,
                        tone: "neutral" as const,
                      };
                      const websiteHref = safeExternalUrl(p.websiteUrl);
                      const mapsHref = safeExternalUrl(p.googleMapsUrl);
                      const summaryOpen = expandedSummaries.has(p.id);
                      const channelLocked = LOCKED_CHANNEL_STATUSES.has(p.status);
                      const emailLocked =
                        LOCKED_EMAIL_STATUSES.has(p.status) || p.lastContactedAt != null;
                      const isEditingEmail = editingEmailId === p.id;
                      const isBusy = busyProspectId === p.id;

                      return (
                        <tr key={p.id}>
                          <td style={{ verticalAlign: "top", paddingTop: 14 }}>
                            <input
                              type="checkbox"
                              aria-label={`Select ${p.businessName}`}
                              checked={checked}
                              disabled={!canCheck}
                              onChange={() => toggleRowChecked(p.id)}
                              style={{
                                width: 16,
                                height: 16,
                                accentColor: "var(--accent)",
                                cursor: canCheck ? "pointer" : "not-allowed",
                              }}
                            />
                          </td>

                          <td style={{ minWidth: 280, maxWidth: 420 }}>
                            <div style={{ display: "grid", gap: 5 }}>
                              <div
                                style={{
                                  display: "flex",
                                  alignItems: "center",
                                  gap: 8,
                                  flexWrap: "wrap",
                                }}
                              >
                                <span
                                  style={{
                                    fontWeight: 600,
                                    color: "var(--text-primary)",
                                  }}
                                >
                                  {p.businessName}
                                </span>
                                {p.previouslyContacted && (
                                  <Badge tone="warning">Previously contacted</Badge>
                                )}
                                {p.isSuppressed && (
                                  <Badge tone="danger">Suppressed</Badge>
                                )}
                              </div>

                              <div className="dt-meta">
                                {p.category && <span>{p.category}</span>}
                                {p.distanceKm != null && (
                                  <span>
                                    <MapPin size={12} /> {p.distanceKm.toFixed(1)} km
                                  </span>
                                )}
                                {p.rating != null && (
                                  <span>
                                    <Star size={12} /> {p.rating.toFixed(1)}
                                    {p.reviewCount != null ? ` (${p.reviewCount})` : ""}
                                  </span>
                                )}
                                {websiteHref && (
                                  <a
                                    href={websiteHref}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    style={{
                                      display: "inline-flex",
                                      alignItems: "center",
                                      gap: 4,
                                      color: "var(--accent)",
                                    }}
                                  >
                                    <Globe size={12} /> Website
                                  </a>
                                )}
                                {mapsHref && (
                                  <a
                                    href={mapsHref}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    style={{
                                      display: "inline-flex",
                                      alignItems: "center",
                                      gap: 4,
                                      color: "var(--text-secondary)",
                                    }}
                                  >
                                    Maps <ExternalLink size={11} />
                                  </a>
                                )}
                              </div>

                              {p.siteSummary && (
                                <div
                                  style={{
                                    fontSize: 12.5,
                                    color: "var(--text-secondary)",
                                    lineHeight: 1.45,
                                    whiteSpace: "normal",
                                  }}
                                >
                                  <span>
                                    {summaryOpen || p.siteSummary.length <= 150
                                      ? p.siteSummary
                                      : `${p.siteSummary.slice(0, 150)}...`}
                                  </span>
                                  {p.siteSummary.length > 150 && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setExpandedSummaries((prev) => {
                                          const next = new Set(prev);
                                          if (next.has(p.id)) next.delete(p.id);
                                          else next.add(p.id);
                                          return next;
                                        })
                                      }
                                      style={{
                                        marginLeft: 6,
                                        background: "transparent",
                                        border: "none",
                                        color: "var(--accent)",
                                        fontSize: 12,
                                        cursor: "pointer",
                                        padding: 0,
                                      }}
                                    >
                                      {summaryOpen ? "Less" : "More"}
                                    </button>
                                  )}
                                </div>
                              )}

                              {p.enrichStatus === "failed" && p.enrichError && (
                                <div style={{ fontSize: 12, color: "var(--warning)" }}>
                                  Website check failed: {p.enrichError}
                                </div>
                              )}
                            </div>
                          </td>

                          <td style={{ minWidth: 230 }}>
                            {isEditingEmail ? (
                              <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                                <Input
                                  type="email"
                                  value={emailInputVal}
                                  onChange={(e) => setEmailInputVal(e.target.value)}
                                  onKeyDown={(e) => {
                                    if (e.key === "Enter") {
                                      e.preventDefault();
                                      handleSaveEmailOverride(p.id, emailInputVal);
                                    } else if (e.key === "Escape") {
                                      setEditingEmailId(null);
                                    }
                                  }}
                                  placeholder="name@company.ie"
                                  style={{
                                    minWidth: 165,
                                    padding: "6px 10px",
                                    minHeight: 36,
                                    fontSize: 12.5,
                                  }}
                                />
                                <Button
                                  size="sm"
                                  loading={isBusy}
                                  onClick={() =>
                                    handleSaveEmailOverride(p.id, emailInputVal)
                                  }
                                  style={{ minHeight: 36 }}
                                >
                                  Save
                                </Button>
                                <Button
                                  size="icon"
                                  variant="ghost"
                                  aria-label="Cancel email edit"
                                  onClick={() => setEditingEmailId(null)}
                                >
                                  <X size={14} />
                                </Button>
                              </div>
                            ) : (
                              <div style={{ display: "grid", gap: 6 }}>
                                {p.emailCandidates.length > 1 && !emailLocked ? (
                                  <select
                                    aria-label={`Choose contact email for ${p.businessName}`}
                                    value={p.email ?? ""}
                                    disabled={isBusy}
                                    onChange={(e) =>
                                      handleSaveEmailOverride(p.id, e.target.value)
                                    }
                                    className="field"
                                    style={{ ...COMPACT_SELECT_STYLE, maxWidth: 250 }}
                                  >
                                    {p.emailCandidates.map((cand) => (
                                      <option key={cand} value={cand}>
                                        {cand}
                                      </option>
                                    ))}
                                  </select>
                                ) : p.email ? (
                                  <span className="dt-mono" style={{ fontSize: 13 }}>
                                    {p.email}
                                  </span>
                                ) : (
                                  <span style={{ fontSize: 12.5, color: "var(--text-tertiary)" }}>
                                    No public email found
                                  </span>
                                )}

                                {!emailLocked && (
                                  <div>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setEditingEmailId(p.id);
                                        setEmailInputVal(p.email ?? "");
                                      }}
                                      style={{
                                        display: "inline-flex",
                                        alignItems: "center",
                                        gap: 4,
                                        background: "transparent",
                                        border: "none",
                                        color: "var(--accent)",
                                        fontSize: 12,
                                        cursor: "pointer",
                                        padding: 0,
                                      }}
                                    >
                                      <Pencil size={11} />
                                      {p.email ? "Override email" : "Add email"}
                                    </button>
                                  </div>
                                )}
                              </div>
                            )}
                          </td>

                          <td>
                            {channelLocked ? (
                              <Badge tone="neutral">
                                {p.channel === "call" ? "Call list" : "Email"}
                              </Badge>
                            ) : (
                              <select
                                aria-label={`Outreach channel for ${p.businessName}`}
                                value={p.channel === "call" ? "call" : "email"}
                                disabled={isBusy}
                                onChange={(e) =>
                                  handleChannelSwitch(
                                    p,
                                    e.target.value as OutreachProspectChannel,
                                  )
                                }
                                className="field"
                                style={{ ...COMPACT_SELECT_STYLE, minWidth: 112 }}
                              >
                                <option value="email">Email</option>
                                <option value="call">Call list</option>
                              </select>
                            )}
                          </td>

                          <td>
                            <Badge tone={statusMeta.tone}>{statusMeta.label}</Badge>
                          </td>

                          <td className="dt-num">
                            {p.status === "skipped" ? (
                              <Button
                                variant="outline"
                                size="sm"
                                loading={isBusy}
                                onClick={() => handleSingleSkipOrRestore(p)}
                              >
                                Restore
                              </Button>
                            ) : SKIPPABLE_STATUSES.has(p.status) ? (
                              <Button
                                variant="ghost"
                                size="sm"
                                loading={isBusy}
                                onClick={() => handleSingleSkipOrRestore(p)}
                              >
                                Skip
                              </Button>
                            ) : p.promotedLeadId != null ? (
                              <Link href={`/leads/${p.promotedLeadId}`}>
                                <Button variant="outline" size="sm">
                                  CRM lead <ArrowUpRight size={13} />
                                </Button>
                              </Link>
                            ) : (
                              <span className="dt-muted">—</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </TabsContent>

        {/* ══════════════════════════════════════════════════════════════════════ */}
        {/* TAB 2: DRAFT & APPROVE                                                */}
        {/* ══════════════════════════════════════════════════════════════════════ */}
        <TabsContent value="draft">
          <div style={{ display: "grid", gap: 18 }}>
            {/* Non-blocking mailbox notices */}
            {emailProvider === "none" && (
              <div style={calloutStyle("warning")} role="status">
                <AlertTriangle
                  size={17}
                  style={{ color: "var(--warning)", flexShrink: 0, marginTop: 2 }}
                />
                <div>
                  <strong style={{ fontWeight: 600 }}>Connect an outbound email sender to start sending.</strong>{" "}
                  Draft and approve sequences below now, then connect Gmail, IMAP/SMTP, or a verified Resend sender in{" "}
                  <Link
                    href="/settings/email"
                    style={{ color: "var(--accent)", textDecoration: "underline" }}
                  >
                    Settings &rarr; Email
                  </Link>
                  .
                </div>
              </div>
            )}
            {emailProvider === "resend" && (
              <div style={calloutStyle("info")} role="status">
                <Info
                  size={17}
                  style={{ color: "var(--info)", flexShrink: 0, marginTop: 2 }}
                />
                <div>
                  <strong style={{ fontWeight: 600 }}>Sending via Resend is ready today.</strong>{" "}
                  Connect Gmail or IMAP/SMTP in{" "}
                  <Link
                    href="/settings/email"
                    style={{ color: "var(--accent)", textDecoration: "underline" }}
                  >
                    Settings &rarr; Email
                  </Link>{" "}
                  to unlock automatic reply detection and studio-mailbox threading. With Resend, you can still mark replies in one click under Sending &amp; Call List.
                </div>
              </div>
            )}

            {/* Campaign pitch & cadence card */}
            <Card style={{ padding: 20, display: "grid", gap: 16 }}>
              <div>
                <h2
                  style={{
                    fontSize: 15,
                    fontWeight: 600,
                    color: "var(--text-primary)",
                    margin: 0,
                  }}
                >
                  Offer pitch &amp; follow-up cadence
                </h2>
                <p
                  style={{
                    fontSize: 13,
                    color: "var(--text-secondary)",
                    margin: "4px 0 0",
                  }}
                >
                  Adonis grounds every draft in your Business Profile, Studio Memory, each prospect&apos;s website summary, and this offer pitch.
                </p>
              </div>

              <div>
                <Label htmlFor="ws-offer-pitch">Corporate offer pitch</Label>
                <Textarea
                  id="ws-offer-pitch"
                  value={offerPitch}
                  onChange={(e) => setOfferPitch(e.target.value)}
                  placeholder="Describe your corporate offer, local benefit, and low-friction next step."
                  style={{ minHeight: 92, padding: "10px 12px", fontSize: 13.5 }}
                />
              </div>

              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))",
                  gap: 12,
                }}
              >
                <div>
                  <Label htmlFor="ws-followups">Follow-up steps</Label>
                  <select
                    id="ws-followups"
                    value={followUpCount}
                    onChange={(e) => setFollowUpCount(Number(e.target.value))}
                    className="field"
                    style={{ ...SELECT_BASE_STYLE, width: "100%" }}
                  >
                    <option value={0}>0 — Initial email only</option>
                    <option value={1}>1 follow-up (2 emails)</option>
                    <option value={2}>2 follow-ups (3 emails)</option>
                  </select>
                </div>
                <div>
                  <Label htmlFor="ws-gap">Gap between steps (business days)</Label>
                  <Input
                    id="ws-gap"
                    type="number"
                    min={2}
                    max={14}
                    value={followUpGapDaysInput}
                    onChange={(e) => setFollowUpGapDaysInput(e.target.value)}
                    style={{ padding: "8px 12px", minHeight: 38, fontSize: 13.5 }}
                  />
                </div>
                <div>
                  <Label htmlFor="ws-cap">Daily send cap (max 30)</Label>
                  <Input
                    id="ws-cap"
                    type="number"
                    min={1}
                    max={30}
                    value={dailySendCapInput}
                    onChange={(e) => setDailySendCapInput(e.target.value)}
                    style={{ padding: "8px 12px", minHeight: 38, fontSize: 13.5 }}
                  />
                </div>
              </div>

              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 10,
                  flexWrap: "wrap",
                  paddingTop: 10,
                  borderTop: "1px solid var(--hairline)",
                }}
              >
                <span style={{ fontSize: 12.5, color: "var(--text-tertiary)" }}>
                  Follow-ups queue automatically only after the previous step sends, and cancel immediately on reply or opt-out.
                </span>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  {selectedStatusCount > 0 && (
                    <Button
                      variant="secondary"
                      loading={draftingBulk}
                      onClick={() =>
                        handleDraftSelected(eligibleSelectedProspects.map((p) => p.id))
                      }
                    >
                      <Sparkles size={14} /> Draft for {selectedStatusCount} selected
                    </Button>
                  )}
                  <Button
                    variant="outline"
                    disabled={!pitchDirty}
                    loading={savingPitch}
                    onClick={handleSavePitchAndCadence}
                  >
                    <Save size={14} /> Save pitch &amp; cadence
                  </Button>
                </div>
              </div>
            </Card>

            {/* Approval & sending top bar */}
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 12,
                flexWrap: "wrap",
                padding: "14px 16px",
                borderRadius: "var(--radius)",
                background: "var(--surface-1)",
                border: "1px solid var(--hairline)",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <button
                  type="button"
                  style={pillButtonStyle(draftFilter === "needs_approval")}
                  onClick={() => setDraftFilter("needs_approval")}
                >
                  Awaiting approval ({needsApprovalProspects.length})
                </button>
                <button
                  type="button"
                  style={pillButtonStyle(draftFilter === "approved")}
                  onClick={() => setDraftFilter("approved")}
                >
                  Approved &amp; queued ({approvedProspects.length})
                </button>
                <button
                  type="button"
                  style={pillButtonStyle(draftFilter === "all")}
                  onClick={() => setDraftFilter("all")}
                >
                  All sequences
                </button>
              </div>

              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={needsApprovalProspects.length === 0}
                  loading={approvingAll}
                  onClick={handleApproveAllDrafted}
                  style={{ minHeight: 36 }}
                >
                  <CheckCheck size={14} /> Approve all drafted ({needsApprovalProspects.length})
                </Button>
                {campaign.status === "active" ? (
                  <Button
                    variant="outline"
                    size="sm"
                    loading={statusBusy}
                    onClick={() => handleSetCampaignStatus("paused")}
                    style={{ minHeight: 36 }}
                  >
                    <Pause size={14} /> Pause sending
                  </Button>
                ) : campaign.status !== "complete" ? (
                  <Button
                    size="sm"
                    loading={statusBusy}
                    disabled={emailProvider === "none"}
                    onClick={() => handleSetCampaignStatus("active")}
                    style={{ minHeight: 36 }}
                  >
                    <Play size={14} />{" "}
                    {campaign.status === "paused" ? "Resume sending" : "Start sending"}
                  </Button>
                ) : null}
              </div>
            </div>

            {/* Expandable prospect draft cards */}
            {draftTabProspects.length === 0 ? (
              <EmptyState
                icon={<Mail size={24} />}
                title={
                  draftFilter === "needs_approval"
                    ? "No drafts waiting for approval"
                    : "No drafted email sequences yet"
                }
                message={
                  selectedStatusCount > 0
                    ? `You have ${selectedStatusCount} selected business${selectedStatusCount === 1 ? "" : "es"} ready for drafting.`
                    : "Select email-ready local businesses on the Discover & Select tab and click Draft emails for selected."
                }
                action={
                  selectedStatusCount > 0 ? (
                    <Button
                      loading={draftingBulk}
                      onClick={() =>
                        handleDraftSelected(eligibleSelectedProspects.map((p) => p.id))
                      }
                    >
                      <Sparkles size={14} /> Draft for {selectedStatusCount} selected
                    </Button>
                  ) : (
                    <Button
                      variant="outline"
                      onClick={() => setActiveTab("discover")}
                    >
                      Go to Discover &amp; Select
                    </Button>
                  )
                }
              />
            ) : (
              <div style={{ display: "grid", gap: 12 }}>
                {draftTabProspects.map((p) => {
                  const msgs = messagesByProspect[p.id] ?? [];
                  const expanded = expandedDraftIds.has(p.id);
                  const hasDraftSteps = msgs.some((m) => m.status === "draft");
                  const pMeta = PROSPECT_STATUS_META[p.status] ?? {
                    label: p.status,
                    tone: "neutral" as const,
                  };
                  const canRegenerate =
                    !LOCKED_CHANNEL_STATUSES.has(p.status) && !p.isSuppressed;
                  const canApprove =
                    hasDraftSteps &&
                    !p.isSuppressed &&
                    !APPROVE_BLOCKED_STATUSES.has(p.status);
                  const isBusyRegen = regeneratingId === p.id;
                  const isBusyApprove = approvingId === p.id;
                  const isBusySkip = busyProspectId === p.id;

                  return (
                    <Card key={p.id} style={{ overflow: "hidden" }}>
                      {/* Card header */}
                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: 12,
                          flexWrap: "wrap",
                          padding: "14px 18px",
                          borderBottom: expanded ? "1px solid var(--hairline)" : "none",
                        }}
                      >
                        <button
                          type="button"
                          onClick={() => toggleDraftCard(p.id)}
                          aria-expanded={expanded}
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: 10,
                            flex: "1 1 260px",
                            background: "transparent",
                            border: "none",
                            color: "inherit",
                            cursor: "pointer",
                            textAlign: "left",
                            padding: 0,
                          }}
                        >
                          {expanded ? (
                            <ChevronDown size={16} style={{ color: "var(--text-tertiary)", flexShrink: 0 }} />
                          ) : (
                            <ChevronRight size={16} style={{ color: "var(--text-tertiary)", flexShrink: 0 }} />
                          )}
                          <div style={{ minWidth: 0 }}>
                            <div
                              style={{
                                display: "flex",
                                alignItems: "center",
                                gap: 8,
                                flexWrap: "wrap",
                              }}
                            >
                              <span
                                style={{
                                  fontSize: 14.5,
                                  fontWeight: 600,
                                  color: "var(--text-primary)",
                                }}
                              >
                                {p.businessName}
                              </span>
                              <Badge tone={pMeta.tone}>{pMeta.label}</Badge>
                              {p.isSuppressed && (
                                <Badge tone="danger">Suppressed</Badge>
                              )}
                            </div>
                            <div
                              style={{
                                fontSize: 12.5,
                                color: "var(--text-tertiary)",
                                marginTop: 2,
                                display: "flex",
                                gap: 10,
                                flexWrap: "wrap",
                              }}
                            >
                              <span className="dt-mono">{p.email || "No email"}</span>
                              <span>
                                {msgs.length} step{msgs.length === 1 ? "" : "s"}
                              </span>
                              {p.distanceKm != null && (
                                <span>{p.distanceKm.toFixed(1)} km away</span>
                              )}
                            </div>
                          </div>
                        </button>

                        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                          {canRegenerate && (
                            <Button
                              variant="ghost"
                              size="sm"
                              loading={isBusyRegen}
                              onClick={() => handleRegenerateProspect(p)}
                            >
                              <RefreshCw size={13} /> Regenerate
                            </Button>
                          )}
                          {SKIPPABLE_STATUSES.has(p.status) && (
                            <Button
                              variant="ghost"
                              size="sm"
                              loading={isBusySkip}
                              onClick={() => handleSingleSkipOrRestore(p)}
                            >
                              Skip
                            </Button>
                          )}
                          {canApprove && (
                            <Button
                              size="sm"
                              loading={isBusyApprove}
                              onClick={() => handleApproveProspect(p)}
                            >
                              <Check size={13} /> Approve
                            </Button>
                          )}
                        </div>
                      </div>

                      {/* Expanded steps */}
                      {expanded && (
                        <div style={{ padding: 18, display: "grid", gap: 16 }}>
                          {msgs.length === 0 ? (
                            <p style={{ fontSize: 13, color: "var(--text-tertiary)", margin: 0 }}>
                              No messages generated yet for this prospect. Click Regenerate to draft a sequence.
                            </p>
                          ) : (
                            msgs.map((msg) => {
                              const isEditable = isMessageEditable(p, msg);
                              const edit = isEditable ? draftEdits[msg.id] : undefined;
                              const currentSubject = edit?.subject ?? msg.subject;
                              const currentBody = edit?.bodyText ?? msg.bodyText;
                              const isDirty =
                                isEditable &&
                                edit != null &&
                                (edit.subject !== msg.subject ||
                                  edit.bodyText !== msg.bodyText);
                              const mMeta = MESSAGE_STATUS_META[msg.status] ?? {
                                label: msg.status,
                                tone: "neutral" as const,
                              };

                              return (
                                <div
                                  key={msg.id}
                                  style={{
                                    padding: 16,
                                    borderRadius: "var(--radius)",
                                    background: "var(--surface-2)",
                                    border: "1px solid var(--hairline)",
                                    display: "grid",
                                    gap: 10,
                                  }}
                                >
                                  <div
                                    style={{
                                      display: "flex",
                                      alignItems: "center",
                                      justifyContent: "space-between",
                                      gap: 10,
                                      flexWrap: "wrap",
                                    }}
                                  >
                                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                                      <span
                                        style={{
                                          fontSize: 13,
                                          fontWeight: 600,
                                          color: "var(--text-primary)",
                                        }}
                                      >
                                        {stepLabel(msg.step, campaign.followUpGapDays)}
                                      </span>
                                      <Badge tone={mMeta.tone}>{mMeta.label}</Badge>
                                    </div>
                                    <span style={{ fontSize: 12, color: "var(--text-tertiary)" }}>
                                      {msg.sentAt
                                        ? `Sent ${formatDateTime(msg.sentAt)}`
                                        : msg.scheduledFor
                                          ? `Eligible from ${formatDateTime(msg.scheduledFor)}`
                                          : msg.status === "approved"
                                            ? "Queues automatically after prior step sends"
                                            : null}
                                    </span>
                                  </div>

                                  {msg.error && (
                                    <div style={{ fontSize: 12.5, color: "var(--danger)" }}>
                                      {msg.error}
                                    </div>
                                  )}

                                  <div>
                                    <Label htmlFor={`msg-subj-${msg.id}`}>Subject</Label>
                                    <Input
                                      id={`msg-subj-${msg.id}`}
                                      value={currentSubject}
                                      disabled={!isEditable}
                                      onChange={(e) =>
                                        setDraftEdits((prev) => ({
                                          ...prev,
                                          [msg.id]: {
                                            subject: e.target.value,
                                            bodyText: prev[msg.id]?.bodyText ?? msg.bodyText,
                                          },
                                        }))
                                      }
                                      style={{
                                        padding: "8px 12px",
                                        minHeight: 38,
                                        fontSize: 13.5,
                                      }}
                                    />
                                  </div>

                                  <div>
                                    <Label htmlFor={`msg-body-${msg.id}`}>Message</Label>
                                    <Textarea
                                      id={`msg-body-${msg.id}`}
                                      value={currentBody}
                                      disabled={!isEditable}
                                      onChange={(e) =>
                                        setDraftEdits((prev) => ({
                                          ...prev,
                                          [msg.id]: {
                                            subject: prev[msg.id]?.subject ?? msg.subject,
                                            bodyText: e.target.value,
                                          },
                                        }))
                                      }
                                      style={{
                                        minHeight: msg.step === 1 ? 150 : 105,
                                        padding: "10px 12px",
                                        fontSize: 13.5,
                                        lineHeight: 1.55,
                                      }}
                                    />
                                  </div>

                                  {isDirty && (
                                    <div
                                      style={{
                                        display: "flex",
                                        alignItems: "center",
                                        justifyContent: "space-between",
                                        gap: 10,
                                        flexWrap: "wrap",
                                      }}
                                    >
                                      <span style={{ fontSize: 12, color: "var(--text-tertiary)" }}>
                                        {msg.status === "approved" || msg.status === "queued"
                                          ? "Saving edits moves this step back to Draft for re-approval."
                                          : "Unsaved changes"}
                                      </span>
                                      <div style={{ display: "flex", gap: 8 }}>
                                        <Button
                                          variant="ghost"
                                          size="sm"
                                          onClick={() =>
                                            setDraftEdits((prev) => {
                                              const next = { ...prev };
                                              delete next[msg.id];
                                              return next;
                                            })
                                          }
                                        >
                                          Discard
                                        </Button>
                                        <Button
                                          variant="secondary"
                                          size="sm"
                                          loading={savingMessageId === msg.id}
                                          onClick={() => handleSaveMessageDraft(msg)}
                                        >
                                          <Save size={13} /> Save changes
                                        </Button>
                                      </div>
                                    </div>
                                  )}
                                </div>
                              );
                            })
                          )}
                        </div>
                      )}
                    </Card>
                  );
                })}
              </div>
            )}
          </div>
        </TabsContent>

        {/* ══════════════════════════════════════════════════════════════════════ */}
        {/* TAB 3: SENDING & CALL LIST                                            */}
        {/* ══════════════════════════════════════════════════════════════════════ */}
        <TabsContent value="sending">
          <div style={{ display: "grid", gap: 22 }}>
            {/* Live pacing card */}
            <Card style={{ padding: 20, display: "grid", gap: 16 }}>
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 12,
                  flexWrap: "wrap",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                  <h2
                    style={{
                      fontSize: 15.5,
                      fontWeight: 600,
                      color: "var(--text-primary)",
                      margin: 0,
                    }}
                  >
                    Live sending schedule
                  </h2>
                  <Badge tone={campaignMeta.tone} dot={campaignMeta.dot}>
                    {campaignMeta.label}
                  </Badge>
                  <Badge
                    tone={pacing.withinSendWindow ? "success" : "neutral"}
                    dot={pacing.withinSendWindow}
                  >
                    {pacing.withinSendWindow
                      ? "In send window (Mon-Fri 08:30-17:30 Dublin)"
                      : "Outside send window (Mon-Fri 08:30-17:30 Dublin)"}
                  </Badge>
                </div>

                <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  {campaign.status === "active" ? (
                    <Button
                      variant="secondary"
                      size="sm"
                      loading={statusBusy}
                      onClick={() => handleSetCampaignStatus("paused")}
                    >
                      <Pause size={14} /> Pause
                    </Button>
                  ) : campaign.status !== "complete" ? (
                    <Button
                      size="sm"
                      loading={statusBusy}
                      disabled={emailProvider === "none"}
                      onClick={() => handleSetCampaignStatus("active")}
                    >
                      <Play size={14} />{" "}
                      {campaign.status === "paused" ? "Resume sending" : "Start sending"}
                    </Button>
                  ) : null}
                  {campaign.status !== "complete" && (
                    <Button
                      variant="outline"
                      size="sm"
                      loading={statusBusy}
                      onClick={() => handleSetCampaignStatus("complete")}
                    >
                      Mark complete
                    </Button>
                  )}
                </div>
              </div>

              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
                  gap: 14,
                }}
              >
                <div
                  style={{
                    padding: 14,
                    borderRadius: "var(--radius)",
                    background: "var(--surface-2)",
                    border: "1px solid var(--hairline)",
                    display: "grid",
                    gap: 8,
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      fontSize: 12.5,
                      color: "var(--text-secondary)",
                    }}
                  >
                    <span>Campaign sent today</span>
                    <strong style={{ color: "var(--text-primary)" }}>
                      {pacing.sentToday} / {campaign.dailySendCap}
                    </strong>
                  </div>
                  <div
                    style={{
                      height: 6,
                      borderRadius: 999,
                      background: "var(--surface-3)",
                      overflow: "hidden",
                    }}
                  >
                    <div
                      style={{
                        width: `${campaignCapPct}%`,
                        height: "100%",
                        background: "var(--accent)",
                        borderRadius: 999,
                      }}
                    />
                  </div>
                </div>

                <div
                  style={{
                    padding: 14,
                    borderRadius: "var(--radius)",
                    background: "var(--surface-2)",
                    border: "1px solid var(--hairline)",
                    display: "grid",
                    gap: 8,
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      fontSize: 12.5,
                      color: "var(--text-secondary)",
                    }}
                  >
                    <span>Account daily cap</span>
                    <strong style={{ color: "var(--text-primary)" }}>
                      {pacing.tenantSentToday} / {pacing.hardDailyCap}
                    </strong>
                  </div>
                  <div
                    style={{
                      height: 6,
                      borderRadius: 999,
                      background: "var(--surface-3)",
                      overflow: "hidden",
                    }}
                  >
                    <div
                      style={{
                        width: `${tenantCapPct}%`,
                        height: "100%",
                        background: "var(--success)",
                        borderRadius: 999,
                      }}
                    />
                  </div>
                </div>

                <div
                  style={{
                    padding: 14,
                    borderRadius: "var(--radius)",
                    background: "var(--surface-2)",
                    border: "1px solid var(--hairline)",
                    display: "grid",
                    gap: 4,
                    alignContent: "center",
                  }}
                >
                  <div
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 6,
                      fontSize: 12.5,
                      fontWeight: 500,
                      color: "var(--text-primary)",
                    }}
                  >
                    <Clock size={13} style={{ color: "var(--text-tertiary)" }} />
                    10 min minimum spacing
                  </div>
                  <div style={{ fontSize: 12, color: "var(--text-tertiary)" }}>
                    {campaign.followUpCount} follow-up{campaign.followUpCount === 1 ? "" : "s"} ·{" "}
                    {campaign.followUpGapDays} business-day gap · signed opt-out footer
                  </div>
                </div>
              </div>
            </Card>

            {/* Email sequence progress table */}
            <section style={{ display: "grid", gap: 12 }}>
              <div
                style={{
                  display: "flex",
                  alignItems: "baseline",
                  justifyContent: "space-between",
                  gap: 12,
                }}
              >
                <h2
                  style={{
                    fontSize: 16,
                    fontWeight: 600,
                    color: "var(--text-primary)",
                    margin: 0,
                  }}
                >
                  Email sequence progress ({sendingProgressProspects.length})
                </h2>
                <span style={{ fontSize: 12.5, color: "var(--text-tertiary)" }}>
                  Replies cancel follow-ups and create a lead on the Corporate &amp; B2B board.
                </span>
              </div>

              {sendingProgressProspects.length === 0 ? (
                <EmptyState
                  icon={<Send size={24} />}
                  title="No approved email sequences yet"
                  message="Approve drafted sequences in the Draft & Approve tab to queue them for daytime weekday sending."
                  action={
                    <Button variant="outline" onClick={() => setActiveTab("draft")}>
                      Go to Draft &amp; Approve
                    </Button>
                  }
                />
              ) : (
                <div className="dt-wrap">
                  <table className="dt">
                    <thead>
                      <tr>
                        <th>Business &amp; email</th>
                        <th>Status</th>
                        <th>Sequence progress</th>
                        <th>Last contacted</th>
                        <th className="dt-num">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {sendingProgressProspects.map((p) => {
                        const msgs = messagesByProspect[p.id] ?? [];
                        const sentSteps = msgs.filter((m) => m.status === "sent").length;
                        const totalSteps = msgs.length;
                        const nextQueued = msgs.find((m) => m.status === "queued");
                        const failedMsg = msgs.find((m) => m.status === "failed");
                        const pMeta = PROSPECT_STATUS_META[p.status] ?? {
                          label: p.status,
                          tone: "neutral" as const,
                        };
                        const canMarkReplied =
                          p.status === "approved" ||
                          p.status === "sending" ||
                          p.status === "sent";
                        const canPromote =
                          p.promotedLeadId == null &&
                          p.status !== "unsubscribed" &&
                          p.status !== "bounced";
                        const canSuppress =
                          !p.isSuppressed &&
                          p.status !== "unsubscribed" &&
                          p.status !== "bounced";

                        return (
                          <tr key={p.id}>
                            <td>
                              <div className="dt-cell">
                                <span className="dt-title">{p.businessName}</span>
                                <span className="dt-mono" style={{ fontSize: 12.5, color: "var(--text-tertiary)" }}>
                                  {p.email || "—"}
                                </span>
                              </div>
                            </td>
                            <td>
                              <Badge tone={pMeta.tone}>{pMeta.label}</Badge>
                            </td>
                            <td>
                              <div className="dt-cell">
                                <span>
                                  {sentSteps} / {totalSteps} sent
                                </span>
                                {nextQueued?.scheduledFor && (
                                  <span style={{ fontSize: 12, color: "var(--text-tertiary)" }}>
                                    Step {nextQueued.step} queued (from{" "}
                                    {formatDateTime(nextQueued.scheduledFor)})
                                  </span>
                                )}
                                {failedMsg?.error && (
                                  <span style={{ fontSize: 12, color: "var(--danger)" }}>
                                    Step {failedMsg.step} failed: {failedMsg.error}
                                  </span>
                                )}
                              </div>
                            </td>
                            <td>
                              {p.lastContactedAt
                                ? formatDateTime(p.lastContactedAt)
                                : p.repliedAt
                                  ? `Replied ${formatDate(p.repliedAt)}`
                                  : "—"}
                            </td>
                            <td className="dt-num">
                              <div
                                style={{
                                  display: "inline-flex",
                                  alignItems: "center",
                                  gap: 6,
                                  flexWrap: "wrap",
                                  justifyContent: "flex-end",
                                }}
                              >
                                {canMarkReplied && (
                                  <Button
                                    variant="secondary"
                                    size="sm"
                                    loading={replyingId === p.id}
                                    onClick={() => handleMarkReplied(p)}
                                  >
                                    <Check size={13} /> Mark replied
                                  </Button>
                                )}
                                {p.promotedLeadId != null ? (
                                  <Link href={`/leads/${p.promotedLeadId}`}>
                                    <Button variant="outline" size="sm">
                                      View CRM lead <ArrowUpRight size={13} />
                                    </Button>
                                  </Link>
                                ) : canPromote ? (
                                  <Button
                                    variant="outline"
                                    size="sm"
                                    loading={promotingId === p.id}
                                    onClick={() => handlePromoteProspect(p)}
                                  >
                                    <UserPlus size={13} /> Promote to CRM
                                  </Button>
                                ) : null}
                                {canSuppress && (
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    loading={suppressingId === p.id}
                                    onClick={() => handleSuppressProspect(p)}
                                    title="Add to Do-Not-Contact"
                                  >
                                    <ShieldBan size={13} /> Suppress
                                  </Button>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            {/* Call List panel */}
            <section style={{ display: "grid", gap: 12 }}>
              <div
                style={{
                  display: "flex",
                  alignItems: "baseline",
                  justifyContent: "space-between",
                  gap: 12,
                  flexWrap: "wrap",
                }}
              >
                <h2
                  style={{
                    fontSize: 16,
                    fontWeight: 600,
                    color: "var(--text-primary)",
                    margin: 0,
                  }}
                >
                  Call List ({callListProspects.length})
                </h2>
                <span style={{ fontSize: 12.5, color: "var(--text-tertiary)" }}>
                  Businesses without a public email or switched to phone outreach.
                </span>
              </div>

              {callListProspects.length === 0 ? (
                <EmptyState
                  icon={<Phone size={24} />}
                  title="Call list is empty"
                  message="Businesses with no discoverable public email appear here automatically for quick front-desk calling."
                />
              ) : (
                <div className="dt-wrap">
                  <table className="dt">
                    <thead>
                      <tr>
                        <th>Business &amp; links</th>
                        <th>Phone</th>
                        <th>Outcome</th>
                        <th>Call notes</th>
                        <th className="dt-num">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {callListProspects.map((p) => {
                        const edit = callEdits[p.id];
                        const currentStatus = (edit?.callStatus ??
                          (p.callStatus as OutreachCallStatus | null) ??
                          "to_call") as OutreachCallStatus;
                        const currentNotes = edit?.callNotes ?? p.callNotes;
                        const dirty =
                          edit != null &&
                          (edit.callStatus !== ((p.callStatus as OutreachCallStatus | null) ?? "to_call") ||
                            edit.callNotes !== p.callNotes);
                        const telHref = safeTelHref(p.phone);
                        const websiteHref = safeExternalUrl(p.websiteUrl);
                        const contactHref = safeExternalUrl(p.contactPageUrl);
                        const mapsHref = safeExternalUrl(p.googleMapsUrl);

                        return (
                          <tr key={p.id}>
                            <td style={{ minWidth: 210 }}>
                              <div className="dt-cell">
                                <div
                                  style={{
                                    display: "flex",
                                    alignItems: "center",
                                    gap: 6,
                                    flexWrap: "wrap",
                                  }}
                                >
                                  <span className="dt-title">{p.businessName}</span>
                                  {p.isSuppressed && (
                                    <Badge tone="danger">Suppressed</Badge>
                                  )}
                                </div>
                                <div className="dt-meta">
                                  {p.category && <span>{p.category}</span>}
                                  {p.distanceKm != null && (
                                    <span>{p.distanceKm.toFixed(1)} km</span>
                                  )}
                                </div>
                                <div
                                  style={{
                                    display: "flex",
                                    alignItems: "center",
                                    gap: 10,
                                    flexWrap: "wrap",
                                    marginTop: 2,
                                    fontSize: 12,
                                  }}
                                >
                                  {contactHref && (
                                    <a
                                      href={contactHref}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      style={{
                                        display: "inline-flex",
                                        alignItems: "center",
                                        gap: 4,
                                        color: "var(--accent)",
                                      }}
                                    >
                                      Contact page <ExternalLink size={11} />
                                    </a>
                                  )}
                                  {websiteHref && (
                                    <a
                                      href={websiteHref}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      style={{
                                        display: "inline-flex",
                                        alignItems: "center",
                                        gap: 4,
                                        color: "var(--accent)",
                                      }}
                                    >
                                      Website <ExternalLink size={11} />
                                    </a>
                                  )}
                                  {mapsHref && (
                                    <a
                                      href={mapsHref}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      style={{
                                        display: "inline-flex",
                                        alignItems: "center",
                                        gap: 4,
                                        color: "var(--text-secondary)",
                                      }}
                                    >
                                      Maps <ExternalLink size={11} />
                                    </a>
                                  )}
                                </div>
                              </div>
                            </td>

                            <td className="dt-nowrap">
                              {telHref && p.phone ? (
                                <a
                                  href={telHref}
                                  style={{
                                    display: "inline-flex",
                                    alignItems: "center",
                                    gap: 6,
                                    padding: "6px 10px",
                                    borderRadius: "var(--radius-sm)",
                                    background: "var(--surface-2)",
                                    border: "1px solid var(--hairline-strong)",
                                    fontSize: 13,
                                    fontWeight: 500,
                                    color: "var(--text-primary)",
                                  }}
                                >
                                  <Phone size={13} style={{ color: "var(--accent)" }} />
                                  {p.phone}
                                </a>
                              ) : (
                                <span className="dt-muted">
                                  <Ban size={12} style={{ verticalAlign: "middle", marginRight: 4 }} />
                                  No phone
                                </span>
                              )}
                            </td>

                            <td style={{ minWidth: 160 }}>
                              <select
                                aria-label={`Call outcome for ${p.businessName}`}
                                value={currentStatus}
                                onChange={(e) =>
                                  setCallEdits((prev) => ({
                                    ...prev,
                                    [p.id]: {
                                      callStatus: e.target.value as OutreachCallStatus,
                                      callNotes: prev[p.id]?.callNotes ?? p.callNotes,
                                    },
                                  }))
                                }
                                className="field"
                                style={{ ...COMPACT_SELECT_STYLE, width: "100%" }}
                              >
                                {CALL_OUTCOME_OPTIONS.map((opt) => (
                                  <option key={opt.value} value={opt.value}>
                                    {opt.label}
                                  </option>
                                ))}
                              </select>
                            </td>

                            <td style={{ minWidth: 230 }}>
                              <Input
                                aria-label={`Call notes for ${p.businessName}`}
                                value={currentNotes}
                                onChange={(e) =>
                                  setCallEdits((prev) => ({
                                    ...prev,
                                    [p.id]: {
                                      callStatus:
                                        prev[p.id]?.callStatus ??
                                        ((p.callStatus as OutreachCallStatus | null) ??
                                          "to_call"),
                                      callNotes: e.target.value,
                                    },
                                  }))
                                }
                                placeholder="Spoke with office manager, call back Thu..."
                                style={{
                                  padding: "7px 10px",
                                  minHeight: 36,
                                  fontSize: 13,
                                }}
                              />
                            </td>

                            <td className="dt-num">
                              <div
                                style={{
                                  display: "inline-flex",
                                  alignItems: "center",
                                  gap: 6,
                                  justifyContent: "flex-end",
                                }}
                              >
                                <Button
                                  variant={dirty ? "secondary" : "ghost"}
                                  size="sm"
                                  disabled={!dirty}
                                  loading={savingCallId === p.id}
                                  onClick={() => handleSaveCallProspect(p)}
                                >
                                  <Save size={13} /> Save
                                </Button>
                                {p.promotedLeadId != null ? (
                                  <Link href={`/leads/${p.promotedLeadId}`}>
                                    <Button variant="outline" size="sm">
                                      CRM lead <ArrowUpRight size={13} />
                                    </Button>
                                  </Link>
                                ) : (
                                  <Button
                                    variant="outline"
                                    size="sm"
                                    loading={promotingId === p.id}
                                    onClick={() => handlePromoteProspect(p)}
                                  >
                                    <UserPlus size={13} /> Promote to CRM
                                  </Button>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>
        </TabsContent>
      </Tabs>
    </div>
  );
}
