/**
 * Pure helpers for appointment deposit / partial-payment status.
 *
 * When a booking is created with a deposit, `appointments.totalPriceEur` holds
 * the full treatment price and direct `payments` rows (excluding package sales
 * with `packageId != null` and `paymentMethod === "package"` redemptions) hold
 * the amounts collected so far. Once the remaining balance is collected through
 * `Appointment lifecycle` (`collectAppointmentBalance`), `balanceDueEur` drops
 * to 0 and `isPartial` becomes false.
 */

export interface DepositStatus {
  /** True when this appointment was booked on a deposit and still has a balance owing. */
  isPartial: boolean;
  totalEur: number;
  paidEur: number;
  balanceDueEur: number;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** Direct appointment payments exclude package purchases (`packageId != null`) and package redemptions. */
export function isDirectAppointmentPayment(row: {
  paymentMethod?: string | null;
  packageId?: number | null;
}): boolean {
  return row.paymentMethod !== "package" && row.packageId == null;
}

/** Sum direct payments collected for an appointment, rounded to 2 decimal places. */
export function sumDirectAppointmentPayments(
  rows: Array<{
    amountEur: number | null;
    paymentMethod?: string | null;
    packageId?: number | null;
  }>,
): number {
  let sum = 0;
  for (const r of rows) {
    if (!isDirectAppointmentPayment(r)) continue;
    sum += Number(r.amountEur) || 0;
  }
  return Math.max(0, round2(sum));
}

export function depositStatusOf(input: {
  status?: string | null;
  totalPriceEur: number;
  paidEur: number;
}): DepositStatus {
  const totalEur = Math.max(0, round2(Number(input.totalPriceEur) || 0));
  const paidEur = Math.max(0, round2(Number(input.paidEur) || 0));
  const balanceDueEur = Math.max(0, round2(totalEur - paidEur));
  // Partially paid when real payment (> €0) has been recorded, less than full price,
  // and the booking is not cancelled. Full cash/card/voucher bookings have balanceDueEur === 0;
  // prepaid packages have paidEur === 0; unpaid bookings have paidEur === 0.
  const isPartial =
    input.status !== "cancelled" &&
    totalEur > 0.005 &&
    paidEur > 0.005 &&
    balanceDueEur > 0.005;
  return { isPartial, totalEur, paidEur, balanceDueEur };
}

/** Compact euro string without trailing .00 for calendar badges ("€50" or "€42.50"). */
export function compactEur(amount: number): string {
  const r = round2(amount);
  return Number.isInteger(r) ? `€${r}` : `€${r.toFixed(2)}`;
}
