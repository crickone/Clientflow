# Stage 2A — Revenue & FinTech Engine

Date: 2026-12-02
Status: Approved (Track 2, Phase 1 — Stripe Billing now, CreatePay deferred as optional future adapter)

## Goal

Unlock immediate recurring SaaS billing, credit pack auto-topups, optional Stripe Connect GMV monetization, and frictionless 1-click migration from legacy gym and clinic software (Mindbody, Glofox, Cliniko, TeamUp).

## 1. Stripe SaaS Billing Provider (`app/src/lib/payments/stripeProvider.ts`)

- Implements the existing `PaymentProvider` interface (`createCaptureSession`, `chargeToken`, `refund`) using raw Stripe REST calls (`formEncode`, zero `stripe` npm dependency, `STRIPE_API_BASE` mockable for tests).
- Keeps `devProvider` for tests/local QA and retains `"cardstream"` in the union type so CreatePay can be plugged in later as an option.
- **Capture flow (`createCaptureSession`):**
  - Creates a Stripe Customer on the platform's own Stripe account (`metadata[tenant_id]`).
  - When `amountCents > 0` (`activate`): creates a Stripe Checkout Session in `mode: "payment"` with `payment_intent_data[setup_future_usage]=off_session` so the initial month is charged and the card is vaulted in one step.
  - When `amountCents === null` (`update_card` / `reactivate`): creates a Checkout Session in `mode: "setup"` (`payment_method_types[0]=card`).
  - Redirects back to `/api/billing/stripe-return?ref=<sessionRef>&session_id={CHECKOUT_SESSION_ID}`.
- **Return handler (`app/src/app/api/billing/stripe-return/route.ts`):**
  - Verifies the Checkout Session from Stripe with `expand[]=payment_intent.payment_method` and `expand[]=setup_intent.payment_method`.
  - Extracts `customer`, `payment_method.id`, `card.last4`, `card.exp_month`/`exp_year`, and payment intent id.
  - Calls `completeCapture(ref, ...)` idempotently storing compound token `stripe:<customerId>:<paymentMethodId>`, then redirects to `returnTo`.
- **Off-session recurring charges (`chargeToken`):**
  - Parses `stripe:<customerId>:<paymentMethodId>` and creates a confirmed off-session `PaymentIntent` (`Idempotency-Key: billing-<invoiceRef>`).
  - Maps Stripe card errors (`expired_card`, `card_declined`, `insufficient_funds`, `authentication_required`) cleanly to `ChargeResult` reasons so existing dunning/retry/email flows work out of the box.
- **Refunds (`refund`):**
  - Posts `POST /v1/refunds` against the original `payment_intent`.
- **Provider selection (`getPaymentProvider()`):**
  - `PAYMENT_PROVIDER=stripe` selects `stripeProvider`.
  - `PAYMENT_PROVIDER=dev` selects `devProvider`.
  - Unset `PAYMENT_PROVIDER`: uses `stripeProvider` only when `NODE_ENV === "production"` and `STRIPE_SECRET_KEY` is configured; otherwise `devProvider`.

## 2. Configurable Stripe Connect Platform Fee (`app/src/lib/stripe/platformFee.ts`)

- Pure fee calculator `computeApplicationFeeCents(amountCents, feeBps)` with strict bounds (`0..1500` bps = `0%..15%`, clamped safely below `amountCents`).
- Stored in `platform_settings` as `connect_fee_bps` (default `"0"`) with optional per-tenant override `connect_fee_bps_tenant_<id>`.
- Wired into both `app/src/lib/offers/checkout.ts` and `app/src/lib/vouchers/checkout.ts`:
  - Only sends `payment_intent_data.application_fee_amount` when computed fee > 0 cents.
  - Default `0` bps preserves zero platform fee and all existing checkout test invariants.
- Exposed via `GET`/`PUT /api/platform/settings` (`connectFeeBps`, optional in PUT schema for backward compatibility with independently deployed `admin/`).

## 3. 1-Click Migration Importers (Mindbody, Glofox, Cliniko, TeamUp)

- Pure platform preset engine `app/src/lib/platformImport/presets.ts` (+ `presets.test.ts`):
  - Dedicated export profiles for **Mindbody**, **Glofox**, **Cliniko**, and **TeamUp**.
  - Auto-detects the source platform from CSV headers (plus explicit platform selector), handles full-name splitting (`Client` / `Customer Name` / `Member Name`), mobile/home phone fallback, membership/package status filtering (skipping cancelled/expired plans when linking active memberships), and clinical/medical alerts separation (Cliniko `Medical Alerts` / `Patient Notes` -> `medicalNotes`).
  - Produces a deterministic dry-run preview (`planPlatformImport`) showing new members, merged/updated existing members, duplicate rows, invalid rows, and detected membership plans (including plans that can be auto-created on import!).
- Server action `app/src/app/settings/import/[platform]/actions.ts` (`importFromPlatformAction`, admin-gated):
  - Re-parses and validates server-side in chunked transactions (`IMPORT_CHUNK = 500`), optionally auto-creating missing membership plans and linking active member subscriptions cleanly using `clientIndex`, `fillClientBlanks`, and `insertClient`.
- Dedicated wizard UI `app/src/app/settings/import/[platform]/page.tsx` + `PlatformImportWizard.tsx` + linked directly from `/settings/import`.

## Verification

1. `npm test -- src/lib/payments/stripeProvider.test.ts` and `src/lib/payments/devProvider.test.ts`.
2. `npm test -- src/lib/stripe/platformFee.test.ts` and `src/lib/vouchers/checkout.test.ts`.
3. `npm test -- src/lib/platformImport/presets.test.ts` and `src/lib/billing/engine.test.ts`.
4. `npm run typecheck` and clean `rm -rf .next && npx next build`.
