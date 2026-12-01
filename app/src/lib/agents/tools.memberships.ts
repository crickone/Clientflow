import "server-only";

import { and, eq, like, or } from "drizzle-orm";
import { tdb, type ToolContext } from "@/lib/agents/toolKit";
import { clientMemberships, clients, membershipPlans, packagePlans, packageTemplates, payments } from "@/lib/db/schema";
import { runWithTenant } from "@/lib/db/tenant";
import { db as scopedDb } from "@/lib/db";
import { receiptsForRecordedMoney } from "@/lib/receipts/email";
import { logActivity } from "@/lib/queries";
import { assignMembership as assignMembershipPlan } from "@/lib/memberships";
import { assignPackage as assignSessionPackage } from "@/lib/sessionPackages";
import { createPackage, expiryFromMonths } from "@/lib/packages";
import { getSchedulingMode } from "@/lib/settings";
import { onPaymentRecorded } from "@/lib/pipeline/stage";
import { membershipStatusDates } from "@/lib/statusDates";
import { defineTool, type ToolDefinition } from "@/lib/agents/toolDefinition";
import { iso, eur, clientName, findOneClient, findByTitle, str, paidWords } from "@/lib/agents/toolLookups";

/**
 * Memberships and packages: giving and cancelling a membership, selling or giving a package.
 *
 * Each tool is a tool definition (lib/agents/toolDefinition.ts). They are keyed by
 * name, not listed, because the registry (TOOL_DEFINITIONS in @/lib/assistant/tools)
 * interleaves them with other domains to keep the order the model has always seen.
 */
