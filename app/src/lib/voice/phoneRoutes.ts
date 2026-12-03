import "server-only";

import { controlSqlite } from "@/lib/db/control";
import { toE164 } from "@/lib/whatsapp/phone";

/**
 * Control-plane lookup mapping each tenant's Twilio phone number (E.164) to
 * its tenant_id so inbound calls to `/api/voice/inbound` resolve fail-closed
 * without ever scanning tenant DBs or falling back to a default tenant.
 */

export function setTenantVoicePhoneRoute(tenantId: number, rawPhone: string | null | undefined): void {
  const e164 = rawPhone ? toE164(rawPhone) : null;
  // Clear any previous number owned by this tenant before inserting the new one.
  controlSqlite.prepare("DELETE FROM voice_phone_routes WHERE tenant_id = ?").run(tenantId);
  if (!e164) return;
  controlSqlite
    .prepare(
      `INSERT INTO voice_phone_routes (phone_number, tenant_id, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(phone_number) DO UPDATE SET tenant_id = excluded.tenant_id, updated_at = excluded.updated_at`,
    )
    .run(e164, tenantId, Date.now());
}

export function resolveTenantByVoicePhone(rawPhone: string | null | undefined): number | null {
  const e164 = rawPhone ? toE164(rawPhone) : null;
  if (!e164) return null;
  const row = controlSqlite
    .prepare("SELECT tenant_id FROM voice_phone_routes WHERE phone_number = ?")
    .get(e164) as { tenant_id: number } | undefined;
  return row ? row.tenant_id : null;
}
