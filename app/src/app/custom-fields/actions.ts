"use server";

import { revalidatePath } from "next/cache";

import { requireAdmin, requireUser } from "@/lib/auth";
import {
  ensureCustomField,
  setEntityCustomFieldValuesById,
  updateCustomField,
} from "@/lib/customFields/store";
import type { CustomFieldEntityType } from "@/lib/customFields/model";

export async function saveEntityCustomFieldsAction(input: {
  entityType: CustomFieldEntityType;
  entityId: number;
  updates: Array<{ fieldId: number; value: string }>;
  newField?: { label: string; value: string; sensitive: boolean } | null;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  await requireUser();

  const entityType = input.entityType === "lead" ? "lead" : "client";
  const entityId = Number(input.entityId);
  if (!Number.isInteger(entityId) || entityId <= 0) {
    return { ok: false, error: "Invalid record." };
  }

  const updates = Array.isArray(input.updates)
    ? input.updates
        .filter((u) => Number.isInteger(Number(u.fieldId)) && Number(u.fieldId) > 0)
        .map((u) => ({ fieldId: Number(u.fieldId), value: String(u.value ?? "") }))
    : [];

  if (input.newField && input.newField.label.trim()) {
    const created = ensureCustomField(input.newField.label.trim(), {
      label: input.newField.label.trim(),
      source: "manual",
      sensitive: Boolean(input.newField.sensitive),
    });
    if (created && input.newField.value.trim()) {
      updates.push({ fieldId: created.id, value: input.newField.value.trim() });
    }
  }

  setEntityCustomFieldValuesById(entityType, entityId, updates);

  if (entityType === "client") {
    revalidatePath(`/clients/${entityId}`);
  } else {
    revalidatePath(`/leads/${entityId}`);
  }
  revalidatePath("/settings/custom-fields");
  return { ok: true };
}

export async function createCustomFieldAction(input: {
  label: string;
  sensitive: boolean;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  await requireAdmin();
  const label = String(input.label ?? "").trim();
  if (!label) return { ok: false, error: "Enter a field name." };
  const field = ensureCustomField(label, {
    label,
    source: "manual",
    sensitive: Boolean(input.sensitive),
  });
  if (!field) return { ok: false, error: "Field name must include letters or numbers." };
  revalidatePath("/settings/custom-fields");
  return { ok: true };
}

export async function updateCustomFieldAction(input: {
  fieldId: number;
  label?: string;
  sensitive?: boolean;
  archived?: boolean;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  await requireAdmin();
  const fieldId = Number(input.fieldId);
  if (!Number.isInteger(fieldId) || fieldId <= 0) return { ok: false, error: "Invalid field." };
  const updated = updateCustomField(fieldId, {
    label: input.label,
    sensitive: input.sensitive,
    archived: input.archived,
  });
  if (!updated) return { ok: false, error: "Field not found." };
  revalidatePath("/settings/custom-fields");
  revalidatePath("/clients");
  revalidatePath("/leads");
  return { ok: true };
}
