import { NextResponse, type NextRequest } from "next/server";

import { getAppBaseUrl } from "@/lib/appUrl";
import { getCurrentMembership, requireAdmin } from "@/lib/auth";
import {
  exchangeGoCardlessOAuthCode,
  gocardlessMode,
  listCreditors,
} from "@/lib/gocardless/api";
import {
  readGoCardlessConnectState,
  saveGoCardlessConnection,
  tenantForGoCardlessOrg,
} from "@/lib/gocardless/connection";
import { logActivity } from "@/lib/queries";

export const dynamic = "force-dynamic";

function back(params: string) {
  return NextResponse.redirect(new URL(`/settings/integrations/gocardless?${params}`, getAppBaseUrl()));
}

/**
 * GoCardless Partner OAuth callback. Verifies the HMAC-signed state belongs to
 * the currently signed-in admin and tenant, exchanges the code for an access
 * token, fetches creditor + scheme info (SEPA Core / Bacs), encrypts and saves
 * the token in `gocardless_connections`.
 */
export async function GET(req: NextRequest) {
  const me = await requireAdmin();
  const membership = getCurrentMembership();
  if (!membership) return NextResponse.redirect(new URL("/select-account", getAppBaseUrl()));
  const tenantId = membership.tenant.id;
  const mode = gocardlessMode();
  if (!mode) return back("error=not_configured");

  const url = new URL(req.url);
  const err = url.searchParams.get("error");
  if (err) {
    return back(
      err === "access_denied"
        ? "error=cancelled"
        : `error=${encodeURIComponent(url.searchParams.get("error_description") || err)}`,
    );
  }

  const state = readGoCardlessConnectState(url.searchParams.get("state") ?? "");
  if (!state || state.tenantId !== tenantId || state.userId !== me.id) {
    return back("error=state_mismatch");
  }

  const code = url.searchParams.get("code");
  if (!code) return back("error=missing_code");

  const redirectUri = `${getAppBaseUrl().replace(/\/+$/, "")}/api/gocardless/callback`;
  const token = await exchangeGoCardlessOAuthCode(code, redirectUri);
  if (!token.ok) return back(`error=${encodeURIComponent(token.error)}`);

  const owner = tenantForGoCardlessOrg(token.data.organisation_id);
  if (owner !== null && owner !== tenantId) return back("error=in_use");

  const creditors = await listCreditors(mode, token.data.access_token);
  const primaryCreditor = creditors.ok ? (creditors.data[0] ?? null) : null;

  saveGoCardlessConnection({
    tenantId,
    organisationId: token.data.organisation_id,
    accessToken: token.data.access_token,
    environment: mode,
    email: token.data.email ?? null,
    creditor: primaryCreditor,
  });

  await logActivity(
    "gocardless_connected",
    `GoCardless (${mode}) connected by ${me.email}${primaryCreditor?.name ? ` (${primaryCreditor.name})` : ""}`,
    { organisationId: token.data.organisation_id, creditorId: primaryCreditor?.id ?? null },
  );

  return back("connected=1");
}
