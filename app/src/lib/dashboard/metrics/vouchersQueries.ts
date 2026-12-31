import "server-only";

import { and, desc, eq, gte, inArray, isNull, lt, sql } from "drizzle-orm";

import { rangeBoundsMs } from "@/lib/cashModel";
import { db as ambientDb, schema } from "@/lib/db";
import type { TenantDb } from "@/lib/db/tenant";
import { getTenantRegionFromDb } from "@/lib/locale/regionStore";
import { inLocalDays } from "@/lib/money/receivedModel";
import { parseTherapyIds } from "./finance";
import type {
  VoucherRedemptionEvent,
  VoucherSaleEvent,
  VoucherStandingRow,
} from "./vouchers";

const V = schema.giftVouchers;
const VO = schema.voucherOrders;
const VR = schema.voucherRedemptions;
const P = schema.payments;
const A = schema.appointments;

function fullName(c: { firstName: string; lastName: string } | undefined): string {
  if (!c) return "";
  return `${c.firstName} ${c.lastName}`.trim();
}

export interface VoucherPeriodData {
  sales: VoucherSaleEvent[];
  redemptions: VoucherRedemptionEvent[];
}

/**
 * Load gift voucher purchases (desk + paid online, excluding cancelled) and
 * redemptions (`voucher_redemptions`) on tenant-local calendar days [fromIso, toIso].
 */
