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
import { clearOAuthReturnCookie, resolveOAuthCallbackRedirect } from "@/lib/oauthReturn";
import { logActivity } from "@/lib/queries";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const me = await requireAdmin();
  const membership = getCurrentMembership();
  if (!membership) return NextResponse.redirect(new URL("/select-account", getAppBaseUrl()));
  const tenantId = membership.tenant.id;
  const baseUrl = getAppBaseUrl();
  const back = (params: string, ok = false, errMsg?: string) => {
    const { url, clearReturnCookie } = resolveOAuthCallbackRedirect({
      req,
      baseUrl,
      defaultPath: "/settings/integrations/gocardless",
      defaultQuery: params,
      toolId: "gocardless",
      ok,
      errorMessage: errMsg,
    });
    const res = NextResponse.redirect(url);
    if (clearReturnCookie) clearOAuthReturnCookie(res);
    return res;
  };

  const mode = gocardlessMode();
  if (!mode) return back("error=not_configured", false, "GoCardless is not configured on this platform yet.");

  const url = new URL(req.url);
  const err = url.searchParams.get("error");
  if (err) {
    return back(
      err === "access_denied"
        ? "error=cancelled"
        : `error=${encodeURIComponent(url.searchParams.get("error_description") || err)}`,
      false,
      err === "access_denied" ? "GoCardless authorisation was cancelled." : (url.searchParams.get("error_description") || err),
    );
  }

  const state = readGoCardlessConnectState(url.searchParams.get("state") ?? "");
  if (!state || state.tenantId !== tenantId || state.userId !== me.id) {
    return back("error=state_mismatch", false, "GoCardless sign-in expired. Please try again.");
  }

  const code = url.searchParams.get("code");
  if (!code) return back("error=missing_code", false, "GoCardless did not return an authorisation code.");

  const redirectUri = `${baseUrl.replace(/\/+$/, "")}/api/gocardless/callback`;
  const token = await exchangeGoCardlessOAuthCode(code, redirectUri);
  if (!token.ok) return back(`error=${encodeURIComponent(token.error)}`, false, token.error);

  const owner = tenantForGoCardlessOrg(token.data.organisation_id);
  if (owner !== null && owner !== tenantId) return back("error=in_use", false, "That GoCardless organisation is already connected to another business.");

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

  return back("connected=1", true);
}
