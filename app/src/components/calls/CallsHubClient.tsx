"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Calendar,
  Check,
  ChevronDown,
  Clock,
  Copy,
  Download,
  ExternalLink,
  FileText,
  Mail,
  Pencil,
  PhoneCall,
  Plus,
  Trash2,
  Users,
  Video,
  X,
} from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { useConfirm } from "@/components/ui/ConfirmDialog";
import { buildGoogleCalendarUrl } from "@/lib/calls/ics";
import {
  CALL_DURATIONS,
  callInitials,
  formatCallDuration,
  formatCountdownLabel,
  formatScheduledRange,
  isUpcomingCall,
  type CallTeammateOption,
  type VideoCallRecord,
} from "@/lib/calls/model";
import { formatDate } from "@/lib/utils";
import "./calls.css";

type CallsTab = "all" | "upcoming" | "past" | "transcripts";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Clean 2:1 isometric architectural line-art graphic for the Calls empty state
 * (isometric display screen + camera node on a dashed isometric pad).
 */
function IsometricCallsGraphic() {
  return (
    <svg
      className="ch-empty-graphic"
      viewBox="0 0 200 148"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
    >
      <path
        d="M80 54 Q86 51 92 54 L168 92 Q174 95 168 98 L120 122 Q114 125 108 122 L32 84 Q26 81 32 78 Z"
        stroke="currentColor"
        strokeOpacity="0.22"
        strokeWidth="1.2"
        strokeDasharray="3.5 3.5"
        strokeLinejoin="round"
      />
      <path
        d="M66 30 L126 60 L126 102 L66 72 Z"
        fill="var(--bg)"
        stroke="currentColor"
        strokeOpacity="0.6"
        strokeWidth="1.3"
        strokeLinejoin="round"
      />
      <line
        x1="66"
        y1="38"
        x2="126"
        y2="68"
        stroke="currentColor"
        strokeOpacity="0.26"
        strokeWidth="1.1"
      />
      <path
        d="M72 46 L94 57 L94 80 L72 69 Z"
        fill="color-mix(in srgb, var(--text-primary) 3%, var(--bg))"
        stroke="currentColor"
        strokeOpacity="0.34"
        strokeWidth="1.1"
        strokeLinejoin="round"
      />
      <path
        d="M98 59 L120 70 L120 93 L98 82 Z"
        fill="color-mix(in srgb, var(--text-primary) 4.5%, var(--bg))"
        stroke="currentColor"
        strokeOpacity="0.34"
        strokeWidth="1.1"
        strokeLinejoin="round"
      />
      <circle cx="83" cy="61" r="4.5" stroke="currentColor" strokeOpacity="0.5" strokeWidth="1.1" />
      <circle cx="109" cy="74" r="4.5" stroke="currentColor" strokeOpacity="0.5" strokeWidth="1.1" />
      <path
        d="M116 32 L144 46 L144 64 L116 50 Z"
        fill="var(--bg)"
        stroke="currentColor"
        strokeOpacity="0.5"
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
      <g stroke="currentColor" strokeOpacity="0.45" strokeWidth="1.2" strokeLinecap="round">
        <line x1="124" y1="43" x2="124" y2="49" />
        <line x1="129" y1="42" x2="129" y2="53" />
        <line x1="134" y1="46" x2="134" y2="54" />
      </g>
    </svg>
  );
}

const STATUS_META: Record<string, { label: string; tone: "neutral" | "success" | "info"; dot?: boolean }> = {
  live: { label: "Live", tone: "success", dot: true },
  scheduled: { label: "Scheduled", tone: "info" },
  lobby: { label: "Ready", tone: "info" },
  ended: { label: "Completed", tone: "neutral" },
};

function defaultScheduleSlot(): { date: string; time: string } {
  const now = new Date();
  // Next whole 30-min slot at least 15 minutes from now
  const next = new Date(now.getTime() + 30 * 60_000);
  const mins = next.getMinutes();
  next.setMinutes(mins < 30 ? 30 : 0, 0, 0);
  if (mins >= 30) next.setHours(next.getHours() + 1);
  const pad = (n: number) => String(n).padStart(2, "0");
  return {
    date: `${next.getFullYear()}-${pad(next.getMonth() + 1)}-${pad(next.getDate())}`,
    time: `${pad(next.getHours())}:${pad(next.getMinutes())}`,
  };
}

function slotFromEpoch(ms: number): { date: string; time: string } {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return {
    date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
    time: `${pad(d.getHours())}:${pad(d.getMinutes())}`,
  };
}

