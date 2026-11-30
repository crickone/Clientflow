import { NextResponse, type NextRequest } from "next/server";

import { verifyCheckoutToken } from "@/lib/offers/checkoutToken";
import { startCheckout } from "@/lib/offers/checkout";
import { parseArrival } from "@/lib/arrival";
import { clientIp, rateLimit } from "@/lib/rateLimit";
import { adContextFromRequest } from "@/lib/facebook/capi";
import { clearKnownVisitorCookie, isSecureRequest, knownVisitorPerson } from "@/lib/facebook/knownVisitor";

export const dynamic = "force-dynamic";

/**
 * Public: the landing page's Buy button. The signed token (minted by the page)
 * names the business, campaign, offer and return address; the body carries
 * nothing else that matters. Answers with the Stripe Checkout URL to go to.
 */
export async function POST(req: NextRequest) {
  const rl = rateLimit(`offer-checkout:${clientIp(req)}`, 20, 60 * 1000);
  if (!rl.ok) return NextResponse.json({ ok: false, error: "Too many tries. Please wait a minute." }, { status: 429 });
  let body: { token?: unknown; arrival?: unknown; eventId?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Bad request." }, { status: 400 });
  }
  const claim = verifyCheckoutToken(String(body.token ?? ""));
  if (!claim) return NextResponse.json({ ok: false, error: "This page is out of date. Please refresh and try again." }, { status: 400 });
  // The browser's InitiateCheckout event id, so the server's copy is the same event.
  const eventId = typeof body.eventId === "string" && /^[\w-]{8,80}$/.test(body.eventId) ? body.eventId : null;
  // A consented visitor who signed up or enquired on this site before: their
  // InitiateCheckout carries their hashed email, phone and lead id.
  const person = knownVisitorPerson(req.headers.get("cookie"), claim.tenantId);
  const r = await startCheckout(claim, parseArrival(body.arrival), adContextFromRequest(req), eventId, person);
  const res = r.ok ? NextResponse.json(r) : NextResponse.json(r, { status: 409 });
  // Declined or withdrawn since: the known-visitor cookie goes.
  const clear = clearKnownVisitorCookie(req.headers.get("cookie"), isSecureRequest(req));
  if (clear) res.headers.append("Set-Cookie", clear);
  return res;
}
