/**
 * Are two records the same person? Used before a lead or a client is created,
 * so the same person enquiring again, buying online or being added by staff
 * lands on the record they already have.
 *
 * Contact details alone are not enough: a household shares an email or a
 * phone (two family members, a partner buying with the other's email). So two
 * records are the same person when they share an email (trimmed, any case) or
 * a phone (normalised as inbound WhatsApp is matched, Irish default), AND
 * their first names are compatible:
 *   - equal ignoring case, accents, spaces and punctuation;
 *   - or either one is empty (or a placeholder the app writes when it has no
 *     name, like "Unknown" or "Online");
 *   - or one is a prefix of the other ("Cath" and "Catherine").
 * Different first names are different people, even with the same email or phone.
 *
 * Pure: no DB, so it runs under the plain test runner. The email and phone
 * keys are the ones the lead-ad/Messenger 24 hour merge uses (sameEnquiryModel).
 */
import { emailKey, phoneKey } from "@/lib/leads/sameEnquiryModel";

export { emailKey };

/**
 * First names the app writes when it has none (offers/fulfil.ts "Online",
 * scheduling/bookConsultation.ts "Unknown", the CSV import "Member"). They say
 * nothing about who the person is, so they count as empty.
 */
const PLACEHOLDER_FIRST_NAMES = new Set(["unknown", "online", "member"]);

/** A first name to compare: lower case, no accents, letters and digits only. "" when empty or a placeholder. */
export function firstNameKey(raw: string | null | undefined): string {
  const s = (raw ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");
  return PLACEHOLDER_FIRST_NAMES.has(s) ? "" : s;
}

/** True when the first names could be the same person's. */
export function firstNamesCompatible(a: string | null | undefined, b: string | null | undefined): boolean {
  const ka = firstNameKey(a);
  const kb = firstNameKey(b);
  if (!ka || !kb) return true;
  return ka.startsWith(kb) || kb.startsWith(ka);
}

/**
 * A phone to compare, "" when it cannot tell people apart: too short, or a
 * filler number made of one repeated digit ("000 000 0000").
 */
export function personPhoneKey(raw: string | null | undefined): string {
  const key = phoneKey(raw);
  if (!key) return "";
  const national = (raw ?? "").replace(/\D/g, "").replace(/^0+/, "");
  if (national.length === 0 || /^(\d)\1*$/.test(national)) return "";
  return key;
}

export interface PersonKeys {
  firstName?: string | null;
  email?: string | null;
  phone?: string | null;
}

/** How two records' contact details meet: by email, by phone, or not at all. */
export function sharedContact(a: PersonKeys, b: PersonKeys): "email" | "phone" | null {
  const ea = emailKey(a.email);
  if (ea && ea === emailKey(b.email)) return "email";
  const pa = personPhoneKey(a.phone);
  if (pa && pa === personPhoneKey(b.phone)) return "phone";
  return null;
}

/** The rule: a shared email or phone, and compatible first names. */
export function isSamePerson(a: PersonKeys, b: PersonKeys): boolean {
  return sharedContact(a, b) != null && firstNamesCompatible(a.firstName, b.firstName);
}

/** How well the first names agree: 2 equal, 1 one is a prefix of the other, 0 one is empty. */
function nameScore(a: string | null | undefined, b: string | null | undefined): number {
  const ka = firstNameKey(a);
  const kb = firstNameKey(b);
  if (!ka || !kb) return 0;
  return ka === kb ? 2 : 1;
}

/**
 * The candidate that is the same person as `want`, or null. When several are,
 * the one whose first name agrees best wins, then the one sharing the email,
 * then the earliest in `candidates` (callers order them by preference).
 */
export function findSamePerson<T extends PersonKeys>(want: PersonKeys, candidates: readonly T[]): T | null {
  if (!emailKey(want.email) && !personPhoneKey(want.phone)) return null;
  let best: T | null = null;
  let bestScore = -1;
  for (const c of candidates) {
    const shared = sharedContact(want, c);
    if (!shared || !firstNamesCompatible(want.firstName, c.firstName)) continue;
    const score = nameScore(want.firstName, c.firstName) * 2 + (shared === "email" ? 1 : 0);
    if (score > bestScore) {
      best = c;
      bestScore = score;
    }
  }
  return best;
}

/** The last digits of a phone key: a cheap SQL pre-filter before the exact match in code. "" when there is no phone. */
export function phoneTail(raw: string | null | undefined): string {
  const key = personPhoneKey(raw);
  return key ? key.slice(-7) : "";
}

export interface PersonIndex<T extends PersonKeys & { id: number }> {
  /** The record that is the same person as `want` (findSamePerson over those sharing its email or phone, lowest id first). */
  find(want: PersonKeys): T | undefined;
  add(item: T): void;
  /** Swap in a changed copy of a record (same id), indexed under its new details too. */
  replace(item: T): void;
}

/**
 * The rule over a set held in memory, looked up by email and phone key: the
 * CSV import (lib/people/clients.ts clientIndex) and its preview in the
 * import wizard use it, so both decide alike.
 */
export function personIndex<T extends PersonKeys & { id: number }>(items: readonly T[] = []): PersonIndex<T> {
  const byEmail = new Map<string, T[]>();
  const byPhone = new Map<string, T[]>();
  const put = (c: T) => {
    const e = emailKey(c.email);
    const p = personPhoneKey(c.phone);
    if (e && !(byEmail.get(e) ?? []).some((x) => x.id === c.id)) byEmail.set(e, [...(byEmail.get(e) ?? []), c]);
    if (p && !(byPhone.get(p) ?? []).some((x) => x.id === c.id)) byPhone.set(p, [...(byPhone.get(p) ?? []), c]);
  };
  const swap = (map: Map<string, T[]>, c: T) => {
    for (const [k, list] of map) map.set(k, list.map((x) => (x.id === c.id ? c : x)));
  };
  for (const c of items) put(c);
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
      put(c);
    },
  };
}
