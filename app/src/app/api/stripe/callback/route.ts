import { NextResponse, type NextRequest } from "next/server";

import { getCurrentMembership, requireAdmin } from "@/lib/auth";
import { getAppBaseUrl } from "@/lib/appUrl";
import { clearOAuthReturnCookie, resolveOAuthCallbackRedirect } from "@/lib/oauthReturn";
import { logActivity } from "@/lib/queries";
import { exchangeOAuthCode, getAccount, stripeKeyMode } from "@/lib/stripe/api";
import { getStripeConnection, readConnectState, saveStripeConnection, tenantForStripeAccount } from "@/lib/stripe/connection";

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
      defaultPath: "/settings/integrations/stripe",
      defaultQuery: params,
      toolId: "stripe",
      ok,
      errorMessage: errMsg,
    });
    const res = NextResponse.redirect(url);
    if (clearReturnCookie) clearOAuthReturnCookie(res);
    return res;
  };

  const url = new URL(req.url);
  const error = url.searchParams.get("error");
  if (error) return back(error === "access_denied" ? "error=cancelled" : `error=${encodeURIComponent(url.searchParams.get("error_description") || error)}`, false, error === "access_denied" ? "Stripe authorisation was cancelled." : (url.searchParams.get("error_description") || error));

  const state = readConnectState(url.searchParams.get("state") ?? "");
  if (!state || state.tenantId !== tenantId || state.userId !== me.id) return back("error=state_mismatch", false, "Sign-in expired. Please try again.");

  const code = url.searchParams.get("code");
  if (!code) return back("error=missing_code", false, "Stripe did not return an authorisation code.");
  const token = await exchangeOAuthCode(code);
  if (!token.ok) return back(`error=${encodeURIComponent(token.error)}`, false, token.error);
  const accountId = token.data.stripe_user_id;

  if (token.data.livemode !== (stripeKeyMode() === "live")) return back("error=wrong_mode", false, "Stripe test/live mode mismatch.");
  const owner = tenantForStripeAccount(accountId);
  if (owner !== null && owner !== tenantId) return back("error=in_use", false, "That Stripe account is already connected to another business.");

  const previous = getStripeConnection(tenantId)?.accountId ?? null;
  const account = await getAccount(accountId);
  saveStripeConnection(tenantId, accountId, token.data.livemode, account.ok ? account.data : null);
  await logActivity(
    "stripe_connected",
    `Existing Stripe account connected by ${me.email}${previous && previous !== accountId ? ` (replaces ${previous})` : ""}`,
    { accountId, replaced: previous },
  );
  return back("connected=1", true);
}
