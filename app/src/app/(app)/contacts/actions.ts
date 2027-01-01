"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";

import { requireUser } from "@/lib/auth";
import { db, schema } from "@/lib/db";
import { conversationToBoard, enquiryArrived } from "@/lib/leads/intake";
import { hideWhatsAppContact, syncWhatsAppContacts } from "@/lib/whatsapp/contactsSync";

type Result = { ok: true; leadId: number } | { ok: false; error: string };

/**
 * Put someone from the Contacts page on the board: an Inbox-only conversation
 * is added as it is; a WhatsApp contact or a mailing-list contact becomes a
 * new lead (no automatic follow-up: neither is an enquiry). Safe to click twice.
 */
export async function addContactAsLeadAction(from: { kind: "inbox" | "whatsapp" | "mailing"; id: number }): Promise<Result> {
  await requireUser();
  if (!Number.isInteger(from.id) || from.id <= 0) return { ok: false, error: "This contact was not found." };
  // Enquiry intake logs only a lead that is new on the board; an existing lead is just opened.
  let leadId: number;
  if (from.kind === "inbox") {
    const r = await conversationToBoard(from.id, { channel: "contacts" });
    if (!r) return { ok: false, error: "This contact was not found." };
    leadId = r.lead.id;
  } else if (from.kind === "whatsapp") {
    const w = db.select().from(schema.whatsappContacts).where(eq(schema.whatsappContacts.id, from.id)).get();
    if (!w) return { ok: false, error: "This contact was not found." };
    leadId = (await enquiryArrived({ channel: "contacts", from: "whatsapp", person: { phone: `+${w.phone}`, fullName: w.name } })).lead.id;
  } else {
    const m = db.select().from(schema.contacts).where(eq(schema.contacts.id, from.id)).get();
    if (!m) return { ok: false, error: "This contact was not found." };
    const email = m.email.trim().toLowerCase();
    leadId = (await enquiryArrived({ channel: "contacts", from: "mailing", person: { email, phone: m.phone, fullName: m.name } })).lead.id;
  }
  revalidatePath("/contacts");
  revalidatePath("/leads");
  return { ok: true, leadId };
}

/** Leave a WhatsApp-only contact (a friend, a supplier) out of the Contacts page. */
export async function hideWhatsAppContactAction(id: number): Promise<{ ok: boolean }> {
  await requireUser();
  const ok = Number.isInteger(id) && hideWhatsAppContact(id);
  revalidatePath("/contacts");
  return { ok };
}

/** Read the business's WhatsApp contacts again now. */
export async function refreshWhatsAppContactsAction(): Promise<{ ok: true; count: number } | { ok: false; error: string }> {
  await requireUser();
  const r = await syncWhatsAppContacts();
  revalidatePath("/contacts");
  return r;
}
