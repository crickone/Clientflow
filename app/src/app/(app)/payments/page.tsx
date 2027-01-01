import Link from "next/link";
import { Settings } from "lucide-react";

import { PageHeader } from "@/components/layout/PageHeader";
import { PaymentsLedger, type LedgerRowView } from "@/components/payments/PaymentsLedger";
import { getCurrentMembership } from "@/lib/auth";
import { getCurrentTenant, getCurrentTenantDb } from "@/lib/db/tenant";
import { isEmailConfigured } from "@/lib/email";
import { getTenantLocale } from "@/lib/locale/regionStore";
import { receiptsAutoEmailOn } from "@/lib/receipts/email";
import { STATE_LABEL } from "@/lib/receipts/model";
import { businessPaymentHistory } from "@/lib/receipts/store";
import { getVenueType } from "@/lib/settings";
import { getVocab } from "@/lib/vocabulary";

export const dynamic = "force-dynamic";

export default function PaymentsPage() {
  const tenant = getCurrentTenant();
  const isAdmin = getCurrentMembership()?.role === "admin";
  const vocab = getVocab(getVenueType());
  const autoEmailOn = receiptsAutoEmailOn(tenant.id);
  const emailReady = isEmailConfigured();
  const tl = getTenantLocale();
  const thisYear = tl.localYear(Date.now());

  const rows: LedgerRowView[] = businessPaymentHistory(getCurrentTenantDb()).map((r) => ({
    key: r.key,
    date: tl.formatShortDay(r.atMs),
    year: tl.localYear(r.atMs),
    clientId: r.clientId,
    clientName: r.clientName,
    clientEmail: r.clientEmail,
    what: r.what,
    method: r.method,
    amountCents: r.amountCents,
    refundedCents: r.refundedCents,
    amount: tl.formatCentsExact(r.amountCents),
    refunded: r.refundedCents > 0 ? tl.formatCentsExact(r.refundedCents) : null,
    state: r.state,
    stateLabel: STATE_LABEL[r.state],
    isRevenue: r.isRevenue,
    receipt: r.receipt,
    emailedAt: r.emailedAt,
    emailedDate: r.emailedAt != null ? tl.formatMonthDay(r.emailedAt) : null,
    noReceipt: r.noReceipt,
    issuable: r.issuable,
  }));

  return (
    <div className="app-page">
      <PageHeader
        eyebrow="Commerce"
        title="Payments & receipts"
        subtitle={`Full payment history, sequential receipts and delivery status across all ${vocab.members.toLowerCase()}.`}
        actions={
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <span
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                height: 36,
                fontSize: 13,
                color: "var(--text-secondary)",
                padding: "0 12px",
                borderRadius: "var(--radius)",
                background: "var(--surface-1)",
                border: "1px solid var(--hairline)",
              }}
            >
              Auto-email receipts:{" "}
              <strong style={{ color: autoEmailOn ? "var(--success)" : "var(--text-tertiary)", fontWeight: 600 }}>
                {autoEmailOn ? "On" : "Off"}
              </strong>
            </span>
            {isAdmin && (
              <Link href="/settings/business" className="btn btn--outline btn--md">
                <Settings size={14} /> Receipt settings
              </Link>
            )}
          </div>
        }
      />

      <PaymentsLedger
        rows={rows}
        thisYear={thisYear}
        emailReady={emailReady}
        memberLabel={vocab.member}
        currency={tl.currency}
        locale={tl.locale}
      />
    </div>
  );
}
