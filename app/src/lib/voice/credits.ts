import "server-only";

import { controlSqlite } from "@/lib/db/control";
import { createPrepaidLedger, type AutoTopupConfig } from "@/lib/billing/prepaidLedger";
import "@/lib/billing/creditTopup";

export class VoiceCreditsError extends Error {
  constructor(
    message = "Your voice minutes are used up and there are no voice credits left. Top up to keep calling.",
  ) {
    super(message);
    this.name = "VoiceCreditsError";
  }
}

const ledger = createPrepaidLedger({
  product: "voice",
  balanceTable: "voice_credits",
  ledgerTable: "voice_credit_ledger",
  suspendedColumn: "voice_suspended",
  allowNegative: true,
  insufficient: (balance, wouldBe) =>
    new VoiceCreditsError(
      `Insufficient voice credits: balance is ${balance}c, this spend would take it to ${wouldBe}c.`,
    ),
});

export function getVoiceBalanceCents(tenantId: number): number {
  return ledger.getBalanceCents(tenantId);
}

export function getVoiceAutoTopup(tenantId: number): AutoTopupConfig {
  return ledger.getAutoTopup(tenantId);
}

export function setVoiceAutoTopup(tenantId: number, cfg: AutoTopupConfig): void {
  ledger.setAutoTopup(tenantId, cfg);
}

export function grantVoiceCredits(
  tenantId: number,
  cents: number,
  actor: string,
  reason: "topup" | "adjustment" | "auto_topup" = "topup",
): number {
  return ledger.grant(tenantId, cents, actor, reason);
}

export function recordVoiceSpend(tenantId: number, cents: number, note?: string | null): number {
  return ledger.spend(tenantId, cents, "usage", { note: note ?? null });
}

export function isVoiceSuspended(tenantId: number): boolean {
  return ledger.isSuspended(tenantId);
}

export function setVoiceSuspended(tenantId: number, suspended: boolean, actor: string): void {
  void actor;
  ledger.setSuspended(tenantId, suspended);
}

export function getTrialSecondsUsed(tenantId: number): number {
  const row = controlSqlite
    .prepare("SELECT trial_seconds_used FROM voice_credits WHERE tenant_id = ?")
    .get(tenantId) as { trial_seconds_used: number } | undefined;
  return row?.trial_seconds_used ?? 0;
}

export function addTrialSecondsUsed(tenantId: number, seconds: number): void {
  if (!Number.isInteger(seconds) || seconds <= 0) return;
  controlSqlite
    .prepare(
      `INSERT INTO voice_credits (tenant_id, trial_seconds_used, updated_at)
       VALUES (?, ?, unixepoch() * 1000)
       ON CONFLICT(tenant_id) DO UPDATE SET
         trial_seconds_used = trial_seconds_used + excluded.trial_seconds_used,
         updated_at = excluded.updated_at`,
    )
    .run(tenantId, seconds);
}

export interface VoiceLedgerRow {
  id: number;
  tenantId: number;
  deltaCents: number;
  reason: string;
  balanceAfterCents: number;
  note: string | null;
  createdAt: number;
}

export function listVoiceLedger(tenantId: number, limit = 50): VoiceLedgerRow[] {
  return ledger.listLedger(tenantId, limit).map(({ extras: _extras, ...row }) => row);
}
