import "server-only";

import { and, asc, eq, inArray, or, sql } from "drizzle-orm";

import { db } from "@/lib/db";
import {
  clients,
  customFields,
  customFieldValues,
  leads,
  type CustomField,
} from "@/lib/db/schema";
import type { TenantDb } from "@/lib/db/tenant";
import { emailKey, isSamePerson, phoneTail } from "@/lib/people/samePersonModel";
import {
  cleanCustomFieldValue,
  humanizeFieldLabel,
  isLikelySensitiveField,
  normalizeFieldKey,
  shouldOverwriteValue,
  type CustomFieldEntityType,
  type CustomFieldSource,
  type CustomFieldValueSource,
} from "./model";

type Tx = Parameters<Parameters<TenantDb["transaction"]>[0]>[0];
export type CustomFieldQ = TenantDb | Tx;

export interface CustomFieldWithValue {
  fieldId: number;
  key: string;
  label: string;
  sensitive: boolean;
  archived: boolean;
  fieldSource: CustomFieldSource;
  value: string;
  valueSource: CustomFieldValueSource;
  updatedAt: Date;
}

export interface CustomFieldSummary extends CustomField {
  leadCount: number;
  clientCount: number;
}

export interface EnsureFieldOpts {
  label?: string;
  source?: CustomFieldSource;
  sensitive?: boolean;
}

/**
 * Find or auto-create a tenant custom field definition by normalized key.
 * If the field already exists, it is returned untouched (preserving admin edits
 * to its label or sensitive flag).
 */
