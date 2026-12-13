import { NextResponse, type NextRequest } from "next/server";
import { eq } from "drizzle-orm";

import { createClientSession, loginClient } from "@/lib/clientAuth";
import { clientAppHost } from "@/lib/clientAppHost";
import { getTenantDbById } from "@/lib/db/tenant";
import { clients } from "@/lib/db/schema";
import { rateLimit, resetRateLimit, clientIp } from "@/lib/rateLimit";

export const dynamic = "force-dynamic";

// Brute-force / credential-stuffing throttle, per client IP — mirrors the
// coach/platform login's throttle (api/auth/login/route.ts). A distinct key
// prefix keeps this bucket separate from the coach-login one so traffic on
// one login surface never eats into the other's allowance for the same IP
// (e.g. a shared gym/office network hitting both forms).
const MAX_ATTEMPTS = 10;
const WINDOW_MS = 5 * 60 * 1000;

export async function POST(req: NextRequest) {
  const rlKey = `client-login:${clientIp(req)}`;
  const rl = rateLimit(rlKey, MAX_ATTEMPTS, WINDOW_MS);
  if (!rl.ok) {
    return NextResponse.json(
      { ok: false, error: "Too many attempts. Please wait a few minutes and try again." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } },
    );
  }

  let body: { email?: string; password?: string };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Bad request." }, { status: 400 });
  }
  const email = (body.email ?? "").trim();
  const password = body.password ?? "";
  if (!email || !password) {
    return NextResponse.json({ ok: false, error: "Email and password are required." }, { status: 400 });
  }
  const rlEmail = rateLimit(`client-login:email:${email.toLowerCase()}`, MAX_ATTEMPTS, WINDOW_MS);
  if (!rlEmail.ok) {
    return NextResponse.json(
      { ok: false, error: "Too many attempts. Please wait a few minutes and try again." },
      { status: 429, headers: { "Retry-After": String(rlEmail.retryAfterSec) } },
    );
  }
  const info = loginClient(email, password);
  // On a business's own domain, only its members sign in. Same answer as a
  // wrong password, so the form never says which emails exist elsewhere.
  const onHost = clientAppHost();
  if (!info || (onHost && info.tenantId !== onHost.tenantId)) {
    return NextResponse.json(
      { ok: false, error: onHost ? "Incorrect email or password. Members of another gym sign in through that gym's app." : "Incorrect email or password." },
      { status: 401 },
    );
  }
  // Guard against orphaned credentials whose client row was previously deleted.
  const memberExists = getTenantDbById(info.tenantId)
    .select({ id: clients.id })
    .from(clients)
    .where(eq(clients.id, info.clientId))
    .get();
  if (!memberExists) {
    return NextResponse.json({ ok: false, error: "Incorrect email or password." }, { status: 401 });
  }
  await createClientSession(info);
  // Successful login — clear this IP's attempt counter so earlier mistyped
  // passwords don't count against a now-authenticated user.
  resetRateLimit(rlKey);
  return NextResponse.json({ ok: true });
}
