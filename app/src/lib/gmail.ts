import "server-only";

import { and, desc, eq, inArray } from "drizzle-orm";

import { splitAddress } from "@/lib/inbox/emailDisplay";

import { authDb } from "@/lib/db/control";
import { db } from "@/lib/db";
import { clients, emailMessages, gmailConnections } from "@/lib/db/schema";
import { decryptToken, encryptToken } from "@/lib/google/tokenCrypto";
import { refreshAccessToken } from "@/lib/google/oauth";
import { mapWithConcurrency } from "@/lib/concurrency";
import { GMAIL_SYNC_MIN_GAP_MS, isMessageRead, shouldSyncNow } from "@/lib/gmailSync";
import { notifyInboundEmail } from "@/lib/notifications/notify";
import { isAutoReply } from "@/lib/leadFlows/autoReply";
import { buildMime, gmailUploadBody, newMimeBoundary } from "@/lib/gmailMime";
import type { EmailAttachment } from "@/lib/email/attachments";

// Re-exported so `@/lib/gmail` stays the one import path for anything
// Gmail-related — callers (e.g. the dashboard brief route) don't need to know
// these particular decisions live in a separate dependency-free module (see
// lib/gmailSync.ts for why they're split out).
export { GMAIL_SYNC_MIN_GAP_MS, isMessageRead, shouldSyncNow };

const GMAIL_API = "https://gmail.googleapis.com/gmail/v1/users/me";
/** Media-upload base: sends a message with files (up to 35 MB) that the JSON endpoint would refuse. */
const GMAIL_UPLOAD_API = "https://gmail.googleapis.com/upload/gmail/v1/users/me";

// ─── Connection storage (control plane, one per tenant) ──────────────────────

export type GmailConnection = {
  tenantId: number;
  email: string;
  scope: string | null;
  lastSyncAt: number | null;
};

/** Public (safe) view of a tenant's connection — no tokens. */
export function getGmailConnection(tenantId: number): GmailConnection | null {
  const row = authDb
    .select({
      tenantId: gmailConnections.tenantId,
      email: gmailConnections.email,
      scope: gmailConnections.scope,
      lastSyncAt: gmailConnections.lastSyncAt,
    })
    .from(gmailConnections)
    .where(eq(gmailConnections.tenantId, tenantId))
    .get();
  return row ? { ...row, lastSyncAt: row.lastSyncAt ? row.lastSyncAt.getTime() : null } : null;
}

export function isGmailConnected(tenantId: number): boolean {
  return Boolean(
    authDb
      .select({ id: gmailConnections.id })
      .from(gmailConnections)
      .where(eq(gmailConnections.tenantId, tenantId))
      .get(),
  );
}

export function saveGmailConnection(opts: {
  tenantId: number;
  email: string;
  refreshToken: string;
  accessToken: string;
  expiresIn: number;
  scope: string;
  connectedByUserId?: number;
}): void {
  const expiry = new Date(Date.now() + opts.expiresIn * 1000);
  const existing = authDb
    .select({ id: gmailConnections.id })
    .from(gmailConnections)
    .where(eq(gmailConnections.tenantId, opts.tenantId))
    .get();
  const values = {
    email: opts.email,
    refreshToken: encryptToken(opts.refreshToken),
    accessToken: encryptToken(opts.accessToken),
    tokenExpiry: expiry,
    scope: opts.scope,
    connectedByUserId: opts.connectedByUserId ?? null,
  };
  if (existing) {
    authDb.update(gmailConnections).set(values).where(eq(gmailConnections.id, existing.id)).run();
  } else {
    authDb.insert(gmailConnections).values({ tenantId: opts.tenantId, ...values }).run();
  }
}

export function deleteGmailConnection(tenantId: number): void {
  authDb.delete(gmailConnections).where(eq(gmailConnections.tenantId, tenantId)).run();
}

// ─── Access token (refresh when stale) ───────────────────────────────────────

