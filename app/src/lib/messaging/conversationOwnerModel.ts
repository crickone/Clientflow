/**
 * Pure rules for one person's chat when it sits on two records: a lead that
 * is linked to a client (leads.client_id). The client owns the WhatsApp /
 * Messenger / Instagram conversation (lib/messaging/conversationOwner.ts);
 * rows written before that rule may sit on both records, so readers merge
 * them and show each message once. No DB, no server-only.
 */

export const CHAT_CHANNELS = ["whatsapp", "messenger", "instagram"] as const;

export function isChatChannel(channel: string | null | undefined): boolean {
  return channel === "whatsapp" || channel === "messenger" || channel === "instagram";
}

type At = Date | number | null | undefined;

export interface KeyedMessage {
  providerMessageId: string | null;
  channel: string | null;
  direction: string;
  content: string;
  sentAt: At;
  createdAt: At;
}

const ms = (v: At): number => (v == null ? 0 : typeof v === "number" ? v : v.getTime());

/**
 * The key for a message with no provider id: channel, direction, the second
 * it was sent and the words. scripts/merge-duplicate-chats.cjs uses the same key.
 */
export function fallbackKey(m: KeyedMessage): string {
  const at = Math.floor(ms(m.sentAt ?? m.createdAt) / 1000);
  return `${m.channel ?? ""}|${m.direction}|${at}|${m.content.trim()}`;
}

/**
 * Messages seen so far. Two messages are the same when they carry the same
 * provider id; when either has no provider id, when their fallback keys match.
 * Two different provider ids are never the same message.
 */
export class MessageSet {
  private ids = new Set<string>();
  private keysWithoutId = new Set<string>();
  private allKeys = new Set<string>();

  has(m: KeyedMessage): boolean {
    const key = fallbackKey(m);
    if (m.providerMessageId) return this.ids.has(m.providerMessageId) || this.keysWithoutId.has(key);
    return this.allKeys.has(key);
  }

  add(m: KeyedMessage): void {
    const key = fallbackKey(m);
    if (m.providerMessageId) this.ids.add(m.providerMessageId);
    else this.keysWithoutId.add(key);
    this.allKeys.add(key);
  }
}

/** Each message once, keeping the first copy seen (list the owner's rows first). Order kept. */
export function dedupeMessages<T extends KeyedMessage>(rows: T[]): T[] {
  const seen = new MessageSet();
  const out: T[] = [];
  for (const r of rows) {
    if (seen.has(r)) continue;
    seen.add(r);
    out.push(r);
  }
  return out;
}

/**
 * A row read through from the other record gets an id outside the page's own
 * rows (negative and far from the -Date.now() ids pages give unsaved rows),
 * so it never shares a key with a row of the record being shown.
 */
export const READ_THROUGH_ID_OFFSET = 1_000_000_000;

export function readThroughId(id: number): number {
  return -(READ_THROUGH_ID_OFFSET + id);
}

/** Oldest first; on the same moment the earlier position wins (stable). */
export function byTime<T extends { sentAt?: At; createdAt: At }>(rows: T[]): T[] {
  return rows
    .map((r, i) => ({ r, i }))
    .sort((a, b) => ms(a.r.createdAt) - ms(b.r.createdAt) || a.i - b.i)
    .map((x) => x.r);
}