export function ensureCustomField(
  rawKeyOrLabel: string,
  opts: EnsureFieldOpts = {},
  q: CustomFieldQ = db,
): CustomField | null {
  const key = normalizeFieldKey(rawKeyOrLabel);
  if (!key) return null;

  const existing = q.select().from(customFields).where(eq(customFields.key, key)).get();
  if (existing) {
    // If previously archived and fresh data arrives from FB/import, keep archived
    // unless caller explicitly created it manually? Actually leave archived flag
    // alone so admin's decision is respected.
    return existing;
  }

  const label = (opts.label?.trim() || humanizeFieldLabel(rawKeyOrLabel) || key).slice(0, 140);
  const sensitive = opts.sensitive ?? isLikelySensitiveField(`${key} ${label}`);
  const source: CustomFieldSource = opts.source ?? "manual";
  const maxPos = q
    .select({ max: sql<number>`coalesce(max(${customFields.position}), -1)` })
    .from(customFields)
    .get()?.max ?? -1;

  const now = new Date();
  const inserted = q
    .insert(customFields)
    .values({
      key,
      label,
      source,
      sensitive,
      archived: false,
      position: maxPos + 1,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoNothing({ target: customFields.key })
    .returning()
    .get();

  if (inserted) return inserted;
  return q.select().from(customFields).where(eq(customFields.key, key)).get() ?? null;
}

/** List all custom field definitions for the current tenant, ordered by position then id. */
export function listCustomFields(
  opts: { includeArchived?: boolean } = {},
  q: CustomFieldQ = db,
): CustomField[] {
  const rows = opts.includeArchived
    ? q.select().from(customFields).orderBy(asc(customFields.position), asc(customFields.id)).all()
    : q
        .select()
        .from(customFields)
        .where(eq(customFields.archived, false))
        .orderBy(asc(customFields.position), asc(customFields.id))
        .all();
  return rows;
}

/** List all custom fields with lead/client usage counts for the Settings page. */
export function listCustomFieldsWithCounts(q: CustomFieldQ = db): CustomFieldSummary[] {
  const fields = listCustomFields({ includeArchived: true }, q);
  if (fields.length === 0) return [];
  const counts = q
    .select({
      fieldId: customFieldValues.fieldId,
      entityType: customFieldValues.entityType,
      count: sql<number>`count(*)`,
    })
    .from(customFieldValues)
    .groupBy(customFieldValues.fieldId, customFieldValues.entityType)
    .all();

  const leadMap = new Map<number, number>();
  const clientMap = new Map<number, number>();
  for (const c of counts) {
    if (c.entityType === "lead") leadMap.set(c.fieldId, Number(c.count));
    else if (c.entityType === "client") clientMap.set(c.fieldId, Number(c.count));
  }
  return fields.map((f) => ({
    ...f,
    leadCount: leadMap.get(f.id) ?? 0,
    clientCount: clientMap.get(f.id) ?? 0,
  }));
}

/** Update an existing custom field's label, sensitive flag, or archived state. */
export function updateCustomField(
  fieldId: number,
  patch: { label?: string; sensitive?: boolean; archived?: boolean },
  q: CustomFieldQ = db,
): CustomField | null {
  const set: Partial<typeof customFields.$inferInsert> = { updatedAt: new Date() };
  if (patch.label !== undefined) {
    const clean = patch.label.trim();
    if (clean) set.label = clean.slice(0, 140);
  }
  if (patch.sensitive !== undefined) set.sensitive = patch.sensitive;
  if (patch.archived !== undefined) set.archived = patch.archived;
  return (
    q
      .update(customFields)
      .set(set)
      .where(eq(customFields.id, fieldId))
      .returning()
      .get() ?? null
  );
}

/**
 * Save a batch of raw key/label -> value pairs onto a lead or client.
 * - Cleans placeholder values (`"Type here"`, `"If YES, please let us know."`, etc.).
 * - Auto-creates missing `custom_fields` definitions (unless `value` is blank/placeholder).
 * - Respects overwrite precedence (`manual` > `facebook` > `import` / `lead_copy`).
 * Returns the number of values created or updated.
 */
export function saveEntityCustomFields(
  entityType: CustomFieldEntityType,
  entityId: number,
  entries: Array<{ keyOrLabel: string; label?: string; value: unknown; sensitive?: boolean }>,
  source: CustomFieldValueSource,
  q: CustomFieldQ = db,
): number {
  if (!entries.length) return 0;

  const fieldSource: CustomFieldSource =
    source === "facebook" ? "facebook" : source === "import" ? "import" : "manual";

  // Preload existing values for this entity to check overwrite rules in memory.
  const existingRows = q
    .select()
    .from(customFieldValues)
    .where(and(eq(customFieldValues.entityType, entityType), eq(customFieldValues.entityId, entityId)))
    .all();
  const byFieldId = new Map(existingRows.map((r) => [r.fieldId, r]));

  let written = 0;
  const now = new Date();

  for (const entry of entries) {
    const cleaned = cleanCustomFieldValue(entry.value);
    if (!cleaned) continue;

    const field = ensureCustomField(
      entry.keyOrLabel,
      { label: entry.label, source: fieldSource, sensitive: entry.sensitive },
      q,
    );
    if (!field) continue;

    const existing = byFieldId.get(field.id);
    if (existing) {
      if (existing.value === cleaned) continue;
      if (!shouldOverwriteValue(existing.source, source)) continue;
      q.update(customFieldValues)
        .set({ value: cleaned, source, updatedAt: now })
        .where(eq(customFieldValues.id, existing.id))
        .run();
      byFieldId.set(field.id, { ...existing, value: cleaned, source, updatedAt: now });
      written++;
    } else {
      const inserted = q
        .insert(customFieldValues)
        .values({
          entityType,
          entityId,
          fieldId: field.id,
          value: cleaned,
          source,
          updatedAt: now,
        })
        .returning()
        .get();
      if (inserted) byFieldId.set(field.id, inserted);
      written++;
    }
  }
  return written;
}

/**
 * Convenience wrapper for saving a plain Record<string, unknown> (e.g. Meta `raw.answers`).
 */
export function saveEntityCustomFieldMap(
  entityType: CustomFieldEntityType,
  entityId: number,
  answers: Record<string, unknown>,
  source: CustomFieldValueSource,
  q: CustomFieldQ = db,
): number {
  const entries = Object.entries(answers).map(([keyOrLabel, value]) => ({
    keyOrLabel,
    value,
  }));
  return saveEntityCustomFields(entityType, entityId, entries, source, q);
}

/**
 * Save explicit staff edits for a lead or client by `fieldId`.
 * Blank values delete the stored value row; non-blank values upsert with source `"manual"`.
 */
export function setEntityCustomFieldValuesById(
  entityType: CustomFieldEntityType,
  entityId: number,
  updates: Array<{ fieldId: number; value: string }>,
  q: CustomFieldQ = db,
): void {
  const now = new Date();
  for (const u of updates) {
    const trimmed = String(u.value ?? "").trim();
    const existing = q
      .select()
      .from(customFieldValues)
      .where(
        and(
          eq(customFieldValues.entityType, entityType),
          eq(customFieldValues.entityId, entityId),
          eq(customFieldValues.fieldId, u.fieldId),
        ),
      )
      .get();

    if (!trimmed) {
      if (existing) {
        q.delete(customFieldValues).where(eq(customFieldValues.id, existing.id)).run();
      }
      continue;
    }

    if (existing) {
      if (existing.value !== trimmed || existing.source !== "manual") {
        q.update(customFieldValues)
          .set({ value: trimmed, source: "manual", updatedAt: now })
          .where(eq(customFieldValues.id, existing.id))
          .run();
      }
    } else {
      q.insert(customFieldValues)
        .values({
          entityType,
          entityId,
          fieldId: u.fieldId,
          value: trimmed,
          source: "manual",
          updatedAt: now,
        })
        .run();
    }
  }
}

/** Read all populated custom field values directly on a lead or client. */
export function getEntityCustomFields(
  entityType: CustomFieldEntityType,
  entityId: number,
  opts: { includeSensitive?: boolean; includeArchived?: boolean } = {},
  q: CustomFieldQ = db,
): CustomFieldWithValue[] {
  const includeSensitive = opts.includeSensitive ?? true;
  const includeArchived = opts.includeArchived ?? false;

  const rows = q
    .select({
      fieldId: customFields.id,
      key: customFields.key,
      label: customFields.label,
      sensitive: customFields.sensitive,
      archived: customFields.archived,
      fieldSource: customFields.source,
      position: customFields.position,
      value: customFieldValues.value,
      valueSource: customFieldValues.source,
      updatedAt: customFieldValues.updatedAt,
    })
    .from(customFieldValues)
    .innerJoin(customFields, eq(customFieldValues.fieldId, customFields.id))
    .where(and(eq(customFieldValues.entityType, entityType), eq(customFieldValues.entityId, entityId)))
    .orderBy(asc(customFields.position), asc(customFields.id))
    .all();

  return rows
    .filter((r) => (includeSensitive || !r.sensitive) && (includeArchived || !r.archived))
    .map(({ position: _pos, ...rest }) => rest);
}

/**
 * Copy a lead's custom field values onto a client (fill-blanks only by default,
 * or `"facebook"` precedence when fresh lead form answers arrive for an already-linked client).
 */
export function copyLeadCustomFieldsToClient(
  leadId: number,
  clientId: number,
  source: "lead_copy" | "facebook" = "lead_copy",
  q: CustomFieldQ = db,
): number {
  const leadVals = q
    .select({
      fieldId: customFieldValues.fieldId,
      value: customFieldValues.value,
    })
    .from(customFieldValues)
    .where(and(eq(customFieldValues.entityType, "lead"), eq(customFieldValues.entityId, leadId)))
    .all();
  if (leadVals.length === 0) return 0;

  const existingClientVals = q
    .select()
    .from(customFieldValues)
    .where(and(eq(customFieldValues.entityType, "client"), eq(customFieldValues.entityId, clientId)))
    .all();
  const byFieldId = new Map(existingClientVals.map((r) => [r.fieldId, r]));

  let written = 0;
  const now = new Date();
  for (const lv of leadVals) {
    const existing = byFieldId.get(lv.fieldId);
    if (existing) {
      if (existing.value === lv.value) continue;
      if (!shouldOverwriteValue(existing.source, source)) continue;
      q.update(customFieldValues)
        .set({ value: lv.value, source, updatedAt: now })
        .where(eq(customFieldValues.id, existing.id))
        .run();
      written++;
    } else {
      q.insert(customFieldValues)
        .values({
          entityType: "client",
          entityId: clientId,
          fieldId: lv.fieldId,
          value: lv.value,
          source,
          updatedAt: now,
        })
        .run();
      written++;
    }
  }
  return written;
}

/**
 * Read a client's custom fields merged with any linked leads' custom fields
 * (client's own values always win). Used on the Client profile page and AI tool.
 */
export function getClientCustomFieldsWithLeads(
  clientId: number,
  opts: { includeSensitive?: boolean; includeArchived?: boolean } = {},
  q: CustomFieldQ = db,
): CustomFieldWithValue[] {
  const includeSensitive = opts.includeSensitive ?? true;
  const includeArchived = opts.includeArchived ?? false;

  const own = getEntityCustomFields("client", clientId, { includeSensitive, includeArchived }, q);
  const byFieldId = new Map<number, CustomFieldWithValue>(own.map((r) => [r.fieldId, r]));

  const client = q
    .select({ firstName: clients.firstName, email: clients.email, phone: clients.phone })
    .from(clients)
    .where(eq(clients.id, clientId))
    .get();
  const match = [eq(leads.clientId, clientId)];
  const eKey = emailKey(client?.email);
  const pTail = phoneTail(client?.phone);
  if (eKey) match.push(sql`lower(trim(${leads.email})) = ${eKey}`);
  if (pTail) {
    match.push(
      sql`replace(replace(replace(replace(replace(coalesce(${leads.phone}, ''), ' ', ''), '-', ''), '(', ''), ')', ''), '.', '') like ${`%${pTail}`}`,
    );
  }
  const candidates = q
    .select({
      id: leads.id,
      clientId: leads.clientId,
      firstName: leads.firstName,
      email: leads.email,
      phone: leads.phone,
    })
    .from(leads)
    .where(or(...match))
    .all();
  const linkedLeads = candidates.filter(
    (l) => l.clientId === clientId || (client != null && isSamePerson(client, l)),
  );

  if (linkedLeads.length > 0) {
    const leadIds = linkedLeads.map((l) => l.id);
    const leadRows = q
      .select({
        fieldId: customFields.id,
        key: customFields.key,
        label: customFields.label,
        sensitive: customFields.sensitive,
        archived: customFields.archived,
        fieldSource: customFields.source,
        position: customFields.position,
        value: customFieldValues.value,
        valueSource: customFieldValues.source,
        updatedAt: customFieldValues.updatedAt,
      })
      .from(customFieldValues)
      .innerJoin(customFields, eq(customFieldValues.fieldId, customFields.id))
      .where(and(eq(customFieldValues.entityType, "lead"), inArray(customFieldValues.entityId, leadIds)))
      .orderBy(asc(customFields.position), asc(customFields.id))
      .all();

    for (const r of leadRows) {
      if (!includeSensitive && r.sensitive) continue;
      if (!includeArchived && r.archived) continue;
      if (!byFieldId.has(r.fieldId)) {
        const { position: _pos, ...rest } = r;
        byFieldId.set(r.fieldId, rest);
      }
    }
  }

  // Re-sort by field position
  const fieldsOrder = new Map(
    listCustomFields({ includeArchived: true }, q).map((f, idx) => [f.id, idx]),
  );
  return [...byFieldId.values()].sort(
    (a, b) => (fieldsOrder.get(a.fieldId) ?? 9999) - (fieldsOrder.get(b.fieldId) ?? 9999),
  );
}

/**
 * AI-safe projection of a client's custom fields: strictly excludes any
 * `sensitive = true` ("Staff only") or archived fields.
 */
export function getPublicClientCustomFields(
  clientId: number,
  q: CustomFieldQ = db,
): Record<string, string> {
  const rows = getClientCustomFieldsWithLeads(
    clientId,
    { includeSensitive: false, includeArchived: false },
    q,
  );
  const out: Record<string, string> = {};
  for (const r of rows) {
    if (!r.sensitive && r.value.trim()) {
      out[r.label] = r.value;
    }
  }
  return out;
}
