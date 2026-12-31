"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  ExternalLink,
  History,
  Loader2,
  Mail,
  MessageCircle,
  RefreshCw,
  Search,
  XCircle,
} from "lucide-react";

import { Badge } from "@/components/ui/Badge";
import { Input } from "@/components/ui/Input";
import { Sheet, SheetContent } from "@/components/ui/Sheet";
import type {
  AutomationHistoryEntry,
  AutomationHistoryResponse,
  AutomationHistoryStatus,
} from "@/lib/automations/historyModel";

const STATUS_META: Record<
  AutomationHistoryStatus,
  { label: string; tone: "success" | "info" | "danger" | "neutral" }
> = {
  sent: { label: "Sent", tone: "success" },
  queued: { label: "Queued", tone: "info" },
  failed: { label: "Failed", tone: "danger" },
  cancelled: { label: "Not sent", tone: "neutral" },
  held: { label: "Held", tone: "neutral" },
};

const dublinFmt = new Intl.DateTimeFormat("en-IE", {
  timeZone: "Europe/Dublin",
  day: "2-digit",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

function fmtTimestamp(ms: number): string {
  return dublinFmt.format(new Date(ms));
}

export function AutomationHistorySheet({
  open,
  onOpenChange,
  triggerKey,
  triggerLabel,
  initialMessageIndex,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  triggerKey: string;
  triggerLabel: string;
  /** 0-based card index, or null for all messages in this automation. */
  initialMessageIndex: number | null;
}) {
  const [selectedIndex, setSelectedIndex] = useState<number | null>(initialMessageIndex);
  const [statusFilter, setStatusFilter] = useState<AutomationHistoryStatus | "all">("all");
  const [query, setQuery] = useState("");
  const [data, setData] = useState<AutomationHistoryResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});

  // Sync selected message card when the drawer opens for a specific card.
  useEffect(() => {
    if (open) {
      setSelectedIndex(initialMessageIndex);
      setStatusFilter("all");
      setQuery("");
      setExpandedIds({});
    }
  }, [open, initialMessageIndex]);

  const load = useCallback(async () => {
    if (!open) return;
    setLoading(true);
    setError(null);
    try {
      const sp = new URLSearchParams();
      if (selectedIndex != null) sp.set("step", String(selectedIndex));
      if (statusFilter !== "all") sp.set("status", statusFilter);
      if (query.trim()) sp.set("q", query.trim());
      sp.set("limit", "250");
      const res = await fetch(
        `/api/automations/${encodeURIComponent(triggerKey)}/history?${sp.toString()}`,
        { cache: "no-store" },
      );
      const json = await res.json();
      if (!res.ok || !json.ok) {
        throw new Error(json.error ?? "Could not load message history.");
      }
      setData(json as AutomationHistoryResponse);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load message history.");
    } finally {
      setLoading(false);
    }
  }, [open, triggerKey, selectedIndex, statusFilter, query]);

  useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => {
      void load();
    }, query ? 180 : 0);
    return () => clearTimeout(t);
  }, [open, load, query]);

  const activeBucket =
    selectedIndex != null ? data?.messages.find((m) => m.index === selectedIndex) : null;
  const sheetTitle = activeBucket
    ? `${activeBucket.label} · History`
    : `${triggerLabel} · History`;

  const totalAcrossTrigger = data
    ? data.messages.reduce((sum, m) => sum + m.count, 0)
    : 0;

  const summary = data?.summary;
  const showQueued = Boolean(summary && (summary.queued > 0 || summary.held > 0));
  const showCancelled = Boolean(summary && summary.cancelled > 0);

  const statusTabs: { key: AutomationHistoryStatus | "all"; label: string; count: number }[] = [
    { key: "all", label: "All", count: summary?.total ?? 0 },
    { key: "sent", label: "Sent", count: summary?.sent ?? 0 },
    ...(showQueued ? [{ key: "queued" as const, label: "Queued", count: summary?.queued ?? 0 }] : []),
    { key: "failed", label: "Failed", count: summary?.failed ?? 0 },
    ...(showCancelled ? [{ key: "cancelled" as const, label: "Not sent", count: summary?.cancelled ?? 0 }] : []),
  ];

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent title={sheetTitle} width={660}>
        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          {/* Trigger subtitle & message switcher */}
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
              <div style={{ fontSize: 12.5, color: "var(--text-secondary)" }}>
                {triggerLabel}
                {activeBucket ? ` · ${activeBucket.label}` : " · All messages"}
              </div>
              <button
                type="button"
                onClick={() => void load()}
                disabled={loading}
                aria-label="Refresh history"
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 6,
                  height: 30,
                  padding: "0 10px",
                  borderRadius: "var(--radius)",
                  border: "1px solid var(--hairline)",
                  background: "var(--surface-2)",
                  color: "var(--text-secondary)",
                  fontSize: 12,
                  cursor: loading ? "wait" : "pointer",
                }}
              >
                <RefreshCw size={12} className={loading ? "spin" : undefined} />
                Refresh
              </button>
            </div>

            {data && data.messages.length > 1 && (
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                <button
                  type="button"
                  onClick={() => setSelectedIndex(null)}
                  style={pillStyle(selectedIndex === null)}
                >
                  All messages ({totalAcrossTrigger})
                </button>
                {data.messages.map((m) => (
                  <button
                    key={m.index}
                    type="button"
                    onClick={() => setSelectedIndex(m.index)}
                    style={pillStyle(selectedIndex === m.index)}
                  >
                    {m.label} ({m.count})
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Summary KPI row */}
          {summary && (
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fit, minmax(110px, 1fr))",
                gap: 10,
              }}
            >
              <SummaryTile label="Total" value={summary.total} tone="default" />
              <SummaryTile label="Sent" value={summary.sent} tone="success" />
              {showQueued && <SummaryTile label="Queued" value={summary.queued} tone="info" />}
              <SummaryTile label="Failed" value={summary.failed} tone={summary.failed > 0 ? "danger" : "default"} />
              {showCancelled && <SummaryTile label="Not sent" value={summary.cancelled} tone="default" />}
            </div>
          )}

          {/* Search & status filter bar */}
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <div style={{ position: "relative" }}>
              <Search
                size={14}
                style={{
                  position: "absolute",
                  left: 12,
                  top: "50%",
                  transform: "translateY(-50%)",
                  color: "var(--text-tertiary)",
                  pointerEvents: "none",
                }}
              />
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search by name, phone, email, treatment, or message text..."
                style={{ paddingLeft: 34 }}
              />
            </div>

            <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
              {statusTabs.map((t) => (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => setStatusFilter(t.key)}
                  style={pillStyle(statusFilter === t.key)}
                >
                  {t.label}
                  {summary ? ` · ${t.count}` : ""}
                </button>
              ))}
            </div>
          </div>

          {/* Results */}
          {error ? (
            <div
              style={{
                padding: 16,
                borderRadius: "var(--radius)",
                border: "1px solid rgba(248, 113, 113, 0.35)",
                background: "rgba(248, 113, 113, 0.08)",
                color: "#fca5a5",
                fontSize: 13,
                display: "flex",
                alignItems: "center",
                gap: 8,
              }}
            >
              <AlertCircle size={16} />
              <span>{error}</span>
            </div>
          ) : loading && !data ? (
            <div
              style={{
                padding: "48px 16px",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                gap: 10,
                color: "var(--text-tertiary)",
                fontSize: 13,
              }}
            >
              <Loader2 size={16} className="spin" />
              Loading message history...
            </div>
          ) : data && data.entries.length === 0 ? (
            <div
              style={{
                padding: "48px 20px",
                textAlign: "center",
                border: "1px dashed var(--hairline)",
                borderRadius: "var(--radius)",
                background: "var(--surface-2)",
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                gap: 8,
              }}
            >
              <History size={22} style={{ color: "var(--text-tertiary)", opacity: 0.7 }} />
              <div style={{ fontSize: 14, fontWeight: 500, color: "var(--text-primary)" }}>
                {query.trim() || statusFilter !== "all"
                  ? "No matching history entries"
                  : "No messages sent yet"}
              </div>
              <div style={{ fontSize: 12.5, color: "var(--text-tertiary)", maxWidth: 360, lineHeight: 1.5 }}>
                {query.trim() || statusFilter !== "all"
                  ? "Try clearing the search or switching the status filter."
                  : `Whenever ${activeBucket ? activeBucket.label : "this automation"} sends to a client or lead, every delivery will be logged here.`}
              </div>
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {data?.entries.map((entry) => (
                <HistoryRowCard
                  key={entry.id}
                  entry={entry}
                  showMessageTag={selectedIndex === null && (data?.messages.length ?? 0) > 1}
                  expanded={Boolean(expandedIds[entry.id])}
                  onToggleExpand={() =>
                    setExpandedIds((prev) => ({ ...prev, [entry.id]: !prev[entry.id] }))
                  }
                />
              ))}
              {data?.truncated && (
                <div
                  style={{
                    textAlign: "center",
                    fontSize: 12,
                    color: "var(--text-tertiary)",
                    padding: "8px 0 4px",
                  }}
                >
                  Showing the latest {data.entries.length} of {data.totalMatching} matching entries. Use search to narrow down older sends.
                </div>
              )}
            </div>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}

function SummaryTile({
  label,
  value,
  tone,
}: {
  label: string;
  value: number;
  tone: "default" | "success" | "info" | "danger";
}) {
  const accentColor =
    tone === "success"
      ? "#34d399"
      : tone === "info"
        ? "#60a5fa"
        : tone === "danger"
          ? "#f87171"
          : "var(--text-primary)";
  return (
    <div
      style={{
        padding: "10px 12px",
        borderRadius: "var(--radius)",
        border: "1px solid var(--hairline)",
        background: "var(--surface-2)",
        display: "flex",
        flexDirection: "column",
        gap: 2,
      }}
    >
      <span
        style={{
          fontSize: 10.5,
          textTransform: "uppercase",
          letterSpacing: "0.06em",
          color: "var(--text-tertiary)",
          fontFamily: "var(--font-mono), monospace",
        }}
      >
        {label}
      </span>
      <span style={{ fontSize: 20, fontWeight: 600, color: accentColor, lineHeight: 1.2 }}>
        {value}
      </span>
    </div>
  );
}

function HistoryRowCard({
  entry,
  showMessageTag,
  expanded,
  onToggleExpand,
}: {
  entry: AutomationHistoryEntry;
  showMessageTag: boolean;
  expanded: boolean;
  onToggleExpand: () => void;
}) {
  const st = STATUS_META[entry.status] ?? STATUS_META.sent;
  const isWhatsApp = entry.channel === "whatsapp";
  const body = entry.body?.trim() ?? "";
  const isLong = body.length > 260;
  const visibleBody = isLong && !expanded ? `${body.slice(0, 260).trimEnd()}...` : body;
  const timePrefix =
    entry.status === "sent"
      ? ""
      : entry.status === "queued" || entry.status === "held"
        ? "Due "
        : entry.status === "cancelled" && !entry.sentAt
          ? "Was due "
          : "";

  return (
    <div
      style={{
        border: "1px solid var(--hairline)",
        borderRadius: "var(--radius)",
        background: "var(--surface-2)",
        padding: "13px 15px",
        display: "flex",
        flexDirection: "column",
        gap: 8,
      }}
    >
      {/* Top row: recipient + status + timestamp */}
      <div style={{ display: "flex", alignItems: "flex-start", gap: 10, justifyContent: "space-between", flexWrap: "wrap" }}>
        <div style={{ minWidth: 0, display: "flex", flexDirection: "column", gap: 2 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            {entry.recipientHref ? (
              <Link
                href={entry.recipientHref}
                style={{
                  fontSize: 13.5,
                  fontWeight: 600,
                  color: "var(--text-primary)",
                  textDecoration: "none",
                }}
              >
                {entry.recipientName}
              </Link>
            ) : (
              <span style={{ fontSize: 13.5, fontWeight: 600, color: "var(--text-primary)" }}>
                {entry.recipientName}
              </span>
            )}
            {entry.recipientContact && entry.recipientContact !== entry.recipientName && (
              <span style={{ fontSize: 12, color: "var(--text-tertiary)" }}>
                {entry.recipientContact}
              </span>
            )}
          </div>
          {entry.meta && (
            <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>{entry.meta}</div>
          )}
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 8, flexShrink: 0 }}>
          <Badge tone={st.tone}>
            <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
              {entry.status === "sent" && <CheckCircle2 size={11} />}
              {entry.status === "queued" && <Clock size={11} />}
              {entry.status === "failed" && <XCircle size={11} />}
              {st.label}
            </span>
          </Badge>
          <span
            style={{
              fontSize: 11.5,
              color: "var(--text-tertiary)",
              fontFamily: "var(--font-mono), monospace",
              whiteSpace: "nowrap",
            }}
          >
            {timePrefix}
            {fmtTimestamp(entry.timestamp)}
          </span>
        </div>
      </div>

      {/* Meta strip: channel + message tag + quick links */}
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", fontSize: 11.5 }}>
        <span
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 5,
            padding: "2px 8px",
            borderRadius: 999,
            background: isWhatsApp ? "rgba(52, 211, 153, 0.12)" : "rgba(148, 163, 184, 0.12)",
            color: isWhatsApp ? "#34d399" : "var(--text-secondary)",
            fontWeight: 500,
          }}
        >
          {isWhatsApp ? <MessageCircle size={11} /> : <Mail size={11} />}
          {isWhatsApp ? "WhatsApp" : entry.channel === "email" ? "Email" : entry.channel}
        </span>

        {showMessageTag && (
          <span
            style={{
              padding: "2px 8px",
              borderRadius: 999,
              border: "1px solid var(--hairline)",
              color: "var(--text-tertiary)",
              fontFamily: "var(--font-mono), monospace",
              fontSize: 10.5,
            }}
          >
            {entry.messageLabel}
          </span>
        )}

        <div style={{ marginLeft: "auto", display: "inline-flex", alignItems: "center", gap: 10 }}>
          {entry.runHref && (
            <Link
              href={entry.runHref}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 4,
                color: "var(--text-secondary)",
                textDecoration: "none",
              }}
            >
              View run <ExternalLink size={11} />
            </Link>
          )}
          {entry.recipientHref && (
            <Link
              href={entry.recipientHref}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 4,
                color: "var(--text-secondary)",
                textDecoration: "none",
              }}
            >
              Profile <ExternalLink size={11} />
            </Link>
          )}
        </div>
      </div>

      {/* Subject + rendered message body */}
      {entry.subject && (!body || entry.channel === "email") && (
        <div style={{ fontSize: 12.5, color: "var(--text-secondary)" }}>
          <span style={{ color: "var(--text-tertiary)" }}>Subject: </span>
          {entry.subject}
        </div>
      )}

      {body ? (
        <div
          style={{
            padding: "10px 12px",
            borderRadius: "var(--radius)",
            background: "var(--surface-1)",
            border: "1px solid var(--hairline)",
            fontSize: 13,
            lineHeight: 1.55,
            color: "var(--text-secondary)",
            whiteSpace: "pre-wrap",
            wordBreak: "break-word",
          }}
        >
          {visibleBody}
          {isLong && (
            <button
              type="button"
              onClick={onToggleExpand}
              style={{
                display: "block",
                marginTop: 6,
                background: "transparent",
                border: "none",
                padding: 0,
                color: "var(--accent-ink)",
                fontSize: 12,
                cursor: "pointer",
              }}
            >
              {expanded ? "Show less" : "Show full message"}
            </button>
          )}
        </div>
      ) : (
        <div style={{ fontSize: 12, color: "var(--text-tertiary)", fontStyle: "italic" }}>
          Message text was not archived for this older send.
        </div>
      )}

      {entry.error && (
        <div
          style={{
            fontSize: 12,
            color: entry.status === "failed" ? "#f87171" : "var(--text-tertiary)",
            display: "flex",
            alignItems: "center",
            gap: 6,
          }}
        >
          <AlertCircle size={13} />
          <span>{entry.error}</span>
        </div>
      )}
    </div>
  );
}

