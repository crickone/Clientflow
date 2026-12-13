"use server";

import { getCurrentTenant } from "@/lib/db/tenant";
import { programsOn } from "@/lib/programs/access";
import { revalidatePath } from "next/cache";
import { requireAdmin, requireUser } from "@/lib/auth";
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { z } from "zod";

import { db } from "@/lib/db";
import { clients, type Client } from "@/lib/db/schema";
import { createClientCredential, removeClientLogin } from "@/lib/clientAccess";
import { sendClientAppInvite } from "@/lib/clientPasswordReset";
import { isModuleOn } from "@/lib/features";
import { getFeatureFlagsForTenant } from "@/lib/settings";
import { clientName, findOrCreateClient, findSameClient, insertClient } from "@/lib/people/clients";
import { sharedContact } from "@/lib/people/samePersonModel";
import { logActivity } from "@/lib/queries";
import { fireTrigger } from "@/lib/automations";
import { sendReply } from "@/lib/chat";
import { loadAttachments } from "@/lib/attachments/load";
import { forgetImportedPerson } from "@/lib/ghlImport/store";
import { voidReceiptsForClient } from "@/lib/receipts/store";

export async function sendClientWhatsAppAction(
  clientId: number,
  text: string,
  /** Attachment tickets from the upload route; optional. */
  attachmentTokens?: string[],
): Promise<{ ok: true; messageId: number; failed: string[]; failedFiles: string[] } | { ok: false; error: string }> {
  await requireUser();
  try {
    const attachments = loadAttachments(attachmentTokens);
    const { messageId, failed, failedFiles } = await sendReply({
      to: { type: "client", id: clientId },
      on: "whatsapp",
      text,
      ...(attachments.length ? { attachments } : {}),
      // Staff replied: read, the suggestion resolved, the client's lead contacted and rescored (lib/chat).
      by: "staff",
    });
    revalidatePath(`/clients/${clientId}`);
    return { ok: true, messageId, failed, failedFiles };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "WhatsApp send failed.",
    };
  }
}

const clientSchema = z.object({
  firstName: z.string().min(1, "First name is required"),
  lastName: z.string().min(1, "Last name is required"),
  email: z.string().email().optional().or(z.literal("")),
  phone: z.string().min(5, "Phone is required"),
  // Must be YYYY-MM-DD (or empty) — the birthday automation matches on this
  // format; a stray "31/07/1990" would save fine but silently never fire.
  dateOfBirth: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Date of birth must be YYYY-MM-DD")
    .optional()
    .or(z.literal("")),
  address: z.string().optional().or(z.literal("")),
  medicalNotes: z.string().optional().or(z.literal("")),
  emergencyContactName: z.string().optional().or(z.literal("")),
  emergencyContactPhone: z.string().optional().or(z.literal("")),
  gdprConsent: z.coerce.boolean().optional(),
});

export type ClientFormState = {
  ok: boolean;
  errors?: Record<string, string>;
  message?: string;
  clientId?: number;
};

function readForm(formData: FormData) {
  return {
    firstName: String(formData.get("firstName") ?? "").trim(),
    lastName: String(formData.get("lastName") ?? "").trim(),
    email: String(formData.get("email") ?? "").trim(),
    phone: String(formData.get("phone") ?? "").trim(),
    dateOfBirth: String(formData.get("dateOfBirth") ?? "").trim(),
    address: String(formData.get("address") ?? "").trim(),
    medicalNotes: String(formData.get("medicalNotes") ?? "").trim(),
    emergencyContactName: String(formData.get("emergencyContactName") ?? "").trim(),
    emergencyContactPhone: String(formData.get("emergencyContactPhone") ?? "").trim(),
    gdprConsent: formData.get("gdprConsent") === "on",
  };
}

export async function createClientAction(
  _prev: ClientFormState | null,
  formData: FormData,
): Promise<ClientFormState> {
  await requireUser();
  const data = readForm(formData);
  const parsed = clientSchema.safeParse(data);
  if (!parsed.success) {
    const errors: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      errors[issue.path.join(".")] = issue.message;
    }
    return { ok: false, errors };
  }
  const v = parsed.data;
  // The same person already a client (same email or phone and a compatible
  // first name, lib/people): no second record. The message sits on the field
  // that matched.
  const same = findSameClient({ firstName: v.firstName, email: v.email || null, phone: v.phone });
  if (same) {
    const field = sharedContact({ email: v.email || null, phone: v.phone }, same) === "email" ? "email" : "phone";
    return { ok: false, errors: { [field]: `${clientName(same)} is already a client.` }, message: `${clientName(same)} is already a client.`, clientId: same.id };
  }
  const tenantId = getCurrentTenant().id;
  // Nobody here is this person (just looked), so no second lookup.
  const made = insertClient({
    firstName: v.firstName,
    lastName: v.lastName,
    email: v.email || null,
    phone: v.phone,
    dateOfBirth: v.dateOfBirth || null,
    address: v.address || null,
    medicalNotes: v.medicalNotes || null,
    emergencyContactName: v.emergencyContactName || null,
    emergencyContactPhone: v.emergencyContactPhone || null,
    gdprConsent: v.gdprConsent ?? false,
    trainingMode: formData.get("trainingMode") === "diy" && programsOn(tenantId) ? "diy" : "coach",
  });

  const id = made.id;
  await logActivity("client.new", `New client added: ${v.firstName} ${v.lastName}`, {
    clientId: id,
  });

  // When the client app is enabled and the member has an email, automatically
  // create their login and email them a link to set their password (unless the
  // coach explicitly unticked the invite box on the form).
  const sendInvitePresent = formData.get("sendAppInvitePresent") === "1";
  const wantsInvite = !sendInvitePresent || formData.get("sendAppInvite") === "on";
  if (wantsInvite && v.email) {
    await maybeSendNewMemberAppInvite(tenantId, id, v.email);
  }

  await fireTrigger("new_client_created", id);
  revalidatePath("/clients");
  redirect(`/clients/${id}?new=1`);
}

