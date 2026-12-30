import { NextResponse, type NextRequest } from "next/server";

import { requireAdmin, getCurrentMembership } from "@/lib/auth";
import { exchangeCode } from "@/lib/google/oauth";
import { fetchGmailProfile, saveGmailConnection } from "@/lib/gmail";
import { fetchGoogleEmail, saveGoogleBusinessConnection } from "@/lib/google/business";
import { getAppBaseUrl } from "@/lib/appUrl";
import { clearOAuthReturnCookie, resolveOAuthCallbackRedirect } from "@/lib/oauthReturn";

export const dynamic = "force-dynamic";

/** OAuth callback: validate state, exchange the code, store the connection. */
export async function GET(req: NextRequest) {
  const me = await requireAdmin();
  const membership = getCurrentMembership();
  if (!membership) return NextResponse.redirect(new URL("/select-account", getAppBaseUrl()));

  const baseUrl = getAppBaseUrl();
  const finish = (
    defaultPath: string,
    toolId: string,
    defaultQuery: string,
    ok: boolean,
    errorMessage?: string,
    clearState = false,
  ) => {
    const { url, clearReturnCookie } = resolveOAuthCallbackRedirect({
      req,
      baseUrl,
      defaultPath,
      defaultQuery,
      toolId,
      ok,
      errorMessage,
    });
    const res = NextResponse.redirect(url);
    if (clearState) res.cookies.delete("g_oauth_state");
    if (clearReturnCookie) clearOAuthReturnCookie(res);
    return res;
  };
  const back = (params: string, ok = false, errMsg?: string, clearState = false) =>
    finish("/settings/email", "gmail", params, ok, errMsg, clearState);

  const url = new URL(req.url);
  const error = url.searchParams.get("error");
  if (error) return back(`error=${encodeURIComponent(error)}`, false, error);

  const code = url.searchParams.get("code");
  const stateRaw = url.searchParams.get("state");
  const cookieNonce = req.cookies.get("g_oauth_state")?.value;
  if (!code || !stateRaw || !cookieNonce) return back("error=missing_state", false, "Sign-in expired. Please try again.");

  // `p: "business"` marks the Google Business sign-in, which shares this
  // callback so no second redirect address has to be registered with Google.
  let state: { t: number; n: string; p?: string };
  try {
    state = JSON.parse(Buffer.from(stateRaw, "base64url").toString("utf8"));
  } catch {
    return back("error=bad_state", false, "Invalid sign-in state.");
  }
  if (state.n !== cookieNonce || state.t !== membership.tenant.id) {
    return back("error=state_mismatch", false, "Sign-in belonged to another session. Please try again.");
  }

  if (state.p === "business") {
    const toSettings = (params: string, ok = false, errMsg?: string) =>
      finish("/settings/integrations/google", "google_business", params, ok, errMsg, true);
    try {
      const tokens = await exchangeCode(code);
      if (!tokens.refresh_token) return toSettings("error=no_refresh_token", false, "Google did not return offline access. Please try again.");
      const email = await fetchGoogleEmail(tokens.access_token);
      saveGoogleBusinessConnection({
        tenantId: membership.tenant.id,
        email: email || "Google account",
        refreshToken: tokens.refresh_token,
        accessToken: tokens.access_token,
        expiresIn: tokens.expires_in,
        scope: tokens.scope,
        connectedByUserId: me.id,
      });
      return toSettings("connected=1", true);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "exchange_failed";
      return toSettings(`error=${encodeURIComponent(msg)}`, false, msg);
    }
  }

  try {
    const tokens = await exchangeCode(code);
    if (!tokens.refresh_token) {
      // No refresh token — usually a re-consent without prompt=consent. Ask again.
      return back("error=no_refresh_token", false, "Google did not return offline access. Please try again.", true);
    }
    const profile = await fetchGmailProfile(tokens.access_token);
    saveGmailConnection({
      tenantId: membership.tenant.id,
      email: profile.emailAddress,
      refreshToken: tokens.refresh_token,
      accessToken: tokens.access_token,
      expiresIn: tokens.expires_in,
      scope: tokens.scope,
      connectedByUserId: me.id,
    });
    return back(`connected=${encodeURIComponent(profile.emailAddress)}`, true, undefined, true);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "exchange_failed";
    return back(`error=${encodeURIComponent(msg)}`, false, msg, true);
  }
}
