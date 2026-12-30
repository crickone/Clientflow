/** Money is ALWAYS integer minor units (cents/pence). VAT rates are basis points (2300 = 23%). */

import { formatCurrencyCents } from "@/lib/locale/region";

export interface VatBreakdown {
  netCents: number;
  vatCents: number;
  grossCents: number;
}

/** VAT on a net amount, rounded half-up to the cent. */
export function computeVat(netCents: number, vatRateBp: number): VatBreakdown {
  const vatCents = Math.round((netCents * vatRateBp) / 10000);
  return { netCents, vatCents, grossCents: netCents + vatCents };
}

/** 12177 → "€121.77" (or "£121.77" when currency is "GBP"). */
export function formatCents(cents: number, currency = "EUR", locale?: string): string {
  return formatCurrencyCents(cents, currency, locale, {
    alwaysShowDecimals: true,
    useGrouping: false,
  });
}
