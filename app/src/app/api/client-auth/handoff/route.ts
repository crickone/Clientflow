import { NextRequest, NextResponse } from "next/server";

import { getAppBaseUrl } from "@/lib/appUrl";
import { consumeClientSwitchHandoff, createClientSession } from "@/lib/clientAuth";
import { clientAppHost } from "@/lib/clientAppHost";

export const dynamic = "force-dynamic";

/**
 * Single-use cross-domain business switch handoff.
 * Consumes a 60-second cryptographic handoff token minted on a sibling domain
 * (e.g. switching from www.inspirehealthandfitness.ie/app to Clonmel Commercials
 * on app.adonisagent.ie/app), sets the destination domain's `cf_client_session`
 * cookie, and redirects straight into `/app`.
 */
export async function GET(req: NextRequest) {
  const token = req.nextUrl.searchParams.get("token") ?? "";
  const onHost = clientAppHost();
  const origin = onHost ? `https://${onHost.host}` : getAppBaseUrl();

  const res = consumeClientSwitchHandoff(token, onHost?.tenantId ?? null);
  if (!res.ok) {
    return NextResponse.redirect(new URL("/app/login", origin), { status: 303 });
  }

  await createClientSession(res.session);
  return NextResponse.redirect(new URL("/app", origin), { status: 303 });
}
