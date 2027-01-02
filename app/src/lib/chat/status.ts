import "server-only";

import { boundTenantId, getCurrentTenant } from "@/lib/db/tenant";
import { findClientMessageByProviderId, setClientMessageStatus } from "@/lib/clientMessages";
import { emitAutomationEvent } from "@/lib/workflows";
import { findLeadMessageByProviderId, setLeadMessageStatus } from "@/lib/leads";
import type { MessageStatus } from "@/lib/whatsapp/types";

/**
 * The provider reported a WhatsApp message delivered, read or failed: onto
 * its stored row. A lead flow's first WhatsApp that never arrived is marked
 * undelivered and the rest goes by email (lib/leadFlows/undelivered).
 */
export async function deliveryUpdated(u: { providerMessageId: string; status: MessageStatus }): Promise<void> {
  const clientMsg = findClientMessageByProviderId(u.providerMessageId);
  if (clientMsg) {
    setClientMessageStatus(clientMsg.id, u.status);
  } else {
    const leadMsg = findLeadMessageByProviderId(u.providerMessageId);
    if (leadMsg) setLeadMessageStatus(leadMsg.id, u.status);
  }
  if (u.status === "failed") {
    try {
      await emitAutomationEvent(
        { type: "whatsapp.delivery_failed", providerMessageId: u.providerMessageId },
        { tenantId: boundTenantId() ?? getCurrentTenant().id },
      );
    } catch (err) {
      console.error("[automations] undelivered handling failed:", err);
    }
  }
}
