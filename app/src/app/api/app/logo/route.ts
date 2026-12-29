import fs from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";

import { mediaSecurityHeaders } from "@/lib/api/mediaSecurityHeaders";
import { resolveLogoPathForTenant } from "@/lib/branding";
import { clientAppHost } from "@/lib/clientAppHost";
import { getClientSession, listLinkedClientAccounts } from "@/lib/clientAuth";
import { ensureLogoShape } from "@/lib/logoShapeFile";

export const dynamic = "force-dynamic";

const MIME_BY_EXT: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
};

/**
 * Member-app-only logo endpoint (`/api/app/logo`).
 *
 * Strictly resolves tenant ownership from the member's `cf_client_session`
 * cookie (or the custom business host on signed-out login pages) and NEVER
 * reads the staff admin session cookie. That prevents a coach logged into
 * Business A in the admin dashboard from seeing Business A's logo when viewing
 * Business B inside `/app`.
 *
 * Optional `?t=<tenantId>` allows the multi-business switcher dropdown to display
 * each linked business's own logo, strictly restricted to tenants the signed-in
 * member actually has an active linked credential for.
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const requestedRaw = url.searchParams.get("t");
  const requestedId = requestedRaw ? Number(requestedRaw) : null;
  const wantShape = url.searchParams.get("shape") === "1";

  const onHost = clientAppHost();
  const session = getClientSession();

  let targetTenantId: number | null = null;

  if (session) {
    if (requestedId !== null && Number.isInteger(requestedId) && requestedId > 0) {
      if (requestedId === session.tenantId) {
        targetTenantId = session.tenantId;
      } else {
        // Only serve another tenant's logo if this member has a verified linked account there.
        const linked = listLinkedClientAccounts(session, onHost?.tenantId ?? null);
        if (linked.some((a) => a.tenantId === requestedId)) {
          targetTenantId = requestedId;
        }
      }
    } else {
      targetTenantId = session.tenantId;
    }
  } else if (onHost) {
    if (requestedId === null || requestedId === onHost.tenantId) {
      targetTenantId = onHost.tenantId;
    }
  }

  if (!targetTenantId) {
    return NextResponse.json({ ok: false, error: "No logo available." }, { status: 404 });
  }

  let filePath = resolveLogoPathForTenant(targetTenantId);
  if (!filePath) {
    return NextResponse.json({ ok: false, error: "No logo uploaded." }, { status: 404 });
  }

  if (wantShape) {
    const shape = await ensureLogoShape(filePath);
    if (!shape) {
      return NextResponse.json({ ok: false, error: "No one-colour logo." }, { status: 404 });
    }
    filePath = shape;
  }

  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_BY_EXT[ext] ?? "application/octet-stream";
  const stat = fs.statSync(filePath);
  const stream = fs.createReadStream(filePath);

  return new Response(stream as unknown as BodyInit, {
    headers: {
      "Content-Type": contentType,
      "Content-Length": String(stat.size),
      "Cache-Control": wantShape ? "private, max-age=86400" : "no-store",
      ...mediaSecurityHeaders(),
    },
  });
}
