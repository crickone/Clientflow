import "server-only";

import { like, or, sql } from "drizzle-orm";
import { tdb } from "@/lib/agents/toolKit";
import { clients } from "@/lib/db/schema";

/**
 * Small lookups the tools in tools.{appointments,classes,clients,coaching,memberships,
 * messages,money,general}.ts share: a client by name, a plan or package by title,
 * dates, euro amounts and the payment-method wording.
 */
export const DAY = 86_400_000;

export const iso = (d: Date) => d.toISOString().slice(0, 10);

export const eur = (n: number) => `€${n.toFixed(2)}`;

export function clientName(row: { firstName: string; lastName: string }) {
  return `${row.firstName} ${row.lastName}`.trim();
}

export type ClientMatch =
  | { id: number; name: string; email: string | null }
  | { ambiguous: string[] }
  | null;

export function findOneClient(db: ReturnType<typeof tdb>, name: string): ClientMatch {
  const term = name.trim();
  if (!term) return null;
  const q = `%${term}%`;
  const rows = db
    .select()
    .from(clients)
    .where(
      or(
        like(clients.firstName, q),
        like(clients.lastName, q),
        sql`(${clients.firstName} || ' ' || ${clients.lastName}) LIKE ${q}`,
      ),
    )
    .limit(6)
    .all();
  if (rows.length === 0) return null;
  if (rows.length > 1) {
    const exact = rows.filter((r) => clientName(r).toLowerCase() === term.toLowerCase());
    if (exact.length === 1) return { id: exact[0].id, name: clientName(exact[0]), email: exact[0].email };
    return { ambiguous: rows.map(clientName) };
  }
  return { id: rows[0].id, name: clientName(rows[0]), email: rows[0].email };
}

export type TitleMatch = { id: number; title: string } | { ambiguous: string[] } | null;

export function findByTitle(
  rows: { id: number; title: string }[],
  term: string,
): TitleMatch {
  if (rows.length === 0) return null;
  if (rows.length > 1) {
    const exact = rows.filter((r) => r.title.toLowerCase() === term.trim().toLowerCase());
    if (exact.length === 1) return { id: exact[0].id, title: exact[0].title };
    return { ambiguous: rows.map((r) => r.title) };
  }
  return { id: rows[0].id, title: rows[0].title };
}

export const num = (v: unknown, d: number): number => {
  const n = Number(v);
  return isFinite(n) ? n : d;
};

export const str = (v: unknown): string | null => {
  const s = v == null ? "" : String(v).trim();
  return s || null;
};

export function addMinutes(hm: string, min: number): string {
  const [h, m] = hm.split(":").map(Number);
  const t = ((h * 60 + m + min) % 1440 + 1440) % 1440;
  return `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`;
}

/** "paid by card" / "paid by bank transfer" / "paid in cash"; anything else reads as cash, as the booking default does. */
export function paidWords(method: string): string {
  return method === "card" ? "paid by card" : method === "bank_transfer" ? "paid by bank transfer" : "paid in cash";
}
