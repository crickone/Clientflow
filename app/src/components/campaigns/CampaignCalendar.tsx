"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import {
  Calendar,
  ChevronLeft,
  ChevronRight,
  Clapperboard,
  Clock,
  ExternalLink,
  FileText,
  Gift,
  Globe,
  Image as ImageIcon,
  Mail,
  MapPin,
  Megaphone,
  X,
} from "lucide-react";
import { toast } from "sonner";

import {
  scheduleCampaignAssetAction,
  unscheduleCampaignAssetAction,
} from "@/app/marketing/campaigns/actions";
import {
  CampaignAssetPreviewBody,
  type CampaignAssetPreviewItem,
} from "@/components/campaigns/CampaignAssetList";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import {
  buildMonthGrid,
  defaultScheduleInput,
  dublinDateIso,
  dublinInputValue,
  formatDublinShort,
  initialCalendarMonth,
  partitionUndatedItems,
  shiftCalendarMonth,
  type CalendarItemKind,
  type CalendarSocialChannel,
  type CampaignCalendarItem,
} from "@/lib/campaigns/calendarModel";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;

const KIND_ICON: Record<CalendarItemKind, typeof Mail> = {
  email: Mail,
  social: ImageIcon,
  blog: FileText,
  google_post: MapPin,
  ads: Megaphone,
  landing_page: Globe,
  offer: Gift,
  video_script: Clapperboard,
};

const KIND_LABEL: Record<CalendarItemKind, string> = {
  email: "Email",
  social: "Social post",
  blog: "Blog post",
  google_post: "Google Business",
  ads: "Meta ads",
  landing_page: "Landing page",
  offer: "Offer",
  video_script: "Video script",
};

const CHANNEL_LABEL: Record<CalendarSocialChannel, string> = {
  facebook: "Facebook",
  instagram: "Instagram",
  google: "Google",
};

const CHANNEL_SHORT: Record<CalendarSocialChannel, string> = {
  facebook: "FB",
  instagram: "IG",
  google: "GBP",
};

const ALL_SOCIAL_CHANNELS: CalendarSocialChannel[] = ["facebook", "instagram", "google"];

function statusTone(status: CampaignCalendarItem["status"]): "info" | "success" | "danger" | "neutral" {
  switch (status) {
    case "scheduled":
      return "info";
    case "live":
      return "success";
    case "failed":
      return "danger";
    default:
      return "neutral";
  }
}

function statusLabel(item: CampaignCalendarItem): string {
  switch (item.status) {
    case "scheduled":
      return "Scheduled";
    case "live":
      return item.kind === "email" ? "Sent" : item.kind === "social" ? "Posted" : "Live";
    case "failed":
      return "Failed";
    case "draft":
      return "Draft";
    default:
      return "Not scheduled";
  }
}

export interface CampaignCalendarProps {
  campaignId: number;
  startsOn: string | null;
  endsOn: string | null;
  items: CampaignCalendarItem[];
  assetItems: CampaignAssetPreviewItem[];
  brand: {
    businessName: string;
    instagramHandle: string | null;
    logoUrl: string | null;
  };
  hasDesignSystem: boolean;
  googleConnected: boolean;
  googleLocationTitle: string | null;
}

/**
 * Interactive month calendar for a campaign kit (/marketing/campaigns/[id]).
 * Clicking any dated chip or unscheduled item opens a centered detail modal
 * showing the full asset preview plus Irish-time schedule/reschedule controls.
 */
