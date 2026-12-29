import { NextResponse, type NextRequest } from "next/server";
import { and, gte, lte } from "drizzle-orm";
import { db, schema } from "@/lib/db";
import { formatDate } from "@/lib/utils";
import { guard } from "@/lib/api/guard";
import { csvEscape } from "@/lib/csv";
import { isMoneyReceived } from "@/lib/dashboard/metrics/finance";
import {
  exportPayrollCsv,
  exportQuickBooksCsv,
  exportXeroInvoicesCsv,
  type LedgerReceiptRow,
} from "@/lib/ecosystem/accountingExport";
import { formatRegionalMajor, regionalDateIso } from "@/lib/locale/region";
import { getTenantRegion } from "@/lib/locale/regionStore";
import { receivedRowsForDays } from "@/lib/money/received";
import { businessPaymentHistory } from "@/lib/receipts/store";
import { payrollMetrics } from "@/lib/staff";

export const dynamic = "force-dynamic";

function rows(headers: string[], data: (string | number | null)[][]) {
  const lines = [headers.map(csvEscape).join(",")];
  for (const row of data) lines.push(row.map(csvEscape).join(","));
  return lines.join("\n");
}

export async function GET(req: NextRequest) {
  // Membership-validated admin (getSessionUser's legacy users.role could pass an
  // ex-admin whose per-tenant role is now staff, exporting the default tenant's
  // full clients/payments CSV — see audit TEN-5).
  const denied = await guard("admin");
  if (denied) return denied;

  const url = req.nextUrl;
  const type = url.searchParams.get("type") ?? "";
  const start = url.searchParams.get("start") ?? "";
  const end = url.searchParams.get("end") ?? "";
  const region = getTenantRegion();

  // Sanitize reflected params before they land in the Content-Disposition header.
  const safe = (s: string) => s.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 40);
  let body = "";
  let filename = `${safe(type)}-${safe(start)}-${safe(end)}.csv`;

  if (type === "appointments") {
    const appts = db
      .select()
      .from(schema.appointments)
      .where(
        and(
          gte(schema.appointments.date, start),
          lte(schema.appointments.date, end),
        ),
      )
      .all();
    const clients = new Map(
      db.select().from(schema.clients).all().map((c) => [c.id, c]),
    );
    const therapyMap = new Map(
      db.select().from(schema.therapies).all().map((t) => [t.id, t]),
    );
    body = rows(
      ["Date", "Time", "Client", "Therapies", "Status", "Price"],
      appts.map((a) => {
        const c = clients.get(a.clientId);
        const tids: number[] = JSON.parse(a.therapyIds || "[]");
        return [
          a.date,
          `${a.startTime}-${a.endTime}`,
          c ? `${c.firstName} ${c.lastName}` : "—",
          tids.map((id) => therapyMap.get(id)?.name ?? "").filter(Boolean).join(" / "),
          a.status,
          a.totalPriceEur,
        ];
      }),
    );
  } else if (type === "clients") {
    const all = db.select().from(schema.clients).all();
    body = rows(
      [
        "Name",
        "Email",
        "Phone",
        "Date of birth",
        "GDPR consent",
        "Created",
      ],
      all.map((c) => [
        `${c.firstName} ${c.lastName}`,
        c.email ?? "",
        c.phone,
        c.dateOfBirth ?? "",
        c.gdprConsent ? "yes" : "no",
        formatDate(c.createdAt),
      ]),
    );
    filename = `clients.csv`;
  } else if (type === "revenue") {
    // Money received: cash, card and bank payments plus gift vouchers sold, in tenant local days.
    const isoDay = /^\d{4}-\d{2}-\d{2}$/;
    const received = isoDay.test(start) && isoDay.test(end) ? receivedRowsForDays(start, end).filter((r) => isMoneyReceived(r.method)) : [];
    const totals = new Map<string, { day: string; method: string; total: number }>();
    for (const r of received) {
      const day = regionalDateIso(r.atMs, region);
      const key = `${day}|${r.method}`;
      const cur = totals.get(key) ?? { day, method: r.method, total: 0 };
      cur.total += r.amount;
      totals.set(key, cur);
    }
    const series = [...totals.values()].sort((x, y) => x.day.localeCompare(y.day) || x.method.localeCompare(y.method));
    body = rows(
      ["Date", "Payment method", "Total"],
      series.map((r) => [r.day, r.method, formatRegionalMajor(Math.round(r.total * 100) / 100, region, { alwaysShowDecimals: true })]),
    );
  } else if (type === "xero" || type === "quickbooks") {
    const isoDay = /^\d{4}-\d{2}-\d{2}$/;
    const rawVat = url.searchParams.get("vatBp");
    const vatParam = rawVat !== null ? Number(rawVat) : region.defaultTaxRateBp;
    const taxRateBp = Number.isFinite(vatParam) && vatParam >= 0 && vatParam <= 3000 ? Math.round(vatParam) : region.defaultTaxRateBp;
    const ledgerRows: LedgerReceiptRow[] =
      isoDay.test(start) && isoDay.test(end)
        ? businessPaymentHistory(db)
            .filter((r) => {
              if (!r.isRevenue || r.state === "void" || r.state === "refunded") return false;
              const day = regionalDateIso(r.atMs, region);
              return day >= start && day <= end;
            })
            .map((r) => ({
              receiptNumber: r.receipt?.number ?? `PAY-${r.key.replace(/[^A-Za-z0-9-]/g, "-")}`,
              dateIso: regionalDateIso(r.atMs, region),
              customerName: r.clientName || "Walk-in client",
              customerEmail: r.clientEmail,
              description: r.what || "Studio Services",
              grossCents: Math.max(0, r.amountCents - r.refundedCents),
              taxRateBp,
              currency: region.currency,
            }))
        : [];
    body = type === "xero" ? exportXeroInvoicesCsv(ledgerRows) : exportQuickBooksCsv(ledgerRows);
    filename = `${type}-invoices-${safe(start)}-${safe(end)}.csv`;
  } else if (type === "payroll") {
    const isoDay = /^\d{4}-\d{2}-\d{2}$/;
    const payrollRows = isoDay.test(start) && isoDay.test(end) ? payrollMetrics(start, end) : [];
    body = exportPayrollCsv(payrollRows, start, end, region.currency);
    filename = `payroll-${safe(start)}-${safe(end)}.csv`;
  } else {
    return new Response("Unknown type", { status: 400 });
  }

  return new Response(body, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
    },
  });
}
