import { NextResponse, type NextRequest } from "next/server";

import { getAppBaseUrl } from "@/lib/appUrl";
import { completeCapture } from "@/lib/billing/capture";
import { retrieveStripeCaptureOutcome } from "@/lib/payments/stripeProvider";

export const dynamic = "force-dynamic";

/**
 * Return endpoint from hosted Stripe Checkout for SaaS subscription card
 * capture (`activate`, `update_card`, `reactivate`). Verifies the Checkout
 * Session directly against Stripe before applying idempotent `completeCapture`.
 *
 * Uses getAppBaseUrl() for all redirects because req.url behind Railway's
 * reverse proxy carries the internal bind host (0.0.0.0:8080).
 */
export async function GET(req: NextRequest) {
  const base = getAppBaseUrl();
  const ref = req.nextUrl.searchParams.get("ref")?.trim() ?? "";
  const sessionId = req.nextUrl.searchParams.get("session_id")?.trim() ?? "";

  if (!ref || !sessionId) {
    return NextResponse.redirect(new URL("/settings/billing?billing=missing", base));
  }

  try {
    const outcome = await retrieveStripeCaptureOutcome(sessionId, ref);
    const { returnTo } = await completeCapture(ref, outcome);
    const dest = new URL(returnTo, base);
    if (!outcome.ok) dest.searchParams.set("billing", "failed");
    return NextResponse.redirect(dest);
  } catch (err) {
    console.error("[billing] stripe-return failed:", err);
    return NextResponse.redirect(new URL("/settings/billing?billing=error", base));
  }
}
