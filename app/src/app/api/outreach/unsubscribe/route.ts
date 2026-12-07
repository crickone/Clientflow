import { NextResponse, type NextRequest } from "next/server";

import { getTenantById, runWithTenant } from "@/lib/db/tenant";
import { addSuppression } from "@/lib/outreach/store";
import { readOutreachUnsubscribeToken } from "@/lib/outreach/token";

export const dynamic = "force-dynamic";

const PAGE_STYLE =
  "margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#f8fafc;color:#0f172a;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;padding:24px;";
const CARD_STYLE =
  "max-width:440px;width:100%;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;padding:32px 28px;text-align:center;";
const HEADING_STYLE =
  "margin:0 0 10px;font-size:20px;font-weight:600;color:#0f172a;";
const BODY_STYLE = "margin:0;font-size:15px;line-height:1.55;color:#475569;";

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function htmlResponse(
  status: number,
  opts: { title: string; heading: string; message: string },
): NextResponse {
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>${escapeHtml(opts.title)}</title>
</head>
<body style="${PAGE_STYLE}">
<main style="${CARD_STYLE}">
<h1 style="${HEADING_STYLE}">${escapeHtml(opts.heading)}</h1>
<p style="${BODY_STYLE}">${escapeHtml(opts.message)}</p>
</main>
</body>
</html>`;

  return new NextResponse(html, {
    status,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

function invalidTokenResponse(): NextResponse {
  return htmlResponse(400, {
    title: "Invalid unsubscribe link",
    heading: "Unsubscribe link invalid",
    message:
      "This unsubscribe link is missing, invalid, or no longer active. Please reply directly to the email if you want to be removed.",
  });
}

function confirmedResponse(): NextResponse {
  return htmlResponse(200, {
    title: "Unsubscribed",
    heading: "Unsubscribed",
    message: "You've been unsubscribed. We will not email this address again.",
  });
}

async function handleUnsubscribe(token: string): Promise<NextResponse> {
  try {
    const claim = readOutreachUnsubscribeToken(token);
    if (!claim) {
      return invalidTokenResponse();
    }

    const tenant = getTenantById(claim.tenantId);
    if (!tenant || !tenant.isActive || tenant.archivedAt != null) {
      return invalidTokenResponse();
    }

    runWithTenant(tenant.id, () => {
      addSuppression({
        email: claim.email,
        reason: "unsubscribed",
        sourceProspectId: claim.prospectId,
      });
    });

    return confirmedResponse();
  } catch (err) {
    console.error("[outreach] /api/outreach/unsubscribe failed:", err);
    return invalidTokenResponse();
  }
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const token = request.nextUrl.searchParams.get("token") ?? "";
  return handleUnsubscribe(token);
}

/**
 * Support RFC 8058 one-click unsubscribe POST requests to the signed URL.
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  let token = request.nextUrl.searchParams.get("token") ?? "";
  if (!token) {
    try {
      const contentType = request.headers.get("content-type") ?? "";
      if (contentType.includes("application/json")) {
        const body = (await request.json()) as { token?: unknown };
        if (typeof body?.token === "string") token = body.token;
      } else if (contentType.includes("application/x-www-form-urlencoded")) {
        const text = await request.text();
        if (text.length <= 8192) {
          const params = new URLSearchParams(text);
          token = params.get("token") ?? "";
        }
      }
    } catch {
      token = "";
    }
  }
  return handleUnsubscribe(token);
}
