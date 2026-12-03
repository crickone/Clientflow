import "server-only";

import { runWithTenant } from "@/lib/db/tenant";
import { deleteKey, readKey, readKeyForTenant, setKey } from "@/lib/settings";
import { normalizeEmailDesign, type EmailDesign } from "./emailDesignModel";

const keyFor = (campaignId: number) => `email_design_v1:${campaignId}`;

/**
 * Read the saved Editorial Email Studio design for an email campaign in the
 * current tenant. Returns null for plain-text emails (zero regression).
 */
export function getEmailDesign(campaignId: number): EmailDesign | null {
  if (!Number.isInteger(campaignId) || campaignId <= 0) return null;
  return normalizeEmailDesign(readKey<unknown>(keyFor(campaignId), null));
}

/** Explicit-tenant read for background send jobs (send.ts, ticker). */
export function getEmailDesignForTenant(tenantId: number, campaignId: number): EmailDesign | null {
  if (!Number.isInteger(campaignId) || campaignId <= 0) return null;
  return normalizeEmailDesign(readKeyForTenant<unknown>(tenantId, keyFor(campaignId), null));
}

/** Save or clear the Editorial Email Studio design for a campaign in the current tenant. */
export function setEmailDesign(campaignId: number, design: EmailDesign | null): EmailDesign | null {
  if (!Number.isInteger(campaignId) || campaignId <= 0) return null;
  if (design === null) {
    deleteKey(keyFor(campaignId));
    return null;
  }
  const clean = normalizeEmailDesign(design);
  if (!clean) {
    deleteKey(keyFor(campaignId));
    return null;
  }
  setKey(keyFor(campaignId), clean);
  return clean;
}

/** Explicit-tenant write (background jobs / campaign kit materialisation). */
export function setEmailDesignForTenant(
  tenantId: number,
  campaignId: number,
  design: EmailDesign | null,
): EmailDesign | null {
  return runWithTenant(tenantId, () => setEmailDesign(campaignId, design));
}
