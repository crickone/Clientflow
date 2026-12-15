import "server-only";

import { getPlatformSetting, setPlatformSetting } from "@/lib/billing/settings";
import { createPrepaidLedger, type AutoTopupConfig } from "@/lib/billing/prepaidLedger";
import "@/lib/billing/creditTopup";

export const EMAIL_PRICE_KEY = "email_credit_price_cents";
export const DEFAULT_EMAIL_PRICE_PER_1000_CENTS = 200;

const MIN_EMAIL_PRICE_PER_1000_CENTS = 0;
const MAX_EMAIL_PRICE_PER_1000_CENTS = 10_000;
const MAX_AUTO_TOPUP_CENTS = 1_000_000;

export function getEmailPricePer1000Cents(): number {
  const raw = getPlatformSetting(EMAIL_PRICE_KEY);
  if (raw == null) return DEFAULT_EMAIL_PRICE_PER_1000_CENTS;
  const n = Number(raw);
  return Number.isFinite(n) ? n : DEFAULT_EMAIL_PRICE_PER_1000_CENTS;
}

export function setEmailPricePer1000Cents(cents: number): void {
  if (
    !Number.isInteger(cents) ||
    cents < MIN_EMAIL_PRICE_PER_1000_CENTS ||
    cents > MAX_EMAIL_PRICE_PER_1000_CENTS
  ) {
    throw new Error(
      `Email credit price must be a whole number of cents between ${MIN_EMAIL_PRICE_PER_1000_CENTS} and ${MAX_EMAIL_PRICE_PER_1000_CENTS}.`,
    );
  }
  setPlatformSetting(EMAIL_PRICE_KEY, String(cents));
}

export function costForRecipients(n: number): number {
  if (!Number.isInteger(n) || n < 0) {
    throw new Error("Recipient count must be a non-negative whole number.");
  }
  return Math.ceil((n * getEmailPricePer1000Cents()) / 1000);
}

export class EmailCreditsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EmailCreditsError";
  }
}

const ledger = createPrepaidLedger({
  product: "email",
  balanceTable: "email_credits",
  ledgerTable: "email_credit_ledger",
  suspendedColumn: "marketing_suspended",
  ledgerExtras: ["campaign_id"],
  maxAutoTopupCents: MAX_AUTO_TOPUP_CENTS,
  insufficient: (balance, wouldBe) =>
    new EmailCreditsError(
      `Insufficient email credits: balance is ${balance}c, this spend would take it to ${wouldBe}c.`,
    ),
});

export type { AutoTopupConfig };

export function getEmailBalanceCents(tenantId: number): number {
  return ledger.getBalanceCents(tenantId);
}

export function getAutoTopup(tenantId: number): AutoTopupConfig {
  return ledger.getAutoTopup(tenantId);
}

export function setAutoTopup(tenantId: number, cfg: AutoTopupConfig): void {
  ledger.setAutoTopup(tenantId, cfg);
}

export function isMarketingSuspended(tenantId: number): boolean {
  return ledger.isSuspended(tenantId);
}

export function setMarketingSuspended(tenantId: number, suspended: boolean, actor: string): void {
  void actor;
  ledger.setSuspended(tenantId, suspended);
}

export interface LedgerRow {
  id: number;
  tenantId: number;
  deltaCents: number;
  reason: "topup" | "send" | "adjustment" | "refund" | "auto_topup" | string;
  campaignId: number | null;
  balanceAfterCents: number;
  note: string | null;
  createdAt: number;
}

export function assertCreditsAvailable(tenantId: number, cents: number): void {
  const balance = getEmailBalanceCents(tenantId);
  if (balance < cents) {
    throw new EmailCreditsError(
      `Insufficient email credits: balance is ${balance}c, need ${cents}c.`,
    );
  }
}

export function grantCredits(
  tenantId: number,
  cents: number,
  actor: string,
  reason: "topup" | "adjustment" | "auto_topup" = "topup",
): void {
  ledger.grant(tenantId, cents, actor, reason, { extras: [null] });
}

export function recordCreditSpend(
  tenantId: number,
  cents: number,
  campaignId: number,
  actor: string,
): void {
  ledger.spend(tenantId, cents, "send", { note: actor, extras: [campaignId] });
}

export function listLedger(tenantId: number, limit = 50): LedgerRow[] {
  return ledger.listLedger(tenantId, limit).map(({ extras, ...row }) => ({
    ...row,
    campaignId: extras.campaign_id == null ? null : Number(extras.campaign_id),
  }));
}
