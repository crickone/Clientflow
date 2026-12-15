import "server-only";

import { controlSqlite } from "@/lib/db/control";

/**
 * Deep Prepaid Credits Ledger module.
 *
 * Three products sell prepaid credits — email sends (@/lib/email/credits),
 * AI usage (@/lib/ai/creditsLedger), and voice minutes (@/lib/voice/credits).
 * This module owns every shared money-safety and control-plane invariant once:
 *   - Atomic read -> compute -> guard -> balance write + audit ledger row
 *   - Positive-cent grant & spend validation
 *   - Auto-topup config get/set + single-read threshold notification (via a
 *     registered hook, avoiding circular imports with creditTopup)
 *   - Admin suspension kill-switch get/set
 *   - Newest-first audit ledger listing
 */

export type CreditProduct = "ai" | "email" | "voice";

export interface AutoTopupConfig {
  enabled: boolean;
  thresholdCents: number;
  amountCents: number;
}

export interface PrepaidLedgerRow {
  id: number;
  tenantId: number;
  deltaCents: number;
  reason: string;
  balanceAfterCents: number;
  note: string | null;
  createdAt: number;
  extras: Record<string, unknown>;
}

const IDENT = /^[a-z_][a-z0-9_]*$/;
function ident(name: string): string {
  if (!IDENT.test(name)) throw new Error(`Unsafe SQL identifier: ${name}`);
  return name;
}

export interface PrepaidLedgerSpec {
  product: CreditProduct;
  balanceTable: string;
  ledgerTable: string;
  suspendedColumn: string;
  ledgerExtras?: readonly string[];
  allowNegative?: boolean;
  maxAutoTopupCents?: number;
  insufficient: (balanceCents: number, wouldBeCents: number) => Error;
}

export interface PrepaidLedger {
  readonly product: CreditProduct;
  getBalanceCents(tenantId: number): number;
  mutate(
    tenantId: number,
    deltaCents: number,
    reason: string,
    opts?: { note?: string | null; extras?: readonly unknown[] },
  ): number;
  grant(
    tenantId: number,
    cents: number,
    actor: string,
    reason?: "topup" | "adjustment" | "auto_topup",
    opts?: { extras?: readonly unknown[] },
  ): number;
  spend(
    tenantId: number,
    cents: number,
    reason: string,
    opts?: { note?: string | null; extras?: readonly unknown[] },
  ): number;
  getAutoTopup(tenantId: number): AutoTopupConfig;
  setAutoTopup(tenantId: number, cfg: AutoTopupConfig): void;
  isSuspended(tenantId: number): boolean;
  setSuspended(tenantId: number, suspended: boolean): void;
  listLedger(tenantId: number, limit?: number): PrepaidLedgerRow[];
}

export type AutoTopupHook = (
  tenantId: number,
  product: CreditProduct,
  newBalanceCents: number,
  cfg: AutoTopupConfig,
) => void;

const productLedgers = new Map<CreditProduct, PrepaidLedger>();
let autoTopupHook: AutoTopupHook | null = null;

/** Called once by `billing/creditTopup.ts` so spends trigger auto-topups without circular imports. */
export function registerAutoTopupHandler(handler: AutoTopupHook): void {
  autoTopupHook = handler;
}

export function getRegisteredPrepaidLedger(product: CreditProduct): PrepaidLedger | undefined {
  return productLedgers.get(product);
}

const COLD_START_TABLES: Record<CreditProduct, { balance: string; ledger: string; extras?: readonly string[] }> = {
  ai: { balance: "ai_credits", ledger: "ai_credit_ledger" },
  email: { balance: "email_credits", ledger: "email_credit_ledger", extras: ["campaign_id"] },
  voice: { balance: "voice_credits", ledger: "voice_credit_ledger" },
};

/**
 * Grant credits for a product, delegating to its registered ledger (or using
 * the canonical table mapping on cold start before the product module loads).
 * Keeps `creditTopup.ts` strictly acyclic with the product credit modules.
 */
