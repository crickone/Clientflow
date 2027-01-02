import "server-only";

import { AsyncLocalStorage } from "node:async_hooks";

import { sendEmailForTenant, type SendOpts, type SendResult } from "@/lib/email";
import { flowNow } from "@/lib/leadFlows/clock";
import { isRecipientUndeliverable } from "@/lib/leadFlows/flowPlan";
import { getFlowTransport, hasFlowTransportOverride } from "@/lib/leadFlows/transport";
import { isWhatsAppConfiguredForTenant } from "@/lib/whatsapp/config";

export type WhatsAppRecipient =
  | { kind: "lead"; leadId: number; phone: string }
  | { kind: "client"; clientId: number; phone: string }
  | { kind: "number"; phone: string };

export type WhatsAppSendResult =
  | { ok: true; providerMessageId: string }
  | { ok: false; error: string; undeliverable: boolean };

/**
 * Explicit external delivery seam for `Automation lifecycle`.
 * Two real adapters sit here: `liveAutomationDelivery` (production Whapi + Chat messages + Email)
 * and `createMemoryDelivery` (parallel-safe tests via `withAutomationPorts`).
 * Zero `isWhatsAppConfigured()` sniffing inside the engine.
 */
export interface AutomationDeliveryAdapter {
  isWhatsAppConnected(tenantId: number): boolean;
  sendWhatsApp(tenantId: number, recipient: WhatsAppRecipient, text: string): Promise<WhatsAppSendResult>;
  sendEmail(tenantId: number, opts: SendOpts): Promise<SendResult>;
}

export type AutomationClock = () => number;

export interface AutomationPorts {
  delivery?: AutomationDeliveryAdapter;
  clock?: AutomationClock;
}

const portsStorage = new AsyncLocalStorage<AutomationPorts>();

/** Bind delivery and/or clock adapters for the duration of `fn` (parallel-safe, leak-proof). */
export function withAutomationPorts<T>(ports: AutomationPorts, fn: () => T): T {
  const prev = portsStorage.getStore();
  return portsStorage.run({ ...prev, ...ports }, fn);
}

/** Capture currently bound ports synchronously so fire-and-forget async tasks retain them. */
export function captureAutomationPorts(): AutomationPorts | undefined {
  return portsStorage.getStore();
}

export function automationNow(): number {
  const bound = portsStorage.getStore()?.clock;
  return bound ? bound() : flowNow();
}

export const liveAutomationDelivery: AutomationDeliveryAdapter = {
  isWhatsAppConnected(tenantId: number): boolean {
    return isWhatsAppConfiguredForTenant(tenantId);
  },

  async sendWhatsApp(_tenantId: number, recipient: WhatsAppRecipient, text: string): Promise<WhatsAppSendResult> {
    try {
      if (recipient.kind === "lead") {
        const { sendReply } = await import("@/lib/chat");
        const r = await sendReply({ to: { type: "lead", id: recipient.leadId }, on: "whatsapp", text, by: "automation" });
        return { ok: true, providerMessageId: r.providerMessageId };
      }
      if (recipient.kind === "client") {
        const { sendReply } = await import("@/lib/chat");
        const r = await sendReply({ to: { type: "client", id: recipient.clientId }, on: "whatsapp", text, by: "automation" });
        return { ok: true, providerMessageId: r.providerMessageId };
      }
      const { getWhatsAppBridge } = await import("@/lib/whatsapp");
      const r = await getWhatsAppBridge().sendText(recipient.phone, text);
      return { ok: true, providerMessageId: r.providerMessageId };
    } catch (err) {
      const error = err instanceof Error ? err.message : "WhatsApp send failed";
      return { ok: false, error, undeliverable: isRecipientUndeliverable(error) };
    }
  },

  sendEmail(tenantId: number, opts: SendOpts): Promise<SendResult> {
    return sendEmailForTenant(tenantId, opts);
  },
};

