import "server-only";

import { listApiKeys, revokeApiKey } from "@/lib/apiKeys";
import { controlSqlite } from "@/lib/db/control";
import { disconnectFacebookPage } from "@/lib/facebook/pages";
import { deleteGmailConnection, getGmailConnection } from "@/lib/gmail";
import {
  getGoCardlessConnection,
  removeGoCardlessConnection,
} from "@/lib/gocardless/connection";
import {
  deleteGoogleBusinessConnection,
  getGoogleBusinessConnection,
} from "@/lib/google/business";
import { deleteImapConnection, getImapConnection } from "@/lib/imapEmail";
import { disconnectInBody, isInBodyConnected } from "@/lib/inbody/connection";
import {
  getTenantIntegrationStanding,
  type IntegrationState,
} from "@/lib/integrations/standing";
import {
  disconnectDomain,
  getSendingDomain,
  refreshDomainStatus,
} from "@/lib/marketing/domains";
import { getMetaConnectionForTenant } from "@/lib/social/publisher";
import { getStripeConnection, removeStripeConnection } from "@/lib/stripe/connection";

/**
 * Every outside connection a business has, on one board.
 *
 * Reads all 10 external integrations through `getTenantIntegrationStanding` so
 * Platform Console, Settings, Onboarding, Setup, and Dashboard agree on every
 * state. ONE RULE runs through the whole file: a secret never leaves the
 * server (no OAuth tokens, IMAP passwords, Whapi tokens, InBody API keys or
 * webhook secrets, or API key bodies).
 */

export type ConnectionState = IntegrationState;

export interface ConnectionRow {
  key: string;
  label: string;
  state: ConnectionState;
  /** The identifying detail: an address, a domain, a page name. Never a credential. */
  identity: string | null;
  detail: string | null;
  connectedAt: number | null;
  lastUsedAt: number | null;
  /** What the console can do to this row, if anything. */
  actions: ("disconnect" | "reverify")[];
}

export interface ApiKeyView {
  id: number;
  prefix: string;
  label: string | null;
  scopes: string;
  lastUsedAt: number | null;
  createdAt: number;
  revokedAt: number | null;
}

export interface SiteDomainView {
  id: number;
  host: string;
  siteId: number;
  siteName: string | null;
  isPrimary: boolean;
  verifiedAt: number | null;
}

export interface TenantIntegrations {
  connections: ConnectionRow[];
  apiKeys: ApiKeyView[];
  siteDomains: SiteDomainView[];
}