export function loadVoucherPeriod(
  fromIso: string,
  toIso: string,
  h: TenantDb = ambientDb,
): VoucherPeriodData {
  const { from: fromMs, to } = rangeBoundsMs(fromIso, toIso);
  const toMs = to + 1;
  const tz = getTenantRegionFromDb(h).timeZone;
  const onDays = (ms: number) => inLocalDays(ms, fromIso, toIso, tz);

  const therapyMap = new Map(
    h
      .select({ id: schema.therapies.id, name: schema.therapies.name })
      .from(schema.therapies)
      .all()
      .map((t) => [t.id, t.name] as const),
  );

  // 1. Desk voucher sales (source = 'staff', not cancelled)
  const deskRows = h
    .select({
      id: V.id,
      code: V.code,
      kind: V.kind,
      therapyId: V.therapyId,
      purchaserName: V.purchaserName,
      recipientName: V.recipientName,
      valueEur: V.valueEur,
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

  // 2. Online voucher orders (status = 'paid', joined voucher not cancelled)
  const voPaidAt = sql<number>`coalesce(${VO.paidAt}, ${VO.createdAt})`;
  const onlineRows = h
    .select({
      id: VO.id,
      kind: VO.kind,
      therapyId: VO.therapyId,
      valueCents: VO.valueCents,
      buyerName: VO.buyerName,
      recipientName: VO.recipientName,
      voucherId: VO.giftVoucherId,
      code: V.code,
      cancelledAt: V.cancelledAt,
      at: voPaidAt,
    })
    .from(VO)
    .leftJoin(V, eq(V.id, VO.giftVoucherId))
    .where(and(eq(VO.status, "paid"), gte(voPaidAt, fromMs), lt(voPaidAt, toMs)))
    .all()
    .filter((o) => o.cancelledAt == null && onDays(Number(o.at)));

  const sales: VoucherSaleEvent[] = [
    ...deskRows.map((v): VoucherSaleEvent => {
      const therapy = v.kind === "treatment" && v.therapyId != null ? therapyMap.get(v.therapyId) : null;
      return {
        id: `desk:${v.id}`,
        voucherId: v.id,
        code: v.code,
        atMs: v.createdAt.getTime(),
        amountCents: Math.round(v.valueEur * 100),
        channel: "desk",
        buyerName: v.purchaserName?.trim() || "Desk buyer",
        recipientName: v.recipientName?.trim() || null,
        itemLabel: therapy ? `Treatment voucher: ${therapy}` : "Gift voucher",
      };
    }),
    ...onlineRows.map((o): VoucherSaleEvent => {
      const therapy = o.kind === "treatment" && o.therapyId != null ? therapyMap.get(o.therapyId) : null;
      return {
        id: `online:${o.id}`,
        voucherId: o.voucherId ?? null,
        code: o.code ?? null,
        atMs: Number(o.at),
        amountCents: o.valueCents,
        channel: "online",
        buyerName: o.buyerName?.trim() || "Online buyer",
        recipientName: o.recipientName?.trim() || null,
        itemLabel: therapy ? `Treatment voucher: ${therapy}` : "Gift voucher",
      };
    }),
  ];

  // 3. Voucher redemptions in period
  const redRows = h
    .select({
      id: VR.id,
      voucherId: VR.voucherId,
      amountEur: VR.amountEur,
      appointmentId: VR.appointmentId,
      paymentId: VR.paymentId,
      createdAt: VR.createdAt,
      code: V.code,
      recipientName: V.recipientName,
      purchaserName: V.purchaserName,
      redeemedByClientId: V.redeemedByClientId,
    })
    .from(VR)
    .leftJoin(V, eq(V.id, VR.voucherId))
    .where(and(gte(VR.createdAt, fromMs), lt(VR.createdAt, toMs)))
    .orderBy(desc(VR.createdAt), desc(VR.id))
    .all()
    .filter((r) => onDays(r.createdAt));

  const payIds = redRows.flatMap((r) => (r.paymentId != null ? [r.paymentId] : []));
  const payMap = new Map(
    payIds.length
      ? h
          .select({ id: P.id, clientId: P.clientId, notes: P.notes })
          .from(P)
          .where(inArray(P.id, payIds))
          .all()
          .map((p) => [p.id, p] as const)
      : [],
  );

  const apptIds = redRows.flatMap((r) => (r.appointmentId != null ? [r.appointmentId] : []));
  const apptMap = new Map(
    apptIds.length
      ? h
          .select({ id: A.id, clientId: A.clientId, therapyIds: A.therapyIds })
          .from(A)
          .where(inArray(A.id, apptIds))
          .all()
          .map((a) => [a.id, a] as const)
      : [],
  );

  const clientIds = [
    ...new Set([
      ...redRows.flatMap((r) => (r.redeemedByClientId != null ? [r.redeemedByClientId] : [])),
      ...[...payMap.values()].map((p) => p.clientId),
      ...[...apptMap.values()].map((a) => a.clientId),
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

  const redemptions: VoucherRedemptionEvent[] = redRows.map((r) => {
    const pay = r.paymentId != null ? payMap.get(r.paymentId) : undefined;
    const appt = r.appointmentId != null ? apptMap.get(r.appointmentId) : undefined;
    const clientId = pay?.clientId ?? appt?.clientId ?? r.redeemedByClientId ?? null;
    const personName =
      (clientId != null && clientMap.get(clientId)) ||
      r.recipientName?.trim() ||
      r.purchaserName?.trim() ||
      "Redeemed at desk";
    const services = appt
      ? parseTherapyIds(appt.therapyIds)
          .map((id) => therapyMap.get(id))
          .filter(Boolean)
          .join(", ")
      : "";
    const detail = services
      ? `Redeemed for ${services}`
      : pay?.notes?.trim()
        ? pay.notes.trim()
        : "Voucher redeemed";
    return {
      id: `redemption:${r.id}`,
      voucherId: r.voucherId,
      code: r.code ?? null,
      atMs: r.createdAt,
      amountCents: Math.round(r.amountEur * 100),
      personName,
      clientId,
      detail,
    };
  });

  return { sales, redemptions };
}

/** Load all non-cancelled gift vouchers for live standing, liability, and all-time redemption rate. */
export function loadVoucherStanding(h: TenantDb = ambientDb): VoucherStandingRow[] {
  return h
    .select({
      id: V.id,
      code: V.code,
      valueEur: V.valueEur,
      balanceEur: V.balanceEur,
      isRedeemed: V.isRedeemed,
      expiryDate: V.expiryDate,
      source: V.source,
    })
    .from(V)
    .where(isNull(V.cancelledAt))
    .all()
    .map((v) => ({
      id: v.id,
      code: v.code,
      valueCents: Math.round(v.valueEur * 100),
      balanceCents: Math.round(v.balanceEur * 100),
      isRedeemed: v.isRedeemed,
      expiryDate: v.expiryDate,
      source: v.source,
    }));
}
