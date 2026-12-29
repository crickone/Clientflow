import "server-only";

import {
  gocardlessApiBase,
  gocardlessConnectBase,
  type GoCardlessEnv,
  type GoCardlessIntervalUnit,
  type GoCardlessScheme,
} from "./model";

/**
 * GoCardless REST API client (`GoCardless-Version: 2015-07-06`) for Partner
 * OAuth Connect, Billing Requests (hosted SEPA Core & Bacs mandate capture),
 * and Recurring Subscriptions.
 *
 * Configured via environment variables:
 *   - GOCARDLESS_CLIENT_ID
 *   - GOCARDLESS_CLIENT_SECRET
 *   - GOCARDLESS_WEBHOOK_SECRET
 *   - GOCARDLESS_ENV ("sandbox" | "live", defaults to "sandbox")
 */

const GC_API_VERSION = "2015-07-06";

export type GoCardlessResult<T> = { ok: true; data: T } | { ok: false; error: string; status?: number };

export function gcEnv(name: string): string | null {
  const v = process.env[name]?.trim();
  return v ? v : null;
}

/** Active GoCardless environment, or null when partner OAuth credentials are not configured yet. */
export function gocardlessMode(): GoCardlessEnv | null {
  if (!gcEnv("GOCARDLESS_CLIENT_ID") || !gcEnv("GOCARDLESS_CLIENT_SECRET")) return null;
  return gcEnv("GOCARDLESS_ENV")?.toLowerCase() === "live" ? "live" : "sandbox";
}

export function gocardlessConfigured(): boolean {
  return gocardlessMode() !== null;
}

export function gocardlessWebhookSecret(): string | null {
  return gcEnv("GOCARDLESS_WEBHOOK_SECRET");
}

// ── Partner OAuth Connect ─────────────────────────────────────────────────────

export function buildGoCardlessAuthorizeUrl(opts: {
  state: string;
  redirectUri: string;
  email?: string | null;
  organisationName?: string | null;
  initialView?: "login" | "signup";
}): string | null {
  const mode = gocardlessMode();
  const clientId = gcEnv("GOCARDLESS_CLIENT_ID");
  if (!mode || !clientId) return null;

  const url = new URL("/oauth/authorize", gocardlessConnectBase(mode));
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("redirect_uri", opts.redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", "read_write");
  url.searchParams.set("state", opts.state);
  url.searchParams.set("initial_view", opts.initialView ?? "login");
  if (opts.email?.trim()) url.searchParams.set("prefill[email]", opts.email.trim());
  if (opts.organisationName?.trim()) {
    url.searchParams.set("prefill[organisation_name]", opts.organisationName.trim());
  }
  return url.toString();
}

export interface GoCardlessTokenResponse {
  access_token: string;
  token_type: string;
  scope: string;
  organisation_id: string;
  email?: string;
}

export async function exchangeGoCardlessOAuthCode(
  code: string,
  redirectUri: string,
): Promise<GoCardlessResult<GoCardlessTokenResponse>> {
  const mode = gocardlessMode();
  const clientId = gcEnv("GOCARDLESS_CLIENT_ID");
  const clientSecret = gcEnv("GOCARDLESS_CLIENT_SECRET");
  if (!mode || !clientId || !clientSecret) {
    return { ok: false, error: "GoCardless partner credentials are not configured yet." };
  }

  const res = await fetch(`${gocardlessConnectBase(mode)}/oauth/access_token`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({
      client_id: clientId,
      client_secret: clientSecret,
      grant_type: "authorization_code",
      code,
      redirect_uri: redirectUri,
    }),
    cache: "no-store",
  }).catch((err) => ({ error: err instanceof Error ? err.message : "Network error" }));

  if ("error" in res) return { ok: false, error: res.error };
  const json = (await res.json().catch(() => null)) as
    | (GoCardlessTokenResponse & { error?: string; error_description?: string })
    | null;
  if (!res.ok || !json?.access_token || !json.organisation_id) {
    return {
      ok: false,
      status: res.status,
      error: json?.error_description || json?.error || `GoCardless OAuth failed (${res.status})`,
    };
  }
  return { ok: true, data: json };
}