export function listTenantIntegrations(tenantId: number): TenantIntegrations {
  const standing = getTenantIntegrationStanding(tenantId);
  const connections: ConnectionRow[] = [];

  // ── Google (Gmail, and Drive on the same grant) ──────────────────────
  connections.push({
    key: "gmail",
    label: "Gmail",
    state: standing.gmail.state,
    identity: standing.gmail.identity,
    detail: standing.gmail.detail,
    connectedAt: standing.gmail.connectedAt,
    lastUsedAt: standing.gmail.lastUsedAt,
    actions: standing.gmail.state !== "not_connected" ? ["disconnect"] : [],
  });

  // ── IMAP, the other way to bring mail in ─────────────────────────────
  connections.push({
    key: "imap",
    label: "IMAP mailbox",
    state: standing.imap.state,
    identity: standing.imap.identity,
    detail: standing.imap.detail,
    connectedAt: standing.imap.connectedAt,
    lastUsedAt: standing.imap.lastUsedAt,
    actions: standing.imap.state !== "not_connected" ? ["disconnect"] : [],
  });

  // ── Mailgun sending domain ───────────────────────────────────────────
  connections.push({
    key: "sending_domain",
    label: "Email sending domain",
    state: standing.sendingDomain.state,
    identity: standing.sendingDomain.identity,
    detail: standing.sendingDomain.detail,
    connectedAt: standing.sendingDomain.connectedAt,
    lastUsedAt: standing.sendingDomain.lastUsedAt,
    actions: standing.sendingDomain.state !== "not_connected" ? ["reverify", "disconnect"] : [],
  });

  // ── Google Business Profile (+ Search Console & Analytics) ───────────
  connections.push({
    key: "google_business",
    label: "Google Business Profile",
    state: standing.googleBusiness.state,
    identity: standing.googleBusiness.identity,
    detail: standing.googleBusiness.detail,
    connectedAt: standing.googleBusiness.connectedAt,
    lastUsedAt: standing.googleBusiness.lastUsedAt,
    actions: standing.googleBusiness.state !== "not_connected" ? ["disconnect"] : [],
  });

  // ── Facebook pages (lead ads) ────────────────────────────────────────
  for (const page of standing.facebook.pages) {
    connections.push({
      key: `facebook:${page.pageId}`,
      label: "Facebook page (lead ads)",
      state: page.state,
      identity: page.pageName ?? page.pageId,
      detail:
        page.state === "connected"
          ? "Subscribed to lead notifications"
          : "Connected but not receiving leads",
      connectedAt: page.createdAt,
      lastUsedAt: page.subscribedAt,
      actions: ["disconnect"],
    });
  }
  if (standing.facebook.pages.length === 0) {
    connections.push({
      key: "facebook",
      label: "Facebook page (lead ads)",
      state: "not_connected",
      identity: null,
      detail: null,
      connectedAt: null,
      lastUsedAt: null,
      actions: [],
    });
  }

  // ── Meta posting (the scheduler's publisher) ─────────────────────────
  connections.push({
    key: "meta_posting",
    label: "Social posting",
    state: standing.facebook.posting.state,
    identity: standing.facebook.posting.identity,
    detail: standing.facebook.posting.detail,
    connectedAt: standing.facebook.posting.connectedAt,
    lastUsedAt: standing.facebook.posting.lastUsedAt,
    actions: standing.facebook.posting.state !== "not_connected" ? ["disconnect"] : [],
  });

  // ── Stripe Connect (card payments) ───────────────────────────────────
  connections.push({
    key: "stripe",
    label: "Stripe",
    state: standing.stripe.state,
    identity: standing.stripe.identity,
    detail: standing.stripe.detail,
    connectedAt: standing.stripe.connectedAt,
    lastUsedAt: standing.stripe.lastUsedAt,
    actions: standing.stripe.state !== "not_connected" ? ["disconnect"] : [],
  });

  // ── GoCardless (Direct Debit recurring billing) ──────────────────────
  connections.push({
    key: "gocardless",
    label: "GoCardless",
    state: standing.gocardless.state,
    identity: standing.gocardless.identity,
    detail: standing.gocardless.detail,
    connectedAt: standing.gocardless.connectedAt,
    lastUsedAt: standing.gocardless.lastUsedAt,
    actions: standing.gocardless.state !== "not_connected" ? ["disconnect"] : [],
  });

  // ── WhatsApp (tenant settings — read-only on console) ────────────────
  connections.push({
    key: "whatsapp",
    label: "WhatsApp",
    state: standing.whatsapp.state,
    identity: standing.whatsapp.identity,
    detail: standing.whatsapp.detail,
    connectedAt: standing.whatsapp.connectedAt,
    lastUsedAt: standing.whatsapp.lastUsedAt,
    actions: [],
  });

  // ── Voice AI (tenant settings — read-only on console) ────────────────
  connections.push({
    key: "voice",
    label: "Voice AI",
    state: standing.voice.state,
    identity: standing.voice.identity,
    detail: standing.voice.detail,
    connectedAt: standing.voice.connectedAt,
    lastUsedAt: standing.voice.lastUsedAt,
    actions: [],
  });

  // ── InBody (LookinBody Web body-composition scans) ───────────────────
  connections.push({
    key: "inbody",
    label: "InBody",
    state: standing.inbody.state,
    identity: standing.inbody.identity,
    detail: standing.inbody.detail,
    connectedAt: standing.inbody.connectedAt,
    lastUsedAt: standing.inbody.lastUsedAt,
    actions: standing.inbody.state !== "not_connected" ? ["disconnect"] : [],
  });

  // ── API keys and site domains, listed separately: they are many ──────
  const apiKeys = listApiKeys(tenantId).map(
    (k): ApiKeyView => ({
      id: k.id,
      prefix: k.prefix,
      label: k.label,
      scopes: k.scopes,
      lastUsedAt: k.lastUsedAt,
      createdAt: k.createdAt,
      revokedAt: k.revokedAt,
    }),
  );

  const siteDomains = controlSqlite
    .prepare(
      "SELECT id, host, site_id, is_primary, verified_at FROM site_domains WHERE tenant_id = ? ORDER BY host",
    )
    .all(tenantId) as Array<{ id: number; host: string; site_id: number; is_primary: number; verified_at: number | null }>;

  return {
    connections,
    apiKeys,
    siteDomains: siteDomains.map((d) => ({
      id: d.id,
      host: d.host,
      siteId: d.site_id,
      siteName: null,
      isPrimary: Boolean(d.is_primary),
      verifiedAt: d.verified_at,
    })),
  };
}