/** Standalone button for the Trigger detail page header ("History · 42"). */
export function TriggerHistoryButton({
  triggerKey,
  triggerLabel,
  totalCount,
}: {
  triggerKey: string;
  triggerLabel: string;
  totalCount: number;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        style={{
          display: "inline-flex",
          alignItems: "center",
          gap: 7,
          height: 36,
          padding: "0 14px",
          borderRadius: "var(--radius)",
          border: "1px solid var(--hairline-strong, var(--hairline))",
          background: "var(--surface-2)",
          color: "var(--text-primary)",
          fontSize: 13,
          fontWeight: 500,
          cursor: "pointer",
        }}
      >
        <History size={14} style={{ color: "var(--text-secondary)" }} />
        <span>History</span>
        <span
          style={{
            fontSize: 11,
            fontFamily: "var(--font-mono), monospace",
            padding: "1px 6px",
            borderRadius: 999,
            background: "var(--surface-3, rgba(255,255,255,0.08))",
            color: "var(--text-secondary)",
          }}
        >
          {totalCount}
        </span>
      </button>
      <AutomationHistorySheet
        open={open}
        onOpenChange={setOpen}
        triggerKey={triggerKey}
        triggerLabel={triggerLabel}
        initialMessageIndex={null}
      />
    </>
  );
}

function pillStyle(active: boolean): React.CSSProperties {
  return {
    padding: "5px 11px",
    borderRadius: 999,
    fontSize: 12,
    fontWeight: active ? 600 : 400,
    border: `1px solid ${active ? "var(--text-primary)" : "var(--hairline)"}`,
    background: active ? "var(--surface-3, rgba(255,255,255,0.08))" : "transparent",
    color: active ? "var(--text-primary)" : "var(--text-secondary)",
    cursor: "pointer",
  };
}
