import { NextResponse, type NextRequest } from "next/server";

import { getAppBaseUrl } from "@/lib/appUrl";
import { getCurrentMembership, requireAdmin } from "@/lib/auth";
import { buildGoCardlessAuthorizeUrl, gocardlessConfigured } from "@/lib/gocardless/api";
import { signGoCardlessConnectState } from "@/lib/gocardless/connection";
import { attachOAuthReturnCookie } from "@/lib/oauthReturn";

export const dynamic = "force-dynamic";

function back(params: string) {
  return NextResponse.redirect(new URL(`/settings/integrations/gocardless?${params}`, getAppBaseUrl()));
}

/**
 * Start GoCardless Partner OAuth Connect.
 * `?view=login` (default) lets an established gym/clinic connect their existing
 * GoCardless account (fast OAuth transfer from LegitFit/TeamUp with zero mandate
 * disruption). `?view=signup` lets a new venue open a GoCardless account.
 */
export async function GET(req: NextRequest) {
  const me = await requireAdmin();
  const membership = getCurrentMembership();
  if (!membership) return NextResponse.redirect(new URL("/select-account", getAppBaseUrl()));
  if (!gocardlessConfigured()) return back("error=not_configured");

  const state = signGoCardlessConnectState(membership.tenant.id, me.id);
  if (!state) return back("error=signing_unavailable");

  const viewParam = req.nextUrl.searchParams.get("view");
  const initialView = viewParam === "signup" ? "signup" : "login";
  const redirectUri = `${getAppBaseUrl().replace(/\/+$/, "")}/api/gocardless/callback`;
  const url = buildGoCardlessAuthorizeUrl({
    state,
    redirectUri,
    email: me.email ?? null,
    organisationName: membership.tenant.name ?? null,
    initialView,
  });
  if (!url) return back("error=not_configured");

  const res = NextResponse.redirect(url);
  attachOAuthReturnCookie(res, req);
  return res;
}