export function CampaignCalendar({
  campaignId,
  startsOn,
  endsOn,
  items,
  assetItems,
  brand,
  hasDesignSystem,
  googleConnected,
  googleLocationTitle,
}: CampaignCalendarProps) {
  const router = useRouter();
  const initial = useMemo(() => initialCalendarMonth({ startsOn }, items), [startsOn, items]);
  const [viewYear, setViewYear] = useState(initial.year);
  const [viewMonth, setViewMonth] = useState(initial.month);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [whenLocal, setWhenLocal] = useState("");
  const [channels, setChannels] = useState<CalendarSocialChannel[]>(["facebook", "instagram"]);
  const [saving, setSaving] = useState(false);
  const [unscheduling, setUnscheduling] = useState(false);

  const todayIso = useMemo(() => dublinDateIso(Date.now()), []);
  const grid = useMemo(
    () => buildMonthGrid(viewYear, viewMonth, { items, startsOn, endsOn, todayIso }),
    [viewYear, viewMonth, items, startsOn, endsOn, todayIso],
  );
  const undated = useMemo(() => partitionUndatedItems(items), [items]);

  const assetById = useMemo(
    () => new Map(assetItems.map((a) => [a.id, a])),
    [assetItems],
  );

  const selected = useMemo(
    () => (selectedKey ? items.find((i) => i.key === selectedKey) ?? null : null),
    [items, selectedKey],
  );
  const selectedAsset = useMemo(
    () => (selected?.assetId != null ? assetById.get(selected.assetId) ?? null : null),
    [selected, assetById],
  );

  useEffect(() => {
    if (!selected) return;
    setWhenLocal(
      selected.whenMs != null
        ? dublinInputValue(selected.whenMs)
        : defaultScheduleInput(startsOn),
    );
    setChannels(selected.channels.length > 0 ? selected.channels : ["facebook", "instagram"]);
  }, [selected, startsOn]);

  useEffect(() => {
    if (!selected) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setSelectedKey(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selected]);

  const scheduledCount = useMemo(
    () => items.filter((i) => i.dateIso !== null).length,
    [items],
  );

  function goMonth(delta: number) {
    const next = shiftCalendarMonth(viewYear, viewMonth, delta);
    setViewYear(next.year);
    setViewMonth(next.month);
  }

  function jumpToCampaignStart() {
    setViewYear(initial.year);
    setViewMonth(initial.month);
  }

  function toggleChannel(ch: CalendarSocialChannel) {
    setChannels((prev) => {
      if (prev.includes(ch)) {
        return prev.length > 1 ? prev.filter((c) => c !== ch) : prev;
      }
      return [...prev, ch];
    });
  }

  async function handleSaveSchedule() {
    if (!selected || !selected.schedulable) return;
    if (selected.kind !== "email" && selected.kind !== "social" && selected.kind !== "blog") return;
    if (!whenLocal.trim()) {
      toast.error("Pick a date and time first.");
      return;
    }
    setSaving(true);
    try {
      const res = await scheduleCampaignAssetAction({
        campaignId,
        assetId: selected.assetId,
        kind: selected.kind,
        externalId: selected.externalId,
        scheduledPostId: selected.scheduledPostId,
        siteId: selected.siteId,
        whenLocal,
        channels: selected.kind === "social" ? channels : undefined,
      });
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      toast.success(selected.status === "scheduled" ? "Schedule updated." : "Scheduled.");
      const nextDateIso = whenLocal.slice(0, 10);
      if (/^\d{4}-\d{2}-\d{2}$/.test(nextDateIso)) {
        setViewYear(Number(nextDateIso.slice(0, 4)));
        setViewMonth(Number(nextDateIso.slice(5, 7)));
      }
      router.refresh();
    } catch {
      toast.error("Could not save that schedule. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  async function handleUnschedule() {
    if (!selected || selected.status !== "scheduled") return;
    if (selected.kind !== "email" && selected.kind !== "social" && selected.kind !== "blog") return;
    setUnscheduling(true);
    try {
      const res = await unscheduleCampaignAssetAction({
        campaignId,
        assetId: selected.assetId,
        kind: selected.kind,
        externalId: selected.externalId,
        scheduledPostId: selected.scheduledPostId,
        siteId: selected.siteId,
      });
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      toast.success("Removed from schedule.");
      router.refresh();
    } catch {
      toast.error("Could not unschedule this item.");
    } finally {
      setUnscheduling(false);
    }
  }

  const busy = saving || unscheduling;

  return (
    <div className="ccal">
      <div className="ccal-bar">
        <div className="ccal-nav">
          <button
            type="button"
            className="ccal-icon-btn"
            onClick={() => goMonth(-1)}
            aria-label="Previous month"
          >
            <ChevronLeft size={16} />
          </button>
          <span className="ccal-month">{grid.label}</span>
          <button
            type="button"
            className="ccal-icon-btn"
            onClick={() => goMonth(1)}
            aria-label="Next month"
          >
            <ChevronRight size={16} />
          </button>
          {(viewYear !== initial.year || viewMonth !== initial.month) && (
            <button type="button" className="ccal-jump" onClick={jumpToCampaignStart}>
              Campaign start
            </button>
          )}
        </div>
        <div className="ccal-meta">
          <span className="ccal-legend">
            <span className="ccal-dot" data-tone="scheduled" aria-hidden />
            Scheduled
          </span>
          <span className="ccal-legend">
            <span className="ccal-dot" data-tone="live" aria-hidden />
            Sent / live
          </span>
          <span className="ccal-tz">Irish time · {scheduledCount} dated</span>
        </div>
      </div>

      <div className="ccal-grid-wrap">
        <div className="ccal-grid" role="grid" aria-label={`Campaign schedule for ${grid.label}`}>
          {WEEKDAYS.map((day) => (
            <div key={day} className="ccal-dow" role="columnheader">
              {day}
            </div>
          ))}
          {grid.weeks.flat().map((cell) => (
            <div
              key={cell.dateIso}
              className="ccal-day"
              role="gridcell"
              data-in-month={cell.inMonth ? "true" : "false"}
              data-today={cell.isToday ? "true" : "false"}
              data-window={cell.inCampaignWindow ? "true" : "false"}
            >
              <div className="ccal-day-head">
                <span className="ccal-day-num">{cell.dayNumber}</span>
                {cell.isCampaignStart && <span className="ccal-flag">Start</span>}
                {cell.isCampaignEnd && !cell.isCampaignStart && <span className="ccal-flag">Ends</span>}
              </div>
              <div className="ccal-chips">
                {cell.items.map((item) => {
                  const Icon = KIND_ICON[item.kind];
                  const active = selected?.key === item.key;
                  const chTag =
                    item.kind === "social" && item.channels.length > 0
                      ? item.channels.map((c) => CHANNEL_SHORT[c]).join("/")
                      : null;
                  return (
                    <button
                      key={item.key}
                      type="button"
                      className="ccal-chip"
                      data-status={item.status}
                      data-selected={active ? "true" : "false"}
                      onClick={() => setSelectedKey(item.key)}
                      title={`${item.timeLabel ? `${item.timeLabel} · ` : ""}${item.title}`}
                    >
                      <span className="ccal-chip-top">
                        <Icon size={11} strokeWidth={2} aria-hidden />
                        {item.timeLabel && <span className="ccal-chip-time">{item.timeLabel}</span>}
                        {chTag && <span className="ccal-chip-ch">{chTag}</span>}
                      </span>
                      <span className="ccal-chip-title">{item.title}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </div>

      {undated.schedulable.length > 0 && (
        <div className="ccal-unsched">
          <div className="ccal-unsched-head">
            <span>Not scheduled yet</span>
            <span className="ccal-unsched-hint">Click any item to preview or pick a date and time</span>
          </div>
          <div className="ccal-unsched-list">
            {undated.schedulable.map((item) => {
              const Icon = KIND_ICON[item.kind];
              const active = selected?.key === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  className="ccal-unsched-item"
                  data-selected={active ? "true" : "false"}
                  onClick={() => setSelectedKey(item.key)}
                >
                  <Icon size={14} strokeWidth={1.75} aria-hidden />
                  <span className="ccal-unsched-title">{item.title}</span>
                  <span className="ccal-unsched-kind">{KIND_LABEL[item.kind]}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {selected && (
        <div
          className="ccal-modal-backdrop"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget) setSelectedKey(null);
          }}
        >
          <div
            className="ccal-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="ccal-modal-title"
          >
            <div className="ccal-modal-head">
              <div className="ccal-detail-title-wrap">
                <div className="ccal-detail-eyebrow">
                  <span>{KIND_LABEL[selected.kind]}</span>
                  {selected.kind === "social" && selected.channels.length > 0 && (
                    <>
                      <span>·</span>
                      <span>{selected.channels.map((c) => CHANNEL_LABEL[c]).join(", ")}</span>
                    </>
                  )}
                  {selected.whenMs != null && (
                    <>
                      <span>·</span>
                      <span className="ccal-detail-when">
                        <Clock size={12} aria-hidden />
                        {formatDublinShort(selected.whenMs)} (Irish time)
                      </span>
                    </>
                  )}
                </div>
                <h3 id="ccal-modal-title" className="ccal-detail-title">
                  {selected.title}
                </h3>
              </div>
              <div className="ccal-detail-head-right">
                <Badge tone={statusTone(selected.status)}>{statusLabel(selected)}</Badge>
                <button
                  type="button"
                  className="ccal-icon-btn"
                  onClick={() => setSelectedKey(null)}
                  aria-label="Close item details"
                >
                  <X size={15} />
                </button>
              </div>
            </div>

            <div className="ccal-modal-body">
              {selected.error && <p className="ccal-error">{selected.error}</p>}

              {selected.schedulable && selected.status !== "live" && (
                <div className="ccal-sched-box">
                  <div className="ccal-sched-row">
                    <label className="ccal-field">
                      <span>
                        {selected.status === "scheduled"
                          ? "Reschedule (Irish time)"
                          : "Schedule date & time (Irish time)"}
                      </span>
                      <input
                        type="datetime-local"
                        value={whenLocal}
                        onChange={(e) => setWhenLocal(e.target.value)}
                        disabled={busy}
                      />
                    </label>

                    {selected.kind === "social" && (
                      <div className="ccal-channels">
                        <span className="ccal-channels-label">Channels</span>
                        <div className="ccal-channel-pills">
                          {ALL_SOCIAL_CHANNELS.map((ch) => {
                            const on = channels.includes(ch);
                            return (
                              <button
                                key={ch}
                                type="button"
                                className="ccal-ch-btn"
                                data-on={on ? "true" : "false"}
                                aria-pressed={on}
                                disabled={busy}
                                onClick={() => toggleChannel(ch)}
                              >
                                {CHANNEL_LABEL[ch]}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="ccal-sched-actions">
                    <Button
                      type="button"
                      size="sm"
                      variant="primary"
                      loading={saving}
                      disabled={unscheduling}
                      onClick={() => void handleSaveSchedule()}
                    >
                      <Calendar size={14} />
                      {selected.status === "scheduled" ? "Save new time" : "Schedule"}
                    </Button>
                    {selected.status === "scheduled" && (
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        loading={unscheduling}
                        disabled={saving}
                        onClick={() => void handleUnschedule()}
                      >
                        Unschedule
                      </Button>
                    )}
                  </div>
                </div>
              )}

              {selectedAsset ? (
                <div className="ccal-rich-preview">
                  <CampaignAssetPreviewBody
                    campaignId={campaignId}
                    item={selectedAsset}
                    brand={brand}
                    hasDesignSystem={hasDesignSystem}
                    googleConnected={googleConnected}
                    googleLocationTitle={googleLocationTitle}
                  />
                </div>
              ) : (
                <div className="ccal-fallback-preview">
                  {selected.preview.slideImages && selected.preview.slideImages.length > 0 && (
                    <div className="ccal-slides">
                      {selected.preview.slideImages.map((src, idx) => (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img key={src} src={src} alt={`Slide ${idx + 1}`} className="ccal-slide-img" />
                      ))}
                    </div>
                  )}
                  {selected.preview.subject && (
                    <div className="ccal-preview-subject">
                      <span>Subject:</span> <strong>{selected.preview.subject}</strong>
                    </div>
                  )}
                  {selected.preview.bodyText && (
                    <p className="ccal-preview-body">{selected.preview.bodyText}</p>
                  )}
                </div>
              )}
            </div>

            {(selected.preview.editHref || selected.preview.publicUrl) && (
              <div className="ccal-modal-foot">
                {selected.preview.editHref && (
                  <Link href={selected.preview.editHref} className="ch-link">
                    {selected.preview.editLabel || "Open asset"}
                  </Link>
                )}
                {selected.preview.publicUrl && (
                  <a
                    href={selected.preview.publicUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="ch-link ccal-ext"
                  >
                    View live <ExternalLink size={12} />
                  </a>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
