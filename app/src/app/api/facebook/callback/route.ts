import { NextResponse, type NextRequest } from "next/server";

import { requireAdmin, getCurrentMembership } from "@/lib/auth";
import { exchangeCode } from "@/lib/facebook/oauth";
import { discoverAssets, saveGrant, saveAdAccounts } from "@/lib/facebook/grants";
import { applyConnectedPages } from "@/lib/facebook/pages";
import { getAppBaseUrl } from "@/lib/appUrl";
import { clearOAuthReturnCookie, resolveOAuthCallbackRedirect } from "@/lib/oauthReturn";

export const dynamic = "force-dynamic";

/**
 * Facebook OAuth callback — mirrors api/google/callback. Validate state, swap the
 * code for the tenant's grant token, store it with the Pages and ad accounts it
 * was granted, subscribe the Pages to our webhook, redirect back.
 */
export async function GET(req: NextRequest) {
  const me = await requireAdmin();
  const membership = getCurrentMembership();
  if (!membership) return NextResponse.redirect(new URL("/select-account", getAppBaseUrl()));

  const baseUrl = getAppBaseUrl();
  const back = (params: string, ok = false, errMsg?: string, clearState = false) => {
    const { url, clearReturnCookie } = resolveOAuthCallbackRedirect({
      req,
      baseUrl,
      defaultPath: "/settings/integrations/facebook",
      defaultQuery: params,
      toolId: "facebook",
      ok,
      errorMessage: errMsg,
    });
    const res = NextResponse.redirect(url);
    if (clearState) res.cookies.delete("fb_oauth_state");
    if (clearReturnCookie) clearOAuthReturnCookie(res);
    return res;
  };

  const url = new URL(req.url);
  const error = url.searchParams.get("error");
  if (error) return back(`error=${encodeURIComponent(error)}`, false, error);

  const code = url.searchParams.get("code");
  const stateRaw = url.searchParams.get("state");
  const cookieNonce = req.cookies.get("fb_oauth_state")?.value;
  if (!code || !stateRaw || !cookieNonce) return back("error=missing_state", false, "Sign-in expired. Please try again.");

  let state: { t: number; n: string };
  try {
    state = JSON.parse(Buffer.from(stateRaw, "base64url").toString("utf8"));
  } catch {
    return back("error=bad_state", false, "Invalid sign-in state.");
  }
  if (state.n !== cookieNonce || state.t !== membership.tenant.id) return back("error=state_mismatch", false, "Sign-in belonged to another session.");

  try {
    const tenantId = membership.tenant.id;
    const grant = await exchangeCode(code);
    const assets = await discoverAssets(grant.token);
    saveGrant(tenantId, grant.token, grant.kind, grant.expiresAt, me.id, grant.fbUserId);
    saveAdAccounts(tenantId, assets.adAccounts);
    if (assets.pages.length === 0) return back("error=no_pages", false, "No Facebook Pages found on that account.", true);
    // Facebook's Pages are offers; only a picked (or the one obvious) Page is
    // connected. See applyConnectedPages.
    const { connected, waiting } = await applyConnectedPages(tenantId, assets.pages, me.id);
    return back(`connected=${connected.length}&waiting=${waiting}`, true, undefined, true);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "connect_failed";
    return back(`error=${encodeURIComponent(msg)}`, false, msg, true);
  }
}
