import type { NextRequest, NextResponse } from "next/server";

export const OAUTH_RETURN_COOKIE = "adonis_oauth_return";

const ALLOWED_RETURN_PATHS = new Set([
  "/onboarding",
  "/onboarding?step=tools",
  "/settings/connections",
  "/settings",
]);

/**
 * Validate an optional OAuth return path against a strict internal allowlist
 * so connect endpoints can bounce admins straight back to `/onboarding` or
 * `/settings/connections` without open-redirect risk or changing provider
 * callback URLs.
 */
export function sanitizeOAuthReturnTo(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//") || trimmed.includes("\\")) {
    return null;
  }
  return ALLOWED_RETURN_PATHS.has(trimmed) ? trimmed : null;
}

/** Attach the short-lived httpOnly return cookie when `?returnTo=` is allowlisted. */
export function attachOAuthReturnCookie(res: NextResponse, req: NextRequest): void {
  const safe = sanitizeOAuthReturnTo(req.nextUrl.searchParams.get("returnTo"));
  if (!safe) return;
  res.cookies.set(OAUTH_RETURN_COOKIE, safe, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 600,
  });
}

/**
 * Build the redirect destination after an OAuth callback finishes.
 * When an allowlisted `adonis_oauth_return` cookie is present, returns to that
 * screen with `connected=<toolId>` or `oauth_error=<msg>` and clears the cookie;
 * otherwise preserves the provider's original settings redirect untouched.
 */
export function resolveOAuthCallbackRedirect(opts: {
  req: NextRequest;
  baseUrl: string;
  defaultPath: string;
  defaultQuery: string;
  toolId: string;
  ok: boolean;
  errorMessage?: string;
}): { url: URL; clearReturnCookie: boolean } {
  const raw = opts.req.cookies.get(OAUTH_RETURN_COOKIE)?.value;
  const safe = sanitizeOAuthReturnTo(raw);
  if (!safe) {
    return {
      url: new URL(`${opts.defaultPath}?${opts.defaultQuery}`, opts.baseUrl),
      clearReturnCookie: false,
    };
  }
  const dest = new URL(safe, opts.baseUrl);
  if (opts.ok) {
    dest.searchParams.set("connected", opts.toolId);
  } else {
    dest.searchParams.set("oauth_tool", opts.toolId);
    dest.searchParams.set("oauth_error", opts.errorMessage || "Connection failed");
  }
  return { url: dest, clearReturnCookie: true };
}

export function clearOAuthReturnCookie(res: NextResponse): void {
  res.cookies.delete(OAUTH_RETURN_COOKIE);
}