export function grantProductCredits(
  product: CreditProduct,
  tenantId: number,
  cents: number,
  actor: string,
  reason: "topup" | "adjustment" | "auto_topup" = "topup",
): number {
  const existing = productLedgers.get(product);
  if (existing) return existing.grant(tenantId, cents, actor, reason);
  if (!Number.isInteger(cents) || cents <= 0) {
    throw new Error("Grant amount must be a positive whole number of cents.");
  }
  const spec = COLD_START_TABLES[product];
  const extras = spec.extras ?? [];
  const ledgerCols = ["tenant_id", "delta_cents", "reason", ...extras, "balance_after_cents", "note"];
  return controlSqlite.transaction(() => {
    const row = controlSqlite
      .prepare(`SELECT balance_cents FROM ${spec.balance} WHERE tenant_id = ?`)
      .get(tenantId) as { balance_cents: number } | undefined;
    const next = (row?.balance_cents ?? 0) + cents;
    controlSqlite
      .prepare(
        `INSERT INTO ${spec.balance} (tenant_id, balance_cents, updated_at)
         VALUES (?, ?, unixepoch() * 1000)
         ON CONFLICT(tenant_id) DO UPDATE SET balance_cents = excluded.balance_cents, updated_at = excluded.updated_at`,
      )
      .run(tenantId, next);
    controlSqlite
      .prepare(`INSERT INTO ${spec.ledger} (${ledgerCols.join(", ")}) VALUES (${ledgerCols.map(() => "?").join(", ")})`)
      .run(tenantId, cents, reason, ...extras.map(() => null), next, actor);
    return next;
  })();
}

