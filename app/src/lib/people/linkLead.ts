import "server-only";

import { and, eq, isNull, or, sql } from "drizzle-orm";

import { db } from "@/lib/db";
import { leads } from "@/lib/db/schema";
import { phoneSuffixLikeSql } from "@/lib/attribution";
import { emailKey, firstNamesCompatible, personPhoneKey } from "@/lib/people/samePersonModel";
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
    const email = emailKey(client.email);
    const phoneKey = personPhoneKey(client.phone);
    const matchers = [];
    if (email) matchers.push(sql`lower(trim(${leads.email})) = ${email}`);
    const phoneSql = phoneSuffixLikeSql(leads.phone, client.phone);
    if (phoneSql) matchers.push(phoneSql);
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
      const emailMatch = Boolean(email && emailKey(lead.email) === email);
      const phoneMatch = Boolean(phoneKey && personPhoneKey(lead.phone) === phoneKey);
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
