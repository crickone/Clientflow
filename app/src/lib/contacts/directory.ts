import "server-only";

import { eq } from "drizzle-orm";

import { db, schema } from "@/lib/db";
import { buildDirectory, type DirectoryRecord, type Person } from "./directoryModel";
import { lastMessageTimes } from "@/lib/conversation";

/**
 * Everyone in the system for the Contacts page: clients, leads (with their
 * column, and the Inbox-only conversations), the email mailing list and the
 * business's WhatsApp contacts, joined into one row per person
 * (lib/contacts/directoryModel). Read fresh each time; nothing is copied.
 * Runs in the ambient tenant.
 */
export function loadDirectory(): Person[] {
  // Each record's last message as its page shows it: a lead whose chat its
  // client owns shares that chat (lib/conversation lastMessageTimes).
  const times = lastMessageTimes();
  const fullName = (a: string | null, b: string | null) => [a, b].filter(Boolean).join(" ").trim();

  const records: DirectoryRecord[] = [];
  for (const c of db.select({ id: schema.clients.id, firstName: schema.clients.firstName, lastName: schema.clients.lastName, email: schema.clients.email, phone: schema.clients.phone }).from(schema.clients).all()) {
    records.push({ kind: "client", id: c.id, name: fullName(c.firstName, c.lastName), email: c.email, phone: c.phone || null, lastAt: times.client.get(c.id)?.at ?? null });
  }
  const leads = db
    .select({
      id: schema.leads.id,
      firstName: schema.leads.firstName,
      lastName: schema.leads.lastName,
      email: schema.leads.email,
      phone: schema.leads.phone,
      inboxOnly: schema.leads.inboxOnly,
      createdAt: schema.leads.createdAt,
      stage: schema.pipelineStages.name,
    })
    .from(schema.leads)
    .leftJoin(schema.pipelineStages, eq(schema.pipelineStages.id, schema.leads.stageId))
    .all();
  for (const l of leads) {
    records.push({
      kind: "lead",
      id: l.id,
      name: fullName(l.firstName, l.lastName),
      email: l.email,
      phone: l.phone,
      stage: l.inboxOnly ? null : l.stage ?? null,
      inboxOnly: l.inboxOnly,
      createdAt: l.createdAt.getTime(),
      lastAt: times.lead.get(l.id)?.at ?? null,
    });
  }
  for (const m of db.select({ id: schema.contacts.id, name: schema.contacts.name, email: schema.contacts.email, phone: schema.contacts.phone }).from(schema.contacts).all()) {
    records.push({ kind: "mailing", id: m.id, name: m.name, email: m.email, phone: m.phone });
  }
  for (const w of db.select().from(schema.whatsappContacts).all()) {
    records.push({ kind: "whatsapp", id: w.id, name: w.name, phone: w.phone, lastAt: w.lastChatAt, hidden: w.hidden });
  }
  return buildDirectory(records);
}