function addDaysLocal(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function nextMondayLocal(): string {
  const d = new Date();
  const delta = (8 - d.getDay()) % 7 || 7;
  d.setDate(d.getDate() + delta);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function formatDateChip(isoDate: string): string {
  if (!isoDate) return "Pick date";
  const [y, m, day] = isoDate.split("-").map(Number);
  if (!y || !m || !day) return isoDate;
  const d = new Date(y, m - 1, day);
  return new Intl.DateTimeFormat("en-IE", {
    weekday: "short",
    day: "numeric",
    month: "short",
  }).format(d);
}

const QUICK_TIMES = [
  "09:00",
  "09:30",
  "10:00",
  "10:30",
  "11:00",
  "11:30",
  "12:00",
  "13:00",
  "14:00",
  "14:30",
  "15:00",
  "15:30",
  "16:00",
  "16:30",
  "17:00",
  "18:00",
];

type SchedPopover = null | "date" | "time" | "duration";

export function CallsHubClient({
  initialCalls,
  teammates,
  transcribeReady,
  initialFilter,
  initialOpenCode,
  initialOpenSchedule = false,
}: {
  initialCalls: VideoCallRecord[];
  teammates: CallTeammateOption[];
  transcribeReady: boolean;
  initialFilter: CallsTab;
  initialOpenCode: string | null;
  initialOpenSchedule?: boolean;
}) {
  const router = useRouter();
  const confirm = useConfirm();

  const [calls, setCalls] = React.useState<VideoCallRecord[]>(initialCalls);
  const [tab, setTab] = React.useState<CallsTab>(initialFilter);
  const [openCode, setOpenCode] = React.useState<string | null>(initialOpenCode);
  const [copiedCode, setCopiedCode] = React.useState<string | null>(null);
  const [deletingCode, setDeletingCode] = React.useState<string | null>(null);
  const [addedTasks, setAddedTasks] = React.useState<Record<string, boolean>>({});
  const [nowMs, setNowMs] = React.useState<number>(() => Date.now());

  // Schedule / Edit Call Composer Modal state
  const [schedOpen, setSchedOpen] = React.useState(initialOpenSchedule);
  const [editingCall, setEditingCall] = React.useState<VideoCallRecord | null>(null);
  const [schedTitle, setSchedTitle] = React.useState("");
  const [schedDesc, setSchedDesc] = React.useState("");
  const [schedDate, setSchedDate] = React.useState(() => defaultScheduleSlot().date);
  const [schedTime, setSchedTime] = React.useState(() => defaultScheduleSlot().time);
  const [schedDuration, setSchedDuration] = React.useState<number>(30);
  const [schedRecord, setSchedRecord] = React.useState<boolean>(transcribeReady);
  const [schedEmails, setSchedEmails] = React.useState<string[]>([]);
  const [schedEmailDraft, setSchedEmailDraft] = React.useState("");
  const [schedSendInvite, setSchedSendInvite] = React.useState<boolean>(true);
  const [schedSaving, setSchedSaving] = React.useState(false);
  const [schedPop, setSchedPop] = React.useState<SchedPopover>(null);
  const schedTitleRef = React.useRef<HTMLInputElement | null>(null);

  React.useEffect(() => {
    setCalls(initialCalls);
  }, [initialCalls]);

  React.useEffect(() => {
    setTab(initialFilter);
  }, [initialFilter]);

  // Keep relative countdown pills fresh every minute
  React.useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 60_000);
    return () => window.clearInterval(id);
  }, []);

  // Dismiss schedule popovers on outside click
  React.useEffect(() => {
    if (!schedPop) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target?.closest("[data-cs-pop]")) setSchedPop(null);
    };
    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
  }, [schedPop]);

  const upcomingCalls = React.useMemo(
    () =>
      calls
        .filter((c) => isUpcomingCall(c, nowMs))
        .sort((a, b) => (a.scheduledFor ?? 0) - (b.scheduledFor ?? 0)),
    [calls, nowMs],
  );

  const upcomingCodes = React.useMemo(
    () => new Set(upcomingCalls.map((c) => c.code)),
    [upcomingCalls],
  );

  const pastCalls = React.useMemo(
    () => calls.filter((c) => !upcomingCodes.has(c.code)),
    [calls, upcomingCodes],
  );

  const transcriptCalls = React.useMemo(
    () => calls.filter((c) => Boolean(c.transcript || c.summary)),
    [calls],
  );

  const tableCalls = React.useMemo(() => {
    if (tab === "transcripts") return transcriptCalls;
    if (tab === "past") return pastCalls;
    if (tab === "upcoming") return [];
    return pastCalls;
  }, [tab, pastCalls, transcriptCalls]);

  const activeCall = React.useMemo(
    () => (openCode ? calls.find((c) => c.code === openCode) ?? null : null),
    [calls, openCode],
  );

  function openNewSchedule() {
    const slot = defaultScheduleSlot();
    setEditingCall(null);
    setSchedTitle("");
    setSchedDesc("");
    setSchedDate(slot.date);
    setSchedTime(slot.time);
    setSchedDuration(30);
    setSchedRecord(transcribeReady);
    setSchedEmails([]);
    setSchedEmailDraft("");
    setSchedSendInvite(true);
    setSchedPop(null);
    setSchedOpen(true);
    window.setTimeout(() => schedTitleRef.current?.focus(), 20);
  }

  function openEditSchedule(call: VideoCallRecord) {
    const slot = call.scheduledFor ? slotFromEpoch(call.scheduledFor) : defaultScheduleSlot();
    setEditingCall(call);
    setSchedTitle(call.title);
    setSchedDesc(call.description || "");
    setSchedDate(slot.date);
    setSchedTime(slot.time);
    setSchedDuration(call.durationMin ?? 30);
    setSchedRecord(call.recordEnabled);
    setSchedEmails([...call.invitedEmails]);
    setSchedEmailDraft("");
    setSchedSendInvite(true);
    setSchedPop(null);
    setSchedOpen(true);
    window.setTimeout(() => schedTitleRef.current?.focus(), 20);
  }

  function addDraftEmails(raw: string) {
    const pieces = raw
      .split(/[\s,;]+/)
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    const valid = pieces.filter((p) => EMAIL_RE.test(p));
    if (valid.length > 0) {
      setSchedEmails((prev) => Array.from(new Set([...prev, ...valid])).slice(0, 20));
      setSchedEmailDraft("");
    }
  }

  function toggleTeammateEmail(email: string) {
    const clean = email.trim().toLowerCase();
    setSchedEmails((prev) =>
      prev.includes(clean) ? prev.filter((e) => e !== clean) : [...prev, clean],
    );
  }

  async function submitSchedule(e?: React.FormEvent) {
    e?.preventDefault();
    if (schedSaving) return;

    const cleanTitle = schedTitle.trim() || "Scheduled Call";
    const [y, m, d] = schedDate.split("-").map(Number);
    const [hh, mm] = schedTime.split(":").map(Number);
    if (!y || !m || !d || Number.isNaN(hh) || Number.isNaN(mm)) {
      toast.error("Pick a valid date and start time.");
      return;
    }
    const scheduledFor = new Date(y, m - 1, d, hh, mm, 0, 0).getTime();
    if (!Number.isFinite(scheduledFor)) {
      toast.error("Pick a valid date and start time.");
      return;
    }

    const extra = schedEmailDraft
      .split(/[\s,;]+/)
      .map((s) => s.trim().toLowerCase())
      .filter((s) => EMAIL_RE.test(s));
    const allEmails = Array.from(new Set([...schedEmails, ...extra])).slice(0, 20);

    setSchedSaving(true);
    try {
      if (editingCall) {
        const res = await fetch(`/api/calls/${encodeURIComponent(editingCall.code)}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            title: cleanTitle,
            description: schedDesc.trim(),
            scheduledFor,
            durationMin: schedDuration,
            recordEnabled: schedRecord,
            invitedEmails: allEmails,
            resendInvites: schedSendInvite && allEmails.length > 0,
          }),
        });
        const data = (await res.json()) as {
          ok?: boolean;
          call?: VideoCallRecord;
          invitesSent?: number;
          error?: string;
        };
        if (!res.ok || !data.ok || !data.call) {
          toast.error(data.error || "Could not update scheduled call.");
          return;
        }
        setCalls((cur) => cur.map((c) => (c.code === data.call!.code ? data.call! : c)));
        setSchedOpen(false);
        toast.success(
          data.invitesSent
            ? `Call updated and ${data.invitesSent} calendar ${data.invitesSent === 1 ? "invite" : "invites"} sent.`
            : "Scheduled call updated.",
        );
      } else {
        const res = await fetch("/api/calls", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            title: cleanTitle,
            description: schedDesc.trim(),
            scheduledFor,
            durationMin: schedDuration,
            recordEnabled: schedRecord,
            guestAllowed: true,
            invitedEmails: allEmails,
            sendInvites: schedSendInvite && allEmails.length > 0,
          }),
        });
        const data = (await res.json()) as {
          ok?: boolean;
          call?: VideoCallRecord;
          invitesSent?: number;
          inviteError?: string | null;
          error?: string;
        };
        if (!res.ok || !data.ok || !data.call) {
          toast.error(data.error || "Could not schedule call.");
          return;
        }
        setCalls((cur) => [data.call!, ...cur]);
        setSchedOpen(false);
        if (tab === "past" || tab === "transcripts") setTab("upcoming");
        if (data.inviteError) {
          toast.warning(`Call scheduled, but invite email failed: ${data.inviteError}`);
        } else if (data.invitesSent) {
          toast.success(
            `Scheduled and sent ${data.invitesSent} calendar ${data.invitesSent === 1 ? "invite" : "invites"} (.ics).`,
          );
        } else {
          toast.success("Call scheduled and added to your Diary.");
        }
      }
      router.refresh();
    } catch {
      toast.error("Could not save scheduled call.");
    } finally {
      setSchedSaving(false);
    }
  }

  async function addActionAsTask(callTitle: string, item: string, key: string) {
    if (addedTasks[key]) return;
    setAddedTasks((m) => ({ ...m, [key]: true }));
    try {
      const res = await fetch("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: item,
          description: `From call: ${callTitle}`,
          priority: "medium",
          tags: ["call"],
        }),
      });
      if (!res.ok) {
        setAddedTasks((m) => ({ ...m, [key]: false }));
        toast.error("Could not create task.");
        return;
      }
      toast.success("Added to Tasks.");
    } catch {
      setAddedTasks((m) => ({ ...m, [key]: false }));
      toast.error("Could not create task.");
    }
  }

  async function copyLink(code: string) {
    const url = `${window.location.origin}/meet/${code}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedCode(code);
      toast.success("Call link copied.");
      window.setTimeout(() => setCopiedCode((c) => (c === code ? null : c)), 1800);
    } catch {
      toast.info(url);
    }
  }

  async function handleDelete(call: VideoCallRecord) {
    const ok = await confirm({
      title: `Delete "${call.title}"?`,
      body: call.scheduledFor
        ? "This removes the scheduled call, its room link, and its Diary calendar entry."
        : "This removes the call record, audio recording, and transcript permanently.",
      confirmLabel: "Delete call",
      destructive: true,
    });
    if (!ok) return;
    setDeletingCode(call.code);
    try {
      const res = await fetch(`/api/calls/${encodeURIComponent(call.code)}`, { method: "DELETE" });
      if (!res.ok) {
        toast.error("Could not delete call.");
        return;
      }
      setCalls((cur) => cur.filter((c) => c.code !== call.code));
      if (openCode === call.code) setOpenCode(null);
      toast.success("Call deleted.");
      router.refresh();
    } catch {
      toast.error("Could not delete call.");
    } finally {
      setDeletingCode(null);
    }
  }

  const headingTitle =
    tab === "upcoming"
      ? "Upcoming calls"
      : tab === "transcripts"
        ? "Recordings & transcripts"
        : tab === "past"
          ? "Past calls"
          : "Calls";

  const showUpcomingSection = (tab === "all" || tab === "upcoming") && upcomingCalls.length > 0;
  const isCompletelyEmpty =
    (tab === "all" && calls.length === 0) ||
    (tab === "upcoming" && upcomingCalls.length === 0) ||
    (tab === "past" && pastCalls.length === 0) ||
    (tab === "transcripts" && transcriptCalls.length === 0);

  return (
    <div className="ch-shell">
      <header className="ch-topbar">
        <div className="ch-topbar-left">
          <h1 className="ch-topbar-title">{headingTitle}</h1>
        </div>
        <div className="ch-topbar-right">
          <button type="button" className="ch-tool-btn" onClick={openNewSchedule}>
            <Calendar size={14} />
            <span>Schedule call</span>
          </button>
          <Link href="/calls/new" className="ch-tool-btn ch-tool-btn--primary">
            <Video size={14} />
            <span>Quick call</span>
          </Link>
        </div>
      </header>

      {/* Clean Macro segmented tabs strip */}
      <div className="ch-subbar">
        <div className="ch-tabs" role="tablist" aria-label="Call views">
          {(
            [
              ["all", "All", calls.length],
              ["upcoming", "Upcoming", upcomingCalls.length],
              ["past", "Past", pastCalls.length],
              ["transcripts", "Transcripts", transcriptCalls.length],
            ] as const
          ).map(([id, label, count]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              className={`ch-tab${tab === id ? " is-active" : ""}`}
              onClick={() => setTab(id)}
            >
              {id === "upcoming" && upcomingCalls.length > 0 && (
                <span className="ch-tab-dot" aria-hidden />
              )}
              <span>{label}</span>
              <span className="ch-tab-n">{count}</span>
            </button>
          ))}
        </div>
      </div>

      {isCompletelyEmpty ? (
        <div className="ch-empty">
          <div className="ch-empty-inner">
            <IsometricCallsGraphic />
            <h2 style={{ margin: 0, fontSize: 16.5, fontWeight: 600 }}>
              {tab === "upcoming"
                ? "No upcoming calls scheduled"
                : tab === "transcripts"
                  ? "No transcripts yet"
                  : tab === "past"
                    ? "No past calls yet"
                    : "Start or schedule a call"}
            </h2>
            <p style={{ margin: "7px 0 0", fontSize: 14.5, color: "var(--text-tertiary)", lineHeight: 1.5 }}>
              {tab === "upcoming"
                ? "Schedule a video call with automatic calendar invites (.ics), Diary sync, and 15-minute reminders."
                : tab === "transcripts"
                  ? "Recorded calls are automatically transcribed and summarised here."
                  : "Instant video calls and scheduled meetings with guest links, calendar invites, and AI call notes."}
            </p>
            <div className="ch-empty-actions">
              <button
                type="button"
                className="ch-pill-btn ch-pill-btn--primary"
                onClick={openNewSchedule}
              >
                <Calendar size={14} />
                <span>Schedule a call</span>
              </button>
              {tab !== "upcoming" && (
                <Link href="/calls/new" className="ch-pill-btn">
                  <PhoneCall size={14} />
                  <span>Quick call</span>
                </Link>
              )}
            </div>
          </div>
        </div>
      ) : (
        <div className="ch-body">
          {/* Selected call detail card */}
          {activeCall && (
            <section className="ch-detail-card" aria-label="Call details">
              <div className="ch-detail-head">
                <div>
                  <h2 className="ch-detail-title">{activeCall.title}</h2>
                  <div className="ch-detail-meta">
                    {activeCall.scheduledFor ? (
                      (() => {
                        const slot = formatScheduledRange(activeCall.scheduledFor, activeCall.durationMin);
                        return `${slot.dateLabel} · ${slot.timeRange} (${activeCall.durationMin ?? 30} min)`;
                      })()
                    ) : (
                      <>
                        {formatDate(activeCall.createdAt)} ·{" "}
                        {activeCall.durationSec ? formatCallDuration(activeCall.durationSec) : "Not started"}
                      </>
                    )}
                    {activeCall.participants.length > 0 ? ` · ${activeCall.participants.join(", ")}` : ""}
                  </div>
                </div>
                <div style={{ display: "inline-flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                  <Button variant="outline" size="sm" onClick={() => copyLink(activeCall.code)}>
                    {copiedCode === activeCall.code ? <Check size={13} /> : <Copy size={13} />}
                    {copiedCode === activeCall.code ? "Copied" : "Copy link"}
                  </Button>
                  {activeCall.scheduledFor && (
                    <>
                      <a
                        href={`/api/calls/public/${encodeURIComponent(activeCall.code)}/ics`}
                        className="btn btn--outline btn--sm"
                      >
                        <Download size={13} /> .ics
                      </a>
                      <a
                        href={buildGoogleCalendarUrl({
                          code: activeCall.code,
                          title: activeCall.title,
                          description: activeCall.description,
                          businessName: activeCall.businessName,
                          hostName: activeCall.hostName,
                          joinUrl: `${typeof window !== "undefined" ? window.location.origin : "https://app.adonisagent.ie"}/meet/${activeCall.code}`,
                          scheduledFor: activeCall.scheduledFor,
                          durationMin: activeCall.durationMin,
                        })}
                        target="_blank"
                        rel="noreferrer"
                        className="btn btn--outline btn--sm"
                      >
                        <ExternalLink size={13} /> Google Cal
                      </a>
                    </>
                  )}
                  <Link href={`/calls/${activeCall.code}`} className="btn btn--outline btn--sm">
                    <Video size={13} /> Open room
                  </Link>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label="Close call details"
                    onClick={() => setOpenCode(null)}
                  >
                    <X size={15} />
                  </Button>
                </div>
              </div>

              {activeCall.description && (
                <div>
                  <p className="ch-detail-section-label">Agenda</p>
                  <p style={{ margin: 0, fontSize: 14.5, lineHeight: 1.55, color: "var(--text-secondary)", whiteSpace: "pre-wrap" }}>
                    {activeCall.description}
                  </p>
                </div>
              )}

              {activeCall.invitedEmails.length > 0 && (
                <div>
                  <p className="ch-detail-section-label">Invited</p>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                    {activeCall.invitedEmails.map((em) => (
                      <span key={em} className="ch-invitee-chip">
                        <Mail size={11.5} />
                        {em}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {activeCall.hasAudio && (
                <div>
                  <p className="ch-detail-section-label">Recording</p>
                  <audio
                    controls
                    src={`/api/calls/${encodeURIComponent(activeCall.code)}/audio`}
                    style={{ width: "100%", height: 38 }}
                  />
                </div>
              )}

              {activeCall.summary && (
                <div>
                  <p className="ch-detail-section-label">Summary</p>
                  <p style={{ margin: 0, fontSize: 15, lineHeight: 1.55, color: "var(--text-primary)" }}>
                    {activeCall.summary}
                  </p>
                </div>
              )}

              {activeCall.actionItems.length > 0 && (
                <div>
                  <p className="ch-detail-section-label">Action items</p>
                  <ul style={{ margin: 0, paddingLeft: 18, display: "grid", gap: 6, fontSize: 14.5, color: "var(--text-secondary)" }}>
                    {activeCall.actionItems.map((item, i) => {
                      const key = `${activeCall.code}:${i}`;
                      const done = Boolean(addedTasks[key]);
                      return (
                        <li key={i} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
                          <span>{item}</span>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            disabled={done}
                            onClick={() => addActionAsTask(activeCall.title, item, key)}
                          >
                            {done ? <Check size={12} /> : <Plus size={12} />}
                            {done ? "Added" : "Task"}
                          </Button>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}

              {activeCall.transcript ? (
                <div>
                  <p className="ch-detail-section-label">Transcript</p>
                  <div className="ch-transcript-box">{activeCall.transcript}</div>
                </div>
              ) : !activeCall.scheduledFor ? (
                <p style={{ margin: 0, fontSize: 14, color: "var(--text-tertiary)" }}>
                  No transcript was saved for this call.
                </p>
              ) : null}
            </section>
          )}

          {/* Upcoming Scheduled Calls (sleek Macro cards) */}
          {showUpcomingSection && (
            <section className="ch-section" aria-label="Upcoming calls">
              {tab === "all" && (
                <div className="ch-section-head">
                  <span>Upcoming</span>
                  <span className="ch-section-count">{upcomingCalls.length}</span>
                </div>
              )}
              <div className="ch-upcoming-list">
                {upcomingCalls.map((c) => {
                  const slot = formatScheduledRange(c.scheduledFor!, c.durationMin);
                  const countdown = c.status === "live" ? "Live now" : formatCountdownLabel(c.scheduledFor!, nowMs);
                  const isLive = c.status === "live" || countdown === "Starting now";
                  return (
                    <div key={c.code} className="ch-up-card">
                      <div className="ch-up-date" aria-hidden>
                        <span className="ch-up-month">{slot.monthShort}</span>
                        <span className="ch-up-day">{slot.dayNum}</span>
                      </div>

                      <div className="ch-up-main">
                        <div className="ch-up-title-row">
                          <button
                            type="button"
                            className="ch-up-title"
                            onClick={() => setOpenCode(c.code)}
                          >
                            {c.title}
                          </button>
                          <span className={`ch-up-countdown${isLive ? " is-live" : ""}`}>
                            {isLive && <span className="ch-up-live-dot" aria-hidden />}
                            {countdown}
                          </span>
                        </div>

                        <div className="ch-up-meta">
                          <span>
                            {slot.dateLabel} · {slot.timeRange} ({c.durationMin ?? 30} min)
                          </span>
                          {c.invitedEmails.length > 0 && (
                            <>
                              <span aria-hidden>·</span>
                              <span className="ch-up-invitees">
                                <Users size={12} />
                                {c.invitedEmails.length === 1
                                  ? c.invitedEmails[0]
                                  : `${c.invitedEmails.length} invited`}
                              </span>
                            </>
                          )}
                        </div>

                        {c.description && <p className="ch-up-desc">{c.description}</p>}
                      </div>

                      <div className="ch-up-actions">
                        <Button variant="ghost" size="sm" onClick={() => copyLink(c.code)}>
                          {copiedCode === c.code ? <Check size={13} /> : <Copy size={13} />}
                          {copiedCode === c.code ? "Copied" : "Copy link"}
                        </Button>
                        <a
                          href={`/api/calls/public/${encodeURIComponent(c.code)}/ics`}
                          className="btn btn--ghost btn--icon"
                          title="Download calendar invite (.ics)"
                          aria-label={`Download calendar invite for ${c.title}`}
                        >
                          <Download size={14} />
                        </a>
                        <Button
                          variant="ghost"
                          size="icon"
                          title="Edit or reschedule"
                          aria-label={`Edit ${c.title}`}
                          onClick={() => openEditSchedule(c)}
                        >
                          <Pencil size={14} />
                        </Button>
                        <Link href={`/calls/${c.code}`} className="ch-start-btn">
                          <Video size={13} />
                          <span>{c.status === "live" ? "Join" : "Start call"}</span>
                        </Link>
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label={`Delete ${c.title}`}
                          loading={deletingCode === c.code}
                          onClick={() => handleDelete(c)}
                        >
                          <Trash2 size={14} />
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* Call history / transcripts table */}
          {tableCalls.length > 0 && (
            <section className="ch-section" aria-label="Call history">
              {tab === "all" && upcomingCalls.length > 0 && (
                <div className="ch-section-head">
                  <span>History</span>
                  <span className="ch-section-count">{tableCalls.length}</span>
                </div>
              )}
              <div className="dt-wrap">
                <table className="dt">
                  <thead>
                    <tr>
                      <th>Call</th>
                      <th>Date</th>
                      <th className="dt-num">Duration</th>
                      <th>Participants</th>
                      <th>Notes</th>
                      <th>Status</th>
                      <th className="dt-num">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {tableCalls.map((c) => {
                      const meta = STATUS_META[c.status] ?? STATUS_META.ended;
                      return (
                        <tr key={c.code}>
                          <td>
                            <button
                              type="button"
                              onClick={() => setOpenCode(c.code)}
                              style={{
                                border: 0,
                                background: "transparent",
                                padding: 0,
                                color: "var(--text-primary)",
                                font: "500 14.5px/1.3 var(--font-body), sans-serif",
                                cursor: "pointer",
                                textAlign: "left",
                              }}
                            >
                              {c.title}
                            </button>
                          </td>
                          <td className="dt-muted" data-sort-value={String(c.scheduledFor ?? c.createdAt)}>
                            {formatDate(c.scheduledFor ?? c.createdAt)}
                          </td>
                          <td className="dt-num dt-muted" data-sort-value={String(c.durationSec ?? 0)}>
                            {c.durationSec ? formatCallDuration(c.durationSec) : "-"}
                          </td>
                          <td>
                            {c.participants.slice(0, 3).join(", ")}
                            {c.participants.length > 3 ? ` +${c.participants.length - 3}` : ""}
                          </td>
                          <td>
                            {c.summary || c.transcript ? (
                              <button
                                type="button"
                                onClick={() => setOpenCode(c.code)}
                                style={{
                                  display: "inline-flex",
                                  alignItems: "center",
                                  gap: 5,
                                  border: 0,
                                  background: "transparent",
                                  padding: 0,
                                  color: "var(--accent-ink, #88b4ff)",
                                  font: "500 13.5px/1 var(--font-body), sans-serif",
                                  cursor: "pointer",
                                }}
                              >
                                <FileText size={13} />
                                View notes
                              </button>
                            ) : (
                              <span className="dt-muted">-</span>
                            )}
                          </td>
                          <td>
                            <Badge tone={meta.tone} dot={meta.dot}>
                              {meta.label}
                            </Badge>
                          </td>
                          <td className="dt-num">
                            <div style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                              <Button variant="ghost" size="sm" onClick={() => copyLink(c.code)}>
                                {copiedCode === c.code ? <Check size={13} /> : <Copy size={13} />}
                                Link
                              </Button>
                              <Link href={`/calls/${c.code}`} className="btn btn--outline btn--sm">
                                Open
                              </Link>
                              <Button
                                variant="ghost"
                                size="icon"
                                aria-label={`Delete ${c.title}`}
                                loading={deletingCode === c.code}
                                onClick={() => handleDelete(c)}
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
            </section>
          )}
        </div>
      )}

      {/* Macro-style Schedule / Edit Call Composer Modal */}
      {schedOpen && (
        <div
          className="cs-sched-backdrop"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) {
              setSchedPop(null);
              setSchedOpen(false);
            }
          }}
        >
          <form
            className="cs-sched-modal"
            onSubmit={submitSchedule}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                e.preventDefault();
                void submitSchedule();
              }
              if (e.key === "Escape" && !schedPop) {
                setSchedOpen(false);
              }
            }}
          >
            <div className="cs-sched-top">
              <span className="cs-sched-kicker">
                <Calendar size={12.5} />
                <span>{editingCall ? "Edit scheduled call" : "Schedule call"}</span>
              </span>
              <button
                type="button"
                className="cs-sched-x"
                onClick={() => {
                  setSchedPop(null);
                  setSchedOpen(false);
                }}
                aria-label="Close"
              >
                <X size={15} />
              </button>
            </div>

            <div className="cs-sched-body">
              <input
                ref={schedTitleRef}
                className="cs-sched-title"
                value={schedTitle}
                onChange={(e) => setSchedTitle(e.target.value)}
                placeholder="Call title, e.g. Weekly check-in"
                autoFocus
              />
              <textarea
                className="cs-sched-desc"
                value={schedDesc}
                onChange={(e) => setSchedDesc(e.target.value)}
                placeholder="Add agenda or notes (included in the calendar invite)..."
              />
            </div>

            {/* Macro inline property chip strip */}
            <div className="cs-sched-props">
              {/* Date chip */}
              <div className="cs-pop-wrap" data-cs-pop>
                <button
                  type="button"
                  className={`cs-sched-chip is-set${schedPop === "date" ? " is-open" : ""}`}
                  onClick={() => setSchedPop((p) => (p === "date" ? null : "date"))}
                >
                  <Calendar size={12.5} />
                  <span>{formatDateChip(schedDate)}</span>
                  <ChevronDown size={11} className="cs-chip-chev" />
                </button>
                {schedPop === "date" && (
                  <div className="cs-sched-pop cs-sched-pop--wide">
                    <button
                      type="button"
                      className="cs-pop-item"
                      onClick={() => {
                        setSchedDate(addDaysLocal(0));
                        setSchedPop(null);
                      }}
                    >
                      <span>Today</span>
                      <span className="cs-pop-muted">{formatDateChip(addDaysLocal(0))}</span>
                    </button>
                    <button
                      type="button"
                      className="cs-pop-item"
                      onClick={() => {
                        setSchedDate(addDaysLocal(1));
                        setSchedPop(null);
                      }}
                    >
                      <span>Tomorrow</span>
                      <span className="cs-pop-muted">{formatDateChip(addDaysLocal(1))}</span>
                    </button>
                    <button
                      type="button"
                      className="cs-pop-item"
                      onClick={() => {
                        setSchedDate(nextMondayLocal());
                        setSchedPop(null);
                      }}
                    >
                      <span>Next Monday</span>
                      <span className="cs-pop-muted">{formatDateChip(nextMondayLocal())}</span>
                    </button>
                    <div className="cs-pop-sep" />
                    <div className="cs-pop-input-wrap">
                      <input
                        type="date"
                        className="cs-pop-input"
                        value={schedDate}
                        onChange={(e) => {
                          if (e.target.value) setSchedDate(e.target.value);
                          setSchedPop(null);
                        }}
                      />
                    </div>
                  </div>
                )}
              </div>

              {/* Start time chip */}
              <div className="cs-pop-wrap" data-cs-pop>
                <button
                  type="button"
                  className={`cs-sched-chip is-set${schedPop === "time" ? " is-open" : ""}`}
                  onClick={() => setSchedPop((p) => (p === "time" ? null : "time"))}
                >
                  <Clock size={12.5} />
                  <span>{schedTime}</span>
                  <ChevronDown size={11} className="cs-chip-chev" />
                </button>
                {schedPop === "time" && (
                  <div className="cs-sched-pop cs-sched-pop--time">
                    <div className="cs-pop-input-wrap">
                      <input
                        type="time"
                        className="cs-pop-input"
                        value={schedTime}
                        onChange={(e) => {
                          if (e.target.value) setSchedTime(e.target.value);
                        }}
                      />
                    </div>
                    <div className="cs-pop-sep" />
                    <div className="cs-time-grid">
                      {QUICK_TIMES.map((t) => (
                        <button
                          key={t}
                          type="button"
                          className={`cs-time-btn${schedTime === t ? " is-selected" : ""}`}
                          onClick={() => {
                            setSchedTime(t);
                            setSchedPop(null);
                          }}
                        >
                          {t}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Duration chip */}
              <div className="cs-pop-wrap" data-cs-pop>
                <button
                  type="button"
                  className={`cs-sched-chip is-set${schedPop === "duration" ? " is-open" : ""}`}
                  onClick={() => setSchedPop((p) => (p === "duration" ? null : "duration"))}
                >
                  <span>{schedDuration} min</span>
                  <ChevronDown size={11} className="cs-chip-chev" />
                </button>
                {schedPop === "duration" && (
                  <div className="cs-sched-pop">
                    {CALL_DURATIONS.map((mins) => (
                      <button
                        key={mins}
                        type="button"
                        className={`cs-pop-item${schedDuration === mins ? " is-selected" : ""}`}
                        onClick={() => {
                          setSchedDuration(mins);
                          setSchedPop(null);
                        }}
                      >
                        <span>{mins} minutes</span>
                        {schedDuration === mins && <Check size={12.5} />}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Recording toggle chip */}
              <button
                type="button"
                className={`cs-sched-chip${schedRecord ? " is-set" : ""}`}
                onClick={() => setSchedRecord((r) => !r)}
              >
                <span className={`cs-rec-dot${schedRecord ? "" : " cs-rec-dot--off"}`} />
                <span>{schedRecord ? "Record & transcribe" : "No recording"}</span>
              </button>
            </div>

            {/* Invitees block */}
            <div className="cs-sched-invitees">
              {teammates.length > 0 && (
                <div className="cs-tm-row">
                  {teammates.map((t) => {
                    const active = schedEmails.includes(t.email.toLowerCase());
                    return (
                      <button
                        key={t.id}
                        type="button"
                        className={`cs-tm-pill${active ? " is-active" : ""}`}
                        onClick={() => toggleTeammateEmail(t.email)}
                      >
                        <span className="cs-tm-av">{callInitials(t.name)}</span>
                        <span>{t.name}</span>
                        {active && <Check size={11.5} />}
                      </button>
                    );
                  })}
                </div>
              )}

              <div className="cs-email-box">
                <Mail size={13.5} style={{ color: "var(--text-tertiary)", flexShrink: 0 }} />
                {schedEmails.map((em) => (
                  <span key={em} className="cs-email-chip">
                    <span>{em}</span>
                    <button
                      type="button"
                      onClick={() => setSchedEmails((prev) => prev.filter((x) => x !== em))}
                      aria-label={`Remove ${em}`}
                    >
                      <X size={11} />
                    </button>
                  </span>
                ))}
                <input
                  className="cs-email-input"
                  value={schedEmailDraft}
                  onChange={(e) => setSchedEmailDraft(e.target.value)}
                  placeholder={
                    schedEmails.length === 0
                      ? "Invite guests or teammates by email (press Enter)..."
                      : "Add another email..."
                  }
                  onKeyDown={(e) => {
                    if ((e.key === "Enter" || e.key === "," || e.key === "Tab") && schedEmailDraft.trim()) {
                      e.preventDefault();
                      addDraftEmails(schedEmailDraft);
                    }
                    if (e.key === "Backspace" && !schedEmailDraft && schedEmails.length > 0) {
                      setSchedEmails((prev) => prev.slice(0, -1));
                    }
                  }}
                  onBlur={() => {
                    if (schedEmailDraft.trim()) addDraftEmails(schedEmailDraft);
                  }}
                />
              </div>
            </div>

            {/* Footer */}
            <div className="cs-sched-foot">
              <label className="cs-switch-label">
                <button
                  type="button"
                  role="switch"
                  aria-checked={schedSendInvite}
                  className={`cs-switch${schedSendInvite ? " is-on" : ""}`}
                  onClick={() => setSchedSendInvite((v) => !v)}
                >
                  <span className="cs-switch-thumb" />
                </button>
                <span>
                  {editingCall
                    ? "Email updated calendar invite (.ics)"
                    : "Email calendar invite (.ics) & 15m reminder"}
                </span>
              </label>

              <div style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setSchedPop(null);
                    setSchedOpen(false);
                  }}
                >
                  Cancel
                </Button>
                <button type="submit" className="cs-sched-submit" disabled={schedSaving}>
                  {schedSaving
                    ? "Saving..."
                    : editingCall
                      ? "Save changes"
                      : "Schedule call"}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