export type IntegrationResult = { ok: true; note: string } | { ok: false; error: string };

/**
 * Disconnect one control-plane integration. Deliberately narrow: the console
 * can take a connection away, never mint one, and tenant-settings connections
 * (WhatsApp, Voice AI) remain read-only here so support never wipes live phone
 * lines or webhook configs.
 */
export async function disconnectIntegration(tenantId: number, key: string): Promise<IntegrationResult> {
  if (key === "gmail") {
    if (!getGmailConnection(tenantId)) return { ok: false, error: "Gmail is not connected." };
    deleteGmailConnection(tenantId);
    return { ok: true, note: "Gmail disconnected. They will need to reconnect it themselves." };
  }
  if (key === "imap") {
    if (!getImapConnection(tenantId)) return { ok: false, error: "No IMAP mailbox is connected." };
    deleteImapConnection(tenantId);
    return { ok: true, note: "IMAP mailbox disconnected." };
  }
  if (key === "sending_domain") {
    if (!getSendingDomain(tenantId)) return { ok: false, error: "No sending domain is connected." };
    disconnectDomain(tenantId);
    return { ok: true, note: "Sending domain removed. Campaign sends will fail until a new one is verified." };
  }
  if (key === "google_business") {
    if (!getGoogleBusinessConnection(tenantId)) return { ok: false, error: "Google Business Profile is not connected." };
    deleteGoogleBusinessConnection(tenantId);
    return { ok: true, note: "Google Business Profile disconnected." };
  }
  if (key.startsWith("facebook:")) {
    const pageId = key.slice("facebook:".length);
    await disconnectFacebookPage(tenantId, pageId);
    return { ok: true, note: "Facebook page disconnected. New lead ads will not reach the pipeline." };
  }
  if (key === "meta_posting") {
    const meta = getMetaConnectionForTenant(tenantId);
    if (!meta) return { ok: false, error: "Social posting is not connected." };
    await disconnectFacebookPage(tenantId, meta.pageId);
    return { ok: true, note: "Facebook page disconnected. Scheduled posts will wait rather than go out." };
  }
  if (key === "stripe") {
    if (!getStripeConnection(tenantId)) return { ok: false, error: "Stripe is not connected." };
    removeStripeConnection(tenantId);
    return { ok: true, note: "Stripe disconnected. Online card checkouts will pause until reconnected." };
  }
  if (key === "gocardless") {
    if (!getGoCardlessConnection(tenantId)) return { ok: false, error: "GoCardless is not connected." };
    removeGoCardlessConnection(tenantId);
    return { ok: true, note: "GoCardless disconnected. Direct Debit mandate setup will pause until reconnected." };
  }
  if (key === "inbody") {
    if (!isInBodyConnected(tenantId)) return { ok: false, error: "InBody is not connected." };
    disconnectInBody(tenantId);
    return { ok: true, note: "InBody credentials cleared. Body scan sync will pause until reconnected." };
  }
  return { ok: false, error: "That connection cannot be disconnected from here." };
}

/** Ask Mailgun again whether the DNS is right. The usual answer to "we've set the records". */
export async function reverifySendingDomain(tenantId: number): Promise<IntegrationResult> {
  const current = getSendingDomain(tenantId);
  if (!current) return { ok: false, error: "No sending domain is connected." };
  try {
    const updated = await refreshDomainStatus(tenantId);
    if (!updated.ok) return { ok: false, error: updated.error };
    const { record } = updated;
    return record.state === "verified"
      ? { ok: true, note: `${record.domain} is verified.` }
      : { ok: true, note: `${record.domain} is still ${record.state}. The DNS records have not all landed yet.` };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Could not check the domain." };
  }
}

export function revokeTenantApiKey(tenantId: number, id: number): IntegrationResult {
  const key = listApiKeys(tenantId).find((k) => k.id === id);
  if (!key) return { ok: false, error: "No such API key." };
  if (key.revokedAt) return { ok: false, error: "That key is already revoked." };
  revokeApiKey(tenantId, id);
  return { ok: true, note: `Key ${key.prefix}… revoked. Anything using it stops working now.` };
}
