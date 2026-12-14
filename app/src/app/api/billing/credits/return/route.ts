import { NextResponse, type NextRequest } from "next/server";

import { getAppBaseUrl } from "@/lib/appUrl";
import { completeCreditTopup } from "@/lib/billing/creditTopup";

export const dynamic = "force-dynamic";

/**
 * Return endpoint from hosted Stripe Checkout for self-serve credit top-ups.
 * Verifies the Checkout Session directly against Stripe before crediting.
 */
export async function GET(req: NextRequest) {
  const base = getAppBaseUrl();
  const ref = req.nextUrl.searchParams.get("ref")?.trim() ?? "";
  const sessionId = req.nextUrl.searchParams.get("session_id")?.trim() ?? "";
  const returnParam = req.nextUrl.searchParams.get("return")?.trim() ?? "/agents";
  const safePath = returnParam.startsWith("/") && !returnParam.startsWith("//") ? returnParam : "/agents";

  if (!ref || !sessionId) {
    return NextResponse.redirect(new URL(`${safePath}?topup=missing`, base));
  }

  try {
    const res = await completeCreditTopup(ref, sessionId);
    const dest = new URL(safePath, base);
    dest.searchParams.set("topup", res.ok ? "ok" : "failed");
    return NextResponse.redirect(dest);
  } catch (err) {
    console.error("[billing] credit top-up return failed:", err);
    return NextResponse.redirect(new URL(`${safePath}?topup=error`, base));
  }
}