// ── Authenticated GoCardless REST calls ───────────────────────────────────────

async function gcRequest<T>(
  env: GoCardlessEnv,
  accessToken: string,
  method: "GET" | "POST",
  path: string,
  body?: unknown,
  idempotencyKey?: string,
): Promise<GoCardlessResult<T>> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${accessToken}`,
    "GoCardless-Version": GC_API_VERSION,
    Accept: "application/json",
  };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;

  const res = await fetch(`${gocardlessApiBase(env)}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    cache: "no-store",
  }).catch((err) => ({ error: err instanceof Error ? err.message : "Network error" }));

  if ("error" in res) return { ok: false, error: res.error };
  const json = (await res.json().catch(() => null)) as
    | (T & { error?: { message?: string; errors?: Array<{ message?: string; field?: string }> } })
    | null;
  if (!res.ok || !json) {
    const firstDetail = json?.error?.errors?.[0];
    const msg =
      (firstDetail?.field ? `${firstDetail.field}: ${firstDetail.message}` : firstDetail?.message) ||
      json?.error?.message ||
      `GoCardless API error (${res.status})`;
    return { ok: false, status: res.status, error: msg };
  }
  return { ok: true, data: json };
}

export interface GoCardlessCreditor {
  id: string;
  name: string;
  verification_status?: "successful" | "in_review" | "action_required";
  scheme_identifiers?: Array<{ scheme: string; status?: string }>;
}

export async function listCreditors(
  env: GoCardlessEnv,
  accessToken: string,
): Promise<GoCardlessResult<GoCardlessCreditor[]>> {
  const r = await gcRequest<{ creditors: GoCardlessCreditor[] }>(env, accessToken, "GET", "/creditors");
  if (!r.ok) return r;
  return { ok: true, data: r.data.creditors ?? [] };
}

export interface GoCardlessBillingRequest {
  id: string;
  status: string;
  links?: {
    customer?: string;
    mandate_request_mandate?: string;
    creditor?: string;
  };
  metadata?: Record<string, string>;
}

export async function createBillingRequest(
  env: GoCardlessEnv,
  accessToken: string,
  opts: {
    scheme: GoCardlessScheme;
    currency: string;
    metadata: Record<string, string>;
    idempotencyKey?: string;
  },
): Promise<GoCardlessResult<GoCardlessBillingRequest>> {
  const r = await gcRequest<{ billing_requests: GoCardlessBillingRequest }>(
    env,
    accessToken,
    "POST",
    "/billing_requests",
    {
      billing_requests: {
        mandate_request: {
          currency: opts.currency.toUpperCase(),
          scheme: opts.scheme,
          verify: "recommended",
        },
        metadata: opts.metadata,
      },
    },
    opts.idempotencyKey,
  );
  if (!r.ok) return r;
  return { ok: true, data: r.data.billing_requests };
}

export async function getBillingRequest(
  env: GoCardlessEnv,
  accessToken: string,
  billingRequestId: string,
): Promise<GoCardlessResult<GoCardlessBillingRequest>> {
  const r = await gcRequest<{ billing_requests: GoCardlessBillingRequest }>(
    env,
    accessToken,
    "GET",
    `/billing_requests/${encodeURIComponent(billingRequestId)}`,
  );
  if (!r.ok) return r;
  return { ok: true, data: r.data.billing_requests };
}

export interface GoCardlessBillingRequestFlow {
  id: string;
  authorisation_url: string;
}

