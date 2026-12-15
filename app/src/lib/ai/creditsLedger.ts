import "server-only";

import { getPlatformSetting, setPlatformSetting } from "@/lib/billing/settings";
import { createPrepaidLedger, type AutoTopupConfig } from "@/lib/billing/prepaidLedger";
import "@/lib/billing/creditTopup";

export const AI_MARGIN_KEY = "ai_credit_margin_bp";
export const DEFAULT_AI_MARGIN_BP = 500;
const MAX_AI_MARGIN_BP = 10_000;
const MAX_AI_AUTO_TOPUP_CENTS = 1_000_000;

export class AiCreditsError extends Error {
  constructor(
    message = "This month's AI allowance is used up and there are no AI credits left. Ask AdonisAgent to add more.",
  ) {
    super(message);
    this.name = "AiCreditsError";
  }
}

export function getAiMarginBp(): number {
  const raw = getPlatformSetting(AI_MARGIN_KEY);
  if (raw == null) return DEFAULT_AI_MARGIN_BP;
  const n = Number(raw);
  return Number.isFinite(n) ? n : DEFAULT_AI_MARGIN_BP;
}

export function setAiMarginBp(bp: number): void {
  if (!Number.isInteger(bp) || bp < 0 || bp > MAX_AI_MARGIN_BP) {
    throw new Error(`AI margin must be a whole number of basis points between 0 and ${MAX_AI_MARGIN_BP}.`);
  }
  setPlatformSetting(AI_MARGIN_KEY, String(bp));
}

export function withMargin(rawCents: number): number {
  if (rawCents <= 0) return 0;
  return Math.ceil((rawCents * (10_000 + getAiMarginBp())) / 10_000);
}

const ledger = createPrepaidLedger({
  product: "ai",
  balanceTable: "ai_credits",
  ledgerTable: "ai_credit_ledger",
  suspendedColumn: "ai_suspended",
  allowNegative: true,
  maxAutoTopupCents: MAX_AI_AUTO_TOPUP_CENTS,
  insufficient: (balance, wouldBe) =>
    new AiCreditsError(
      `Insufficient AI credits: balance is ${balance}c, this spend would take it to ${wouldBe}c.`,
    ),
});

export type AiAutoTopupConfig = AutoTopupConfig;

export function getAiBalanceCents(tenantId: number): number {
  return ledger.getBalanceCents(tenantId);
}

export function getAiAutoTopup(tenantId: number): AiAutoTopupConfig {
  return ledger.getAutoTopup(tenantId);
}

export function setAiAutoTopup(tenantId: number, cfg: AiAutoTopupConfig): void {
  ledger.setAutoTopup(tenantId, cfg);
}

export function isAiSuspended(tenantId: number): boolean {
  return ledger.isSuspended(tenantId);
}

export function setAiSuspended(tenantId: number, suspended: boolean, actor: string): void {
  void actor;
  ledger.setSuspended(tenantId, suspended);
}

export interface AiLedgerRow {
  id: number;
  tenantId: number;
  deltaCents: number;
  reason: "topup" | "usage" | "adjustment" | "refund" | "auto_topup" | string;
  balanceAfterCents: number;
  note: string | null;
  createdAt: number;
}

export function grantAiCredits(
  tenantId: number,
  cents: number,
  actor: string,
  reason: "topup" | "adjustment" | "auto_topup" = "topup",
): number {
  return ledger.grant(tenantId, cents, actor, reason);
}

export function recordAiSpend(tenantId: number, cents: number, note?: string | null): number {
  return ledger.spend(tenantId, cents, "usage", { note: note ?? null });
}

export function listAiLedger(tenantId: number, limit = 50): AiLedgerRow[] {
  return ledger.listLedger(tenantId, limit).map(({ extras: _extras, ...row }) => row);
}
