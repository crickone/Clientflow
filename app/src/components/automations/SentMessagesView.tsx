"use client";

import { Fragment, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Mail,
  MessageCircle,
  Search,
  Send,
  Zap,
} from "lucide-react";

import type { SentRow } from "@/lib/automations";

import "./workflows.css";

type ChannelFilter = "all" | "whatsapp" | "email" | "chat" | "push";
type StatusFilter = "all" | "sent" | "failed";

function fmtDate(ms: number) {
  const d = new Date(ms);
  return d.toLocaleString("en-IE", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function channelLabel(ch: string): string {
  const c = ch.toLowerCase();
  if (c === "whatsapp") return "WhatsApp";
  if (c === "email") return "Email";
  if (c === "chat" || c === "client_chat") return "Client chat";
  if (c === "push" || c === "client_push") return "Push";
  return ch;
}

function ChannelIcon({ channel }: { channel: string }) {
  const c = channel.toLowerCase();
  if (c === "whatsapp") return <MessageCircle size={12} />;
  if (c === "email") return <Mail size={12} />;
  return <Send size={12} />;
}

export function SentMessagesView({
  sent,
  workflowLinks,
  hasMore,
  currentLimit,
  initialChannel = "all",
  initialStatus = "all",
  initialQuery = "",
}: {
  sent: SentRow[];
  workflowLinks: Record<string, { href: string; name: string }>;
  hasMore: boolean;
  currentLimit: number;
  initialChannel?: string;
  initialStatus?: string;
  initialQuery?: string;
}) {
  const router = useRouter();
  const [channel, setChannel] = useState<ChannelFilter>(
    (["all", "whatsapp", "email", "chat", "push"].includes(initialChannel) ? initialChannel : "all") as ChannelFilter,
  );
  const [status, setStatus] = useState<StatusFilter>(
    (["all", "sent", "failed"].includes(initialStatus) ? initialStatus : "all") as StatusFilter,
  );
  const [q, setQ] = useState(initialQuery);
  const [expanded, setExpanded] = useState<Record<number, boolean>>({});

  const counts = useMemo(() => {
    let whatsapp = 0;
    let email = 0;
    let failed = 0;
    let ok = 0;
    for (const r of sent) {
      const ch = r.channel.toLowerCase();
      if (ch === "whatsapp") whatsapp++;
      else if (ch === "email") email++;
      if (r.status === "failed") failed++;
      else ok++;
    }
    return { total: sent.length, whatsapp, email, failed, ok };
  }, [sent]);

  const filtered = useMemo(() => {
    const query = q.trim().toLowerCase();
    return sent.filter((s) => {
      if (channel !== "all" && s.channel.toLowerCase() !== channel) return false;
      if (status !== "all" && s.status.toLowerCase() !== status) return false;
      if (!query) return true;
      return (
        s.triggerName.toLowerCase().includes(query) ||
        s.triggerKey.toLowerCase().includes(query) ||
        (s.subject ?? "").toLowerCase().includes(query) ||
        (s.sentTo ?? "").toLowerCase().includes(query) ||
        (s.body ?? "").toLowerCase().includes(query) ||
        (s.error ?? "").toLowerCase().includes(query)
      );
    });
  }, [sent, channel, status, q]);

  const isFiltered = channel !== "all" || status !== "all" || q.trim().length > 0;

  function loadMore() {
    const params = new URLSearchParams();
    if (channel !== "all") params.set("channel", channel);
    if (status !== "all") params.set("status", status);
    if (q.trim()) params.set("q", q.trim());
    params.set("limit", String(Math.min(1000, currentLimit + 200)));
    router.push(`/automations/sent?${params.toString()}`);
  }

  function resolveWorkflowLink(row: SentRow): { href: string; name: string } | null {
    return (
      workflowLinks[row.triggerKey] ||
      workflowLinks[`name:${row.triggerName.toLowerCase()}`] ||
      null
    );
  }

  return (
    <div className="wf-shell">
      <header className="wf-topbar">
        <div className="wf-topbar-left">
          <Link href="/automations" className="wf-back-link">
            <ArrowLeft size={15} />
            Automations
          </Link>
          <h1 className="wf-topbar-title">Sent log</h1>
          <span className="wf-hint">
            {counts.total} loaded{hasMore ? "+" : ""}
            {counts.failed > 0 ? ` · ${counts.failed} failed` : ""}
          </span>
        </div>
        <div className="wf-topbar-right">
          <div className="wf-search-wrap">
            <Search size={14} className="wf-search-icon" />
            <input
              type="text"
              className="wf-search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search recipient, message, error..."
              aria-label="Search sent messages"
            />
          </div>
        </div>
      </header>

      <div className="wf-list-body">
        <div className="wf-toolbar">
          <div className="wf-pills" role="group" aria-label="Filter by channel">
            {(
              [
                ["all", "All channels", counts.total],
                ["whatsapp", "WhatsApp", counts.whatsapp],
                ["email", "Email", counts.email],
              ] as const
            ).map(([key, label, cnt]) => (
              <button
                key={key}
                type="button"
                className="wf-pill"
                data-active={channel === key}
                onClick={() => setChannel(key)}
              >
                <span>{label}</span>
                <span className="wf-pill-count">{cnt}</span>
              </button>
            ))}
          </div>

          <div className="wf-pills" role="group" aria-label="Filter by status">
            {(
              [
                ["all", "All statuses", counts.total],
                ["sent", "Sent", counts.ok],
                ["failed", "Failed", counts.failed],
              ] as const
            ).map(([key, label, cnt]) => (
              <button
                key={key}
                type="button"
                className="wf-pill"
                data-active={status === key}
                onClick={() => setStatus(key)}
              >
                <span>{label}</span>
                <span className="wf-pill-count">{cnt}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="wf-table-card">
          <table className="wf-table">
            <thead>
              <tr>
                <th style={{ width: 32 }} />
                <th>Automation</th>
                <th>Channel</th>
                <th>Recipient</th>
                <th>Subject / preview</th>
                <th>Status</th>
                <th>Sent</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((s) => {
                const open = Boolean(expanded[s.id]);
                const hasDetail = Boolean(s.body || s.error);
                const wfLink = resolveWorkflowLink(s);
                const contactHref =
                  s.leadId != null ? `/leads/${s.leadId}` : s.clientId != null ? `/clients/${s.clientId}` : null;
                const preview = s.subject?.trim() || s.body?.trim().slice(0, 72) || "—";

                return (
                  <Fragment key={s.id}>
                    <tr
                      className={hasDetail ? "wf-row-expandable" : undefined}
                      onClick={() => {
                        if (!hasDetail) return;
                        setExpanded((prev) => ({ ...prev, [s.id]: !prev[s.id] }));
                      }}
                    >
                      <td style={{ width: 32, paddingRight: 0 }}>
                        {hasDetail ? (
                          <button
                            type="button"
                            className="wf-icon-btn"
                            aria-expanded={open}
                            aria-label={open ? "Collapse message details" : "Expand message details"}
                            onClick={(e) => {
                              e.stopPropagation();
                              setExpanded((prev) => ({ ...prev, [s.id]: !prev[s.id] }));
                            }}
                          >
                            {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                          </button>
                        ) : null}
                      </td>
                      <td>
                        {wfLink ? (
                          <Link
                            href={wfLink.href}
                            className="wf-name-link"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <Zap size={12} />
                            <span>{s.triggerName}</span>
                          </Link>
                        ) : (
                          <span style={{ color: "var(--text-primary)", fontWeight: 500 }}>{s.triggerName}</span>
                        )}
                      </td>
                      <td>
                        <span
                          className={`wf-chip ${
                            s.channel.toLowerCase() === "whatsapp"
                              ? "wf-chip-green"
                              : s.channel.toLowerCase() === "email"
                                ? "wf-chip-blue"
                                : ""
                          }`}
                        >
                          <ChannelIcon channel={s.channel} />
                          {channelLabel(s.channel)}
                        </span>
                      </td>
                      <td>
                        {contactHref ? (
                          <Link
                            href={contactHref}
                            className="wf-name-link"
                            style={{ fontWeight: 400 }}
                            onClick={(e) => e.stopPropagation()}
                          >
                            <span>{s.sentTo ?? (s.leadId != null ? `Lead #${s.leadId}` : `Client #${s.clientId}`)}</span>
                            <ExternalLink size={11} />
                          </Link>
                        ) : (
                          <span>{s.sentTo ?? "—"}</span>
                        )}
                      </td>
                      <td style={{ maxWidth: 320, overflow: "hidden", textOverflow: "ellipsis" }}>
                        {preview}
                      </td>
                      <td>
                        <span
                          className={`wf-chip ${
                            s.status === "failed" ? "wf-chip-red" : "wf-chip-green"
                          }`}
                        >
                          {s.status === "failed" && <AlertCircle size={11} />}
                          {s.status}
                        </span>
                      </td>
                      <td>{fmtDate(s.sentAt)}</td>
                    </tr>
                    {open && hasDetail && (
                      <tr className="wf-sent-detail-row">
                        <td colSpan={7}>
                          <div className="wf-sent-detail-box">
                            {s.error && (
                              <div className="wf-banner wf-banner-error" role="alert">
                                <AlertCircle size={14} style={{ flexShrink: 0 }} />
                                <span>{s.error}</span>
                              </div>
                            )}
                            {s.subject && (
                              <div className="wf-hint">
                                <strong style={{ color: "var(--text-primary)" }}>Subject:</strong> {s.subject}
                              </div>
                            )}
                            {s.body && <div className="wf-preview-box">{s.body}</div>}
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={7} style={{ textAlign: "center", padding: "36px 16px", color: "var(--text-tertiary)" }}>
                    {sent.length === 0
                      ? "No messages have been sent via automation yet."
                      : isFiltered
                        ? "No sent messages match your active filters."
                        : "No sent messages to display."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {hasMore && (
          <div style={{ display: "flex", justifyContent: "center" }}>
            <button type="button" className="wf-btn" onClick={loadMore}>
              Load more messages
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