export async function createBillingRequestFlow(
  env: GoCardlessEnv,
  accessToken: string,
  opts: {
    billingRequestId: string;
    redirectUri: string;
    exitUri: string;
    prefillCustomer?: {
      givenName?: string | null;
      familyName?: string | null;
      email?: string | null;
    };
  },
): Promise<GoCardlessResult<GoCardlessBillingRequestFlow>> {
  const prefill: Record<string, string> = {};
  if (opts.prefillCustomer?.givenName?.trim()) prefill.given_name = opts.prefillCustomer.givenName.trim();
  if (opts.prefillCustomer?.familyName?.trim() && opts.prefillCustomer.familyName.trim() !== "—") {
    prefill.family_name = opts.prefillCustomer.familyName.trim();
  }
  if (opts.prefillCustomer?.email?.trim()) prefill.email = opts.prefillCustomer.email.trim();

  const r = await gcRequest<{ billing_request_flows: GoCardlessBillingRequestFlow }>(
    env,
    accessToken,
    "POST",
    "/billing_request_flows",
    {
      billing_request_flows: {
        redirect_uri: opts.redirectUri,
        exit_uri: opts.exitUri,
        links: { billing_request: opts.billingRequestId },
        ...(Object.keys(prefill).length > 0 ? { prefill_customer: prefill } : {}),
      },
    },
  );
  if (!r.ok) return r;
  return { ok: true, data: r.data.billing_request_flows };
}

export interface GoCardlessSubscription {
  id: string;
  status: string;
  amount: number;
  currency: string;
  name?: string;
  start_date?: string;
  upcoming_payments?: Array<{ charge_date: string; amount: number }>;
  links?: { mandate?: string };
  metadata?: Record<string, string>;
}

export async function createGoCardlessSubscription(
  env: GoCardlessEnv,
  accessToken: string,
  opts: {
    mandateId: string;
    amountCents: number;
    currency: string;
    name: string;
    intervalUnit: GoCardlessIntervalUnit;
    interval: number;
    startDate?: string | null;
    metadata: Record<string, string>;
    idempotencyKey?: string;
  },
): Promise<GoCardlessResult<GoCardlessSubscription>> {
  const r = await gcRequest<{ subscriptions: GoCardlessSubscription }>(
    env,
    accessToken,
    "POST",
    "/subscriptions",
    {
      subscriptions: {
        amount: opts.amountCents,
        currency: opts.currency.toUpperCase(),
        name: opts.name.slice(0, 255),
        interval_unit: opts.intervalUnit,
        interval: opts.interval,
        ...(opts.startDate ? { start_date: opts.startDate } : {}),
        metadata: opts.metadata,
        links: { mandate: opts.mandateId },
      },
    },
    opts.idempotencyKey,
  );
  if (!r.ok) return r;
  return { ok: true, data: r.data.subscriptions };
}

export async function cancelGoCardlessSubscription(
  env: GoCardlessEnv,
  accessToken: string,
  subscriptionId: string,
): Promise<GoCardlessResult<GoCardlessSubscription>> {
  const r = await gcRequest<{ subscriptions: GoCardlessSubscription }>(
    env,
    accessToken,
    "POST",
    `/subscriptions/${encodeURIComponent(subscriptionId)}/actions/cancel`,
    {},
  );
  if (!r.ok) return r;
  return { ok: true, data: r.data.subscriptions };
}

export interface GoCardlessPayment {
  id: string;
  amount: number;
  currency: string;
  charge_date?: string;
  status: string;
  links?: {
    mandate?: string;
    subscription?: string;
  };
  metadata?: Record<string, string>;
}

export async function getGoCardlessPayment(
  env: GoCardlessEnv,
  accessToken: string,
  paymentId: string,
): Promise<GoCardlessResult<GoCardlessPayment>> {
  const r = await gcRequest<{ payments: GoCardlessPayment }>(
    env,
    accessToken,
    "GET",
    `/payments/${encodeURIComponent(paymentId)}`,
  );
  if (!r.ok) return r;
  return { ok: true, data: r.data.payments };
}
