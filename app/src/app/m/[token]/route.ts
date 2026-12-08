import { NextResponse, type NextRequest } from "next/server";

import { getBusinessProfileForTenant } from "@/lib/businessProfile";
import { SITE_HOST_HEADER } from "@/lib/cms/proxyHost";
import { getTenantById } from "@/lib/db/tenant";
import { getThemeForTenant } from "@/lib/settings";
import {
  createMembershipSwitchCheckout,
  readMembershipSwitchToken,
} from "@/lib/stripe/memberships";

export const dynamic = "force-dynamic";

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function safeAccent(raw: string | null | undefined): string {
  return raw && /^#[0-9a-fA-F]{6}$/.test(raw) ? raw : "#c9a24c";
}

function deriveOrigin(req: NextRequest): string {
  const siteHost = req.headers.get(SITE_HOST_HEADER)?.trim();
  if (siteHost) return `https://${siteHost}`;
  const fwdHost = (req.headers.get("x-forwarded-host") ?? req.headers.get("host"))?.trim();
  if (fwdHost) {
    const proto =
      req.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() ||
      (fwdHost.startsWith("localhost") || fwdHost.startsWith("127.0.0.1") ? "http" : "https");
    return `${proto}://${fwdHost}`;
  }
  return (process.env.APP_URL || process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000").replace(
    /\/+$/,
    "",
  );
}

function renderHtmlPage(opts: {
  status: number;
  title: string;
  businessName?: string;
  accent?: string;
  heading: string;
  body: string;
  primaryCta?: { label: string; href: string };
  secondaryCta?: { label: string; href: string };
}): NextResponse {
  const accent = safeAccent(opts.accent);
  const eyebrow = opts.businessName
    ? `<div style="font-size:11px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:${accent};margin-bottom:14px;">${escapeHtml(opts.businessName)}</div>`
    : "";
  const primary = opts.primaryCta
    ? `<a href="${escapeHtml(opts.primaryCta.href)}" style="display:inline-block;padding:12px 22px;border-radius:10px;background:${accent};color:#0b0d12;font-weight:600;font-size:14px;text-decoration:none;">${escapeHtml(opts.primaryCta.label)}</a>`
    : "";
  const secondary = opts.secondaryCta
    ? `<a href="${escapeHtml(opts.secondaryCta.href)}" style="display:inline-block;padding:10px 16px;border-radius:10px;border:1px solid #2b303c;color:#c7cbd4;font-weight:500;font-size:13.5px;text-decoration:none;">${escapeHtml(opts.secondaryCta.label)}</a>`
    : "";
  const actions =
    primary || secondary
      ? `<div style="margin-top:24px;display:flex;gap:10px;justify-content:center;flex-wrap:wrap;">${primary}${secondary}</div>`
      : "";

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>${escapeHtml(opts.title)}</title>
</head>
<body style="color-scheme:dark;margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0b0d12;color:#e7e9ee;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;padding:24px;">
<div style="max-width:460px;width:100%;background:#12151c;border:1px solid #23262f;border-radius:16px;overflow:hidden;text-align:center;">
<div style="height:4px;background:${accent};"></div>
<div style="padding:36px 28px 32px;">
${eyebrow}
<h1 style="margin:0 0 12px;font-size:22px;font-weight:600;color:#f4f5f7;">${escapeHtml(opts.heading)}</h1>
<p style="margin:0;font-size:15px;line-height:1.6;color:#9ca0ab;">${escapeHtml(opts.body)}</p>
${actions}
</div>
</div>
</body>
</html>`;

  return new NextResponse(html, {
    status: opts.status,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

function invalidLinkPage(): NextResponse {
  return renderHtmlPage({
    status: 400,
    title: "Link expired",
    heading: "This card-setup link has expired",
    body: "The link is invalid or no longer active. Please contact your gym for a fresh card-setup link.",
  });
}

export async function GET(
  req: NextRequest,
  props: { params: Promise<{ token: string }> },
): Promise<NextResponse> {
  const { token } = await props.params;
  const claim = readMembershipSwitchToken(token);
  if (!claim) return invalidLinkPage();

  const tenant = getTenantById(claim.tenantId);
  if (!tenant || !tenant.isActive) return invalidLinkPage();

  let businessName = tenant.name;
  let accent: string | undefined;
  try {
    const profile = getBusinessProfileForTenant(claim.tenantId);
    if (profile.businessName) businessName = profile.businessName;
    accent = getThemeForTenant(claim.tenantId).accent;
  } catch {
    // Fall back to tenant registry name and default accent.
  }

  const origin = deriveOrigin(req);
  const cleanToken = encodeURIComponent(token);

  if (req.nextUrl.searchParams.get("done") === "1") {
    return renderHtmlPage({
      status: 200,
      title: "Card saved",
      businessName,
      accent,
      heading: "Card saved",
      body: "Your membership renewals are now set up. No payment was taken today, and your next renewal stays on your existing schedule.",
      primaryCta: { label: "Open my membership", href: `${origin}/app/membership` },
    });
  }

  if (req.nextUrl.searchParams.get("cancelled") === "1") {
    return renderHtmlPage({
      status: 200,
      title: "Card setup cancelled",
      businessName,
      accent,
      heading: "Card setup was not completed",
      body: "No card was saved and no charge was made. You can finish confirming your card whenever you are ready.",
      primaryCta: { label: "Try again", href: `${origin}/m/${cleanToken}` },
      secondaryCta: { label: "Back to member app", href: `${origin}/app/membership` },
    });
  }

  const res = await createMembershipSwitchCheckout(claim.tenantId, claim.clientMembershipId, {
    successUrl: `${origin}/m/${cleanToken}?done=1`,
    cancelUrl: `${origin}/m/${cleanToken}?cancelled=1`,
  });

  if (res.ok) {
    return NextResponse.redirect(res.url, 303);
  }

  if (res.code === "already_migrated") {
    return renderHtmlPage({
      status: 200,
      title: "Card already on file",
      businessName,
      accent,
      heading: "Card already on file",
      body: "Your card is already on file for automatic renewals.",
      primaryCta: { label: "Open my membership", href: `${origin}/app/membership` },
    });
  }

  const status = res.code === "not_found" ? 404 : res.code === "stripe_error" ? 502 : 400;
  return renderHtmlPage({
    status,
    title: "Card setup unavailable",
    businessName,
    accent,
    heading: "Unable to open card setup",
    body: res.error,
    secondaryCta: { label: "Back to member app", href: `${origin}/app/membership` },
  });
}
