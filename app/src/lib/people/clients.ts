import "server-only";

import { asc, or, sql, type SQL } from "drizzle-orm";

import { db } from "@/lib/db";
import { clients, type Client } from "@/lib/db/schema";
import type { TenantDb } from "@/lib/db/tenant";
import { emailKey, firstNameKey, findSamePerson, personPhoneKey, phoneTail, type PersonKeys } from "./samePersonModel";

/**
 * One client record per person. Every place that adds a client goes through
 * findOrCreateClient: when an existing client is the same person
 * (samePersonModel.ts: a shared email or phone AND a compatible first name)
 * that client is returned, with its empty fields filled from the new details,
 * instead of a second record. Someone else sharing the email or phone (a
 * partner, a family member) gets their own client.
 *
 * The staff "Add client" form and Adonis's create_client refuse a same-person
 * match with "<name> is already a client" instead (findSameClient), so staff
 * see the existing record rather than a silent merge.
 */

type Tx = Parameters<Parameters<TenantDb["transaction"]>[0]>[0];
/** The ambient tenant db, a tenant db by id, or a transaction on one. */
export type ClientQ = TenantDb | Tx;

export interface ClientDraft {
  firstName: string;
  lastName: string;
  email?: string | null;
  phone: string;
  dateOfBirth?: string | null;
  address?: string | null;
  medicalNotes?: string | null;
  emergencyContactName?: string | null;
  emergencyContactPhone?: string | null;
  gdprConsent?: boolean;
  trainingMode?: "coach" | "diy";
  createdAt?: Date;
}

/** What the app writes when it has nothing: "", or the "—" walk-ins and lead conversions use. */
function blank(v: string | null | undefined): boolean {
  const s = (v ?? "").trim();
  return s === "" || s === "—" || s === "-";
}

function text(v: string | null | undefined): string | null {
  const s = (v ?? "").trim();
  return s === "" ? null : s;
}

/** "Mary Byrne", for messages. */
export function clientName(c: Pick<Client, "firstName" | "lastName">): string {
  return [c.firstName, blank(c.lastName) ? "" : c.lastName].filter(Boolean).join(" ").trim() || "This person";
}

const phoneDigitsSql = sql`replace(replace(replace(replace(replace(replace(coalesce(${clients.phone}, ''), ' ', ''), '-', ''), '(', ''), ')', ''), '.', ''), '/', '')`;

/** The existing client that is the same person, or undefined. The oldest wins a tie (the original record). */
export function findSameClient(want: PersonKeys, q: ClientQ = db): Client | undefined {
  const email = emailKey(want.email);
  const tail = phoneTail(want.phone);
  if (!email && !tail) return undefined;
  const conds: SQL[] = [];
  if (email) conds.push(sql`lower(trim(${clients.email})) = ${email}`);
  if (tail) conds.push(sql`${phoneDigitsSql} like ${`%${tail}`}`);
  const rows = q.select().from(clients).where(or(...conds)).orderBy(asc(clients.id)).all();
  return findSamePerson(want, rows) ?? undefined;
}

/** The fields of `c` that are empty and that `d` has. Nothing set is ever overwritten. */
export function clientBlanks(c: Client, d: Partial<ClientDraft>): Partial<typeof clients.$inferInsert> {
  const set: Partial<typeof clients.$inferInsert> = {};
  // A placeholder name ("Online", "Unknown") gives way to a real one, as a pair.
  if (!firstNameKey(c.firstName) && firstNameKey(d.firstName)) {
    set.firstName = d.firstName!.trim();
    if (blank(c.lastName) && !blank(d.lastName)) set.lastName = d.lastName!.trim();
  } else if (blank(c.lastName) && !blank(d.lastName) && firstNameKey(d.firstName) === firstNameKey(c.firstName)) {
    set.lastName = d.lastName!.trim();
  }
  if (!emailKey(c.email) && emailKey(d.email)) set.email = d.email!.trim();
  if (!personPhoneKey(c.phone) && blank(c.phone) && !blank(d.phone)) set.phone = d.phone!.trim();
  if (!text(c.dateOfBirth) && text(d.dateOfBirth)) set.dateOfBirth = text(d.dateOfBirth);
  if (!text(c.address) && text(d.address)) set.address = text(d.address);
  if (!text(c.medicalNotes) && text(d.medicalNotes)) set.medicalNotes = text(d.medicalNotes);
  if (!text(c.emergencyContactName) && text(d.emergencyContactName)) set.emergencyContactName = text(d.emergencyContactName);
  if (!text(c.emergencyContactPhone) && text(d.emergencyContactPhone)) set.emergencyContactPhone = text(d.emergencyContactPhone);
  if (!c.gdprConsent && d.gdprConsent) {
    set.gdprConsent = true;
    set.gdprConsentDate = new Date();
  }
  return set;
}

