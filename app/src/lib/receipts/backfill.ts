import type { Database as BetterSqlite3 } from "better-sqlite3";

/**
 * One-time numbering of everything paid before receipts existed (tenant
 * migration 0013). Raw SQL on the tenant's own connection, so it can run
 * inside the migration runner at boot. The same rows get a receipt as would
 * have at the time they were paid:
 *  - cash, card or bank transfer payments over 0 that are not an online
 *    order's own payment row,
 *  - paid online offer orders and online voucher orders (refunded ones too:
 *    their receipt shows Refunded),
 *  - gift vouchers sold at the desk (cancelled ones too: their receipt shows
 *    Cancelled).
 * They are numbered in the order they were paid, oldest first, after any
 * receipt already issued. A row that already has a receipt is skipped, so a
 * second run issues nothing. Returns how many receipts it issued.
 */
export function backfillReceipts(sqlite: BetterSqlite3, now = Date.now()): number {
  type Row = { kind: "payment" | "offer_order" | "voucher_order" | "gift_voucher"; id: number; at: number; clientId: number | null; cents: number };
  const rows: Row[] = [];
  const add = (kind: Row["kind"], list: Array<{ id: number; at: number; client_id: number | null; cents: number }>) => {
    for (const r of list) rows.push({ kind, id: r.id, at: Number(r.at) || 0, clientId: r.client_id ?? null, cents: Math.round(Number(r.cents)) });
  };
  add(
    "payment",
    sqlite
      .prepare(
        `SELECT p.id, p.created_at AS at, p.client_id, round(p.amount_eur * 100) AS cents FROM payments p
         WHERE p.payment_method IN ('cash', 'card', 'bank_transfer') AND p.amount_eur > 0
           AND coalesce(p.notes, '') NOT LIKE 'Online:%'
           AND NOT EXISTS (SELECT 1 FROM offer_orders o WHERE o.payment_id = p.id)
           AND NOT EXISTS (SELECT 1 FROM receipts r WHERE r.payment_id = p.id)`,
      )
      .all() as never,
  );
  add(
    "offer_order",
    sqlite
      .prepare(
        `SELECT o.id, coalesce(o.paid_at, o.created_at) AS at, o.client_id, o.amount_cents AS cents FROM offer_orders o
         WHERE o.status IN ('paid', 'refunded') AND o.paid_at IS NOT NULL
           AND NOT EXISTS (SELECT 1 FROM receipts r WHERE r.offer_order_id = o.id)`,
      )
      .all() as never,
  );
  add(
    "voucher_order",
    sqlite
      .prepare(
        `SELECT v.id, coalesce(v.paid_at, v.created_at) AS at, v.value_cents AS cents,
           (SELECT CASE WHEN count(*) = 1 THEN min(c.id) END FROM clients c WHERE lower(c.email) = lower(trim(v.buyer_email))) AS client_id
         FROM voucher_orders v
         WHERE v.status IN ('paid', 'refunded')
           AND NOT EXISTS (SELECT 1 FROM receipts r WHERE r.voucher_order_id = v.id)`,
      )
      .all() as never,
  );
  add(
    "gift_voucher",
    sqlite
      .prepare(
        `SELECT g.id, g.created_at AS at, g.purchaser_client_id AS client_id, round(g.value_eur * 100) AS cents FROM gift_vouchers g
         WHERE g.source = 'staff' AND g.value_eur > 0
           AND NOT EXISTS (SELECT 1 FROM receipts r WHERE r.gift_voucher_id = g.id)`,
      )
      .all() as never,
  );
  const order: Record<Row["kind"], number> = { payment: 0, offer_order: 1, voucher_order: 2, gift_voucher: 3 };
  rows.sort((a, b) => a.at - b.at || order[a.kind] - order[b.kind] || a.id - b.id);
  const column: Record<Row["kind"], string> = { payment: "payment_id", offer_order: "offer_order_id", voucher_order: "voucher_order_id", gift_voucher: "gift_voucher_id" };
  const insert = new Map((Object.keys(column) as Row["kind"][]).map((k) => [k, sqlite.prepare(`INSERT INTO receipts (number, ${column[k]}, client_id, issued_at, total_cents, paid_at) VALUES (?, ?, ?, ?, ?, ?)`)]));
  const number = sqlite.prepare("UPDATE receipts SET number = 'R-' || printf('%06d', id) WHERE id = ?");
  for (const r of rows) {
    const info = insert.get(r.kind)!.run(`pending-${r.kind}:${r.id}`, r.id, r.clientId, now, r.cents, r.at || null);
    number.run(info.lastInsertRowid);
  }
  return rows.length;
}

/**
 * backfillReceipts in its own savepoint (all or nothing), never throwing: a
 * failure is logged and the business's DB still opens. Run by migration 0013
 * and again on every open of a business's DB (lib/db/tenant.ts), so a
 * backfill that failed once heals on the next boot. Cheap: each query skips
 * rows that already have a receipt.
 */
export function healReceipts(sqlite: BetterSqlite3): number {
  try {
    const n = sqlite.transaction(() => backfillReceipts(sqlite))();
    if (n > 0) console.log(`[receipts] issued ${n} missing receipt(s)`);
    return n;
  } catch (err) {
    console.error("[receipts] backfill failed:", err);
    return 0;
  }
}
