"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, Download, FileSpreadsheet, FileText, Mail, Search } from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { formatCents, ledgerCsv, ledgerSummary, type ReceiptState } from "@/lib/receipts/model";

export interface LedgerRowView {
  key: string;
  date: string;
  year: number;
  clientId: number | null;
  clientName: string;
  clientEmail: string | null;
  what: string;
  method: string;
  amountCents: number;
  refundedCents: number;
  amount: string;
  refunded: string | null;
  state: ReceiptState;
  stateLabel: string;
  isRevenue: boolean;
  receipt: { id: number; number: string } | null;
  emailedAt: number | null;
  emailedDate: string | null;
  noReceipt: string | null;
  issuable: boolean;
}

const STATE_TONE: Record<ReceiptState, "neutral" | "warning" | "danger"> = {
  paid: "neutral",
  part_refunded: "warning",
  refunded: "danger",
  cancelled: "danger",
  void: "danger",
};

type ReceiptFilter = "all" | "with_receipt" | "not_emailed" | "needs_receipt" | "refunded_void";

const PAGE_STEP = 100;

export function PaymentsLedger({
  rows,
  thisYear,
  emailReady,
  memberLabel,
}: {
  rows: LedgerRowView[];
  thisYear: number;
  emailReady: boolean;
  memberLabel: string;
}) {
  const [query, setQuery] = useState("");
  const [year, setYear] = useState<string>("all");
  const [method, setMethod] = useState<string>("all");
  const [receiptFilter, setReceiptFilter] = useState<ReceiptFilter>("all");
  const [limit, setLimit] = useState<number>(PAGE_STEP);

  const years = useMemo(() => {
    const set = new Set<number>([thisYear]);
    for (const r of rows) set.add(r.year);
    return [...set].sort((a, b) => b - a);
  }, [rows, thisYear]);

  const methods = useMemo(() => {
    const set = new Set<string>();
    for (const r of rows) {
      if (r.method) set.add(r.method);
    }
    return [...set].sort((a, b) => a.localeCompare(b));
  }, [rows]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => {
      if (year !== "all" && r.year !== Number(year)) return false;
      if (method !== "all" && r.method !== method) return false;
      if (receiptFilter === "with_receipt" && !r.receipt) return false;
      if (receiptFilter === "not_emailed" && (!r.receipt || r.emailedAt != null || r.state === "void")) return false;
      if (receiptFilter === "needs_receipt" && !r.issuable) return false;
      if (receiptFilter === "refunded_void" && r.state === "paid") return false;
      if (q) {
        const hay = `${r.clientName} ${r.clientEmail ?? ""} ${r.what} ${r.receipt?.number ?? ""} ${r.method} ${r.date}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [rows, query, year, method, receiptFilter]);

  const summary = useMemo(() => ledgerSummary(filtered), [filtered]);
  const visible = useMemo(() => filtered.slice(0, limit), [filtered, limit]);
  const hasFilters = query.trim().length > 0 || year !== "all" || method !== "all" || receiptFilter !== "all";

  function exportCsv() {
    const csv = ledgerCsv(
      filtered.map((r) => ({
        date: r.date,
        receiptNumber: r.receipt?.number ?? "",
        clientName: r.clientName,
        clientEmail: r.clientEmail ?? "",
        what: r.what,
        method: r.method,
        amountCents: r.amountCents,
        refundedCents: r.refundedCents,
        state: r.state,
        stateLabel: r.stateLabel,
        emailedDate: r.emailedDate,
      })),
    );
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const stamp = new Date().toISOString().slice(0, 10);
    a.href = url;
    a.download = `payments-and-receipts-${year === "all" ? stamp : year}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success(`Exported ${filtered.length} ${filtered.length === 1 ? "row" : "rows"} to CSV.`);
  }

  return (
    <div style={{ display: "grid", gap: 18 }}>
      {/* KPI summary strip */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))",
          gap: 12,
        }}
      >
        <KpiCard
          label="Net collected"
          value={formatCents(summary.netCents)}
          sub={
            summary.refundedCents > 0
              ? `${formatCents(summary.refundedCents)} refunded in selection`
              : "Excludes voucher and package redemptions"
          }
        />
        <KpiCard
          label="Transactions"
          value={summary.totalCount.toLocaleString("en-IE")}
          sub={hasFilters ? "Matching current filters" : "All recorded payments and sales"}
        />
        <KpiCard
          label="Receipts issued"
          value={summary.issuedCount.toLocaleString("en-IE")}
          sub={
            summary.unissuedCount > 0
              ? `${summary.unissuedCount.toLocaleString("en-IE")} eligible without receipt`
              : "Every eligible payment numbered"
          }
        />
        <KpiCard
          label="Receipts emailed"
          value={`${summary.emailedCount.toLocaleString("en-IE")} / ${summary.issuedCount.toLocaleString("en-IE")}`}
          sub={
            summary.issuedCount > summary.emailedCount
              ? `${(summary.issuedCount - summary.emailedCount).toLocaleString("en-IE")} not emailed yet`
              : "All issued receipts delivered"
          }
        />
      </div>

      {/* Filter & search bar */}
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          alignItems: "center",
          gap: 10,
          justifyContent: "space-between",
        }}
      >
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8, flex: "1 1 420px" }}>
          <div style={{ position: "relative", flex: "1 1 240px", maxWidth: 340 }}>
            <Search
              size={14}
              style={{
                position: "absolute",
                left: 11,
                top: "50%",
                transform: "translateY(-50%)",
                color: "var(--text-tertiary)",
                pointerEvents: "none",
              }}
            />
            <input
              type="search"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setLimit(PAGE_STEP);
              }}
              placeholder={`Search ${memberLabel.toLowerCase()}, receipt #, or item...`}
              aria-label="Search payments and receipts"
              style={{ width: "100%", paddingLeft: 32 }}
            />
          </div>

          <select
            value={year}
            onChange={(e) => {
              setYear(e.target.value);
              setLimit(PAGE_STEP);
            }}
            aria-label="Filter by year"
          >
            <option value="all">All years</option>
            {years.map((y) => (
              <option key={y} value={String(y)}>
                {y === thisYear ? `This year (${y})` : String(y)}
              </option>
            ))}
          </select>

          <select
            value={method}
            onChange={(e) => {
              setMethod(e.target.value);
              setLimit(PAGE_STEP);
            }}
            aria-label="Filter by payment method"
          >
            <option value="all">All methods</option>
            {methods.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>

          <select
            value={receiptFilter}
            onChange={(e) => {
              setReceiptFilter(e.target.value as ReceiptFilter);
              setLimit(PAGE_STEP);
            }}
            aria-label="Filter by receipt status"
          >
            <option value="all">All statuses</option>
            <option value="with_receipt">Has receipt</option>
            <option value="not_emailed">Receipt not emailed</option>
            <option value="needs_receipt">Needs receipt</option>
            <option value="refunded_void">Refunded, cancelled or void</option>
          </select>

          {hasFilters && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setQuery("");
                setYear("all");
                setMethod("all");
                setReceiptFilter("all");
                setLimit(PAGE_STEP);
              }}
            >
              Clear
            </Button>
          )}
        </div>

        <Button variant="outline" size="md" onClick={exportCsv} disabled={filtered.length === 0}>
          <FileSpreadsheet size={14} /> Export CSV ({filtered.length})
        </Button>
      </div>

      {/* Ledger table */}
      {rows.length === 0 ? (
        <div className="dt-wrap">
          <div className="dt-empty">No payments or receipts recorded yet.</div>
        </div>
      ) : (
        <div className="dt-wrap">
          <table className="dt">
            <thead>
              <tr>
                <th>Date</th>
                <th>{memberLabel}</th>
                <th>For</th>
                <th>Method</th>
                <th className="dt-num">Amount</th>
                <th>Receipt</th>
              </tr>
            </thead>
            <tbody>
              {visible.length === 0 && (
                <tr>
                  <td colSpan={6} className="dt-muted" style={{ padding: "24px 14px", textAlign: "center" }}>
                    No payments match the current filters.
                  </td>
                </tr>
              )}
              {visible.map((r) => (
                <tr key={r.key}>
                  <td className="dt-nowrap">{r.date}</td>
                  <td>
                    <div className="dt-cell">
                      {r.clientId != null ? (
                        <Link href={`/clients/${r.clientId}`} className="dt-title" style={{ color: "var(--text-primary)" }}>
                          {r.clientName}
                        </Link>
                      ) : (
                        <span className="dt-title">{r.clientName}</span>
                      )}
                      {r.clientEmail && <span className="dt-meta">{r.clientEmail}</span>}
                    </div>
                  </td>
                  <td>
                    <div className="dt-cell">
                      <span className="dt-title">{r.what}</span>
                      {r.state !== "paid" && (
                        <span className="dt-meta">
                          <Badge tone={STATE_TONE[r.state]}>{r.stateLabel}</Badge>
                          {r.refunded && <span>{r.refunded} refunded</span>}
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="dt-muted dt-nowrap">{r.method || "-"}</td>
                  <td className="dt-num dt-nowrap">{r.amount}</td>
                  <td>
                    {r.receipt ? (
                      <div className="dt-cell">
                        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                          <span className="dt-mono">{r.receipt.number}</span>
                          {r.emailedDate ? (
                            <span
                              style={{
                                display: "inline-flex",
                                alignItems: "center",
                                gap: 3,
                                fontSize: 11.5,
                                color: "var(--success)",
                              }}
                              title={`Emailed ${r.emailedDate}`}
                            >
                              <Check size={12} /> Emailed {r.emailedDate}
                            </span>
                          ) : r.state !== "void" ? (
                            <span style={{ fontSize: 11.5, color: "var(--text-tertiary)" }}>Not emailed</span>
                          ) : null}
                        </div>
                        <span className="dt-meta">
                          <a href={`/api/receipts/${r.receipt.id}/pdf`} download>
                            <Download size={13} /> PDF
                          </a>
                          {emailReady && r.clientEmail && r.state !== "void" && (
                            <EmailReceiptButton id={r.receipt.id} number={r.receipt.number} alreadySent={r.emailedAt != null} />
                          )}
                        </span>
                      </div>
                    ) : r.issuable ? (
                      <div className="dt-cell">
                        <span className="dt-muted">{r.noReceipt ?? "No receipt issued"}</span>
                        <span className="dt-meta">
                          <IssueLedgerReceiptButton rowKey={r.key} />
                        </span>
                      </div>
                    ) : (
                      <span className="dt-muted">{r.noReceipt ?? "No receipt"}</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {filtered.length > visible.length && (
        <div style={{ display: "flex", justifyContent: "center", gap: 10 }}>
          <Button variant="outline" size="sm" onClick={() => setLimit((n) => n + PAGE_STEP)}>
            Show more ({filtered.length - visible.length} remaining)
          </Button>
          <Button variant="ghost" size="sm" onClick={() => setLimit(filtered.length)}>
            Show all ({filtered.length})
          </Button>
        </div>
      )}
    </div>
  );
}

function KpiCard({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div
      style={{
        background: "var(--surface-1)",
        border: "1px solid var(--hairline)",
        borderRadius: "var(--radius-lg)",
        padding: "16px 18px",
        display: "grid",
        gap: 4,
      }}
    >
      <div style={{ fontSize: 12.5, color: "var(--text-secondary)", fontWeight: 500 }}>{label}</div>
      <div
        className="tabular"
        style={{
          fontFamily: "var(--font-heading), sans-serif",
          fontSize: 24,
          fontWeight: 600,
          letterSpacing: "-0.02em",
          color: "var(--text-primary)",
          lineHeight: 1.2,
        }}
      >
        {value}
      </div>
      <div style={{ fontSize: 12, color: "var(--text-tertiary)" }}>{sub}</div>
    </div>
  );
}

function IssueLedgerReceiptButton({ rowKey }: { rowKey: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  async function issue() {
    setBusy(true);
    try {
      const res = await fetch("/api/receipts/issue", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key: rowKey }),
      });
      const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: string; number?: string } | null;
      if (res.ok && body?.ok) {
        toast.success(`Receipt ${body.number ?? ""} issued.`);
        router.refresh();
      } else {
        toast.error(body?.error || "The receipt could not be issued.");
      }
    } catch {
      toast.error("The receipt could not be issued.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Button variant="ghost" size="sm" onClick={issue} loading={busy}>
      {!busy && <FileText size={13} />} Issue receipt
    </Button>
  );
}

function EmailReceiptButton({ id, number, alreadySent }: { id: number; number: string; alreadySent: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  async function send() {
    setBusy(true);
    try {
      const res = await fetch(`/api/receipts/${id}/email`, { method: "POST" });
      const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: string; to?: string | null } | null;
      if (res.ok && body?.ok) {
        toast.success(`Receipt ${number} sent${body.to ? ` to ${body.to}` : ""}.`);
        router.refresh();
      } else {
        toast.error(body?.error || "The receipt could not be sent.");
      }
    } catch {
      toast.error("The receipt could not be sent.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Button variant="ghost" size="sm" onClick={send} loading={busy}>
      {!busy && <Mail size={13} />} {alreadySent ? "Resend" : "Email"}
    </Button>
  );
}
