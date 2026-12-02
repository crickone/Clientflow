import "server-only";

import { boundTenantId, getCurrentTenant } from "@/lib/db/tenant";
import { findClientMessageByProviderId, setClientMessageStatus } from "@/lib/clientMessages";
import { onWhatsAppDeliveryFailed } from "@/lib/leadFlows/undelivered";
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
      await onWhatsAppDeliveryFailed(boundTenantId() ?? getCurrentTenant().id, u.providerMessageId);
    } catch (err) {
      console.error("[lead flows] undelivered handling failed:", err);
    }
  }
}
