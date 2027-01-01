import "server-only";

import { and, desc, eq, gte, inArray, isNull, lt, sql } from "drizzle-orm";

import { rangeBoundsMs } from "@/lib/cashModel";
import { db as ambientDb, schema } from "@/lib/db";
import type { TenantDb } from "@/lib/db/tenant";
import { getTenantRegionFromDb } from "@/lib/locale/regionStore";
import { inLocalDays } from "@/lib/money/receivedModel";
import { isRevenueMethod, parseTherapyIds } from "./finance";
import {
  classifyPaymentSale,
  railFromRawMethod,
  type SaleRecord,
  type SaleState,
  type SalesLedgerPeriod,
} from "./salesLedger";

const P = schema.payments;
const A = schema.appointments;
const K = schema.packages;
const V = schema.giftVouchers;
const VO = schema.voucherOrders;
const OO = schema.offerOrders;
const O = schema.offers;

function fullName(c: { firstName: string; lastName: string } | undefined): string {
  if (!c) return "";
  return `${c.firstName} ${c.lastName}`.trim();
}

function orderRefundState(amountCents: number, refundedCents: number, statusRefunded: boolean): SaleState {
  if (statusRefunded || (amountCents > 0 && refundedCents >= amountCents)) return "refunded";
  if (refundedCents > 0) return "partially_refunded";
  return "paid";
}

/**
 * Load every real customer sale across `payments`, online `offer_orders`, desk
 * `gift_vouchers`, and online `voucher_orders` on the tenant's local calendar
 * days `[fromIso, toIso]`, deduplicated so net retained revenue matches
 * `Money received` (`lib/money/received.ts`) and `/payments`.
 */
