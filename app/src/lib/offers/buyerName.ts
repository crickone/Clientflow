/**
 * The buyer's name on an online offer checkout. Stripe passes the
 * cardholder's name for a card, but some ways to pay (Klarna, for one) pass
 * no name at all, and the client was then saved as "Online buyer". So the
 * Checkout page asks for a full name in its own required field, and the name
 * typed there wins; the payment's own name is the fallback for sessions made
 * before the field existed.
 *
 * Pure: no `server-only`, so it loads under the plain test runner.
 */

/** Checkout custom field key (Stripe: letters and digits only). */
export const NAME_FIELD_KEY = "fullname";

/** The required "Full name" field, as Stripe Checkout's `custom_fields` entry. */
export const NAME_FIELD = {
  key: NAME_FIELD_KEY,
  label: { type: "custom", custom: "Full name" },
  type: "text",
  text: { minimum_length: 2, maximum_length: 80 },
} as const;

export interface SessionNameParts {
  customer_details?: { name?: string | null } | null;
  custom_fields?: { key?: string | null; text?: { value?: string | null } | null }[] | null;
}

/** The name the buyer typed, else the payment's name, else "". Spaces tidied. */
export function checkoutBuyerName(session: SessionNameParts): string {
  const typed = (session.custom_fields ?? []).find((f) => f?.key === NAME_FIELD_KEY)?.text?.value ?? "";
  const tidy = (s: string) => s.replace(/\s+/g, " ").trim();
  return tidy(typed) || tidy(session.customer_details?.name ?? "");
}
