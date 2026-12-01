import "server-only";
import { and, asc, eq, isNull, like, or, sql, type SQL } from "drizzle-orm";

import { db } from "@/lib/db";
import { clients, giftVouchers, therapies, type Voucher } from "@/lib/db/schema";
import type { ReceivedMethod, VoucherUse } from "@/lib/money/record";
import { personPhoneKey, phoneTail } from "@/lib/people/samePersonModel";
import { dublinDate, formatEuro, phoneForDisplay, splitPayment, toCents, voucherState, type VoucherKind, type VoucherState } from "./model";
import { getVoucherByCode } from "./store";

/**
 * Taking a voucher at the desk: finding it and checking what it pays. Every
 * use is recorded by Money recording (lib/money/record.ts): one
 * voucher_redemptions row, with the voucher's balance_eur moved in the same
 * transaction as that row and the payment rows, so balance always equals
 * value less the redemptions. Ambient `db` (a staff request).
 */

export interface VoucherLookup {
  id: number;
  code: string;
  kind: VoucherKind;
  therapyId: number | null;
  therapyName: string | null;
  purchaserName: string;
  recipientName: string | null;
  /** The client the voucher is for, when linked: only they can use it. */
  recipientClientId: number | null;
  /** For display ("087 123 4567"), or null. */
  recipientPhone: string | null;
  valueEur: number;
  balanceEur: number;
  expiryDate: string;
  state: VoucherState;
  /** Past its date: staff are warned, and may still take it. */
  expired: boolean;
}

export function lookupVoucher(code: string, today = dublinDate(Date.now())): VoucherLookup | null {
  const v = getVoucherByCode(code);
  return v ? toLookup(v, today) : null;
}

function toLookup(v: Voucher, today: string): VoucherLookup {
  const therapy = v.therapyId ? db.select({ name: therapies.name }).from(therapies).where(eq(therapies.id, v.therapyId)).get() : undefined;
  return {
    id: v.id,
    code: v.code,
    kind: v.kind,
    therapyId: v.therapyId,
    therapyName: therapy?.name ?? null,
    purchaserName: v.purchaserName,
    recipientName: v.recipientName,
    recipientClientId: v.recipientClientId,
    recipientPhone: v.recipientPhone ? phoneForDisplay(v.recipientPhone) : null,
    valueEur: v.valueEur,
    balanceEur: v.balanceEur,
    expiryDate: v.expiryDate,
    state: voucherState(v, today),
    expired: v.expiryDate < today,
  };
}

export interface ClientVoucher extends VoucherLookup {
  /** "client": linked to this client. "phone": not linked to anyone, and its phone is this client's. */
  matchedBy: "client" | "phone";
}

/**
 * The vouchers a client can pay with, for the booking screen: those linked to
 * them, and those whose phone is theirs, so a voucher bought for "Mary,
 * 087..." before Mary was a client is found when she books. A voucher for
 * someone (a recipient name or phone) is the recipient's; one with no
 * recipient is the buyer's. A voucher linked to another client is never
 * offered here, whatever its phone. Used-up and cancelled ones are left out;
 * expired ones stay (staff may still take them, with a warning).
 */
export function vouchersForClient(clientId: number, today = dublinDate(Date.now())): ClientVoucher[] {
  const client = db.select({ phone: clients.phone }).from(clients).where(eq(clients.id, clientId)).get();
  if (!client) return [];
  const key = personPhoneKey(client.phone);
  const tail = phoneTail(client.phone);
  const conds: SQL[] = [eq(giftVouchers.recipientClientId, clientId), eq(giftVouchers.purchaserClientId, clientId)];
  if (tail) conds.push(like(giftVouchers.recipientPhone, `%${tail}`), like(giftVouchers.purchaserPhone, `%${tail}`));
  const rows = db
    .select()
    .from(giftVouchers)
    .where(and(isNull(giftVouchers.cancelledAt), sql`round(${giftVouchers.balanceEur} * 100) > 0`, or(...conds)))
    .orderBy(asc(giftVouchers.expiryDate), asc(giftVouchers.id))
    .all();
  const samePhone = (p: string | null) => !!key && personPhoneKey(p) === key;
  const out: ClientVoucher[] = [];
  for (const v of rows) {
    const forSomeone = v.recipientClientId != null || !!v.recipientName?.trim() || !!v.recipientPhone;
    const [linked, phone] = forSomeone ? [v.recipientClientId, v.recipientPhone] : [v.purchaserClientId, v.purchaserPhone];
    const matchedBy = linked === clientId ? "client" : linked == null && samePhone(phone) ? "phone" : null;
    if (!matchedBy) continue;
    const l = toLookup(v, today);
    if (l.state === "used" || l.state === "cancelled") continue;
    out.push({ ...l, matchedBy });
  }
  return out;
}

