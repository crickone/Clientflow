import "server-only";

import { usablePackages } from "@/lib/packageBalance";
import { and, desc, eq, gte, like, ne, or, sql } from "drizzle-orm";
import { tdb, type ToolContext } from "@/lib/agents/toolKit";
import { appointments, clients, payments, therapies } from "@/lib/db/schema";
import { runWithTenant } from "@/lib/db/tenant";
import { db as scopedDb } from "@/lib/db";
import { personPhoneKey, phoneTail } from "@/lib/people/samePersonModel";
import { deliveryStatus, dublinDate, phoneForDisplay } from "@/lib/vouchers/model";
import { filterVouchers, voucherState as voucherListState } from "@/lib/vouchers/listModel";
import { vouchersForClient } from "@/lib/vouchers/redeem";
import { listVoucherRows } from "@/lib/vouchers/store";
import { fireTrigger } from "@/lib/automations";
import { logActivity } from "@/lib/queries";
import { enquiryArrived } from "@/lib/leads/intake";
import { clientName as personClientName, findOrCreateClient, findSameClient } from "@/lib/people/clients";
import { getPublicClientCustomFields } from "@/lib/customFields/store";
import { defineTool, type ToolDefinition } from "@/lib/agents/toolDefinition";
import { iso, eur, clientName, findOneClient, str } from "@/lib/agents/toolLookups";

/**
 * Clients: looking a client or gift voucher up, adding and updating a client, adding a lead.
 *
 * Each tool is a tool definition (lib/agents/toolDefinition.ts). They are keyed by
 * name, not listed, because the registry (TOOL_DEFINITIONS in @/lib/assistant/tools)
 * interleaves them with other domains to keep the order the model has always seen.
 */
export const CLIENT_TOOLS = {
  get_client: defineTool({
    name: "get_client",
    description:
      "Look up a client by name or phone number and return their contact details, recent payments, upcoming appointments, the prepaid sessions they have left to book, and the gift vouchers they can use (linked to them, or bought for their phone number).",
    inputSchema: {
      type: "object",
      properties: { name: { type: "string", description: "Full or partial client name, or their phone number in any format." } },
      required: ["name"],
    },
    category: "clients",
    stepLabel: "Looking up the client",
    run: (ctx, input) => getClient(ctx, String(input.name || "")),
  }),
  find_gift_vouchers: defineTool({
    name: "find_gift_vouchers",
    description:
      "Find gift vouchers by code, name, email or phone number (any format: 087 123 4567, +353871234567). Returns each voucher's code, who it is for and from with their phone numbers, what is left, its status, expiry, and how an online gift was delivered (email, WhatsApp or to the buyer).",
    inputSchema: {
      type: "object",
      properties: { query: { type: "string", description: "A voucher code, a name, an email or a phone number." } },
      required: ["query"],
    },
    category: "clients",
    stepLabel: "Looking up gift vouchers",
    run: (ctx, input) => findGiftVouchers(ctx, String(input.query || "")),
  }),
  create_client: defineTool({
    name: "create_client",
    description: "Create a new client record. Confirm the details first.",
    inputSchema: {
      type: "object",
      properties: {
        firstName: { type: "string" },
        lastName: { type: "string" },
        phone: { type: "string" },
        email: { type: "string" },
      },
      required: ["firstName", "lastName"],
    },
    category: "clients",
    stepLabel: "Creating the client",
    write: { label: "Create client", summarize: ({ v, who }) => `Create client “${[v("firstName"), v("lastName")].filter(Boolean).join(" ") || who}”` },
    run: (ctx, input) => createClientRecord(ctx, input),
  }),
  update_client: defineTool({
    name: "update_client",
    description: "Update a client's contact details (email / phone / name). Confirm the change first.",
    inputSchema: {
      type: "object",
      properties: {
        clientName: { type: "string" },
        email: { type: "string" },
        phone: { type: "string" },
        firstName: { type: "string" },
        lastName: { type: "string" },
      },
      required: ["clientName"],
    },
    category: "clients",
    stepLabel: "Updating the client",
    write: { label: "Update client", summarize: ({ who }) => `Update client ${who || "details"}` },
    run: (ctx, input) => updateClientRecord(ctx, input),
  }),
  // The schema sends firstName/lastName (not clientName): the card shows the person's name.
  create_lead: defineTool({
    name: "create_lead",
    description: "Add a new lead (prospective client) to the pipeline.",
    inputSchema: {
      type: "object",
      properties: {
        firstName: { type: "string" },
        lastName: { type: "string" },
        phone: { type: "string" },
        email: { type: "string" },
        source: { type: "string", description: "Where they came from, e.g. Instagram, referral, walk-in (default 'manual')." },
        notes: { type: "string" },
      },
      required: ["firstName"],
    },
    category: "leads",
    stepLabel: "Adding the lead",
    write: { label: "Create lead", summarize: ({ v, who }) => `Create lead ${[v("firstName"), v("lastName")].filter(Boolean).join(" ") || who}`.trim() },
    run: (ctx, input) => createLead(ctx, input),
  }),
} satisfies Record<string, ToolDefinition>;

