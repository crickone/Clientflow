"use server";

import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";

import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { clientMemberships, membershipPlans } from "@/lib/db/schema";
import { MAX_IMPORT_ROWS, dedupeKey } from "@/lib/memberImport";
import { addInterval } from "@/lib/memberships";
import { clientIndex, fillClientBlanks, insertClient } from "@/lib/people/clients";
import {
  getMigrationPlatform,
  parsePlatformCsv,
  type MigrationPlatformId,
} from "@/lib/platformImport/presets";
import { logActivity } from "@/lib/queries";

export interface PlatformImportResult {
  ok: true;
  platform: MigrationPlatformId;
  inserted: number;
  updated: number;
  duplicates: number;
  invalid: number;
  plansCreated: number;
  membershipsLinked: number;
}

const IMPORT_CHUNK = 500;

export async function importFromPlatformAction(input: {
  platform: MigrationPlatformId;
  csvText: string;
  linkMemberships: boolean;
  createMissingPlans: boolean;
}): Promise<PlatformImportResult | { ok: false; error: string }> {
  await requireAdmin();

  const spec = getMigrationPlatform(input?.platform);
  if (!spec) return { ok: false, error: "Unsupported migration platform." };

  const csvText = String(input?.csvText ?? "");
  const preview = parsePlatformCsv(spec.id, csvText);
  if (preview.rows.length === 0) return { ok: false, error: "No rows found in that CSV file." };
  if (preview.rows.length > MAX_IMPORT_ROWS) {
    return {
      ok: false,
      error: `That file has too many rows (max ${MAX_IMPORT_ROWS.toLocaleString()}).`,
    };
  }

  const linkMemberships = spec.supportsMemberships && Boolean(input.linkMemberships);
  const createMissingPlans = linkMemberships && Boolean(input.createMissingPlans);

  const index = clientIndex();
  const plans = linkMemberships
    ? db.select().from(membershipPlans).where(eq(membershipPlans.isActive, true)).all()
    : [];
  const planByName = new Map(plans.map((p) => [p.name.trim().toLowerCase(), p]));

  let plansCreated = 0;
  if (createMissingPlans) {
    for (const dp of preview.distinctPlans) {
      const key = dp.name.trim().toLowerCase();
      if (planByName.has(key)) continue;
      const insertedPlan = db
        .insert(membershipPlans)
        .values({
          name: dp.name.trim(),
          description: `Imported from ${spec.name}`,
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

  // Track active memberships already attached per client so re-imports stay idempotent.
  const activeClientPlans = new Set<string>();
  if (linkMemberships) {
    const existingLinks = db
      .select({ clientId: clientMemberships.clientId, membershipId: clientMemberships.membershipId })
      .from(clientMemberships)
      .where(and(eq(clientMemberships.status, "active")))
      .all();
    for (const l of existingLinks) {
      activeClientPlans.add(`${l.clientId}:${l.membershipId}`);
    }
  }

  let inserted = 0;
  let updated = 0;
  let duplicates = 0;
  let invalid = 0;
  let membershipsLinked = 0;

  const todayIso = new Date().toISOString().slice(0, 10);

  const applyRow = (r: (typeof preview.rows)[number]) => {
    if (!r.valid) {
      invalid++;
      return;
    }

    const key = dedupeKey({ email: r.email, phone: r.phone });
    const draft = {
      firstName: r.firstName || "Member",
      lastName: r.lastName || "",
      email: key.email,
      phone: r.phone || "",
      medicalNotes: r.medicalNotes,
    };

    let clientId: number;
    const same = index.find({ firstName: r.firstName || null, email: key.email, phone: r.phone });
    if (same) {
      const { client, filled } = fillClientBlanks(same, draft);
      clientId = client.id;
      if (filled) {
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
    }

    if (linkMemberships && r.membershipActive && r.membershipPlan) {
      const plan = planByName.get(r.membershipPlan.trim().toLowerCase());
      if (plan) {
        const pairKey = `${clientId}:${plan.id}`;
        if (!activeClientPlans.has(pairKey)) {
          const startDate = r.joinDateIso ?? todayIso;
          db.insert(clientMemberships)
            .values({
              membershipId: plan.id,
              clientId,
              membershipName: plan.name,
              priceCents: plan.priceCents,
              status: "active",
              startDate,
              nextBillingDate: addInterval(startDate, plan.billingInterval, plan.billingCount),
              billingInterval: plan.billingInterval,
              billingCount: plan.billingCount,
            })
            .run();
          activeClientPlans.add(pairKey);
          membershipsLinked++;
        }
      }
    }
  };

  for (let start = 0; start < preview.rows.length; start += IMPORT_CHUNK) {
    db.transaction(() => {
      for (const row of preview.rows.slice(start, start + IMPORT_CHUNK)) applyRow(row);
    });
  }

  await logActivity(
    "clients.import",
    `Imported ${inserted} ${spec.entityLabel} from ${spec.name}${updated ? `, ${updated} updated` : ""}${membershipsLinked ? `, ${membershipsLinked} memberships linked` : ""}`,
  );
  revalidatePath("/clients");
  revalidatePath("/memberships");

  return {
    ok: true,
    platform: spec.id,
    inserted,
    updated,
    duplicates,
    invalid,
    plansCreated,
    membershipsLinked,
  };
}
