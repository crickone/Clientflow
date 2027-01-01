"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Check,
  Copy,
  FileText,
  PhoneCall,
  Plus,
  Trash2,
  Video,
  X,
} from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { useConfirm } from "@/components/ui/ConfirmDialog";
import { formatCallDuration, type VideoCallRecord } from "@/lib/calls/model";
import { formatDate } from "@/lib/utils";
import "./calls.css";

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
      {/* Dashed rounded isometric baseplate */}
      <path
        d="M80 54 Q86 51 92 54 L168 92 Q174 95 168 98 L120 122 Q114 125 108 122 L32 84 Q26 81 32 78 Z"
        stroke="currentColor"
        strokeOpacity="0.22"
        strokeWidth="1.2"
        strokeDasharray="3.5 3.5"
        strokeLinejoin="round"
      />

      {/* Isometric call window frame (floating upright at 2:1 perspective) */}
      <path
        d="M66 30 L126 60 L126 102 L66 72 Z"
        fill="var(--bg)"
        stroke="currentColor"
        strokeOpacity="0.6"
        strokeWidth="1.3"
        strokeLinejoin="round"
      />
      {/* Top window bar */}
      <line
        x1="66"
        y1="38"
        x2="126"
        y2="68"
        stroke="currentColor"
        strokeOpacity="0.26"
        strokeWidth="1.1"
      />
      {/* Two isometric video tiles inside window */}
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
      {/* Minimal avatar circles inside tiles */}
      <circle cx="83" cy="61" r="4.5" stroke="currentColor" strokeOpacity="0.5" strokeWidth="1.1" />
      <circle cx="109" cy="74" r="4.5" stroke="currentColor" strokeOpacity="0.5" strokeWidth="1.1" />

      {/* Subtle floating side audio wave card */}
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
  lobby: { label: "Ready", tone: "info" },
  ended: { label: "Completed", tone: "neutral" },
};

export function CallsHubClient({
  calls,
  filter,
  initialOpenCode,
}: {
  calls: VideoCallRecord[];
  filter: "all" | "transcripts";
  initialOpenCode: string | null;
}) {
  const router = useRouter();
  const confirm = useConfirm();
  const [openCode, setOpenCode] = React.useState<string | null>(initialOpenCode);
  const [copiedCode, setCopiedCode] = React.useState<string | null>(null);
  const [deletingCode, setDeletingCode] = React.useState<string | null>(null);
  const [addedTasks, setAddedTasks] = React.useState<Record<string, boolean>>({});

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

  const visibleCalls = React.useMemo(
    () => (filter === "transcripts" ? calls.filter((c) => Boolean(c.transcript || c.summary)) : calls),
    [calls, filter],
  );

  const activeCall = React.useMemo(
    () => (openCode ? calls.find((c) => c.code === openCode) ?? null : null),
    [calls, openCode],
  );

  async function copyLink(code: string) {
    const url = `${window.location.origin}/meet/${code}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedCode(code);
      toast.success("Guest link copied.");
      window.setTimeout(() => setCopiedCode((c) => (c === code ? null : c)), 1800);
    } catch {
      toast.info(url);
    }
  }

  async function handleDelete(call: VideoCallRecord) {
    const ok = await confirm({
      title: `Delete "${call.title}"?`,
      body: "This removes the call record, audio recording, and transcript permanently.",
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
      if (openCode === call.code) setOpenCode(null);
      toast.success("Call deleted.");
      router.refresh();
    } catch {
      toast.error("Could not delete call.");
    } finally {
      setDeletingCode(null);
    }
  }

  return (
    <div className="ch-shell">
      <header className="ch-topbar">
        <h1 className="ch-topbar-title">
          {filter === "transcripts" ? "Recordings & transcripts" : "Calls"}
        </h1>
        <Link href="/calls/new" className="btn btn--outline btn--sm">
          <Plus size={14} /> Quick call
        </Link>
      </header>

      {visibleCalls.length === 0 ? (
        <div className="ch-empty">
          <div className="ch-empty-inner">
            <IsometricCallsGraphic />
            <h2 className="oh-empty-title" style={{ margin: 0, fontSize: 16.5, fontWeight: 600 }}>
              {filter === "transcripts" ? "No transcripts yet" : "Start a team or client call"}
            </h2>
            <p className="oh-empty-sub" style={{ margin: "7px 0 0", fontSize: 14.5, color: "var(--text-tertiary)", lineHeight: 1.5 }}>
              {filter === "transcripts"
                ? "Recorded calls are automatically transcribed and summarised here."
                : "Instant video calls with screen share, guest links, and AI call notes."}
            </p>
            <Link
              href="/calls/new"
              className="cs-ready-btn cs-ready-btn--primary"
              style={{
                width: "auto",
                height: 36,
                padding: "0 20px",
                borderRadius: 999,
                marginTop: 20,
                textDecoration: "none",
              }}
            >
              <PhoneCall size={14} />
              <span>Start quick call</span>
            </Link>
          </div>
        </div>
      ) : (
        <div className="ch-body">
          {activeCall && (
            <section className="ch-detail-card" aria-label="Call details">
              <div className="ch-detail-head">
                <div>
                  <h2 className="ch-detail-title">{activeCall.title}</h2>
                  <div className="ch-detail-meta">
                    {formatDate(activeCall.createdAt)} ·{" "}
                    {activeCall.durationSec ? formatCallDuration(activeCall.durationSec) : "Not started"} ·{" "}
                    {activeCall.participants.join(", ")}
                  </div>
                </div>
                <div style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                  <Button variant="outline" size="sm" onClick={() => copyLink(activeCall.code)}>
                    {copiedCode === activeCall.code ? <Check size={13} /> : <Copy size={13} />}
                    {copiedCode === activeCall.code ? "Copied" : "Copy link"}
                  </Button>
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
              ) : (
                <p style={{ margin: 0, fontSize: 14, color: "var(--text-tertiary)" }}>
                  No transcript was saved for this call.
                </p>
              )}
            </section>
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
                {visibleCalls.map((c) => {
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
                            font: "500 14px/1.3 var(--font-body), sans-serif",
                            cursor: "pointer",
                            textAlign: "left",
                          }}
                        >
                          {c.title}
                        </button>
                      </td>
                      <td className="dt-muted" data-sort-value={String(c.createdAt)}>
                        {formatDate(c.createdAt)}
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
                              font: "500 13px/1 var(--font-body), sans-serif",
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
        </div>
      )}
    </div>
  );
}