function getClient(ctx: ToolContext, name: string): string {
  const db = tdb(ctx);
  const q = `%${name}%`;
  // A phone number in any format finds the client by phone; anything else by name.
  const phoneTailDigits = /^[\d\s+\-().]+$/.test(name.trim()) ? phoneTail(name) : "";
  const phoneKeyWanted = personPhoneKey(name);
  const matches = phoneTailDigits
    ? db
        .select()
        .from(clients)
        .where(sql`replace(replace(replace(replace(replace(coalesce(${clients.phone}, ''), ' ', ''), '-', ''), '(', ''), ')', ''), '.', '') like ${`%${phoneTailDigits}`}`)
        .all()
        .filter((c) => personPhoneKey(c.phone) === phoneKeyWanted)
        .slice(0, 5)
    : db
        .select()
        .from(clients)
        .where(or(like(clients.firstName, q), like(clients.lastName, q), sql`(${clients.firstName} || ' ' || ${clients.lastName}) LIKE ${q}`))
        .limit(5)
        .all();
  if (matches.length === 0) return JSON.stringify({ result: `No client matching "${name}".` });
  const today = iso(new Date());
  const treatmentName = new Map(db.select({ id: therapies.id, name: therapies.name }).from(therapies).all().map((t) => [t.id, t.name]));
  const out = matches.map((c) => {
    const pays = db.select().from(payments).where(eq(payments.clientId, c.id)).orderBy(desc(payments.createdAt)).limit(5).all();
    // What create_appointment can pay with by default: sessions left once booked ones are held.
    const prepaid = runWithTenant(ctx.tenantId, () => usablePackages(c.id, today));
    const appts = db.select().from(appointments).where(and(eq(appointments.clientId, c.id), gte(appointments.date, today), ne(appointments.status, "cancelled"))).orderBy(appointments.date).limit(5).all();
    const publicCustomFields = getPublicClientCustomFields(c.id, db);
    return {
      name: clientName(c),
      email: c.email,
      phone: c.phone,
      ...(Object.keys(publicCustomFields).length > 0 ? { customFields: publicCustomFields } : {}),
      recentPayments: pays.map((p) => ({ amount: eur(p.amountEur), method: p.paymentMethod, at: p.createdAt.toISOString().slice(0, 10) })),
      upcomingAppointments: appts.map((a) => ({ date: a.date, time: a.startTime })),
      prepaidSessions: prepaid.map((p) => ({ treatment: treatmentName.get(p.therapyId) ?? `#${p.therapyId}`, package: p.packageName, left: p.available, useBy: p.expiryDate })),
      giftVouchers: runWithTenant(ctx.tenantId, () => vouchersForClient(c.id)).map((v) => ({
        code: v.code,
        left: v.kind === "treatment" ? `one ${v.therapyName ?? "session"}` : eur(v.balanceEur),
        for: v.recipientName,
        forPhone: v.recipientPhone,
        validUntil: v.expiryDate,
        pastItsDate: v.expired,
        foundBy: v.matchedBy === "phone" ? "their phone number" : "their client record",
      })),
    };
  });
  return JSON.stringify({ clients: out });
}