export async function updateClientAction(
  id: number,
  _prev: ClientFormState | null,
  formData: FormData,
): Promise<ClientFormState> {
  await requireUser();
  const data = readForm(formData);
  const parsed = clientSchema.safeParse(data);
  if (!parsed.success) {
    const errors: Record<string, string> = {};
    for (const issue of parsed.error.issues) errors[issue.path.join(".")] = issue.message;
    return { ok: false, errors };
  }
  const existing = db.select().from(clients).where(eq(clients.id, id)).get();
  if (!existing) return { ok: false, message: "Client not found" };
  const v = parsed.data;
  db
    .update(clients)
    .set({
      firstName: v.firstName,
      lastName: v.lastName,
      email: v.email || null,
      phone: v.phone,
      dateOfBirth: v.dateOfBirth || null,
      address: v.address || null,
      medicalNotes: v.medicalNotes || null,
      emergencyContactName: v.emergencyContactName || null,
      emergencyContactPhone: v.emergencyContactPhone || null,
      gdprConsent: v.gdprConsent ?? false,
      gdprConsentDate:
        v.gdprConsent && !existing.gdprConsentDate
          ? new Date()
          : existing.gdprConsentDate,
      updatedAt: new Date(),
    })
    .where(eq(clients.id, id))
    .run();

  revalidatePath(`/clients/${id}`);
  revalidatePath("/clients");
  redirect(`/clients/${id}`);
}

const quickClientSchema = z.object({
  firstName: z.string().min(1, "First name is required"),
  lastName: z.string().min(1, "Last name is required"),
  phone: z.string().min(5, "Phone is required"),
  email: z.string().email().optional().or(z.literal("")),
});

/**
 * Add a client from a picker. The same person already a client (lib/people)
 * is returned instead of a second record, with `alreadyClient` set to the
 * message the form shows, so the picker selects them.
 */
export async function quickAddClientAction(formData: FormData): Promise<Client & { alreadyClient?: string }> {
  await requireUser();
  const parsed = quickClientSchema.parse({
    firstName: String(formData.get("firstName") ?? "").trim(),
    lastName: String(formData.get("lastName") ?? "").trim(),
    phone: String(formData.get("phone") ?? "").trim(),
    email: String(formData.get("email") ?? "").trim(),
  });
  const same = findSameClient({ firstName: parsed.firstName, email: parsed.email || null, phone: parsed.phone });
  if (same) return { ...same, alreadyClient: `${clientName(same)} is already a client.` };
  const tenantId = getCurrentTenant().id;
  const { client: created } = findOrCreateClient({
    firstName: parsed.firstName,
    lastName: parsed.lastName,
    phone: parsed.phone,
    email: parsed.email || null,
  });
  await logActivity("client.new", `New client added: ${parsed.firstName} ${parsed.lastName}`, {
    clientId: created.id,
  });
  if (parsed.email) {
    await maybeSendNewMemberAppInvite(tenantId, created.id, parsed.email);
  }
  await fireTrigger("new_client_created", created.id);
  revalidatePath("/clients");
  revalidatePath("/packages/new");
  return created;
}

async function maybeSendNewMemberAppInvite(
  tenantId: number,
  clientId: number,
  email: string,
): Promise<void> {
  const cleanEmail = email.trim();
  if (!cleanEmail.includes("@")) return;
  if (!isModuleOn(getFeatureFlagsForTenant(tenantId), "client_app")) return;
  try {
    const cred = createClientCredential(tenantId, clientId, cleanEmail);
    if (!cred.ok || !cred.created) return;
    const sent = await sendClientAppInvite(tenantId, cred.credentialId, cleanEmail);
    if (sent.ok) {
      await logActivity("client.app_invite", `App password setup email sent to ${cleanEmail}`, {
        clientId,
      });
    } else {
      console.warn(`[clients] auto app invite failed for client #${clientId}: ${sent.error}`);
    }
  } catch (err) {
    console.warn(`[clients] auto app invite error for client #${clientId}:`, err);
  }
}

export async function deleteClientAction(id: number) {
  await requireAdmin();
  forgetImportedPerson({ clientId: id });
  // Remove control-plane client app credentials, sessions, and reset tokens so
  // deleted members never leave orphaned logins or block re-creation with the same email.
  removeClientLogin(id);
  db.delete(clients).where(eq(clients.id, id)).run();
  // Their payments went with them: the receipts stay, marked void (lib/receipts).
  voidReceiptsForClient(db, id);
  await logActivity("client.delete", `Client #${id} deleted`);
  revalidatePath("/clients");
  redirect("/clients");
}
