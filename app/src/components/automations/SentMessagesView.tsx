"use client";

import { Fragment, useCallback, useEffect, useState, useTransition } from "react";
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

import type { SentRow, SentSummaryCounts } from "@/lib/automations";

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
  summaryCounts,
  workflowLinks,
  hasMore,
  currentLimit,
  initialChannel = "all",
  initialStatus = "all",
  initialQuery = "",
}: {
  sent: SentRow[];
  summaryCounts: SentSummaryCounts;
  workflowLinks: Record<string, { href: string; name: string }>;
  hasMore: boolean;
  currentLimit: number;
  initialChannel?: string;
  initialStatus?: string;
  initialQuery?: string;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const normalizedInitialChannel = (
    ["all", "whatsapp", "email", "chat", "push"].includes(initialChannel) ? initialChannel : "all"
  ) as ChannelFilter;
  const normalizedInitialStatus = (
    ["all", "sent", "failed"].includes(initialStatus) ? initialStatus : "all"
  ) as StatusFilter;

  const [channel, setChannel] = useState<ChannelFilter>(normalizedInitialChannel);
  const [status, setStatus] = useState<StatusFilter>(normalizedInitialStatus);
  const [q, setQ] = useState(initialQuery);
  const [expanded, setExpanded] = useState<Record<number, boolean>>({});

  useEffect(() => {
    setChannel(normalizedInitialChannel);
  }, [normalizedInitialChannel]);

  useEffect(() => {
    setStatus(normalizedInitialStatus);
  }, [normalizedInitialStatus]);

  useEffect(() => {
    setQ(initialQuery);
  }, [initialQuery]);

  const buildUrl = useCallback(
    (next: { channel?: ChannelFilter; status?: StatusFilter; q?: string; limit?: number }) => {
      const ch = next.channel ?? channel;
      const st = next.status ?? status;
      const query = (next.q ?? q).trim();
      const params = new URLSearchParams();
      if (ch !== "all") params.set("channel", ch);
      if (st !== "all") params.set("status", st);
      if (query) params.set("q", query);
      if (next.limit && next.limit !== 200) params.set("limit", String(next.limit));
      const qs = params.toString();
      return qs ? `/automations/sent?${qs}` : "/automations/sent";
    },
    [channel, status, q],
  );

  function selectChannel(nextChannel: ChannelFilter) {
    setChannel(nextChannel);
    setExpanded({});
    const url = buildUrl({ channel: nextChannel, limit: 200 });
    startTransition(() => {
      router.push(url, { scroll: false });
    });
  }

  function selectStatus(nextStatus: StatusFilter) {
    setStatus(nextStatus);
    setExpanded({});
    const url = buildUrl({ status: nextStatus, limit: 200 });
    startTransition(() => {
      router.push(url, { scroll: false });
    });
  }

  useEffect(() => {
    const trimmed = q.trim();
    if (trimmed === initialQuery.trim()) return;
    const timer = setTimeout(() => {
      const url = buildUrl({ q: trimmed, limit: 200 });
      startTransition(() => {
        router.replace(url, { scroll: false });
      });
    }, 300);
    return () => clearTimeout(timer);
  }, [q, initialQuery, buildUrl, router]);

  function submitSearchNow() {
    const trimmed = q.trim();
    if (trimmed === initialQuery.trim()) return;
    const url = buildUrl({ q: trimmed, limit: 200 });
    startTransition(() => {
      router.replace(url, { scroll: false });
    });
  }

  const isFiltered = channel !== "all" || status !== "all" || q.trim().length > 0;
  const remainingCount = Math.max(0, summaryCounts.matchingTotal - sent.length);
  const canLoadMore = hasMore && currentLimit < 1000;

  function loadMore() {
    const url = buildUrl({ limit: Math.min(1000, currentLimit + 200) });
    startTransition(() => {
      router.push(url, { scroll: false });
    });
  }

  function resolveWorkflowLink(row: SentRow): { href: string; name: string } | null {
    return (
      workflowLinks[row.triggerKey] ||
      workflowLinks[`name:${row.triggerName.toLowerCase()}`] ||
      null
    );
  }

  const channelPills: Array<[ChannelFilter, string, number]> = [
    ["all", "All channels", summaryCounts.channels.all],
    ["whatsapp", "WhatsApp", summaryCounts.channels.whatsapp],
    ["email", "Email", summaryCounts.channels.email],
  ];
  if (summaryCounts.hasChat || channel === "chat") {
    channelPills.push(["chat", "Client chat", summaryCounts.channels.chat]);
  }
  if (summaryCounts.hasPush || channel === "push") {
    channelPills.push(["push", "Push", summaryCounts.channels.push]);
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
            {summaryCounts.matchingTotal > sent.length
              ? `Showing ${sent.length.toLocaleString("en-IE")} of ${summaryCounts.matchingTotal.toLocaleString("en-IE")}`
              : `${summaryCounts.matchingTotal.toLocaleString("en-IE")} ${summaryCounts.matchingTotal === 1 ? "message" : "messages"}`}
            {status === "all" && summaryCounts.statuses.failed > 0
              ? ` · ${summaryCounts.statuses.failed.toLocaleString("en-IE")} failed`
              : ""}
            {isPending ? " · Loading..." : ""}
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
              onKeyDown={(e) => {
                if (e.key === "Enter") submitSearchNow();
              }}
              placeholder="Search name, email, phone, message..."
              aria-label="Search sent messages"
            />
          </div>
        </div>
      </header>

      <div className="wf-list-body">
        <div className="wf-toolbar">
          <div className="wf-pills" role="group" aria-label="Filter by channel">
            {channelPills.map(([key, label, cnt]) => (
              <button
                key={key}
                type="button"
                className="wf-pill"
                data-active={channel === key}
                onClick={() => selectChannel(key)}
              >
                <span>{label}</span>
                <span className="wf-pill-count">{cnt.toLocaleString("en-IE")}</span>
              </button>
            ))}
          </div>

          <div className="wf-pills" role="group" aria-label="Filter by status">
            {(
              [
                ["all", "All statuses", summaryCounts.statuses.all],
                ["sent", "Sent", summaryCounts.statuses.sent],
                ["failed", "Failed", summaryCounts.statuses.failed],
              ] as const
            ).map(([key, label, cnt]) => (
              <button
                key={key}
                type="button"
                className="wf-pill"
                data-active={status === key}
                onClick={() => selectStatus(key)}
              >
                <span>{label}</span>
                <span className="wf-pill-count">{cnt.toLocaleString("en-IE")}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="wf-table-card" style={isPending ? { opacity: 0.6, transition: "opacity 120ms ease" } : undefined}>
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
              {sent.map((s) => {
                const open = Boolean(expanded[s.id]);
                const hasDetail = Boolean(s.body || s.error);
                const wfLink = resolveWorkflowLink(s);
                const contactHref =
                  s.clientId != null ? `/clients/${s.clientId}` : s.leadId != null ? `/leads/${s.leadId}` : null;
                const preview = s.subject?.trim() || s.body?.trim().slice(0, 72) || "-";
                const recipientPrimary =
                  s.recipientName || s.sentTo || (s.clientId != null ? `Client #${s.clientId}` : s.leadId != null ? `Lead #${s.leadId}` : "-");
                const recipientTitle =
                  s.recipientName && s.sentTo ? `${s.recipientName} (${s.sentTo})` : recipientPrimary;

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
                        <div
                          title={recipientTitle}
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: 8,
                            maxWidth: 280,
                            minWidth: 0,
                            overflow: "hidden",
                          }}
                        >
                          {contactHref ? (
                            <Link
                              href={contactHref}
                              className="wf-name-link"
                              style={{ flexShrink: 0, fontWeight: s.recipientName ? 500 : 400 }}
                              onClick={(e) => e.stopPropagation()}
                            >
                              <span>{recipientPrimary}</span>
                              <ExternalLink size={11} />
                            </Link>
                          ) : (
                            <span style={{ color: "var(--text-primary)", fontWeight: s.recipientName ? 500 : 400, flexShrink: 0 }}>
                              {recipientPrimary}
                            </span>
                          )}
                          {s.recipientName && s.sentTo && (
                            <span
                              style={{
                                color: "var(--text-tertiary)",
                                fontSize: "12.5px",
                                overflow: "hidden",
                                textOverflow: "ellipsis",
                                whiteSpace: "nowrap",
                                minWidth: 0,
                              }}
                            >
                              {s.sentTo}
                            </span>
                          )}
                        </div>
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
                            {s.sentTo && (
                              <div className="wf-hint">
                                <strong style={{ color: "var(--text-primary)" }}>To:</strong>{" "}
                                {s.recipientName ? `${s.recipientName} (${s.sentTo})` : s.sentTo}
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
              {sent.length === 0 && (
                <tr>
                  <td colSpan={7} style={{ textAlign: "center", padding: "36px 16px", color: "var(--text-tertiary)" }}>
                    {summaryCounts.total === 0 && !q.trim()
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

        {canLoadMore && (
          <div style={{ display: "flex", justifyContent: "center" }}>
            <button type="button" className="wf-btn" onClick={loadMore} disabled={isPending}>
              Load more messages ({remainingCount.toLocaleString("en-IE")} remaining)
            </button>
          </div>
        )}
        {hasMore && !canLoadMore && (
          <div style={{ textAlign: "center" }} className="wf-hint">
            Showing newest 1,000 matching messages. Narrow with channel, status, or search to find older entries.
          </div>
        )}
      </div>
    </div>
  );
}
