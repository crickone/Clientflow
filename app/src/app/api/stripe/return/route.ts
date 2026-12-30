import { NextResponse, type NextRequest } from "next/server";

import { getCurrentMembership, requireAdmin } from "@/lib/auth";
import { getAppBaseUrl } from "@/lib/appUrl";
import { clearOAuthReturnCookie, resolveOAuthCallbackRedirect } from "@/lib/oauthReturn";
import { getAccount } from "@/lib/stripe/api";
import { getStripeConnection, updateStripeAccountStatus } from "@/lib/stripe/connection";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  await requireAdmin();
  const membership = getCurrentMembership();
  if (!membership) return NextResponse.redirect(new URL("/select-account", getAppBaseUrl()));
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

  const conn = getStripeConnection(membership.tenant.id);
  if (!conn) return back("error=not_connected", false, "Stripe account was not connected.");
  const account = await getAccount(conn.accountId);
  if (!account.ok) return back(`error=${encodeURIComponent(account.error)}`, false, account.error);
  updateStripeAccountStatus(membership.tenant.id, account.data);
  return back(account.data.details_submitted ? "connected=1" : "unfinished=1", Boolean(account.data.details_submitted));
}