export const MEMBERSHIP_TOOLS = {
  assign_membership: defineTool({
    name: "assign_membership",
    description: "Give a client a membership from the plan catalogue, as the Memberships screen does: it sets the next billing date and refuses a second active copy of the same plan.",
    inputSchema: {
      type: "object",
      properties: {
        clientName: { type: "string" },
        planName: { type: "string", description: "Name of an existing membership plan." },
        startDate: { type: "string", description: "YYYY-MM-DD (defaults to today)." },
      },
      required: ["clientName", "planName"],
    },
    category: "memberships",
    stepLabel: "Assigning the membership",
    write: { label: "Assign membership", summarize: ({ v, who }) => `Give ${who || "a client"} the ${v("planName") || "membership"}` },
    run: (ctx, input) => assignMembership(ctx, input),
  }),
  cancel_membership: defineTool({
    name: "cancel_membership",
    description: "Cancel a client's active membership (marks it cancelled). Confirm first.",
    inputSchema: {
      type: "object",
      properties: {
        clientName: { type: "string" },
        planName: { type: "string", description: "Only needed if they have more than one active membership." },
      },
      required: ["clientName"],
    },
    category: "memberships",
    stepLabel: "Cancelling the membership",
    write: { label: "Cancel membership", summarize: ({ who }) => `Cancel ${who ? `${who}'s` : "a"} membership` },
    run: (ctx, input) => cancelMembership(ctx, input),
  }),
  assign_package: defineTool({
    name: "assign_package",
    description:
      "Give a client a package from the catalogue, as the Packages screen does. On an appointments (clinic) account it sells them prepaid sessions of one treatment from a package template, with an expiry date, and records the sale as a payment of the package price, so paymentMethod is required there. Selling a package with assign_package already records the payment; do not also call log_payment for it. On a timetable (gym) account it gives them a session package, with its end date and activation from the plan, and takes no payment method.",
    inputSchema: {
      type: "object",
      properties: {
        clientName: { type: "string" },
        packageName: { type: "string", description: "Name of an existing package (template or plan)." },
        paymentMethod: { type: "string", enum: ["cash", "card", "bank_transfer"], description: "Clinic accounts only (required there): how the package was paid for. Leave out on timetable accounts." },
      },
      required: ["clientName", "packageName"],
    },
    category: "memberships",
    stepLabel: "Assigning the package",
    write: {
      label: "Assign package",
      summarize: ({ v, who }) => {
        const pkg = v("packageName") || "package";
        const method = v("paymentMethod");
        // A clinic sells the package and records the sale; a gym just gives the session package.
        if (method && packageSaleMode() !== "timetable") {
          const price = packageTemplatePrice(pkg);
          return `Sell ${pkg} to ${who || "a client"} and record the sale (${methodName(method)}${price != null ? `, ${eur(price)}` : ""})`;
        }
        return `Give ${who || "a client"} the ${pkg}`;
      },
    },
    run: (ctx, input) => assignPackage(ctx, input),
  }),
} satisfies Record<string, ToolDefinition>;

/** "card" / "bank transfer" / "cash" for the Approve card; anything else reads as cash, as the booking default does. */
function methodName(method: string): string {
  return method === "bank_transfer" ? "bank transfer" : method === "card" ? "card" : "cash";
}

/** Scheduling mode for an Approve card. The card is built inside the tenant's run; with no tenant in scope it is unknown. */
function packageSaleMode(): "appointments" | "timetable" | null {
  try {
    return getSchedulingMode();
  } catch {
    return null;
  }
}

/** The list price of the clinic package template the name resolves to, or null when it does not resolve to one. */
function packageTemplatePrice(term: string): number | null {
  try {
    const rows = scopedDb
      .select()
      .from(packageTemplates)
      .where(and(eq(packageTemplates.isActive, true), like(packageTemplates.name, `%${term}%`)))
      .limit(6)
      .all();
    const matched = findByTitle(rows.map((r) => ({ id: r.id, title: r.name })), term);
    if (!matched || "ambiguous" in matched) return null;
    return rows.find((r) => r.id === matched.id)?.priceEur ?? null;
  } catch {
    return null;
  }
}

async function assignMembership(ctx: ToolContext, input: Record<string, unknown>): Promise<string> {
  const db = tdb(ctx);
  const c = findOneClient(db, String(input.clientName || ""));
  if (!c) return JSON.stringify({ error: `No client matching "${input.clientName}".` });
  if ("ambiguous" in c) return JSON.stringify({ error: `Multiple clients match: ${c.ambiguous.join(", ")}.` });
  const term = String(input.planName || "").trim();
  const rows = db
    .select({ id: membershipPlans.id, name: membershipPlans.name, priceCents: membershipPlans.priceCents })
    .from(membershipPlans)
    .where(and(eq(membershipPlans.isActive, true), like(membershipPlans.name, `%${term}%`)))
    .limit(6)
    .all();
  const matched = findByTitle(rows.map((r) => ({ id: r.id, title: r.name })), term);
  if (!matched) return JSON.stringify({ error: `No membership plan matching "${term}". Check the plan name.` });
  if ("ambiguous" in matched) return JSON.stringify({ error: `Multiple plans match: ${matched.ambiguous.join(", ")}.` });
  const plan = rows.find((r) => r.id === matched.id)!;
  const startDate = /^\d{4}-\d{2}-\d{2}$/.test(String(input.startDate || "")) ? String(input.startDate) : iso(new Date());
  // lib/memberships: refuses a second active copy and sets the next billing date.
  const res = runWithTenant(ctx.tenantId, () => assignMembershipPlan({ membershipId: plan.id, clientId: c.id, startDate }));
  if (!res.ok) return JSON.stringify({ error: `${c.name}: ${res.error}` });
  return JSON.stringify({ result: `Gave ${c.name} the "${plan.name}" membership (from ${startDate}).` });
}

function cancelMembership(ctx: ToolContext, input: Record<string, unknown>): string {
  const db = tdb(ctx);
  const c = findOneClient(db, String(input.clientName || ""));
  if (!c) return JSON.stringify({ error: `No client matching "${input.clientName}".` });
  if ("ambiguous" in c) return JSON.stringify({ error: `Multiple clients match: ${c.ambiguous.join(", ")}.` });
  const conds = [eq(clientMemberships.clientId, c.id), eq(clientMemberships.status, "active")];
  const term = str(input.planName);
  if (term) conds.push(like(clientMemberships.membershipName, `%${term}%`));
  const active = db.select().from(clientMemberships).where(and(...conds)).all();
  if (active.length === 0) return JSON.stringify({ error: `${c.name} has no active membership${term ? ` matching "${term}"` : ""}.` });
  if (active.length > 1) return JSON.stringify({ error: `${c.name} has several active memberships (${active.map((m) => m.membershipName).join(", ")}). Which one?` });
  db.update(clientMemberships)
    .set({ status: "cancelled", ...membershipStatusDates(active[0].status, "cancelled", new Date()) })
    .where(eq(clientMemberships.id, active[0].id))
    .run();
  return JSON.stringify({ result: `Cancelled ${c.name}'s "${active[0].membershipName}" membership.` });
}

async function assignPackage(ctx: ToolContext, input: Record<string, unknown>): Promise<string> {
  const db = tdb(ctx);
  const c = findOneClient(db, String(input.clientName || ""));
  if (!c) return JSON.stringify({ error: `No client matching "${input.clientName}".` });
  if ("ambiguous" in c) return JSON.stringify({ error: `Multiple clients match: ${c.ambiguous.join(", ")}.` });
  const term = String(input.packageName || "").trim();
  const mode = runWithTenant(ctx.tenantId, () => getSchedulingMode());
  const today = iso(new Date());

  if (mode === "appointments") {
    // A clinic sells prepaid sessions of one treatment (Packages > Sell package): the package and its sale.
    const rows = db
      .select()
      .from(packageTemplates)
      .where(and(eq(packageTemplates.isActive, true), like(packageTemplates.name, `%${term}%`)))
      .limit(6)
      .all();
    const matched = findByTitle(rows.map((r) => ({ id: r.id, title: r.name })), term);
    if (!matched) {
      const all = db.select({ name: packageTemplates.name }).from(packageTemplates).where(eq(packageTemplates.isActive, true)).all();
      return JSON.stringify({ error: `No package matching "${term}". The packages are: ${all.map((r) => r.name).join(", ") || "none set up"}.` });
    }
    if ("ambiguous" in matched) return JSON.stringify({ error: `Multiple packages match: ${matched.ambiguous.join(", ")}.` });
    const tpl = rows.find((r) => r.id === matched.id)!;
    const method = (["cash", "card", "bank_transfer"] as const).find((m) => m === input.paymentMethod);
    if (!method) {
      return JSON.stringify({ error: `How was "${tpl.name}" paid for? Set paymentMethod to cash, card or bank_transfer (price ${eur(tpl.priceEur)}). It records the sale.` });
    }
    return runWithTenant(ctx.tenantId, async () => {
      const packageId = createPackage({
        clientId: c.id,
        therapyId: tpl.therapyId,
        packageName: tpl.name,
        totalSessions: tpl.totalSessions,
        pricePaidEur: tpl.priceEur,
        expiryDate: expiryFromMonths(tpl.validityMonths),
      });
      if (tpl.priceEur > 0) {
        const [paid] = db.insert(payments)
          .values({ clientId: c.id, packageId, amountEur: tpl.priceEur, paymentMethod: method, notes: `Package: ${tpl.name}` })
          .returning({ id: payments.id })
          .all();
        if (paid) receiptsForRecordedMoney(ctx.tenantId, [{ kind: "payment", id: paid.id }]);
      }
      await logActivity("package.sold", `Package sold: ${tpl.name}`, { packageId, clientId: c.id, voucherId: null });
      try {
        onPaymentRecorded(c.id);
      } catch (err) {
        console.error("[pipeline] package payment hook failed:", err);
      }
      return JSON.stringify({
        result: `Gave ${c.name} the "${tpl.name}" package (${tpl.totalSessions} sessions, use by ${expiryFromMonths(tpl.validityMonths)})${tpl.priceEur > 0 ? `, ${paidWords(method)} (${eur(tpl.priceEur)}) recorded` : ""}.`,
      });
    });
  }

  // A gym's session packages (Products > Packages): end date and activation from the plan.
  const rows = db
    .select({ id: packagePlans.id, name: packagePlans.name, sessionsQuantity: packagePlans.sessionsQuantity, unlimitedSessions: packagePlans.unlimitedSessions })
    .from(packagePlans)
    .where(like(packagePlans.name, `%${term}%`))
    .limit(6)
    .all();
  const matched = findByTitle(rows.map((r) => ({ id: r.id, title: r.name })), term);
  if (!matched) return JSON.stringify({ error: `No package matching "${term}". Check the name.` });
  if ("ambiguous" in matched) return JSON.stringify({ error: `Multiple packages match: ${matched.ambiguous.join(", ")}.` });
  const plan = rows.find((r) => r.id === matched.id)!;
  const res = runWithTenant(ctx.tenantId, () => assignSessionPackage({ packageId: plan.id, clientId: c.id, startDate: today }));
  if (!res.ok) return JSON.stringify({ error: `${c.name}: ${res.error}` });
  return JSON.stringify({ result: `Gave ${c.name} the "${plan.name}" package${plan.unlimitedSessions ? " (unlimited sessions)" : ` (${plan.sessionsQuantity} sessions)`}.` });
}
