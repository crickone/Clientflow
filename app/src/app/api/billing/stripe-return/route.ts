import { NextResponse, type NextRequest } from "next/server";

import { completeCapture } from "@/lib/billing/capture";
import { retrieveStripeCaptureOutcome } from "@/lib/payments/stripeProvider";

export const dynamic = "force-dynamic";

/**
 * Return endpoint from hosted Stripe Checkout for SaaS subscription card
 * capture (`activate`, `update_card`, `reactivate`). Verifies the Checkout
 * Session directly against Stripe before applying idempotent `completeCapture`.
 */
export async function GET(req: NextRequest) {
  const ref = req.nextUrl.searchParams.get("ref")?.trim() ?? "";
  const sessionId = req.nextUrl.searchParams.get("session_id")?.trim() ?? "";

  if (!ref || !sessionId) {
    return NextResponse.redirect(new URL("/settings/billing?billing=missing", req.url));
  }

  try {
    const outcome = await retrieveStripeCaptureOutcome(sessionId, ref);
    const { returnTo } = await completeCapture(ref, outcome);
    const dest = new URL(returnTo, req.url);
    if (!outcome.ok) dest.searchParams.set("billing", "failed");
    return NextResponse.redirect(dest);
  } catch (err) {
    console.error("[billing] stripe-return failed:", err);
    return NextResponse.redirect(new URL("/settings/billing?billing=error", req.url));
  }
}
