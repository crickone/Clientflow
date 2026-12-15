import "server-only";

import { eq } from "drizzle-orm";

import { saveEntityCustomFields } from "@/lib/customFields/store";

type CustomFieldEntry = Parameters<typeof saveEntityCustomFields>[2][number];
import { db } from "@/lib/db";
import { membershipPlans } from "@/lib/db/schema";
import { MAX_IMPORT_ROWS, dedupeKey } from "@/lib/memberImport";
import { assignMembership } from "@/lib/memberships";
import { clientIndex, fillClientBlanks, insertClient } from "@/lib/people/clients";
import { logActivity } from "@/lib/queries";

/**
 * Deep Bulk Member Import module — the ONE write path for importing members
 * from either the generic spreadsheet wizard (`/clients/import`) or a platform
 * migration preset (`/settings/import/[platform]`).
 *
 * Guarantees applied uniformly to every import:
 *  - `Same person` deduplication via `clientIndex` (email/phone + compatible
 *    first name), so household members sharing contact details stay distinct.
 *  - Blank-first-name household guard: a row without a first name that matches
 *    an existing client on contact details alone only fills missing contact
 *    fields (never overwrites name, medical notes, custom fields, or plans).
 *  - Chunked SQLite transactions (500 rows/tx) for fast multi-thousand imports.
 *  - Optional custom field persistence (`saveEntityCustomFields`).
 *  - Membership attachment delegated through `assignMembership` (`Member
 *    standing`), enforcing the active-plan duplicate guard for BOTH new and
 *    matched existing members so re-imports are 100% idempotent.
 */

export interface MemberImportRow {
  valid: boolean;
  firstName: string;
  lastName: string;
  /** Optional explicit flag when an upstream parser already substituted a fallback firstName. */
  hasFirstName?: boolean;
  email: string;
  phone: string;
  joinDateIso: string | null;
  medicalNotes: string | null;
  membershipPlan: string | null;
  /** Whether the membership in the source export is currently active (default true). */
  membershipActive?: boolean;
  customFields?: CustomFieldEntry[];
}

export interface ImportMembersOptions {
  linkMemberships: boolean;
  createMissingPlans?: boolean;
  /** Label placed in auto-created plans' description, e.g. "Mindbody". */
  planOriginLabel?: string;
  /** Label used in the activity log, e.g. "spreadsheet" or "Mindbody". */
  sourceLabel: string;
  /** Plural/singular noun for the activity log (default "member(s)"). */
  entityLabel?: string;
  /** Rows per transaction chunk (default 500). */
  chunkSize?: number;
}

export interface ImportMembersSuccess {
  ok: true;
  inserted: number;
  updated: number;
  duplicates: number;
  invalid: number;
  plansCreated: number;
  membershipsLinked: number;
  customFieldsSaved: number;
}

export type ImportMembersResult = ImportMembersSuccess | { ok: false; error: string };

const DEFAULT_CHUNK = 500;

