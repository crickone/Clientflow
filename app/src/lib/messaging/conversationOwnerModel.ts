/**
 * Pure rules for one person's chat when it sits on two records: a lead that
 * is linked to a client (leads.client_id) whose client owns the chat
 * (lib/messaging/conversationOwner.ts). Rows written before that rule may
 * sit on both records, so readers merge them and show each message once.
 * No DB, no server-only.
 */

export const CHAT_CHANNELS = ["whatsapp", "messenger", "instagram"] as const;

export function isChatChannel(channel: string | null | undefined): boolean {
  return channel === "whatsapp" || channel === "messenger" || channel === "instagram";
}

/** An outbound AI draft nobody sent yet: it belongs to the page it was drafted on. */
export function isUnsentDraft(m: { direction: string; aiGenerated?: boolean | null; sentAt?: unknown }): boolean {
  return m.direction === "outbound" && !!m.aiGenerated && m.sentAt == null;
}

/** A linked lead's row that is part of the chat its client owns: a chat channel, not an unsent draft. */
export function isOwnedChatRow(m: { channel: string | null; direction: string; aiGenerated?: boolean | null; sentAt?: unknown }): boolean {
  return isChatChannel(m.channel) && !isUnsentDraft(m);
}

/**
 * The owner rule's phone test, on normalised numbers: a linked lead's chat
 * belongs to its client only when both have the same number or the client
 * has none. Otherwise they are two WhatsApp chats and the lead keeps its own.
 */
export function clientOwnsLeadChat(leadPhone: string, clientPhone: string): boolean {
  return !clientPhone || leadPhone === clientPhone;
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

/** Which table a row came from. The fallback key only matches across tables. */
export type RowTable = "lead" | "client";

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
 * Messages seen so far, each with the table it came from. Two messages are
 * the same when they carry the same provider id. When either has no provider
 * id, they are the same when their fallback keys match AND they come from
 * different tables (a lead row against a client row): two id-less rows of
 * one record are two messages, however alike. Two different provider ids are
 * never the same message. A copy matched once is taken: one client copy
 * stands for one lead copy, so two alike lead rows against one client row
 * leave one of them (scripts/merge-duplicate-chats.cjs does the same).
 */
export class MessageSet<T extends KeyedMessage = KeyedMessage> {
  private ids = new Map<string, T>();
  private keysWithoutId: Record<RowTable, Map<string, T[]>> = { lead: new Map(), client: new Map() };
  private allKeys: Record<RowTable, Map<string, T[]>> = { lead: new Map(), client: new Map() };
  private taken = new Set<T>();

  /** The copy already seen that this message duplicates (taking it), or undefined. */
  match(m: KeyedMessage, table: RowTable): T | undefined {
    const other: RowTable = table === "lead" ? "client" : "lead";
    const key = fallbackKey(m);
    const free = (list: T[] | undefined) => list?.find((e) => !this.taken.has(e));
    const hit = m.providerMessageId ? (this.ids.get(m.providerMessageId) ?? free(this.keysWithoutId[other].get(key))) : free(this.allKeys[other].get(key));
    if (hit) this.taken.add(hit);
    return hit;
  }

  add(m: T, table: RowTable): void {
    const key = fallbackKey(m);
    const push = (map: Map<string, T[]>) => map.set(key, [...(map.get(key) ?? []), m]);
    if (m.providerMessageId) {
      if (!this.ids.has(m.providerMessageId)) this.ids.set(m.providerMessageId, m);
    } else push(this.keysWithoutId[table]);
    push(this.allKeys[table]);
  }
}

/** Fields a duplicate copy may hold that the kept copy lacks: its files and its AI triage. */
export const MERGED_FIELDS = ["media", "aiCategory", "aiPriority", "aiSummary", "aiConfidence", "aiSensitive", "aiTriagedAt", "aiSuggestedReply"] as const;

/**
 * The kept copy with whatever it lacks taken from the duplicate: files, the
 * AI triage fields and the auto-reply status (when the kept copy's is
 * "none"). The kept copy's own values always win. Returns a new object.
 */
export function mergeCopies<T extends object>(kept: T, dup: T): T {
  const k = kept as Record<string, unknown>;
  const d = dup as Record<string, unknown>;
  const out: Record<string, unknown> = { ...k };
  for (const f of MERGED_FIELDS) if (f in d && (out[f] == null || out[f] === "") && d[f] != null && d[f] !== "") out[f] = d[f];
  if ("autoReplyStatus" in d && (out.autoReplyStatus == null || out.autoReplyStatus === "none") && d.autoReplyStatus != null && d.autoReplyStatus !== "none") {
    out.autoReplyStatus = d.autoReplyStatus;
  }
  return out as T;
}

/**
 * Each message once, keeping the first copy seen (list the owner's rows
 * first) and filling in what it lacks from the duplicates (mergeCopies).
 * Order kept. `tableOf` says which table each row came from.
 */
export function dedupeMessages<T extends KeyedMessage>(rows: T[], tableOf: (m: T) => RowTable): T[] {
  const seen = new MessageSet<{ index: number } & KeyedMessage>();
  const out: T[] = [];
  for (const r of rows) {
    const table = tableOf(r);
    const hit = seen.match(r, table);
    if (hit) {
      out[hit.index] = mergeCopies(out[hit.index], r);
      continue;
    }
    seen.add({ ...r, index: out.length }, table);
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
export function byTime<T extends { createdAt: At }>(rows: T[]): T[] {
  return rows
    .map((r, i) => ({ r, i }))
    .sort((a, b) => ms(a.r.createdAt) - ms(b.r.createdAt) || a.i - b.i)
    .map((x) => x.r);
}
