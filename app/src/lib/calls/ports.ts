import "server-only";

import { AsyncLocalStorage } from "node:async_hooks";

import type { EmailAttachment } from "@/lib/email";
import { getTenantRegionFor } from "@/lib/locale/regionStore";

export interface CallEmailRequest {
  to: string;
  subject: string;
  text: string;
  html: string;
  attachments?: EmailAttachment[];
}

export interface CallAdapters {
  sendEmail?: (tenantId: number, mail: CallEmailRequest) => Promise<{ ok: boolean; error?: string }>;
  transcribe?: (bytes: Buffer, mimeType: string, fileName: string) => Promise<{ ok: boolean; text: string }>;
  summarize?: (input: {
    tenantId: number;
    title: string;
    participants: string[];
    transcript: string;
  }) => Promise<{ summary: string; actionItems: string[] } | null>;
  writeAudio?: (tenantId: number, fileName: string, bytes: Buffer) => void;
  deleteAudio?: (tenantId: number, fileName: string) => void;
  timeZoneForTenant?: (tenantId: number) => string;
  now?: () => number;
}

const adapterStore = new AsyncLocalStorage<CallAdapters>();

/** Scope injectable call adapters for the duration of `fn` (used in seam tests). */
export function withCallAdapters<T>(adapters: CallAdapters, fn: () => T): T {
  const parent = adapterStore.getStore();
  return adapterStore.run({ ...parent, ...adapters }, fn);
}

/** Active call adapters for the current async context, if any. */
export function currentCallAdapters(): CallAdapters {
  return adapterStore.getStore() ?? {};
}

/** Resolve the tenant's IANA time zone for call Diary rows and invite emails. */
export function callTimeZoneForTenant(tenantId: number): string {
  const override = adapterStore.getStore()?.timeZoneForTenant;
  if (override) return override(tenantId);
  return getTenantRegionFor(tenantId).timeZone;
}
