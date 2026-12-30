import { NextResponse, type NextRequest } from "next/server";

import { getCurrentMembership, requireAdmin } from "@/lib/auth";
import { getAppBaseUrl } from "@/lib/appUrl";
import { attachOAuthReturnCookie } from "@/lib/oauthReturn";
import { oauthAuthorizeUrl } from "@/lib/stripe/api";
import { signConnectState } from "@/lib/stripe/connection";

export const dynamic = "force-dynamic";

/** "Connect your existing Stripe account": send the admin to Stripe to sign in and pick it. */
export async function GET(req: NextRequest) {
  const me = await requireAdmin();
  const membership = getCurrentMembership();
  if (!membership) return NextResponse.redirect(new URL("/select-account", getAppBaseUrl()));
  const state = signConnectState(membership.tenant.id, me.id);
  const url = state ? oauthAuthorizeUrl(state, `${getAppBaseUrl()}/api/stripe/callback`) : null;
  if (!url) return NextResponse.redirect(new URL("/settings/integrations/stripe?error=not_configured", getAppBaseUrl()));
  const res = NextResponse.redirect(url);
  attachOAuthReturnCookie(res, req);
  return res;
}