export function createPrepaidLedger(spec: PrepaidLedgerSpec): PrepaidLedger {
  const balanceTable = ident(spec.balanceTable);
  const ledgerTable = ident(spec.ledgerTable);
  const suspendedColumn = ident(spec.suspendedColumn);
  const extras = (spec.ledgerExtras ?? []).map(ident);
  const maxAutoTopupCents = spec.maxAutoTopupCents ?? 1_000_000;

  const selectBalanceSql = `SELECT balance_cents FROM ${balanceTable} WHERE tenant_id = ?`;
  const upsertBalanceSql = `INSERT INTO ${balanceTable} (tenant_id, balance_cents, updated_at)
     VALUES (?, ?, unixepoch() * 1000)
     ON CONFLICT(tenant_id) DO UPDATE SET
       balance_cents = excluded.balance_cents,
       updated_at = excluded.updated_at`;
  const ledgerCols = ["tenant_id", "delta_cents", "reason", ...extras, "balance_after_cents", "note"];
  const insertLedgerSql = `INSERT INTO ${ledgerTable} (${ledgerCols.join(", ")})
     VALUES (${ledgerCols.map(() => "?").join(", ")})`;

  const selectAutoTopupSql = `SELECT auto_topup_enabled, auto_topup_threshold_cents, auto_topup_amount_cents
     FROM ${balanceTable} WHERE tenant_id = ?`;
  const upsertAutoTopupSql = `INSERT INTO ${balanceTable} (tenant_id, auto_topup_enabled, auto_topup_threshold_cents, auto_topup_amount_cents, updated_at)
     VALUES (?, ?, ?, ?, unixepoch() * 1000)
     ON CONFLICT(tenant_id) DO UPDATE SET
       auto_topup_enabled = excluded.auto_topup_enabled,
       auto_topup_threshold_cents = excluded.auto_topup_threshold_cents,
       auto_topup_amount_cents = excluded.auto_topup_amount_cents,
       updated_at = excluded.updated_at`;

  const selectSuspendedSql = `SELECT ${suspendedColumn} AS suspended FROM ${balanceTable} WHERE tenant_id = ?`;
  const upsertSuspendedSql = `INSERT INTO ${balanceTable} (tenant_id, ${suspendedColumn}, updated_at)
     VALUES (?, ?, unixepoch() * 1000)
     ON CONFLICT(tenant_id) DO UPDATE SET
       ${suspendedColumn} = excluded.${suspendedColumn},
       updated_at = excluded.updated_at`;

  const listCols = ["id", "tenant_id", "delta_cents", "reason", ...extras, "balance_after_cents", "note", "created_at"];
  const listLedgerSql = `SELECT ${listCols.join(", ")} FROM ${ledgerTable} WHERE tenant_id = ? ORDER BY id DESC LIMIT ?`;

  function getBalanceCents(tenantId: number): number {
    const row = controlSqlite.prepare(selectBalanceSql).get(tenantId) as
      | { balance_cents: number }
      | undefined;
    return row?.balance_cents ?? 0;
  }

  function mutate(
    tenantId: number,
    deltaCents: number,
    reason: string,
    opts: { note?: string | null; extras?: readonly unknown[] } = {},
  ): number {
    const extraValues = opts.extras ?? extras.map(() => null);
    if (extraValues.length !== extras.length) {
      throw new Error(
        `${ledgerTable}: expected ${extras.length} extra ledger value(s), got ${extraValues.length}.`,
      );
    }
    const run = controlSqlite.transaction(() => {
      const currentBalance = getBalanceCents(tenantId);
      const newBalance = currentBalance + deltaCents;
      if (newBalance < 0 && !spec.allowNegative) {
        throw spec.insufficient(currentBalance, newBalance);
      }
      controlSqlite.prepare(upsertBalanceSql).run(tenantId, newBalance);
      controlSqlite
        .prepare(insertLedgerSql)
        .run(tenantId, deltaCents, reason, ...extraValues, newBalance, opts.note ?? null);
      return newBalance;
    });
    return run();
  }

  function getAutoTopup(tenantId: number): AutoTopupConfig {
    const row = controlSqlite.prepare(selectAutoTopupSql).get(tenantId) as
      | { auto_topup_enabled: number; auto_topup_threshold_cents: number; auto_topup_amount_cents: number }
      | undefined;
    return {
      enabled: !!row?.auto_topup_enabled,
      thresholdCents: row?.auto_topup_threshold_cents ?? 0,
      amountCents: row?.auto_topup_amount_cents ?? 0,
    };
  }

  function setAutoTopup(tenantId: number, cfg: AutoTopupConfig): void {
    const { enabled, thresholdCents, amountCents } = cfg;
    if (!Number.isInteger(thresholdCents) || thresholdCents < 0 || thresholdCents > maxAutoTopupCents) {
      throw new Error(`Auto-topup threshold must be a whole number of cents between 0 and ${maxAutoTopupCents}.`);
    }
    if (!Number.isInteger(amountCents) || amountCents < 0 || amountCents > maxAutoTopupCents) {
      throw new Error(`Auto-topup amount must be a whole number of cents between 0 and ${maxAutoTopupCents}.`);
    }
    if (enabled && amountCents <= 0) {
      throw new Error("Auto-topup amount must be greater than 0 when enabled.");
    }
    controlSqlite
      .prepare(upsertAutoTopupSql)
      .run(tenantId, enabled ? 1 : 0, thresholdCents, amountCents);
  }

  function isSuspended(tenantId: number): boolean {
    const row = controlSqlite.prepare(selectSuspendedSql).get(tenantId) as
      | { suspended: number }
      | undefined;
    return !!row?.suspended;
  }

  function setSuspended(tenantId: number, suspended: boolean): void {
    controlSqlite.prepare(upsertSuspendedSql).run(tenantId, suspended ? 1 : 0);
  }

  function grant(
    tenantId: number,
    cents: number,
    actor: string,
    reason: "topup" | "adjustment" | "auto_topup" = "topup",
    opts: { extras?: readonly unknown[] } = {},
  ): number {
    if (!Number.isInteger(cents) || cents <= 0) {
      throw new Error("Grant amount must be a positive whole number of cents.");
    }
    return mutate(tenantId, cents, reason, { note: actor, extras: opts.extras });
  }

  function spend(
    tenantId: number,
    cents: number,
    reason: string,
    opts: { note?: string | null; extras?: readonly unknown[] } = {},
  ): number {
    if (!Number.isInteger(cents) || cents <= 0) {
      throw new Error("Spend amount must be a positive whole number of cents.");
    }
    const next = mutate(tenantId, -cents, reason, opts);
    if (autoTopupHook) {
      const cfg = getAutoTopup(tenantId);
      if (cfg.enabled && cfg.amountCents > 0 && next <= cfg.thresholdCents) {
        autoTopupHook(tenantId, spec.product, next, cfg);
      }
    }
    return next;
  }

  function listLedger(tenantId: number, limit = 50): PrepaidLedgerRow[] {
    const rows = controlSqlite.prepare(listLedgerSql).all(tenantId, limit) as Array<Record<string, unknown>>;
    return rows.map((r) => {
      const extraMap: Record<string, unknown> = {};
      for (const col of extras) extraMap[col] = r[col] ?? null;
      return {
        id: Number(r.id),
        tenantId: Number(r.tenant_id),
        deltaCents: Number(r.delta_cents),
        reason: String(r.reason),
        balanceAfterCents: Number(r.balance_after_cents),
        note: r.note == null ? null : String(r.note),
        createdAt: Number(r.created_at),
        extras: extraMap,
      };
    });
  }

  const instance: PrepaidLedger = {
    product: spec.product,
    getBalanceCents,
    mutate,
    grant,
    spend,
    getAutoTopup,
    setAutoTopup,
    isSuspended,
    setSuspended,
    listLedger,
  };
  productLedgers.set(spec.product, instance);
  return instance;
}
