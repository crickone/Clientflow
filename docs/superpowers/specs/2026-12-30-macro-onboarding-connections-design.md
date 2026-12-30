# Macro-Style First-Sign-In Onboarding & Visual Connections Grid

## Summary
Upgrade Adonis's first-time admin onboarding and Connections hub to a distraction-free, obsidian full-screen experience inspired by Macro's "Connect your tools." flow.

## Architecture
1. **Safe OAuth Return Cookie (`app/src/lib/oauthReturn.ts`)**
   - Allowlists only internal return paths (`/onboarding`, `/onboarding?step=tools`, `/settings/connections`, `/settings`).
   - Connect routes (`/api/google/connect`, `/api/google/business/connect`, `/api/facebook/connect`, `/api/stripe/link`, `/api/stripe/connect`, `/api/gocardless/connect`) store a validated 10-minute `httpOnly` cookie (`adonis_oauth_return`).
   - Callback routes read and clear the cookie, bouncing straight back to the onboarding grid or Settings Connections hub with `?connected=<tool>` (or `?oauth_error=<msg>`) without modifying any external OAuth redirect URI.

2. **Centralized Connection Snapshot (`app/src/lib/onboarding/connections.ts`)**
   - Returns typed status, display identity, category, connect action (1-click OAuth vs modal/settings), and manage href for Gmail, Google Business Profile, Facebook & Instagram, Stripe, GoCardless, WhatsApp, InBody, Custom Email Domain, and Voice AI.

3. **Shared Macro-Style `<ConnectionsGrid />` (`app/src/components/onboarding/ConnectionsGrid.tsx`)**
   - Centered 4-column responsive square tile grid with authentic full-color brand icons (`BrandLogos.tsx`), search filter pill, `+` badge on unconnected tiles, and emerald green border + green checkmark (`✓`) + `Connected` state on connected tiles.
   - Reused in both `/onboarding` (Step 2) and `/settings/connections` (plus embedded directly as the Connections section inside `/settings`).

4. **Full-Screen 3-Step `/onboarding` Wizard (`app/src/app/onboarding/page.tsx`)**
   - Chrome-free in `AppShell` while preserving auth, tenant resolution, billing gate, and toasts in `layout.tsx`.
   - Step 1: Venue type (Gym, Wellness Clinic, Hybrid, GAA Club), business name, and Region/Currency/VAT preset (Ireland EUR, UK GBP, EU, US, AU, AE).
   - Step 2: "Connect your tools." (`<ConnectionsGrid />` with 1-click OAuth bounce-back).
   - Step 3: Optional member import (LegitFit, TeamUp, Glofox, Mindbody CSV) or jump straight into Adonis.
   - First-sign-in trigger in `/dashboard` redirects only brand-new admin tenants (no `onboarding_completed_at`, setup not dismissed, zero clients and zero connected integrations), never interrupting established tenants like Inspire, Optimal Health, or Healthwise.
