import "server-only";

import { and, eq, isNull, or, sql } from "drizzle-orm";

import { db } from "@/lib/db";
import { leads } from "@/lib/db/schema";
import { firstNamesCompatible } from "@/lib/people/samePersonModel";
import { normalizePhone } from "@/lib/whatsapp/phone";
import { copyLeadCustomFieldsToClient } from "@/lib/customFields/store";

/**
 * Link any unlinked leads (`leads.client_id IS NULL`) belonging to this same
 * person (matching lowercased email or normalized phone + compatible first
 * name) to `client.id`.
 *
 * Ensures that when an ad-driven lead later books as a walk-in, self-books on
 * `/book`, or is added at `/clients/new`, their downstream treatments,
 * packages, memberships, and desk payments automatically move their lead card,
 * fire Meta CRM conversion events, and attribute revenue back to the ad.
 * Never throws.
 */
export function linkMatchingLeadsToClient(client: {
  id: number;
  firstName: string;
  email?: string | null;
  phone?: string | null;
}): number[] {
  try {
    const email = (client.email ?? "").trim().toLowerCase() || null;
    const phoneDigits = client.phone && client.phone !== "—" ? normalizePhone(client.phone) : "";
    const phoneSuffix = phoneDigits.length >= 7 ? phoneDigits.slice(-9) : "";
    const matchers = [];
    if (email) matchers.push(sql`lower(trim(${leads.email})) = ${email}`);
    if (phoneSuffix) {
      matchers.push(
        sql`replace(replace(replace(replace(replace(coalesce(${leads.phone}, ''), '+', ''), ' ', ''), '-', ''), '(', ''), ')', '') like ${`%${phoneSuffix}`}`,
      );
    }
    if (matchers.length === 0) return [];

    const candidates = db
      .select({
        id: leads.id,
        firstName: leads.firstName,
        email: leads.email,
        phone: leads.phone,
      })
      .from(leads)
      .where(and(isNull(leads.clientId), or(...matchers)))
      .all();

    const linkedIds: number[] = [];
    for (const lead of candidates) {
      const emailMatch = Boolean(email && (lead.email ?? "").trim().toLowerCase() === email);
      const phoneMatch = Boolean(phoneDigits && normalizePhone(lead.phone ?? "") === phoneDigits);
      if (!emailMatch && !phoneMatch) continue;
      if (!firstNamesCompatible(lead.firstName, client.firstName)) continue;

      db.update(leads)
        .set({ clientId: client.id, updatedAt: new Date() })
        .where(and(eq(leads.id, lead.id), isNull(leads.clientId)))
        .run();
      linkedIds.push(lead.id);
      try {
        copyLeadCustomFieldsToClient(lead.id, client.id, "lead_copy");
      } catch {
        // non-fatal
      }
    }
    return linkedIds;
  } catch (err) {
    console.error(`[people] linkMatchingLeadsToClient(#${client.id}) failed:`, err);
    return [];
  }
}
