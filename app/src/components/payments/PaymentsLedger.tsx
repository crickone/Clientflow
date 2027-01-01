"use client";

import Link from "next/link";
import { useMemo, useState, type CSSProperties } from "react";
import { useRouter } from "next/navigation";
import { Check, Download, FileSpreadsheet, FileText, Mail, Search } from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { SortHeaderBtn } from "@/components/ui/SortHeaderBtn";
import { formatCents, ledgerCsv, ledgerSummary, type ReceiptState } from "@/lib/receipts/model";
import { parseSortableValue, type SortDir } from "@/lib/ui/tableSort";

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
type LedgerSortKey = "date" | "client" | "what" | "method" | "amount" | "receipt";

const PAGE_STEP = 100;

function defaultLedgerDir(key: LedgerSortKey): SortDir {
  return key === "date" || key === "amount" ? "desc" : "asc";
}

function rowDateMs(dateStr: string): number {
  const parsed = parseSortableValue(dateStr);
  return parsed.kind === "date" ? parsed.value : 0;
}

export function PaymentsLedger({
  rows,
  thisYear,
  emailReady,
  memberLabel,
  currency = "EUR",
  locale = "en-IE",
}: {
  rows: LedgerRowView[];
  thisYear: number;
  emailReady: boolean;
  memberLabel: string;
  currency?: string;
  locale?: string;
}) {
  const [query, setQuery] = useState("");
  const [year, setYear] = useState<string>("all");
  const [method, setMethod] = useState<string>("all");
  const [receiptFilter, setReceiptFilter] = useState<ReceiptFilter>("all");
  const [limit, setLimit] = useState<number>(PAGE_STEP);
  const [sortKey, setSortKey] = useState<LedgerSortKey | null>(null);
  const [sortDir, setSortDir] = useState<SortDir>("desc");

  function toggleSort(key: LedgerSortKey) {
    if (sortKey === key) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDir(defaultLedgerDir(key));
    }
  }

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

  const sorted = useMemo(() => {
    if (!sortKey) return filtered;
    const mult = sortDir === "asc" ? 1 : -1;
    const copy = [...filtered];
    copy.sort((a, b) => {
      switch (sortKey) {
        case "date": {
          const d = rowDateMs(a.date) - rowDateMs(b.date);
          if (d !== 0) return d * mult;
          return a.date.localeCompare(b.date) * mult;
        }
        case "client":
          return a.clientName.localeCompare(b.clientName, undefined, { sensitivity: "base" }) * mult;
        case "what":
          return a.what.localeCompare(b.what, undefined, { sensitivity: "base" }) * mult;
        case "method":
          return a.method.localeCompare(b.method, undefined, { sensitivity: "base" }) * mult;
        case "amount":
          return (a.amountCents - b.amountCents) * mult;
        case "receipt": {
          const ar = a.receipt?.number ?? "";
          const br = b.receipt?.number ?? "";
          if (!ar && !br) return 0;
          if (!ar) return 1;
          if (!br) return -1;
          return ar.localeCompare(br, undefined, { numeric: true, sensitivity: "base" }) * mult;
        }
      }
    });
    return copy;
  }, [filtered, sortKey, sortDir]);

  const summary = useMemo(() => ledgerSummary(filtered), [filtered]);
  const visible = useMemo(() => sorted.slice(0, limit), [sorted, limit]);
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
      currency,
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

  const selectStyle: CSSProperties = {
    height: 38,
    padding: "0 34px 0 12px",
    borderRadius: 10,
    background: "var(--surface-1)",
    border: "1px solid var(--hairline)",
    color: "var(--text-primary)",
    fontSize: 14.5,
    fontFamily: "inherit",
    cursor: "pointer",
  };

  return (
    <div style={{ display: "grid", gap: 18 }}>
      {/* Standard KPI figure strip (matches /vouchers and commerce pages) */}
      <div className="vh-figures" style={{ marginBottom: 0 }}>
        <div className="vh-fig">
          <span className="vh-fig-label">Net collected</span>
          <span className="vh-fig-value">{formatCents(summary.netCents, currency, locale)}</span>
          <span className="vh-fig-note">
            {summary.refundedCents > 0
              ? `${formatCents(summary.refundedCents, currency, locale)} refunded in selection`
              : "Excludes voucher and package redemptions"}
          </span>
        </div>
        <div className="vh-fig">
          <span className="vh-fig-label">Transactions</span>
          <span className="vh-fig-value">{summary.totalCount.toLocaleString(locale)}</span>
          <span className="vh-fig-note">{hasFilters ? "Matching current filters" : "All recorded payments and sales"}</span>
        </div>
        <div className="vh-fig">
          <span className="vh-fig-label">Receipts issued</span>
          <span className="vh-fig-value">{summary.issuedCount.toLocaleString(locale)}</span>
          <span className="vh-fig-note">
            {summary.unissuedCount > 0
              ? `${summary.unissuedCount.toLocaleString(locale)} eligible without receipt`
              : "Every eligible payment numbered"}
          </span>
        </div>
        <div className="vh-fig">
          <span className="vh-fig-label">Receipts emailed</span>
          <span className="vh-fig-value">
            {summary.emailedCount.toLocaleString(locale)} / {summary.issuedCount.toLocaleString(locale)}
          </span>
          <span className="vh-fig-note">
            {summary.issuedCount > summary.emailedCount
              ? `${(summary.issuedCount - summary.emailedCount).toLocaleString(locale)} not emailed yet`
              : "All issued receipts delivered"}
          </span>
        </div>
      </div>

      {/* Filter & search toolbar (matches .vh-tools / .vh-search) */}
      <div className="vh-tools" style={{ marginBottom: 0, justifyContent: "space-between" }}>
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10, flex: "1 1 460px" }}>
          <label className="vh-search">
            <Search size={15} aria-hidden />
            <input
              type="search"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setLimit(PAGE_STEP);
              }}
              placeholder={`Search ${memberLabel.toLowerCase()}, receipt #, or item`}
              aria-label="Search payments and receipts"
            />
          </label>

          <select
            value={year}
            onChange={(e) => {
              setYear(e.target.value);
              setLimit(PAGE_STEP);
            }}
            aria-label="Filter by year"
            style={selectStyle}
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
            style={selectStyle}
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
            style={selectStyle}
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
          <table className="dt" data-sort-managed="true">
            <thead>
              <tr>
                <th aria-sort={sortKey === "date" ? (sortDir === "asc" ? "ascending" : "descending") : "none"}>
                  <SortHeaderBtn label="Date" active={sortKey === "date"} dir={sortDir} onToggle={() => toggleSort("date")} />
                </th>
                <th aria-sort={sortKey === "client" ? (sortDir === "asc" ? "ascending" : "descending") : "none"}>
                  <SortHeaderBtn label={memberLabel} active={sortKey === "client"} dir={sortDir} onToggle={() => toggleSort("client")} />
                </th>
                <th aria-sort={sortKey === "what" ? (sortDir === "asc" ? "ascending" : "descending") : "none"}>
                  <SortHeaderBtn label="For" active={sortKey === "what"} dir={sortDir} onToggle={() => toggleSort("what")} />
                </th>
                <th aria-sort={sortKey === "method" ? (sortDir === "asc" ? "ascending" : "descending") : "none"}>
                  <SortHeaderBtn label="Method" active={sortKey === "method"} dir={sortDir} onToggle={() => toggleSort("method")} />
                </th>
                <th className="dt-num" aria-sort={sortKey === "amount" ? (sortDir === "asc" ? "ascending" : "descending") : "none"}>
                  <SortHeaderBtn label="Amount" active={sortKey === "amount"} dir={sortDir} onToggle={() => toggleSort("amount")} />
                </th>
                <th aria-sort={sortKey === "receipt" ? (sortDir === "asc" ? "ascending" : "descending") : "none"}>
                  <SortHeaderBtn label="Receipt" active={sortKey === "receipt"} dir={sortDir} onToggle={() => toggleSort("receipt")} />
                </th>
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
                        <div style={{ display: "inline-flex", alignItems: "center", gap: 8, flexWrap: "nowrap" }}>
                          <span className="dt-mono" style={{ fontFamily: "var(--font-mono), ui-monospace, monospace" }}>
                            {r.receipt.number}
                          </span>
                          {r.emailedDate ? (
                            <span
                              style={{
                                display: "inline-flex",
                                alignItems: "center",
                                gap: 3,
                                fontSize: 12.5,
                                color: "var(--success)",
                              }}
                              title={`Emailed ${r.emailedDate}`}
                            >
                              <Check size={12} /> Emailed {r.emailedDate}
                            </span>
                          ) : r.state !== "void" ? (
                            <span style={{ fontSize: 12.5, color: "var(--text-tertiary)" }}>Not emailed</span>
                          ) : null}
                        </div>
                        <span className="dt-meta">
                          <a
                            href={`/api/receipts/${r.receipt.id}/pdf`}
                            download
                            className="btn btn--ghost btn--sm"
                          >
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
