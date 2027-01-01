"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Download, FileText, Mail } from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";

export interface PaymentRowView {
  key: string;
  /** "12 Mar 2026" */
  date: string;
  year: number;
  what: string;
  method: string;
  amount: string;
  refunded: string | null;
  state: "paid" | "part_refunded" | "refunded" | "cancelled" | "void";
  stateLabel: string;
  receipt: { id: number; number: string } | null;
  noReceipt: string | null;
  /** Should have a receipt and has none: staff can issue it. */
  issuable: boolean;
}

const STATE_TONE = { paid: "neutral", part_refunded: "warning", refunded: "danger", cancelled: "danger", void: "danger" } as const;

/**
 * The client's Payments tab: every payment, online order and voucher sale,
 * each with its receipt to download or email, and every receipt for a year
 * in one zip.
 */
export function ClientPayments({ clientId, rows, thisYear, hasEmail }: { clientId: number; rows: PaymentRowView[]; thisYear: number; hasEmail: boolean }) {
  const [year, setYear] = useState<string>("all");
  const shown = useMemo(() => (year === "all" ? rows : rows.filter((r) => r.year === Number(year))), [rows, year]);
  const receiptCount = shown.filter((r) => r.receipt).length;
  const zipHref = `/api/clients/${clientId}/receipts.zip${year === "all" ? "" : `?year=${year}`}`;

  if (rows.length === 0) return <div className="dt-wrap"><div className="dt-empty">No payments recorded.</div></div>;

  return (
    <div style={{ display: "grid", gap: 12 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", justifyContent: "flex-end" }}>
        <select value={year} onChange={(e) => setYear(e.target.value)} aria-label="Year">
          <option value="all">All years</option>
          <option value={String(thisYear)}>This year ({thisYear})</option>
          <option value={String(thisYear - 1)}>Last year ({thisYear - 1})</option>
        </select>
        {receiptCount > 0 ? (
          <a className="btn btn--outline btn--md" href={zipHref} download>
            <Download size={14} /> Download all receipts ({receiptCount})
          </a>
        ) : (
          <Button variant="outline" disabled>
            <Download size={14} /> Download all receipts
          </Button>
        )}
      </div>
      <div className="dt-wrap">
        <table className="dt">
          <thead>
            <tr>
              <th>Date</th>
              <th>For</th>
              <th>Method</th>
              <th className="dt-num">Amount</th>
              <th>Receipt</th>
            </tr>
          </thead>
          <tbody>
            {shown.length === 0 && (
              <tr>
                <td colSpan={5} className="dt-muted">No payments in {year}.</td>
              </tr>
            )}
            {shown.map((r) => (
              <tr key={r.key}>
                <td className="dt-nowrap">{r.date}</td>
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
                <td className="dt-muted">{r.method}</td>
                <td className="dt-num">{r.amount}</td>
                <td>
                  {r.receipt ? (
                    <div className="dt-cell">
                      <span className="dt-mono">{r.receipt.number}</span>
                      <span className="dt-meta">
                        <a href={`/api/receipts/${r.receipt.id}/pdf`} download className="btn btn--ghost btn--sm">
                          <Download size={13} /> Download receipt
                        </a>
                        {hasEmail && r.state !== "void" && <EmailReceipt id={r.receipt.id} number={r.receipt.number} />}
                      </span>
                    </div>
                  ) : r.issuable ? (
                    <div className="dt-cell">
                      <span className="dt-muted">{r.noReceipt ?? "No receipt issued"}</span>
                      <span className="dt-meta">
                        <IssueReceipt clientId={clientId} rowKey={r.key} />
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
    </div>
  );
}

function IssueReceipt({ clientId, rowKey }: { clientId: number; rowKey: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  async function issue() {
    setBusy(true);
    try {
      const res = await fetch(`/api/clients/${clientId}/receipts/issue`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key: rowKey }),
      });
      const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: string; number?: string } | null;
      if (res.ok && body?.ok) {
        toast.success(`Receipt ${body.number ?? ""} issued.`);
        router.refresh();
      } else toast.error(body?.error || "The receipt could not be issued.");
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

function EmailReceipt({ id, number }: { id: number; number: string }) {
  const [busy, setBusy] = useState(false);
  async function send() {
    setBusy(true);
    try {
      const res = await fetch(`/api/receipts/${id}/email`, { method: "POST" });
      const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: string; to?: string | null } | null;
      if (res.ok && body?.ok) toast.success(`Receipt ${number} sent${body.to ? ` to ${body.to}` : ""}.`);
      else toast.error(body?.error || "The receipt could not be sent.");
    } catch {
      toast.error("The receipt could not be sent.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Button variant="ghost" size="sm" onClick={send} loading={busy}>
      {!busy && <Mail size={13} />} Email receipt
    </Button>
  );
}
