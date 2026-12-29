import { NextResponse, type NextRequest } from "next/server";

import { getBusinessProfileForTenant } from "@/lib/businessProfile";
import { SITE_HOST_HEADER } from "@/lib/cms/proxyHost";
import { getTenantById } from "@/lib/db/tenant";
import {
  finalizeDirectDebitMandate,
  readDirectDebitSetupToken,
  startDirectDebitSetupFlow,
} from "@/lib/gocardless/memberships";
import { getThemeForTenant } from "@/lib/settings";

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
    heading: "This Direct Debit link has expired",
    body: "The link is invalid or no longer active. Please contact your venue for a fresh Direct Debit setup link.",
  });
}

/**
 * Public self-authorizing Direct Debit setup route (`/dd/<token>`).
 * - Default visit: creates a GoCardless Billing Request + Flow and redirects
 *   the member to GoCardless's hosted IBAN / Sort Code mandate page.
 * - `?done=1`: verifies mandate fulfilment, attaches the recurring Subscription
 *   anchored to `nextBillingDate` (zero double-billing), and confirms setup.
 * - `?cancelled=1`: offers a one-tap retry back into GoCardless.
 */
export async function GET(
  req: NextRequest,
  props: { params: Promise<{ token: string }> },
): Promise<NextResponse> {
  const { token } = await props.params;
  const claim = readDirectDebitSetupToken(token);
  if (!claim) return invalidLinkPage();

  const tenant = getTenantById(claim.tenantId);
  if (!tenant || !tenant.isActive) return invalidLinkPage();

  let businessName = tenant.name;
  let accent: string | undefined;
  try {
    businessName = getBusinessProfileForTenant(claim.tenantId).businessName || tenant.name;
    accent = getThemeForTenant(claim.tenantId).accent;
  } catch {
    // Fall back to tenant defaults.
  }

  const origin = deriveOrigin(req);
  const selfUrl = `${origin}/dd/${encodeURIComponent(token)}`;
  const appUrl = `${origin}/app/membership`;
  const sp = req.nextUrl.searchParams;

  if (sp.get("cancelled") === "1") {
    return renderHtmlPage({
      status: 200,
      title: "Direct Debit paused",
      businessName,
      accent,
      heading: "Direct Debit setup was paused",
      body: "No bank mandate was created and nothing was charged. You can resume Direct Debit setup whenever you are ready.",
      primaryCta: { label: "Resume Direct Debit setup", href: selfUrl },
      secondaryCta: { label: "Open member app", href: appUrl },
    });
  }

  if (sp.get("done") === "1") {
    const done = await finalizeDirectDebitMandate(claim.tenantId, claim.clientMembershipId);
    if (!done.ok) {
      return renderHtmlPage({
        status: 200,
        title: "Almost done",
        businessName,
        accent,
        heading: "Finishing your Direct Debit",
        body: done.error,
        primaryCta: { label: "Check status again", href: `${selfUrl}?done=1` },
        secondaryCta: { label: "Open member app", href: appUrl },
      });
    }
    const scheduleNote = done.nextBillingDate
      ? ` Your next automatic Direct Debit collection stays scheduled for ${done.nextBillingDate}, so you are never double-billed.`
      : " Your automatic Direct Debit renewals are now active.";
    return renderHtmlPage({
      status: 200,
      title: "Direct Debit confirmed",
      businessName,
      accent,
      heading: "Direct Debit is all set",
      body: `Your SEPA / Direct Debit mandate for ${done.membershipName} is authorised via GoCardless.${scheduleNote}`,
      primaryCta: { label: "Open member app", href: appUrl },
    });
  }

  const started = await startDirectDebitSetupFlow(claim.tenantId, claim.clientMembershipId, {
    redirectUri: `${selfUrl}?done=1`,
    exitUri: `${selfUrl}?cancelled=1`,
  });

  if (!started.ok) {
    if (started.code === "already_active") {
      return renderHtmlPage({
        status: 200,
        title: "Direct Debit already active",
        businessName,
        accent,
        heading: "Your Direct Debit is already set up",
        body: "Automatic Direct Debit renewals are already active on your membership. You do not need to do anything else.",
        primaryCta: { label: "Open member app", href: appUrl },
      });
    }
    return renderHtmlPage({
      status: 400,
      title: "Unable to start Direct Debit",
      businessName,
      accent,
      heading: "We could not open Direct Debit setup",
      body: started.error,
      secondaryCta: { label: "Open member app", href: appUrl },
    });
  }

  return NextResponse.redirect(started.authorisationUrl);
}
