import { NextResponse, type NextRequest } from "next/server";

import { gocardlessWebhookSecret } from "@/lib/gocardless/api";
import { tenantForGoCardlessOrg } from "@/lib/gocardless/connection";
import {
  processGoCardlessWebhookEvent,
  type GoCardlessWebhookEvent,
} from "@/lib/gocardless/memberships";
import { verifyGoCardlessSignature } from "@/lib/gocardless/webhookSignature";

export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 512 * 1024;

/**
 * GoCardless Partner webhook endpoint. Public route (allow-listed in
 * middleware.ts); verified strictly via HMAC-SHA256 `Webhook-Signature` header
 * against `GOCARDLESS_WEBHOOK_SECRET`.
 *
 * Each event names its merchant `links.organisation`, which maps strictly to
 * one tenant in `gocardless_connections` (never falling back to any default).
 * Returns 498 on invalid signature (GoCardless standard) and 200 on verified
 * receipt.
 */
export async function POST(req: NextRequest) {
  const raw = await req.text();
  if (raw.length > MAX_BODY_BYTES) {
    return NextResponse.json({ ok: false }, { status: 413 });
  }

  const secret = gocardlessWebhookSecret();
  if (!verifyGoCardlessSignature(raw, req.headers.get("webhook-signature"), secret)) {
    return NextResponse.json({ ok: false, error: "Invalid webhook signature." }, { status: 498 });
  }

  let body: { events?: GoCardlessWebhookEvent[] };
  try {
    body = JSON.parse(raw);
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON." }, { status: 400 });
  }

  const events = Array.isArray(body.events) ? body.events : [];
  let processed = 0;
  let ignored = 0;

  try {
    for (const ev of events) {
      const orgId = ev.links?.organisation?.trim();
      if (!orgId) {
        ignored++;
        continue;
      }
      const tenantId = tenantForGoCardlessOrg(orgId);
      if (!tenantId) {
        ignored++;
        continue;
      }
      const res = await processGoCardlessWebhookEvent(tenantId, ev);
      if (res.status === "processed") processed++;
      else ignored++;
    }
  } catch (err) {
    console.error("[gocardless webhook] processing error:", err);
    return NextResponse.json({ ok: false }, { status: 500 });
  }

  return NextResponse.json({ ok: true, processed, ignored });
}
