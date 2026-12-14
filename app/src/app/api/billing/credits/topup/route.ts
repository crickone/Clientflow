import { NextResponse, type NextRequest } from "next/server";

import { getCurrentMembership } from "@/lib/auth";
import { startCreditTopup, type CreditProduct } from "@/lib/billing/creditTopup";

export const dynamic = "force-dynamic";

const PRODUCTS = new Set<CreditProduct>(["ai", "email", "voice"]);

/** Start a self-serve Stripe Checkout top-up for AI, Email, or Voice credits. */
export async function POST(req: NextRequest) {
  const m = getCurrentMembership();
  if (!m || m.role !== "admin") {
    return NextResponse.json({ ok: false, error: "Forbidden" }, { status: 403 });
  }

  const body = (await req.json().catch(() => null)) as {
    product?: string;
    amountCents?: number;
    returnPath?: string;
  } | null;

  const product = body?.product as CreditProduct | undefined;
  if (!product || !PRODUCTS.has(product)) {
    return NextResponse.json({ ok: false, error: "Invalid credit product." }, { status: 400 });
  }
  const amountCents = Number(body?.amountCents);
  const returnPath = typeof body?.returnPath === "string" ? body.returnPath : "/agents";

  const res = await startCreditTopup(m.tenant.id, product, amountCents, returnPath);
  if (!res.ok) {
    return NextResponse.json({ ok: false, error: res.error }, { status: 400 });
  }
  return NextResponse.json({ ok: true, redirectUrl: res.redirectUrl });
}
