import "server-only";

import { eq } from "drizzle-orm";

import { getTenantDbById } from "@/lib/db/tenant";
import { leads } from "@/lib/db/schema";
import { readTokenPayload, signTokenPayload } from "@/lib/signedToken";
import { ADS_CONSENT_COOKIE, cookieValue, externalIdFor, type Person } from "./capiModel";

/**
 * A visitor who told us who they are on a business's site (an enquiry or a
 * campaign sign-up), remembered so their later events on that site (an
 * offer seen, a checkout started) carry their hashed email, phone and our
 * lead id, which is how Meta matches an event to a person.
 *
 * Advertising consent only: the cookie is set only when the visitor has
 * accepted advertising cookies, and read only while they still have (the
 * consent cookie is there). It holds a signed lead id, never the person's
 * details; those are looked up on our side and hashed before they leave.
 */
export const KNOWN_VISITOR_COOKIE = "aa_known";
const MAX_AGE_S = 30 * 24 * 60 * 60;

/** The Set-Cookie value for a consented visitor who just became lead `leadId`. Null without a signing secret. */
export function knownVisitorCookie(tenantId: number, leadId: number, secure: boolean): string | null {
  const token = signTokenPayload({ k: "known", t: tenantId, l: leadId });
  if (!token) return null;
  return `${KNOWN_VISITOR_COOKIE}=${token}; Path=/; Max-Age=${MAX_AGE_S}; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}`;
}

/** Whether a request came over https (directly, or behind the proxy). */
export function isSecureRequest(req: Request): boolean {
  return (req.headers.get("x-forwarded-proto") ?? "").split(",")[0].trim() === "https" || req.url.startsWith("https:");
}

/** The lead id a consented visitor's cookie names for this business, else null. */
export function knownVisitorLeadId(cookieHeader: string | null | undefined, tenantId: number): number | null {
  if (cookieValue(cookieHeader, ADS_CONSENT_COOKIE) !== "1") return null;
  const raw = cookieValue(cookieHeader, KNOWN_VISITOR_COOKIE);
  const p = raw ? readTokenPayload(raw) : null;
  if (!p || p.k !== "known" || Number(p.t) !== tenantId) return null;
  const leadId = Number(p.l);
  return Number.isInteger(leadId) && leadId > 0 ? leadId : null;
}

/** The person behind a consented, known visitor, for an event's user_data. Empty when unknown. */
export function knownVisitorPerson(cookieHeader: string | null | undefined, tenantId: number): Person {
  const leadId = knownVisitorLeadId(cookieHeader, tenantId);
  if (leadId == null) return {};
  try {
    const lead = getTenantDbById(tenantId)
      .select({ email: leads.email, phone: leads.phone, firstName: leads.firstName, lastName: leads.lastName })
      .from(leads)
      .where(eq(leads.id, leadId))
      .get();
    if (!lead) return {};
    return { ...lead, externalId: externalIdFor(tenantId, "lead", leadId) };
  } catch {
    return {};
  }
}