/** Fill a client's empty fields from `d`. Returns the client as it now is, and whether anything changed. */
export function fillClientBlanks(c: Client, d: Partial<ClientDraft>, q: ClientQ = db): { client: Client; filled: boolean } {
  const set = clientBlanks(c, d);
  if (Object.keys(set).length === 0) return { client: c, filled: false };
  const [client] = q
    .update(clients)
    .set({ ...set, updatedAt: new Date() })
    .where(sql`${clients.id} = ${c.id}`)
    .returning()
    .all();
  return { client: client ?? c, filled: true };
}

/**
 * Insert a client with no lookup. Only for a caller that has just looked for
 * the same person itself and found no one (the CSV import, over clientIndex);
 * everything else calls findOrCreateClient.
 */
export function insertClient(d: ClientDraft, q: ClientQ = db): Client {
  return q
    .insert(clients)
    .values({
      firstName: d.firstName,
      lastName: d.lastName,
      email: text(d.email),
      phone: d.phone,
      dateOfBirth: text(d.dateOfBirth),
      address: text(d.address),
      medicalNotes: text(d.medicalNotes),
      emergencyContactName: text(d.emergencyContactName),
      emergencyContactPhone: text(d.emergencyContactPhone),
      gdprConsent: d.gdprConsent ?? false,
      gdprConsentDate: d.gdprConsent ? new Date() : null,
      ...(d.trainingMode ? { trainingMode: d.trainingMode } : {}),
      ...(d.createdAt ? { createdAt: d.createdAt } : {}),
    })
    .returning()
    .get();
}

/**
 * The client who is the same person as `d` (empty fields filled from it), or
 * a new client. `created` is true only for a new record: callers fire
 * "new_client_created" on that alone.
 */
export function findOrCreateClient(d: ClientDraft, q: ClientQ = db): { client: Client; created: boolean; filled: boolean } {
  const same = findSameClient({ firstName: d.firstName, email: d.email, phone: d.phone }, q);
  if (same) {
    const { client, filled } = fillClientBlanks(same, d, q);
    return { client, created: false, filled };
  }
  return { client: insertClient(d, q), created: true, filled: false };
}

/**
 * The same rule over a set loaded once, for a bulk import (thousands of rows
 * would mean thousands of table scans otherwise). Clients added during the
 * import are added to the set, so a person twice in one file is one client.
 */
export function clientIndex(q: ClientQ = db): { find(want: PersonKeys): Client | undefined; add(c: Client): void; replace(c: Client): void } {
  const byEmail = new Map<string, Client[]>();
  const byPhone = new Map<string, Client[]>();
  const put = (c: Client) => {
    const e = emailKey(c.email);
    const p = personPhoneKey(c.phone);
    if (e) byEmail.set(e, [...(byEmail.get(e) ?? []), c]);
    if (p) byPhone.set(p, [...(byPhone.get(p) ?? []), c]);
  };
  for (const c of q.select().from(clients).orderBy(asc(clients.id)).all()) put(c);
  const swap = (map: Map<string, Client[]>, c: Client) => {
    for (const [k, list] of map) map.set(k, list.map((x) => (x.id === c.id ? c : x)));
  };
  return {
    find(want) {
      const e = emailKey(want.email);
      const p = personPhoneKey(want.phone);
      const pool = [...(e ? byEmail.get(e) ?? [] : []), ...(p ? byPhone.get(p) ?? [] : [])];
      const seen = new Set<number>();
      const unique = pool.filter((c) => (seen.has(c.id) ? false : (seen.add(c.id), true))).sort((a, b) => a.id - b.id);
      return findSamePerson(want, unique) ?? undefined;
    },
    add: put,
    replace(c) {
      swap(byEmail, c);
      swap(byPhone, c);
      const e = emailKey(c.email);
      const p = personPhoneKey(c.phone);
      if (e && !(byEmail.get(e) ?? []).some((x) => x.id === c.id)) byEmail.set(e, [...(byEmail.get(e) ?? []), c]);
      if (p && !(byPhone.get(p) ?? []).some((x) => x.id === c.id)) byPhone.set(p, [...(byPhone.get(p) ?? []), c]);
    },
  };
}
