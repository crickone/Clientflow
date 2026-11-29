import { NextResponse, type NextRequest } from "next/server";
import { and, gte, lte } from "drizzle-orm";
import { db, schema } from "@/lib/db";
import { formatDate, formatEur } from "@/lib/utils";
import { guard } from "@/lib/api/guard";
import { csvEscape } from "@/lib/csv";
import { isMoneyReceived } from "@/lib/dashboard/metrics/finance";
import { receivedRowsForDays } from "@/lib/money/received";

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
    // Money received: cash, card and bank payments plus gift vouchers sold, on Irish days.
    const isoDay = /^\d{4}-\d{2}-\d{2}$/;
    const received = isoDay.test(start) && isoDay.test(end) ? receivedRowsForDays(start, end).filter((r) => isMoneyReceived(r.method)) : [];
    const totals = new Map<string, { day: string; method: string; total: number }>();
    for (const r of received) {
      const day = new Date(r.atMs).toISOString().slice(0, 10);
      const key = `${day}|${r.method}`;
      const cur = totals.get(key) ?? { day, method: r.method, total: 0 };
      cur.total += r.amount;
      totals.set(key, cur);
    }
    const series = [...totals.values()].sort((x, y) => x.day.localeCompare(y.day) || x.method.localeCompare(y.method));
    body = rows(
      ["Date", "Payment method", "Total"],
      series.map((r) => [r.day, r.method, formatEur(Math.round(r.total * 100) / 100)]),
    );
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