const OTHER_METHODS: readonly string[] = ["cash", "card", "bank_transfer"];

export type VoucherAtBooking =
  | { ok: true; use: VoucherUse; voucherEur: number; remainderEur: number; expired: boolean }
  | { ok: false; error: string };

/**
 * A booking paid with a voucher: what the voucher pays, checked and planned.
 * A money voucher pays up to its balance; a treatment voucher pays for one
 * session of its treatment at today's price and is used up. Anything left is
 * a second payment by `secondaryMethod`. Writes nothing: the booking records
 * the use with its money (lib/money/record.ts, which refuses it with nothing
 * written when another use took the balance in the meantime).
 */
export function voucherUseAtBooking(input: {
  code: string;
  clientId: number;
  priceEur: number;
  therapyIds: readonly number[];
  secondaryMethod: string | null;
  userId: number | null;
  now?: number;
}): VoucherAtBooking {
  const now = input.now ?? Date.now();
  const v = lookupVoucher(input.code, dublinDate(now));
  if (!v) return { ok: false, error: "Voucher not found." };
  if (v.state === "cancelled") return { ok: false, error: "This voucher was cancelled." };
  if (v.state === "used") return { ok: false, error: "This voucher has been used." };
  // A voucher linked to a client is theirs (the same rule as selling a package with one).
  if (v.recipientClientId != null && v.recipientClientId !== input.clientId) return { ok: false, error: "Voucher belongs to a different client." };
  if (toCents(input.priceEur) <= 0) return { ok: false, error: "This booking has no price, so there is nothing for the voucher to pay." };

  let treatmentPrice: number | null = null;
  if (v.kind === "treatment") {
    if (!v.therapyId || !input.therapyIds.includes(v.therapyId)) {
      return { ok: false, error: `This voucher is for ${v.therapyName ?? "a different treatment"}.` };
    }
    treatmentPrice = db.select({ p: therapies.defaultPriceEur }).from(therapies).where(eq(therapies.id, v.therapyId)).get()?.p ?? null;
  }
  const split = splitPayment({ kind: v.kind, balanceEur: v.balanceEur }, input.priceEur, treatmentPrice);
  // A treatment voucher whose treatment has no price on file pays nothing: refuse rather than use it up for free.
  if (v.kind === "treatment" && toCents(split.voucherEur) <= 0) {
    return { ok: false, error: "This voucher cannot be applied: the treatment has no price." };
  }
  const method = input.secondaryMethod ?? "";
  if (split.remainderEur > 0 && !OTHER_METHODS.includes(method)) {
    return {
      ok: false,
      error: `The voucher pays ${formatEuro(split.voucherEur)} of ${formatEuro(input.priceEur)}. Choose how the other ${formatEuro(split.remainderEur)} is paid.`,
    };
  }
  return {
    ok: true,
    use: {
      voucherId: v.id,
      redemptionEur: split.redemptionEur,
      paymentEur: split.voucherEur,
      note: `Voucher ${v.code}`,
      remainder: split.remainderEur > 0 ? { amountEur: split.remainderEur, method: method as ReceivedMethod, note: `Rest after voucher ${v.code}` } : null,
      userId: input.userId,
      at: now,
    },
    voucherEur: split.voucherEur,
    remainderEur: split.remainderEur,
    expired: v.expired,
  };
}