export async function importMembers(
  rows: readonly MemberImportRow[],
  options: ImportMembersOptions,
): Promise<ImportMembersResult> {
  if (rows.length === 0) return { ok: false, error: "No rows to import." };
  if (rows.length > MAX_IMPORT_ROWS) {
    return { ok: false, error: `That file has too many rows (max ${MAX_IMPORT_ROWS.toLocaleString()}).` };
  }

  const linkMemberships = Boolean(options.linkMemberships);
  const createMissingPlans = linkMemberships && Boolean(options.createMissingPlans);
  const chunkSize = Math.max(1, options.chunkSize ?? DEFAULT_CHUNK);
  const todayIso = new Date().toISOString().slice(0, 10);

  const index = clientIndex();
  const plans = linkMemberships
    ? db.select().from(membershipPlans).where(eq(membershipPlans.isActive, true)).all()
    : [];
  const planByName = new Map(plans.map((p) => [p.name.trim().toLowerCase(), p]));

  let plansCreated = 0;
  if (createMissingPlans) {
    const distinctActiveNames = new Map<string, string>();
    for (const r of rows) {
      if (!r.valid) continue;
      if (r.membershipActive === false || !r.membershipPlan) continue;
      const trimmed = r.membershipPlan.trim();
      const lower = trimmed.toLowerCase();
      if (trimmed && !distinctActiveNames.has(lower)) {
        distinctActiveNames.set(lower, trimmed);
      }
    }
    for (const [key, displayName] of distinctActiveNames) {
      if (planByName.has(key)) continue;
      const insertedPlan = db
        .insert(membershipPlans)
        .values({
          name: displayName,
          description: options.planOriginLabel ? `Imported from ${options.planOriginLabel}` : "Imported plan",
          priceCents: 0,
          billingInterval: "month",
          billingCount: 1,
          unlimitedSessions: true,
          forSale: false,
          isActive: true,
        })
        .returning()
        .get();
      if (insertedPlan) {
        planByName.set(key, insertedPlan);
        plansCreated++;
      }
    }
  }

  let inserted = 0;
  let updated = 0;
  let duplicates = 0;
  let invalid = 0;
  let membershipsLinked = 0;
  let customFieldsSaved = 0;

  const applyRow = (r: MemberImportRow) => {
    if (!r.valid) {
      invalid++;
      return;
    }

    const rawFirst = (r.firstName ?? "").trim();
    const rawLast = (r.lastName ?? "").trim();
    const hasFirstName = r.hasFirstName ?? Boolean(rawFirst);

    const firstName = rawFirst || rawLast || "Member";
    const lastName = rawFirst ? rawLast : "";
    const key = dedupeKey({ email: r.email, phone: r.phone });
    const draft = {
      firstName,
      lastName,
      email: key.email,
      phone: (r.phone ?? "").trim(),
      medicalNotes: r.medicalNotes || null,
    };

    const same = index.find({
      firstName: hasFirstName ? rawFirst : null,
      email: key.email,
      phone: draft.phone,
    });

    let clientId: number;
    let canAttachPersonalData = true;

    if (same) {
      // Blank-first-name household guard: a row without a first name matched on
      // contact details alone may be another household member, so only fill
      // missing contact details — never overwrite name, notes, custom fields, or plans.
      canAttachPersonalData = hasFirstName;
      const fill = hasFirstName ? draft : { email: draft.email, phone: draft.phone };
      const { client, filled } = fillClientBlanks(same, fill);
      clientId = client.id;

      const cfWritten =
        canAttachPersonalData && r.customFields && r.customFields.length > 0
          ? saveEntityCustomFields("client", clientId, r.customFields, "import")
          : 0;
      customFieldsSaved += cfWritten;

      if (filled || cfWritten > 0) {
        updated++;
        index.replace(client);
      } else {
        duplicates++;
      }
    } else {
      const created = insertClient({
        ...draft,
        ...(r.joinDateIso ? { createdAt: new Date(`${r.joinDateIso}T00:00:00`) } : {}),
      });
      clientId = created.id;
      inserted++;
      index.add(created);

      if (r.customFields && r.customFields.length > 0) {
        customFieldsSaved += saveEntityCustomFields("client", clientId, r.customFields, "import");
      }
    }

    if (
      linkMemberships &&
      canAttachPersonalData &&
      r.membershipActive !== false &&
      r.membershipPlan
    ) {
      const plan = planByName.get(r.membershipPlan.trim().toLowerCase());
      if (plan) {
        const res = assignMembership({
          membershipId: plan.id,
          clientId,
          startDate: r.joinDateIso ?? todayIso,
        });
        if (res.ok) membershipsLinked++;
      }
    }
  };

  for (let start = 0; start < rows.length; start += chunkSize) {
    db.transaction(() => {
      for (const row of rows.slice(start, start + chunkSize)) applyRow(row);
    });
  }

  const noun = options.entityLabel ?? (inserted === 1 ? "member" : "members");
  const details: string[] = [];
  if (updated) details.push(`${updated} updated`);
  if (membershipsLinked) details.push(`${membershipsLinked} memberships linked`);
  if (customFieldsSaved) details.push(`${customFieldsSaved} custom field values saved`);
  await logActivity(
    "clients.import",
    `Imported ${inserted} ${noun} from ${options.sourceLabel}${details.length ? `, ${details.join(", ")}` : ""}`,
  );

  return {
    ok: true,
    inserted,
    updated,
    duplicates,
    invalid,
    plansCreated,
    membershipsLinked,
    customFieldsSaved,
  };
}