export function loadSalesLedger(
  fromIso: string,
  toIso: string,
  h: TenantDb = ambientDb,
): SalesLedgerPeriod {
  const { from: fromMs, to } = rangeBoundsMs(fromIso, toIso);
  const toMs = to + 1;
  const tz = getTenantRegionFromDb(h).timeZone;
  const onDays = (ms: number) => inLocalDays(ms, fromIso, toIso, tz);

  // 1. Online offer orders (Stripe Checkout) in window
  const orderPaidAt = sql<number>`coalesce(${OO.paidAt}, ${OO.createdAt})`;
  const offerRows = h
    .select({
      id: OO.id,
      offerTitle: O.title,
      amountCents: OO.amountCents,
      refundedCents: OO.refundedCents,
      status: OO.status,
      clientId: OO.clientId,
      name: OO.name,
      email: OO.email,
      paymentId: OO.paymentId,
      paymentIntentId: OO.paymentIntentId,
      stripeSessionId: OO.stripeSessionId,
      at: orderPaidAt,
    })
    .from(OO)
    .leftJoin(O, eq(O.id, OO.offerId))
    .where(
      and(
        inArray(OO.status, ["paid", "refunded"]),
        gte(orderPaidAt, fromMs),
        lt(orderPaidAt, toMs),
      ),
    )
    .all()
    .filter((o) => onDays(Number(o.at)));

  const linkedPaymentIds = new Set<number>();
  const linkedStripeRefs = new Set<string>();
  for (const o of offerRows) {
    if (o.paymentId != null) linkedPaymentIds.add(o.paymentId);
    if (o.paymentIntentId) linkedStripeRefs.add(o.paymentIntentId);
    if (o.stripeSessionId) linkedStripeRefs.add(o.stripeSessionId);
  }

  // Also grab payment_ids of offer orders slightly outside the window whose
  // mirror payment row could otherwise sneak in if paid_at differed from created_at.
  const allLinkedOrderPays = h
    .select({ paymentId: OO.paymentId })
    .from(OO)
    .where(and(inArray(OO.status, ["paid", "refunded"]), sql`${OO.paymentId} is not null`))
    .all();
  for (const r of allLinkedOrderPays) {
    if (r.paymentId != null) linkedPaymentIds.add(r.paymentId);
  }

  // 2. Payments in window (filtered to tenant-local calendar days)
  const paymentRows = h
    .select({
      id: P.id,
      clientId: P.clientId,
      amountEur: P.amountEur,
      paymentMethod: P.paymentMethod,
      notes: P.notes,
      createdAt: P.createdAt,
      appointmentId: P.appointmentId,
      packageId: P.packageId,
    })
    .from(P)
    .where(and(gte(P.createdAt, new Date(fromMs)), lt(P.createdAt, new Date(toMs))))
    .orderBy(desc(P.createdAt), desc(P.id))
    .all()
    .filter((r) => onDays(r.createdAt.getTime()));

  // 3. Desk gift vouchers (source = 'staff', not cancelled)
  const deskVouchers = h
    .select({
      id: V.id,
      code: V.code,
      kind: V.kind,
      therapyId: V.therapyId,
      purchaserName: V.purchaserName,
      purchaserClientId: V.purchaserClientId,
      recipientName: V.recipientName,
      valueEur: V.valueEur,
      paymentMethod: V.paymentMethod,
      createdAt: V.createdAt,
    })
    .from(V)
    .where(
      and(
        eq(V.source, "staff"),
        isNull(V.cancelledAt),
        gte(V.createdAt, new Date(fromMs)),
        lt(V.createdAt, new Date(toMs)),
      ),
    )
    .all()
    .filter((v) => onDays(v.createdAt.getTime()));

  // 4. Online gift voucher orders (Stripe Checkout)
  const voPaidAt = sql<number>`coalesce(${VO.paidAt}, ${VO.createdAt})`;
  const onlineVouchers = h
    .select({
      id: VO.id,
      kind: VO.kind,
      therapyId: VO.therapyId,
      valueCents: VO.valueCents,
      buyerName: VO.buyerName,
      buyerEmail: VO.buyerEmail,
      recipientName: VO.recipientName,
      status: VO.status,
      at: voPaidAt,
      code: V.code,
      cancelledAt: V.cancelledAt,
    })
    .from(VO)
    .leftJoin(V, eq(V.id, VO.giftVoucherId))
    .where(
      and(
        inArray(VO.status, ["paid", "refunded"]),
        gte(voPaidAt, fromMs),
        lt(voPaidAt, toMs),
      ),
    )
    .all()
    .filter((v) => onDays(Number(v.at)) && (v.status === "refunded" || v.cancelledAt == null));

  // Batch look up clients, therapies, appointments, and packages
  const clientIds = [
    ...new Set([
      ...paymentRows.map((p) => p.clientId),
      ...offerRows.flatMap((o) => (o.clientId != null ? [o.clientId] : [])),
      ...deskVouchers.flatMap((v) => (v.purchaserClientId != null ? [v.purchaserClientId] : [])),
    ]),
  ];
  const clientMap = new Map(
    clientIds.length
      ? h
          .select({ id: schema.clients.id, firstName: schema.clients.firstName, lastName: schema.clients.lastName })
          .from(schema.clients)
          .where(inArray(schema.clients.id, clientIds))
          .all()
          .map((c) => [c.id, fullName(c)] as const)
      : [],
  );

  // Match online voucher buyers to an unambiguous client by email (same as receipts/store.ts)
  const onlineEmails = [
    ...new Set(
      onlineVouchers
        .map((v) => v.buyerEmail?.trim().toLowerCase() ?? "")
        .filter(Boolean),
    ),
  ];
  const clientByEmail = new Map<string, { id: number; name: string } | "ambiguous">();
  if (onlineEmails.length > 0) {
    // Indexed lookup via idx_clients_email_lower instead of scanning all clients.
    const emailMatches: Array<{ id: number; firstName: string; lastName: string; email: string | null }> = [];
    for (let i = 0; i < onlineEmails.length; i += 400) {
      const slice = onlineEmails.slice(i, i + 400);
      emailMatches.push(
        ...h
          .select({ id: schema.clients.id, firstName: schema.clients.firstName, lastName: schema.clients.lastName, email: schema.clients.email })
          .from(schema.clients)
          .where(inArray(sql`lower(trim(${schema.clients.email}))`, slice))
          .all(),
      );
    }
    for (const c of emailMatches) {
      const e = (c.email ?? "").trim().toLowerCase();
      if (!e) continue;
      clientByEmail.set(e, clientByEmail.has(e) ? "ambiguous" : { id: c.id, name: fullName(c) });
    }
  }

  const therapyMap = new Map(
    h
      .select({ id: schema.therapies.id, name: schema.therapies.name })
      .from(schema.therapies)
      .all()
      .map((t) => [t.id, t.name] as const),
  );

  const apptIds = paymentRows.flatMap((p) => (p.appointmentId != null ? [p.appointmentId] : []));
  const apptMap = new Map(
    apptIds.length
      ? h
          .select({ id: A.id, therapyIds: A.therapyIds })
          .from(A)
          .where(inArray(A.id, apptIds))
          .all()
          .map((a) => [a.id, a] as const)
      : [],
  );

  const pkgIds = paymentRows.flatMap((p) => (p.packageId != null ? [p.packageId] : []));
  const pkgMap = new Map(
    pkgIds.length
      ? h
          .select({ id: K.id, name: K.packageName, planType: K.planType })
          .from(K)
          .where(inArray(K.id, pkgIds))
          .all()
          .map((k) => [k.id, k] as const)
      : [],
  );

  const sales: SaleRecord[] = [];
  let redemptionCount = 0;
  let redemptionCents = 0;

  // Assemble payments (excluding offer_order mirror rows & redemptions)
  for (const p of paymentRows) {
    if (linkedPaymentIds.has(p.id)) continue;
    if (p.notes) {
      let matchesOrderRef = false;
      for (const ref of linkedStripeRefs) {
        if (p.notes.includes(ref)) {
          matchesOrderRef = true;
          break;
        }
      }
      if (matchesOrderRef) continue;
    }

    const cents = Math.round(p.amountEur * 100);
    if (!isRevenueMethod(p.paymentMethod)) {
      redemptionCount++;
      if (cents > 0) redemptionCents += cents;
      continue;
    }
    if (cents <= 0) continue;

    const appt = p.appointmentId != null ? apptMap.get(p.appointmentId) : undefined;
    const apptServices = appt
      ? parseTherapyIds(appt.therapyIds)
          .map((id) => therapyMap.get(id))
          .filter(Boolean)
          .join(", ") || null
      : null;
    const pkg = p.packageId != null ? pkgMap.get(p.packageId) : undefined;

    const classified = classifyPaymentSale({
      paymentMethod: p.paymentMethod,
      notes: p.notes,
      appointmentId: p.appointmentId,
      appointmentServices: apptServices,
      packageId: p.packageId,
      packageName: pkg?.name ?? null,
      packagePlanType: pkg?.planType ?? null,
    });

    sales.push({
      id: `payment:${p.id}`,
      atMs: p.createdAt.getTime(),
      clientId: p.clientId,
      clientName: clientMap.get(p.clientId) || `Client #${p.clientId}`,
      itemLabel: classified.itemLabel,
      category: classified.category,
      paymentType: classified.paymentType,
      paymentRail: classified.paymentRail,
      grossCents: cents,
      refundedCents: 0,
      netCents: cents,
      state: "paid",
    });
  }

  // Assemble online offer orders
  for (const o of offerRows) {
    const refunded = o.status === "refunded" ? o.refundedCents || o.amountCents : o.refundedCents;
    const net = o.status === "refunded" ? 0 : Math.max(0, o.amountCents - refunded);
    sales.push({
      id: `offer:${o.id}`,
      atMs: Number(o.at),
      clientId: o.clientId,
      clientName:
        (o.clientId != null && clientMap.get(o.clientId)) ||
        o.name?.trim() ||
        o.email?.trim() ||
        "Online buyer",
      itemLabel: o.offerTitle?.trim() || "Online offer",
      category: "online_offer",
      paymentType: "one_off",
      paymentRail: "stripe_card",
      grossCents: o.amountCents,
      refundedCents: refunded,
      netCents: net,
      state: orderRefundState(o.amountCents, refunded, o.status === "refunded"),
    });
  }

  // Assemble desk gift voucher sales (preserving actual payment_method!)
  for (const v of deskVouchers) {
    const cents = Math.round(v.valueEur * 100);
    if (cents <= 0) continue;
    const therapy = v.kind === "treatment" && v.therapyId != null ? therapyMap.get(v.therapyId) : null;
    const labelParts = [
      therapy ? `Voucher: ${therapy}` : "Gift voucher",
      v.code ? `(${v.code})` : "",
    ].filter(Boolean);
    sales.push({
      id: `voucher:${v.id}`,
      atMs: v.createdAt.getTime(),
      clientId: v.purchaserClientId,
      clientName:
        (v.purchaserClientId != null && clientMap.get(v.purchaserClientId)) ||
        v.purchaserName?.trim() ||
        "Desk buyer",
      itemLabel: labelParts.join(" "),
      category: "gift_voucher",
      paymentType: "one_off",
      paymentRail: railFromRawMethod(v.paymentMethod || "desk"),
      grossCents: cents,
      refundedCents: 0,
      netCents: cents,
      state: "paid",
    });
  }

  // Assemble online gift voucher orders
  for (const v of onlineVouchers) {
    const emailKey = (v.buyerEmail ?? "").trim().toLowerCase();
    const matched = emailKey ? clientByEmail.get(emailKey) : undefined;
    const client = matched && matched !== "ambiguous" ? matched : null;
    const refunded = v.status === "refunded" ? v.valueCents : 0;
    const net = v.status === "refunded" ? 0 : v.valueCents;
    const therapy = v.kind === "treatment" && v.therapyId != null ? therapyMap.get(v.therapyId) : null;
    const labelParts = [
      therapy ? `Online voucher: ${therapy}` : "Online gift voucher",
      v.code ? `(${v.code})` : "",
    ].filter(Boolean);
    sales.push({
      id: `voucher_order:${v.id}`,
      atMs: Number(v.at),
      clientId: client?.id ?? null,
      clientName: client?.name || v.buyerName?.trim() || v.buyerEmail?.trim() || "Online buyer",
      itemLabel: labelParts.join(" "),
      category: "gift_voucher",
      paymentType: "one_off",
      paymentRail: "stripe_card",
      grossCents: v.valueCents,
      refundedCents: refunded,
      netCents: net,
      state: v.status === "refunded" ? "refunded" : "paid",
    });
  }

  sales.sort((a, b) => b.atMs - a.atMs || b.id.localeCompare(a.id));

  // Determine which paying clients in this period had an earlier revenue sale before fromIso
  const periodClientIds = [
    ...new Set(sales.flatMap((s) => (s.netCents > 0 && s.clientId != null ? [s.clientId] : []))),
  ];
  const priorBuyerClientIds = new Set<number>();
  if (periodClientIds.length > 0) {
    // Check prior payments strictly before the local window start (with 1-day cushion, verified via local day < fromIso)
    const priorPays = h
      .select({ clientId: P.clientId, method: P.paymentMethod, at: P.createdAt })
      .from(P)
      .where(and(inArray(P.clientId, periodClientIds), lt(P.createdAt, new Date(toMs))))
      .all();
    for (const r of priorPays) {
      if (!isRevenueMethod(r.method)) continue;
      if (r.at.getTime() < fromMs || (!onDays(r.at.getTime()) && r.at.getTime() < toMs)) {
        // Strictly before `fromIso` in tenant local timezone
        if (!inLocalDays(r.at.getTime(), fromIso, "9999-12-31", tz)) {
          priorBuyerClientIds.add(r.clientId);
        }
      }
    }
    const priorDeskVouchers = h
      .select({ clientId: V.purchaserClientId, at: V.createdAt })
      .from(V)
      .where(
        and(
          eq(V.source, "staff"),
          isNull(V.cancelledAt),
          inArray(V.purchaserClientId, periodClientIds),
          lt(V.createdAt, new Date(toMs)),
        ),
      )
      .all();
    for (const v of priorDeskVouchers) {
      if (v.clientId != null && !inLocalDays(v.at.getTime(), fromIso, "9999-12-31", tz)) {
        priorBuyerClientIds.add(v.clientId);
      }
    }
    const priorOfferOrders = h
      .select({ clientId: OO.clientId, at: orderPaidAt })
      .from(OO)
      .where(
        and(
          eq(OO.status, "paid"),
          inArray(OO.clientId, periodClientIds),
          lt(orderPaidAt, toMs),
        ),
      )
      .all();
    for (const o of priorOfferOrders) {
      if (o.clientId != null && !inLocalDays(Number(o.at), fromIso, "9999-12-31", tz)) {
        priorBuyerClientIds.add(o.clientId);
      }
    }
  }

  return {
    sales,
    redemptionCount,
    redemptionCents,
    priorBuyerClientIds,
  };
}
