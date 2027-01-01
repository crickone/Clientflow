import "server-only";

import { decryptToken, encryptToken } from "@/lib/google/tokenCrypto";
import { readKey, readKeyForTenant, setKey } from "@/lib/settings";

/**
 * WhatsApp bridge credentials. Stored as settings keys (single instance for now;
 * per-tenant in the tenancy phase). The token and the webhook secret are
 * secrets: encrypted at rest with the same key as every other stored token
 * (lib/google/tokenCrypto), and never logged.
 */
export interface WhatsAppConfig {
  provider: "whapi";
  /** Provider channel/API token. */
  token: string;
  /** Optional provider channel id (some providers scope by channel). */
  channel: string;
  /** Provider API base URL (overridable; defaults set by the adapter). */
  baseUrl: string;
  /** Shared secret we require on inbound webhook calls. */
  webhookSecret: string;
  /**
   * The secret now travels as the x-webhook-secret header Whapi adds to each
   * call (set through Whapi's API by moveSecretToHeader). Once true, a secret
   * in the webhook address is refused: an address ends up in logs, a header
   * does not (October 2026 security audit, item 4).
   */
  webhookHeaderMode: boolean;
}

/** What is actually written to the settings row: secrets sealed, the rest plain. */
type StoredWhatsAppConfig = Partial<Omit<WhatsAppConfig, "token" | "webhookSecret">> & {
  /** Legacy plaintext fields from before 2026-10-22; read once, rewritten sealed on the next save. */
  token?: string;
  webhookSecret?: string;
  tokenEnc?: string;
  webhookSecretEnc?: string;
  webhookHeaderMode?: boolean;
};

const DEFAULTS: WhatsAppConfig = {
  provider: "whapi",
  token: "",
  channel: "",
  baseUrl: "",
  webhookSecret: "",
  webhookHeaderMode: false,
};

function open(sealed: string | undefined, legacy: string | undefined): string {
  if (sealed) {
    try {
      return decryptToken(sealed);
    } catch {
      return "";
    }
  }
  return legacy ?? "";
}

export function getWhatsAppConfig(): WhatsAppConfig {
  return parseWhatsAppConfig(readKey<StoredWhatsAppConfig>("whatsapp_config", {}));
}

function parseWhatsAppConfig(stored: StoredWhatsAppConfig): WhatsAppConfig {
  return {
    provider: "whapi",
    channel: stored.channel ?? DEFAULTS.channel,
    baseUrl: stored.baseUrl ?? DEFAULTS.baseUrl,
    token: open(stored.tokenEnc, stored.token),
    webhookSecret: open(stored.webhookSecretEnc, stored.webhookSecret),
    webhookHeaderMode: stored.webhookHeaderMode === true,
  };
}

export function setWhatsAppConfig(config: Partial<WhatsAppConfig>): void {
  const next = { ...getWhatsAppConfig(), ...config };
  const stored: StoredWhatsAppConfig = {
    provider: "whapi",
    channel: next.channel,
    baseUrl: next.baseUrl,
    tokenEnc: next.token ? encryptToken(next.token) : undefined,
    webhookSecretEnc: next.webhookSecret ? encryptToken(next.webhookSecret) : undefined,
    webhookHeaderMode: next.webhookHeaderMode || undefined,
  };
  setKey("whatsapp_config", stored);
}

/** Safe non-secret WhatsApp standing view for an explicit tenant (never exposes token or webhook secret). */
export interface WhatsAppStandingSummary {
  configured: boolean;
  provider: "whapi";
  channel: string;
  webhookHeaderMode: boolean;
}

export function getWhatsAppStandingForTenant(tenantId: number): WhatsAppStandingSummary {
  const stored = readKeyForTenant<StoredWhatsAppConfig>(tenantId, "whatsapp_config", {});
  const token = open(stored.tokenEnc, stored.token);
  return {
    configured: token.trim().length > 0,
    provider: "whapi",
    channel: (stored.channel ?? DEFAULTS.channel).trim(),
    webhookHeaderMode: stored.webhookHeaderMode === true,
  };
}

/** True once a token is present for the named tenant — enough to attempt provider calls. */
export function isWhatsAppConfiguredForTenant(tenantId: number): boolean {
  return getWhatsAppStandingForTenant(tenantId).configured;
}

/** True once a token is present for the current tenant. */
export function isWhatsAppConfigured(): boolean {
  const stored = readKey<StoredWhatsAppConfig>("whatsapp_config", {});
  return open(stored.tokenEnc, stored.token).trim().length > 0;
}
