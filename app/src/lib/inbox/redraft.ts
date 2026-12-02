import "server-only";

import { runWithTenant } from "@/lib/db/tenant";
import { AiCapError } from "@/lib/ai/usage";
import { listConversations } from "@/lib/conversation";
import { retriageConversation } from "./triagePipeline";

/**
 * Rewrite the AI drafts still waiting for staff, so they quote today's prices.
 *
 * A draft is written once, when the message arrives, and never changes after
 * that: change a price in Settings and every waiting draft keeps the old one.
 * This re-runs the draft for each Conversation whose suggestion is still
 * waiting (lib/conversation: a reply is owed and the AI drafted or held the
 * owed message), when that message came in inside the window. Always
 * draft-only: a rewrite never goes to the customer on its own.
 */
const WINDOW_DAYS = 30;

type Waiting = { ownerType: "lead" | "client"; ownerId: number };

export function waitingDrafts(sinceMs: number): Waiting[] {
  // A row waiting for staff owes a reply, so its time is the owed message's.
  return listConversations()
    .filter((c) => c.aiDraftWaiting && c.lastAt.getTime() >= sinceMs)
    .map((c) => ({ ownerType: c.kind, ownerId: c.contactId }));
}

/** Rewrite every waiting draft for this business. Returns how many were rewritten. */
export async function redraftWaitingReplies(tenantId: number, now = Date.now()): Promise<number> {
  return runWithTenant(tenantId, async () => {
    const waiting = waitingDrafts(now - WINDOW_DAYS * 24 * 60 * 60 * 1000);
    let done = 0;
    for (const w of waiting) {
      try {
        const res = await retriageConversation(w.ownerType, w.ownerId, { draftOnly: true });
        if (res) done++;
      } catch (err) {
        // The monthly AI cap stops the run; anything else skips one thread.
        if (err instanceof AiCapError) {
          console.warn(`[redraft] tenant ${tenantId}: stopped at the AI cap after ${done}`);
          break;
        }
        console.error(`[redraft] tenant ${tenantId} ${w.ownerType} ${w.ownerId} failed:`, err);
      }
    }
    if (waiting.length) console.log(`[redraft] tenant ${tenantId}: rewrote ${done} of ${waiting.length} waiting drafts`);
    return done;
  });
}

const pending = new Map<number, ReturnType<typeof setTimeout>>();

/**
 * After a price change: rewrite the waiting drafts a minute later, once, however
 * many prices were edited in that minute. Fire-and-forget; never throws.
 */
export function scheduleRedraft(tenantId: number, delayMs = 60_000): void {
  const prev = pending.get(tenantId);
  if (prev) clearTimeout(prev);
  const t = setTimeout(() => {
    pending.delete(tenantId);
    void redraftWaitingReplies(tenantId).catch((err) => console.error(`[redraft] tenant ${tenantId} failed:`, err));
  }, delayMs);
  t.unref?.();
  pending.set(tenantId, t);
}