function legacyTransportBridge(): AutomationDeliveryAdapter {
  const transport = getFlowTransport();
  return {
    isWhatsAppConnected(): boolean {
      return transport.whatsAppConnected();
    },
    async sendWhatsApp(_tenantId: number, recipient: WhatsAppRecipient, text: string): Promise<WhatsAppSendResult> {
      try {
        if (recipient.kind === "lead") {
          const r = await transport.sendWhatsAppToLead(recipient.leadId, text);
          return { ok: true, providerMessageId: r.providerMessageId };
        }
        const r = await transport.sendWhatsAppToNumber(recipient.phone, text);
        return { ok: true, providerMessageId: r.providerMessageId };
      } catch (err) {
        const error = err instanceof Error ? err.message : "WhatsApp send failed";
        return { ok: false, error, undeliverable: isRecipientUndeliverable(error) };
      }
    },
    sendEmail(tenantId: number, opts: SendOpts): Promise<SendResult> {
      return transport.sendEmail(tenantId, opts);
    },
  };
}

export function getAutomationDelivery(): AutomationDeliveryAdapter {
  const bound = portsStorage.getStore()?.delivery;
  if (bound) return bound;
  if (hasFlowTransportOverride()) return legacyTransportBridge();
  return liveAutomationDelivery;
}

export interface MemoryDeliveryRecord {
  whatsApps: Array<{
    tenantId: number;
    recipient: WhatsAppRecipient;
    text: string;
    providerMessageId: string;
  }>;
  emails: Array<{
    tenantId: number;
    to: string;
    subject: string;
    text: string;
    html: string;
  }>;
  adapter: AutomationDeliveryAdapter;
  setWhatsAppConnected(connected: boolean): void;
  failNextWhatsApp(error: string, opts?: { undeliverable?: boolean }): void;
  failWhatsAppFor(phoneSubstring: string, error: string, opts?: { undeliverable?: boolean }): void;
}

export function createMemoryDelivery(opts: { whatsAppConnected?: boolean } = {}): MemoryDeliveryRecord {
  let connected = opts.whatsAppConnected ?? true;
  let seq = 0;
  let nextFailure: { error: string; undeliverable: boolean } | null = null;
  const phoneFailures = new Map<string, { error: string; undeliverable: boolean }>();
  const whatsApps: MemoryDeliveryRecord["whatsApps"] = [];
  const emails: MemoryDeliveryRecord["emails"] = [];

  const adapter: AutomationDeliveryAdapter = {
    isWhatsAppConnected: () => connected,
    async sendWhatsApp(tenantId, recipient, text) {
      if (nextFailure) {
        const f = nextFailure;
        nextFailure = null;
        return { ok: false, error: f.error, undeliverable: f.undeliverable };
      }
      for (const [needle, f] of phoneFailures.entries()) {
        if (recipient.phone.includes(needle)) {
          return { ok: false, error: f.error, undeliverable: f.undeliverable };
        }
      }
      const providerMessageId = `mem-wa-${++seq}`;
      whatsApps.push({ tenantId, recipient, text, providerMessageId });
      return { ok: true, providerMessageId };
    },
    async sendEmail(tenantId, mail) {
      emails.push({
        tenantId,
        to: Array.isArray(mail.to) ? mail.to.join(", ") : mail.to,
        subject: mail.subject,
        text: mail.text ?? "",
        html: mail.html ?? "",
      });
      return { ok: true, id: `mem-em-${++seq}` };
    },
  };

  return {
    whatsApps,
    emails,
    adapter,
    setWhatsAppConnected(v: boolean) {
      connected = v;
    },
    failNextWhatsApp(error: string, o?: { undeliverable?: boolean }) {
      nextFailure = { error, undeliverable: o?.undeliverable ?? isRecipientUndeliverable(error) };
    },
    failWhatsAppFor(phoneSubstring: string, error: string, o?: { undeliverable?: boolean }) {
      phoneFailures.set(phoneSubstring, {
        error,
        undeliverable: o?.undeliverable ?? isRecipientUndeliverable(error),
      });
    },
  };
}