/** find_gift_vouchers: the Gift vouchers list's own search (lib/vouchers/listModel), phones in any format. */
function findGiftVouchers(ctx: ToolContext, query: string): string {
  const q = query.trim();
  if (!q) return JSON.stringify({ error: "Give a voucher code, a name, an email or a phone number." });
  return runWithTenant(ctx.tenantId, () => {
    const today = dublinDate(Date.now());
    const rows = listVoucherRows().map((v) => ({
      ...v,
      createdAt: v.createdAt.getTime(),
      buyerName: v.order?.buyerName ?? null,
      recipientEmail: v.order?.recipientEmail ?? null,
      recipientPhone: v.recipientPhone ?? v.order?.recipientPhone ?? null,
      purchaserPhone: v.purchaserPhone ?? v.order?.buyerPhone ?? null,
    }));
    const hits = filterVouchers(rows, { today, q });
    if (hits.length === 0) return JSON.stringify({ result: `No gift voucher matching "${q}".` });
    const treatmentName = new Map(scopedDb.select({ id: therapies.id, name: therapies.name }).from(therapies).all().map((t) => [t.id, t.name]));
    const out = hits.slice(0, 10).map((v) => ({
      code: v.code,
      for: v.recipientName,
      forPhone: v.recipientPhone ? phoneForDisplay(v.recipientPhone) : null,
      forEmail: v.recipientEmail,
      from: v.buyerName ?? v.purchaserName,
      fromPhone: v.purchaserPhone ? phoneForDisplay(v.purchaserPhone) : null,
      kind: v.kind === "treatment" ? `one ${(v.therapyId && treatmentName.get(v.therapyId)) || "treatment"}` : "money",
      value: eur(v.valueEur),
      left: v.kind === "treatment" ? (v.balanceEur > 0 ? "not used yet" : "used") : eur(Math.max(0, v.balanceEur)),
      status: voucherListState(v, today),
      validUntil: v.expiryDate,
      sold: v.source === "online" ? "online" : "at the desk",
      delivery: v.order ? deliveryStatus(v.order).label : null,
    }));
    return JSON.stringify({ vouchers: out, ...(hits.length > 10 ? { more: hits.length - 10 } : {}) });
  });
}

async function createClientRecord(ctx: ToolContext, input: Record<string, unknown>): Promise<string> {
  const db = tdb(ctx);
  const firstName = String(input.firstName || "").trim();
  const lastName = String(input.lastName || "").trim();
  if (!firstName || !lastName) return JSON.stringify({ error: "First and last name are required." });
  const phone = String(input.phone || "").trim();
  const email = input.email ? String(input.email).trim() : null;
  // The same person already a client (same email or phone and a compatible
  // first name, lib/people): no second record, and the agent is told who.
  const same = findSameClient({ firstName, email, phone }, db);
  if (same) return JSON.stringify({ result: `${personClientName(same)} is already a client. No new record was made.`, clientId: same.id });
  const { client: row } = findOrCreateClient({ firstName, lastName, phone, email }, db);
  // As the New client form does: the activity log and the "New client" automation.
  await runWithTenant(ctx.tenantId, async () => {
    await logActivity("client.new", `New client added: ${firstName} ${lastName}`, { clientId: row.id });
    await fireTrigger("new_client_created", row.id);
  });
  return JSON.stringify({ result: `Created client ${firstName} ${lastName}.`, clientId: row.id });
}

function updateClientRecord(ctx: ToolContext, input: Record<string, unknown>): string {
  const db = tdb(ctx);
  const c = findOneClient(db, String(input.clientName || ""));
  if (!c) return JSON.stringify({ error: `No client matching "${input.clientName}".` });
  if ("ambiguous" in c) return JSON.stringify({ error: `Multiple clients match: ${c.ambiguous.join(", ")}.` });
  const set: Record<string, unknown> = { updatedAt: new Date() };
  if (input.email !== undefined) set.email = str(input.email);
  if (input.phone !== undefined) set.phone = str(input.phone) ?? "";
  if (input.firstName !== undefined && str(input.firstName)) set.firstName = str(input.firstName);
  if (input.lastName !== undefined && str(input.lastName)) set.lastName = str(input.lastName);
  if (Object.keys(set).length === 1) return JSON.stringify({ error: "Nothing to update — give an email, phone or name." });
  db.update(clients).set(set).where(eq(clients.id, c.id)).run();
  return JSON.stringify({ result: `Updated ${c.name}'s details.` });
}

async function createLead(ctx: ToolContext, input: Record<string, unknown>): Promise<string> {
  const first = str(input.firstName);
  const last = str(input.lastName);
  if (!first && !last) return JSON.stringify({ error: "A lead name is required." });
  // The same intake every lead goes through (lib/leads/intake.ts): board,
  // entry stage and its history, assignee, call flow, follow-ups and the
  // new-lead alert.
  const { lead, outcome } = await runWithTenant(ctx.tenantId, () =>
    enquiryArrived({
      channel: "adonis",
      source: str(input.source),
      person: { firstName: first, lastName: last, email: str(input.email), phone: str(input.phone) },
      notes: str(input.notes),
    }),
  );
  const name = [first, last].filter(Boolean).join(" ") || "(unnamed)";
  // The same person already a lead (lib/people): their card was reused, not doubled.
  if (outcome !== "created") {
    const existingName = [lead.firstName, lead.lastName].filter(Boolean).join(" ") || name;
    return JSON.stringify({
      result: `${existingName} is already a lead. No new lead was made; empty details were filled in${outcome === "reopened" ? " and the lead was moved back to the first column" : ""}.`,
      leadId: lead.id,
    });
  }
  return JSON.stringify({ result: `Added lead ${name}.`, leadId: lead.id });
}