/** Whether the tenant's connected Google account also granted Drive access. */
export function isDriveConnected(tenantId: number): boolean {
  const conn = getGmailConnection(tenantId);
  return Boolean(conn && (conn.scope ?? "").includes("drive"));
}

/** Fresh Google access token for the tenant (shared by Gmail + Drive). */
export async function getGoogleAccessToken(tenantId: number): Promise<string | null> {
  return getAccessToken(tenantId);
}

async function getAccessToken(tenantId: number): Promise<string | null> {
  const row = authDb
    .select()
    .from(gmailConnections)
    .where(eq(gmailConnections.tenantId, tenantId))
    .get();
  if (!row) return null;

  const stillValid = row.accessToken && row.tokenExpiry && row.tokenExpiry.getTime() > Date.now() + 60_000;
  if (stillValid) return decryptToken(row.accessToken!);

  // Refresh.
  const refreshed = await refreshAccessToken(decryptToken(row.refreshToken));
  authDb
    .update(gmailConnections)
    .set({
      accessToken: encryptToken(refreshed.access_token),
      tokenExpiry: new Date(Date.now() + refreshed.expires_in * 1000),
    })
    .where(eq(gmailConnections.id, row.id))
    .run();
  return refreshed.access_token;
}

async function gmailFetch(
  tenantId: number,
  path: string,
  init?: RequestInit,
  base: string = GMAIL_API,
): Promise<Response> {
  let token = await getAccessToken(tenantId);
  if (!token) throw new Error("Gmail is not connected.");
  let res = await fetch(`${base}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, ...(init?.headers ?? {}) },
  });
  if (res.status === 401) {
    // Force a refresh and retry once.
    authDb
      .update(gmailConnections)
      .set({ tokenExpiry: new Date(0) })
      .where(eq(gmailConnections.tenantId, tenantId))
      .run();
    token = await getAccessToken(tenantId);
    res = await fetch(`${base}${path}`, {
      ...init,
      headers: { Authorization: `Bearer ${token}`, ...(init?.headers ?? {}) },
    });
  }
  return res;
}

/** The connected mailbox's email address (also confirms the token works). */
export async function fetchGmailProfile(
  accessToken: string,
): Promise<{ emailAddress: string; historyId: string }> {
  const res = await fetch(`${GMAIL_API}/profile`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) throw new Error(`Gmail profile failed: ${res.status} ${await res.text()}`);
  return (await res.json()) as { emailAddress: string; historyId: string };
}

// ─── Sending ─────────────────────────────────────────────────────────────────

function toBase64Url(buf: Buffer | string): string {
  return (Buffer.isBuffer(buf) ? buf : Buffer.from(buf, "utf8"))
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

export type GmailSendResult =
  | { ok: true; id: string; threadId: string }
  | { ok: false; error: string };

export async function gmailSend(
  tenantId: number,
  opts: {
    fromName: string;
    fromEmail: string;
    to: string;
    subject: string;
    html: string;
    threadId?: string;
    inReplyTo?: string;
    references?: string;
    attachments?: EmailAttachment[];
  },
): Promise<GmailSendResult> {
  try {
    const mime = buildMime({
      fromName: opts.fromName,
      fromEmail: opts.fromEmail,
      to: opts.to,
      subject: opts.subject,
      html: opts.html,
      inReplyTo: opts.inReplyTo,
      references: opts.references,
      attachments: opts.attachments,
    });
    let res: Response;
    if (opts.attachments?.length) {
      // Files go through the upload endpoint: the JSON one caps the request size.
      const boundary = newMimeBoundary();
      res = await gmailFetch(
        tenantId,
        "/messages/send?uploadType=multipart",
        {
          method: "POST",
          headers: { "Content-Type": `multipart/related; boundary="${boundary}"` },
          body: gmailUploadBody(mime, opts.threadId, boundary),
        },
        GMAIL_UPLOAD_API,
      );
    } else {
      const raw = toBase64Url(mime);
      res = await gmailFetch(tenantId, "/messages/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ raw, ...(opts.threadId ? { threadId: opts.threadId } : {}) }),
      });
    }
    if (!res.ok) return { ok: false, error: `Gmail send failed: ${res.status} ${await res.text()}` };
    const data = (await res.json()) as { id: string; threadId: string };
    return { ok: true, id: data.id, threadId: data.threadId };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Gmail send error" };
  }
}

// ─── Inbox sync ───────────────────────────────────────────────────────────────

type GmailHeader = { name: string; value: string };
type GmailPart = {
  mimeType?: string;
  filename?: string;
  headers?: GmailHeader[];
  body?: { data?: string; size?: number; attachmentId?: string };
  parts?: GmailPart[];
};
type GmailMessage = {
  id: string;
  threadId: string;
  labelIds?: string[];
  snippet?: string;
  internalDate?: string;
  payload?: GmailPart;
};

function headerVal(headers: GmailHeader[] | undefined, name: string): string {
  return headers?.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value ?? "";
}

function decodeB64Url(data: string): string {
  return Buffer.from(data.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
}

function extractBody(payload: GmailPart | undefined): { html: string; text: string } {
  let html = "";
  let text = "";
  const walk = (p?: GmailPart) => {
    if (!p) return;
    if (p.mimeType === "text/html" && p.body?.data) html ||= decodeB64Url(p.body.data);
    else if (p.mimeType === "text/plain" && p.body?.data) text ||= decodeB64Url(p.body.data);
    p.parts?.forEach(walk);
  };
  walk(payload);
  return { html, text };
}

/** Parse "Name <addr@x>" → {name, email}. */
// The LAST "<...>" is the address: a display name may contain brackets of its
// own ("noreply - legitfit < >"), which the old single regex choked on.
const parseAddress = splitAddress;

/**
 * Bounded concurrency for the per-message Gmail fetch during a sync — avoids
 * hammering the API with a burst of 15+ simultaneous requests, and replaces
 * the old fully-sequential N+1 (see mapWithConcurrency in lib/concurrency.ts).
 */
const GMAIL_SYNC_CONCURRENCY = 5;

type SyncFetchResult =
  | { kind: "new"; msg: GmailMessage }
  | { kind: "existing"; gmailMessageId: string; labelIds: string[] | undefined };

/**
 * Pull recent messages from Gmail into the tenant's email_messages store. Deduped
 * on gmail_message_id, so it's safe to run repeatedly. On-demand (no Pub/Sub).
 * Must run in the CURRENT tenant's context (writes go through the `db` proxy;
 * a detached/fire-and-forget caller must wrap the call in runWithTenant — see
 * its doc in lib/db/tenant.ts).
 *
 * Every listed message is fetched with BOUNDED concurrency (previously a
 * sequential `for` loop awaiting one Google round-trip at a time — an N+1
 * that could serialize ~15+ fetches on a single caller). Brand-new messages
 * get the full body (format=full) so they can be inserted; messages already
 * in the store only need their current labels, so they get the much lighter
 * format=minimal — used to reconcile the local `is_read` flag against
 * Gmail's UNREAD label on every sync (F6), so the app's unread count
 * converges to Gmail's truth in both directions instead of only ever drifting
 * stale after the initial insert. One message's fetch failing never aborts
 * the rest (best-effort, same as before).
 */
export async function syncGmailInbox(
  tenantId: number,
  opts?: { days?: number; max?: number },
): Promise<{ ok: true; synced: number } | { ok: false; error: string }> {
  const days = opts?.days ?? 30;
  const max = opts?.max ?? 40;
  try {
    const listRes = await gmailFetch(
      tenantId,
      `/messages?maxResults=${max}&q=${encodeURIComponent(`newer_than:${days}d -in:chats`)}`,
    );
    if (!listRes.ok) return { ok: false, error: `Gmail list failed: ${listRes.status}` };
    const list = (await listRes.json()) as { messages?: { id: string; threadId: string }[] };
    // Dedupe defensively: the existence check below now runs as ONE batched
    // query up front (see existingRows) rather than a fresh per-iteration
    // query, so a repeated id within a single list response could otherwise
    // be treated as "new" twice and violate the gmail_message_id UNIQUE
    // constraint on the second insert. Gmail's list API shouldn't repeat an
    // id within one response, but this is a one-line guard against it.
    const ids = Array.from(new Map((list.messages ?? []).map((m) => [m.id, m])).values());

    if (ids.length === 0) {
      authDb
        .update(gmailConnections)
        .set({ lastSyncAt: new Date() })
        .where(eq(gmailConnections.tenantId, tenantId))
        .run();
      return { ok: true, synced: 0 };
    }

    // Build a quick email→clientId map for linking.
    const clientRows = db
      .select({ id: clients.id, email: clients.email })
      .from(clients)
      .all();
    const clientByEmail = new Map<string, number>();
    for (const c of clientRows) if (c.email) clientByEmail.set(c.email.toLowerCase(), c.id);

    // One batched lookup (not N) for which listed ids are already synced, and
    // their current local read-state (needed by the F6 reconcile below).
    const existingRows = db
      .select({ gmailMessageId: emailMessages.gmailMessageId, isRead: emailMessages.isRead })
      .from(emailMessages)
      .where(inArray(emailMessages.gmailMessageId, ids.map((m) => m.id)))
      .all();
    const existingByGmailId = new Map(existingRows.map((r) => [r.gmailMessageId, r]));

    const fetched = await mapWithConcurrency<{ id: string; threadId: string }, SyncFetchResult>(
      ids,
      GMAIL_SYNC_CONCURRENCY,
      async ({ id }) => {
        const isExisting = existingByGmailId.has(id);
        const res = await gmailFetch(
          tenantId,
          `/messages/${id}?format=${isExisting ? "minimal" : "full"}`,
        );
        if (!res.ok) throw new Error(`Gmail message fetch failed: ${res.status}`);
        const msg = (await res.json()) as GmailMessage;
        return isExisting
          ? { kind: "existing", gmailMessageId: id, labelIds: msg.labelIds }
          : { kind: "new", msg };
      },
    );

    let synced = 0;
    const inboundHooks: Array<{
      messageKey: string;
      threadKey: string;
      fromEmail: string | null;
      fromName: string | null;
      subject: string | null;
      snippet: string | null;
      clientId: number | null;
      isRead: boolean;
      at: Date | null;
      autoReply: boolean;
    }> = [];

    db.transaction((tx) => {
      for (const result of fetched) {
        if (!result.ok) continue; // best-effort: one bad fetch doesn't break the sync
        const r = result.value;

        if (r.kind === "existing") {
          // F6: reconcile local read-state against Gmail's current labels —
          // both directions (read -> unread and unread -> read).
          const isRead = isMessageRead(r.labelIds);
          const prior = existingByGmailId.get(r.gmailMessageId);
          if (prior && prior.isRead !== isRead) {
            tx.update(emailMessages)
              .set({ isRead })
              .where(eq(emailMessages.gmailMessageId, r.gmailMessageId))
              .run();
          }
          continue;
        }

        const msg = r.msg;
        const headers = msg.payload?.headers;
        const from = parseAddress(headerVal(headers, "From"));
        const to = parseAddress(headerVal(headers, "To"));
        const direction: "in" | "out" = msg.labelIds?.includes("SENT") ? "out" : "in";
        const counterparty = direction === "out" ? to.email : from.email;
        const clientId = clientByEmail.get(counterparty) ?? null;
        const { html, text } = extractBody(msg.payload);
        const hasUnsub =
          (html ? html.toLowerCase().includes("unsubscribe") : false) ||
          (text ? text.toLowerCase().includes("unsubscribe") : false)
            ? 1
            : 0;
        const subject = headerVal(headers, "Subject") || null;
        const at = msg.internalDate ? new Date(Number(msg.internalDate)) : null;
        const isRead = isMessageRead(msg.labelIds);

        tx.insert(emailMessages)
          .values({
            gmailMessageId: msg.id,
            gmailThreadId: msg.threadId,
            direction,
            fromEmail: from.email || null,
            fromName: from.name || null,
            toEmail: to.email || null,
            subject,
            snippet: msg.snippet ?? null,
            bodyHtml: html || null,
            bodyText: text || null,
            clientId,
            internalDate: at,
            isRead,
            hasUnsubscribe: hasUnsub,
          })
          .run();
        synced++;
        if (direction === "in") {
          const autoReply = isAutoReply(
            Object.fromEntries((headers ?? []).map((h) => [h.name, h.value])),
            subject ?? undefined,
          );
          inboundHooks.push({
            messageKey: msg.id,
            threadKey: msg.threadId || msg.id,
            fromEmail: from.email || null,
            fromName: from.name || null,
            subject,
            snippet: msg.snippet ?? null,
            clientId,
            isRead,
            at,
            autoReply,
          });
        }
      }
    });

    for (const h of inboundHooks) {
      // New mail from a client or lead, unread and recent (never a first
      // sync of old mail): tell the team. Never throws.
      notifyInboundEmail(tenantId, {
        messageKey: h.messageKey,
        threadKey: h.threadKey,
        fromEmail: h.fromEmail,
        fromName: h.fromName,
        subject: h.subject,
        snippet: h.snippet,
        clientId: h.clientId,
        isRead: h.isRead,
        at: h.at,
      });
      // A reply from a lead stops their follow-ups (lib/pipeline/stage.ts).
      // An out-of-office or other auto-reply is not a person answering: skipped.
      if (!h.autoReply) {
        void import("@/lib/pipeline/stage")
          .then((m) => m.onLeadEmailReply(tenantId, h.fromEmail, h.at, h.snippet))
          .catch((err) => console.error("[gmail] lead reply hook failed:", err));
      }
    }

    authDb
      .update(gmailConnections)
      .set({ lastSyncAt: new Date() })
      .where(eq(gmailConnections.tenantId, tenantId))
      .run();
    return { ok: true, synced };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Gmail sync error" };
  }
}

// ─── Reads for the UI ─────────────────────────────────────────────────────────

export type EmailMessageRow = {
  id: number;
  gmailMessageId: string;
  gmailThreadId: string | null;
  direction: "in" | "out";
  fromEmail: string | null;
  fromName: string | null;
  toEmail: string | null;
  subject: string | null;
  snippet: string | null;
  bodyHtml: string | null;
  bodyText: string | null;
  clientId: number | null;
  internalDate: number | null;
  isRead: boolean;
  /** Files sent with an outbound email: raw JSON MessageMedia[] (parse with lib/inbox/mediaModel parseMedia), null when none. */
  media: string | null;
};

function mapRow(r: typeof emailMessages.$inferSelect): EmailMessageRow {
  return {
    id: r.id,
    gmailMessageId: r.gmailMessageId,
    gmailThreadId: r.gmailThreadId,
    direction: r.direction,
    fromEmail: r.fromEmail,
    fromName: r.fromName,
    toEmail: r.toEmail,
    subject: r.subject,
    snippet: r.snippet,
    bodyHtml: r.bodyHtml,
    bodyText: r.bodyText,
    clientId: r.clientId,
    internalDate: r.internalDate ? r.internalDate.getTime() : null,
    isRead: r.isRead,
    media: r.media ?? null,
  };
}

/** Latest message per thread, newest first — the inbox list. */
export function listEmailThreads(limit = 100): EmailMessageRow[] {
  const rows = db
    .select()
    .from(emailMessages)
    .orderBy(desc(emailMessages.internalDate))
    .limit(400)
    .all();
  const seen = new Set<string>();
  const out: EmailMessageRow[] = [];
  for (const r of rows) {
    const key = r.gmailThreadId ?? String(r.id);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(mapRow(r));
    if (out.length >= limit) break;
  }
  return out;
}

/** All messages in one thread, oldest first (for the thread view). */
export function listThreadMessages(threadId: string): EmailMessageRow[] {
  return db
    .select()
    .from(emailMessages)
    .where(eq(emailMessages.gmailThreadId, threadId))
    .orderBy(emailMessages.internalDate)
    .all()
    .map(mapRow);
}

/** Mark every inbound message in a thread as read (called when it's opened). */
export function markThreadRead(threadId: string): void {
  db.update(emailMessages)
    .set({ isRead: true })
    .where(and(eq(emailMessages.gmailThreadId, threadId), eq(emailMessages.direction, "in")))
    .run();
}

/** Messages exchanged with a specific client (their profile Email tab). */
export function listClientThreadMessages(clientId: number): EmailMessageRow[] {
  return db
    .select()
    .from(emailMessages)
    .where(eq(emailMessages.clientId, clientId))
    .orderBy(desc(emailMessages.internalDate))
    .all()
    .map(mapRow);
}

export function getEmailMessage(id: number): EmailMessageRow | null {
  const r = db.select().from(emailMessages).where(eq(emailMessages.id, id)).get();
  return r ? mapRow(r) : null;
}

// ─── Search + attachments (for the AI assistant / invoice bundling) ───────────

/** Raw Gmail search — returns matching message IDs for a Gmail query string. */
export async function gmailSearchMessageIds(
  tenantId: number,
  q: string,
  max = 50,
): Promise<{ id: string; threadId: string }[]> {
  const res = await gmailFetch(
    tenantId,
    `/messages?maxResults=${max}&q=${encodeURIComponent(q)}`,
  );
  if (!res.ok) return [];
  const data = (await res.json()) as { messages?: { id: string; threadId: string }[] };
  return data.messages ?? [];
}

export type GmailAttachmentMeta = {
  filename: string;
  mimeType: string;
  attachmentId: string;
  size: number;
};

function collectAttachments(part: GmailPart | undefined, out: GmailAttachmentMeta[]) {
  if (!part) return;
  if (part.filename && part.body?.attachmentId) {
    out.push({
      filename: part.filename,
      mimeType: part.mimeType ?? "application/octet-stream",
      attachmentId: part.body.attachmentId,
      size: part.body.size ?? 0,
    });
  }
  part.parts?.forEach((p) => collectAttachments(p, out));
}

export type GmailMessageDetail = {
  id: string;
  threadId: string;
  subject: string;
  from: string;
  date: number | null;
  snippet: string;
  attachments: GmailAttachmentMeta[];
};

/** Fetch a message's headers + attachment metadata (no attachment bytes). */
export async function gmailGetMessageDetail(
  tenantId: number,
  id: string,
): Promise<GmailMessageDetail | null> {
  const res = await gmailFetch(tenantId, `/messages/${id}?format=full`);
  if (!res.ok) return null;
  const msg = (await res.json()) as GmailMessage;
  const headers = msg.payload?.headers;
  const attachments: GmailAttachmentMeta[] = [];
  collectAttachments(msg.payload, attachments);
  return {
    id: msg.id,
    threadId: msg.threadId,
    subject: headerVal(headers, "Subject"),
    from: headerVal(headers, "From"),
    date: msg.internalDate ? Number(msg.internalDate) : null,
    snippet: msg.snippet ?? "",
    attachments,
  };
}

/** Download one attachment's bytes. */
export async function gmailDownloadAttachment(
  tenantId: number,
  messageId: string,
  attachmentId: string,
): Promise<Buffer | null> {
  const res = await gmailFetch(tenantId, `/messages/${messageId}/attachments/${attachmentId}`);
  if (!res.ok) return null;
  const data = (await res.json()) as { data?: string };
  if (!data.data) return null;
  return Buffer.from(data.data.replace(/-/g, "+").replace(/_/g, "/"), "base64");
}
