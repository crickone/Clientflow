#!/usr/bin/env node
/**
 * One-off: give each linked lead's WhatsApp / Messenger / Instagram chat to
 * its client. Since the single-owner rule (src/lib/messaging/conversationOwner.ts)
 * a lead linked to a client (leads.client_id) has its chat on the client;
 * before it, the same chat could be stored on both records, so the inbox
 * showed two conversations for one person.
 *
 * For each lead with a client_id whose client owns its chat (same phone
 * number, or the client has none: conversationOwnerModel.clientOwnsLeadChat;
 * a lead with a different number keeps its own chat and is left alone):
 *   - each of the lead's chat messages (channel whatsapp, messenger or
 *     instagram) that the client does not have yet moves to client_messages;
 *   - each one the client already has is deleted from lead_messages, after
 *     the client's copy takes what only the lead's copy had (files, AI
 *     triage, auto-reply status; the client copy's own values win). Two
 *     messages are the same when they carry the same provider message id;
 *     when either has none, when channel, direction, the second it was sent
 *     and the words all match a CLIENT row (src/lib/messaging/
 *     conversationOwnerModel.ts fallbackKey, the same rule the inbox reads
 *     with; never between two rows of the lead);
 *     A client copy absorbs one lead copy: two alike id-less lead rows
 *     against one client row leave one to move;
 *   - a moved row records the lead that wrote it (client_messages.via_lead_id),
 *     and so does the kept client copy of an inbound message when the client
 *     has no number, so a reply goes to that lead's number;
 *   - unsent drafts and the lead's email, notes and other channels stay on
 *     the lead;
 *   - the lead's read markers (conversation_reads, latest wins) and
 *     conversation tags (conversation_tags, one per tag) move to the client,
 *     and a waiting Thinking about it reply check follows its message;
 *   - the lead's Messenger / Instagram contacts (social_contacts) STAY on the
 *     lead: a DM then still reaches the client via that lead (its card moves,
 *     lib/social/dm.ts), and a reply finds the contact through the client's
 *     records (getDmTarget).
 *
 * Prints counts only (no names, numbers or message text). Dry run by default.
 * With APPLY=1 (or --apply) it first writes a JSON backup of every row it
 * changes or deletes to data/backups/, then applies everything in one
 * immediate transaction (it takes the write lock first): if anything fails,
 * nothing is written. Apply off-hours: webhooks wait while it runs.
 *
 *   node scripts/merge-duplicate-chats.cjs <tenant-slug> [--apply]
 *   TENANT_SLUG=<slug> APPLY=1 node scripts/merge-duplicate-chats.cjs   (off-hours)
 *
 * Run from app/ (it reads data/control.db and the tenant's database file).
 * Against production that means inside the container
 * (scripts/railway-run-node.sh, whose PASS list forwards TENANT_SLUG and APPLY).
 *
 * DB_PATH=<file> (local testing only, never in PASS): use that database file
 * instead of looking the tenant up in data/control.db; backups then go to a
 * backups/ folder next to it.
 */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const Database = require("better-sqlite3");

const DATA_DIR = path.join(process.cwd(), "data");
const CHAT_CHANNELS = ["whatsapp", "messenger", "instagram"];

function fail(msg) {
  console.error(`refused: ${msg}`);
  process.exit(1);
}

// ── arguments ──
const argv = process.argv.slice(2);
const apply = argv.includes("--apply") || process.env.APPLY === "1";
const positional = argv.filter((a) => !a.startsWith("--"));
const slug = positional[0] || process.env.TENANT_SLUG || "";
if (!slug) fail("no tenant slug (first argument or TENANT_SLUG)");

// ── the tenant's database ──
let dbPath;
if (process.env.DB_PATH) {
  dbPath = path.resolve(process.env.DB_PATH);
  if (!fs.existsSync(dbPath)) fail("no database file at DB_PATH");
} else {
  const controlPath = path.join(DATA_DIR, "control.db");
  if (!fs.existsSync(controlPath)) fail(`no ${controlPath}; run from app/`);
  const control = new Database(controlPath, { readonly: true });
  const tenant = control.prepare("SELECT id, slug, db_file FROM tenants WHERE slug = ?").get(slug);
  control.close();
  if (!tenant) fail(`no tenant "${slug}"`);
  dbPath = path.isAbsolute(tenant.db_file) ? tenant.db_file : path.join(DATA_DIR, tenant.db_file);
  if (!fs.existsSync(dbPath)) fail(`no database file for "${slug}"`);
}
const BACKUP_DIR = process.env.DB_PATH ? path.join(path.dirname(dbPath), "backups") : path.join(DATA_DIR, "backups");
const db = new Database(dbPath);
db.pragma("foreign_keys = ON");
db.pragma("busy_timeout = 5000");

// ── the phone rule (src/lib/whatsapp/phone.ts normalizePhone, Irish default) ──
function normalizePhone(raw) {
  if (!raw) return "";
  let s = String(raw).replace(/[^\d+]/g, "");
  if (s.startsWith("+")) s = s.slice(1);
  else if (s.startsWith("00")) s = s.slice(2);
  else if (s.startsWith("0")) s = "353" + s.slice(1);
  return s.replace(/\D/g, "");
}
/** conversationOwnerModel.clientOwnsLeadChat: the same number, or the client has none. */
function clientOwnsLeadChat(leadPhone, clientPhone) {
  const c = normalizePhone(clientPhone);
  return !c || normalizePhone(leadPhone) === c;
}

// ── the same-message rule (src/lib/messaging/conversationOwnerModel.ts) ──
function fallbackKey(m) {
  const at = Math.floor(Number(m.sent_at ?? m.created_at ?? 0) / 1000);
  return `${m.channel ?? ""}|${m.direction}|${at}|${String(m.content ?? "").trim()}`;
}
/** conversationOwnerModel.MERGED_FIELDS, as columns. */
const MERGED_COLS = ["media", "ai_category", "ai_priority", "ai_summary", "ai_confidence", "ai_sensitive", "ai_triaged_at", "ai_suggested_reply"];
const blank = (v) => v === null || v === undefined || v === "";
/** What the kept copy lacks and the duplicate has (conversationOwnerModel.mergeCopies). Empty when nothing. */
function fillFrom(kept, dup) {
  const set = {};
  for (const c of MERGED_COLS) if (c in dup && blank(kept[c]) && !blank(dup[c])) set[c] = dup[c];
  if ((blank(kept.auto_reply_status) || kept.auto_reply_status === "none") && !blank(dup.auto_reply_status) && dup.auto_reply_status !== "none") set.auto_reply_status = dup.auto_reply_status;
  return set;
}

// ── the plan ──
const cols = (table) => db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
const leadCols = cols("lead_messages");
const clientCols = new Set(cols("client_messages"));
/** Columns copied when a row moves: every column both tables have, except the row id and the owner. */
const copyCols = leadCols.filter((c) => clientCols.has(c) && c !== "id" && c !== "lead_id" && c !== "client_id");

function plan() {
  const links = db
    .prepare("SELECT l.id AS leadId, l.phone AS leadPhone, c.id AS clientId, c.phone AS clientPhone FROM leads l JOIN clients c ON c.id = l.client_id ORDER BY l.id")
    .all()
    .filter((r) => clientOwnsLeadChat(r.leadPhone, r.clientPhone))
    .map((r) => ({ leadId: r.leadId, clientId: r.clientId, clientHasNumber: !!normalizePhone(r.clientPhone) }));
  // Per client: its rows by provider id, and by fallback key (id-less rows, and all
  // rows). A fallback match takes the client row, so one client copy absorbs one
  // lead copy: two alike lead rows against one client row leave one to move. The
  // fallback key only matches a client row, never another lead row.
  const indexByClient = new Map();
  const indexFor = (clientId) => {
    let ix = indexByClient.get(clientId);
    if (!ix) {
      ix = { byId: new Map(), byKeyNoId: new Map(), byKey: new Map(), fills: new Map() };
      const push = (map, key, entry) => map.set(key, [...(map.get(key) || []), entry]);
      for (const m of db.prepare("SELECT * FROM client_messages WHERE client_id = ? ORDER BY created_at, id").all(clientId)) {
        const entry = { table: "client", id: m.id, row: { ...m }, taken: false };
        if (m.provider_message_id && !ix.byId.has(m.provider_message_id)) ix.byId.set(m.provider_message_id, entry);
        const key = fallbackKey(m);
        if (!m.provider_message_id) push(ix.byKeyNoId, key, entry);
        push(ix.byKey, key, entry);
      }
      indexByClient.set(clientId, ix);
    }
    return ix;
  };
  const untaken = (list) => (list || []).find((e) => !e.taken);
  const placeholders = CHAT_CHANNELS.map(() => "?").join(",");
  const out = [];
  for (const { leadId, clientId, clientHasNumber } of links) {
    const ix = indexFor(clientId);
    const rows = db
      .prepare(
        `SELECT * FROM lead_messages WHERE lead_id = ? AND channel IN (${placeholders})
           AND NOT (direction = 'outbound' AND ai_generated = 1 AND sent_at IS NULL)
         ORDER BY created_at, id`,
      )
      .all(leadId, ...CHAT_CHANNELS);
    const move = [];
    const drop = [];
    for (const m of rows) {
      const key = fallbackKey(m);
      const hit = m.provider_message_id ? ix.byId.get(m.provider_message_id) || untaken(ix.byKeyNoId.get(key)) : untaken(ix.byKey.get(key));
      if (hit) {
        hit.taken = true;
        // The kept copy takes what only this copy has (and which lead wrote it).
        const fill = fillFrom(hit.row, m);
        // A client with no number of its own: its copy of their message records the lead whose number wrote it.
        if (hasViaColumn && !clientHasNumber && hit.table === "client" && m.direction === "inbound" && hit.row.via_lead_id == null) fill.via_lead_id = leadId;
        Object.assign(hit.row, fill);
        if (hit.table === "client" && Object.keys(fill).length) {
          const f = ix.fills.get(hit.id) || { clientMessageId: hit.id, set: {} };
          Object.assign(f.set, fill);
          ix.fills.set(hit.id, f);
        }
        drop.push({ id: m.id, kept: hit.table === "client" ? { client: hit.id } : { moved: hit.id } });
      } else {
        const entry = { table: "moved", id: m.id, row: { ...m, ...(hasViaColumn ? { via_lead_id: leadId } : {}) }, taken: true };
        move.push(entry);
        if (m.provider_message_id && !ix.byId.has(m.provider_message_id)) ix.byId.set(m.provider_message_id, entry);
      }
    }
    const reads = db.prepare("SELECT * FROM conversation_reads WHERE owner_type = 'lead' AND owner_id = ?").all(leadId);
    const tags = db.prepare("SELECT * FROM conversation_tags WHERE owner_type = 'lead' AND owner_id = ?").all(leadId);
    // Thinking about it reply checks still waiting on one of these messages: they follow the message.
    const affected = new Set([...move.map((e) => e.id), ...drop.map((d) => d.id)]);
    const checks = db
      .prepare("SELECT * FROM automation_queue WHERE lead_id = ? AND kind = 'reply_check' AND status = 'queued'")
      .all(leadId)
      .filter((q) => {
        let p = {};
        try {
          p = JSON.parse(q.payload || "{}") || {};
        } catch {}
        return affected.has(p.messageId) && (p.messageOwner || "lead") === "lead";
      });
    if (move.length || drop.length || reads.length || tags.length) out.push({ leadId, clientId, move, drop, reads, tags, checks });
  }
  const fills = [...indexByClient.values()].flatMap((ix) => [...ix.fills.values()]);
  return { leads: out, fills };
}

const hasViaColumn = clientCols.has("via_lead_id");
if (!hasViaColumn) {
  console.error("client_messages.via_lead_id is missing: start the new build once so the boot migration adds it, then run this again.");
  process.exit(1);
}
const planned = plan();
const total = (k) => planned.leads.reduce((n, p) => n + p[k].length, 0);
const counts = {
  linkedLeads: planned.leads.length,
  messagesMoved: total("move"),
  duplicatesDeleted: total("drop"),
  clientCopiesFilledIn: planned.fills.length,
  readMarkers: total("reads"),
  tags: total("tags"),
  replyChecks: total("checks"),
};
console.log(`tenant: ${slug}`);
console.log(`linked leads with something to move: ${counts.linkedLeads}`);
console.log(`chat messages to move to the client: ${counts.messagesMoved}`);
console.log(`duplicate chat messages to delete from the lead: ${counts.duplicatesDeleted}`);
console.log(`client copies to fill in from the lead's copy (files, AI triage, writer): ${counts.clientCopiesFilledIn}`);
console.log(`read markers to re-point: ${counts.readMarkers}`);
console.log(`conversation tags to re-point: ${counts.tags}`);
console.log(`waiting reply checks to re-point: ${counts.replyChecks}`);
console.log("Messenger / Instagram contacts stay on the lead (replies find them there).");
for (const p of planned.leads) {
  console.log(`  lead ${p.leadId} -> client ${p.clientId}: move ${p.move.length}, delete ${p.drop.length}, reads ${p.reads.length}, tags ${p.tags.length}, reply checks ${p.checks.length}`);
}

if (!apply) {
  console.log("dry run: nothing written. Run again with APPLY=1 to apply.");
  db.close();
  process.exit(0);
}
if (planned.leads.length === 0) {
  console.log("nothing to do.");
  db.close();
  process.exit(0);
}

// ── backup, then apply in one transaction ──
// The backup holds every row as it is now, read fresh (the plan's copies carry fills).
const leadRow = db.prepare("SELECT * FROM lead_messages WHERE id = ?");
const clientRow = db.prepare("SELECT * FROM client_messages WHERE id = ?");
fs.mkdirSync(BACKUP_DIR, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const backupPath = path.join(BACKUP_DIR, `merge-duplicate-chats-${slug}-${stamp}.json`);
fs.writeFileSync(
  backupPath,
  JSON.stringify(
    {
      script: "merge-duplicate-chats",
      tenant: slug,
      at: new Date().toISOString(),
      counts,
      // The client rows as they were before taking the lead copies' files / AI triage / writer.
      filledClientMessages: planned.fills.map((f) => ({ before: clientRow.get(f.clientMessageId), set: f.set })),
      leads: planned.leads.map((p) => ({
        leadId: p.leadId,
        clientId: p.clientId,
        movedLeadMessages: p.move.map((e) => leadRow.get(e.id)),
        deletedLeadMessages: p.drop.map((d) => leadRow.get(d.id)),
        conversationReads: p.reads,
        conversationTags: p.tags,
        replyChecks: p.checks,
      })),
    },
    null,
    2,
  ),
);
console.log(`backup written: ${backupPath}`);

const insertCols = [...copyCols, ...(hasViaColumn ? ["via_lead_id"] : [])];
const insertClientMessage = db.prepare(
  `INSERT INTO client_messages (client_id, ${insertCols.join(", ")}) VALUES (?, ${insertCols.map(() => "?").join(", ")})`,
);
const deleteLeadMessage = db.prepare("DELETE FROM lead_messages WHERE id = ? AND lead_id = ?");

const run = db.transaction(() => {
  // Nothing may have changed since the plan was made.
  const again = plan();
  if (JSON.stringify(again) !== JSON.stringify(planned)) throw new Error("rows changed since the plan was made; run again");
  for (const f of planned.fills) {
    const set = Object.entries(f.set);
    const res = db.prepare(`UPDATE client_messages SET ${set.map(([c]) => `${c} = ?`).join(", ")} WHERE id = ?`).run(...set.map(([, v]) => v), f.clientMessageId);
    if (res.changes !== 1) throw new Error(`client message ${f.clientMessageId} is gone`);
  }
  for (const p of planned.leads) {
    /** Lead message id -> the client message that now holds it. */
    const target = new Map();
    for (const e of p.move) {
      const res = insertClientMessage.run(p.clientId, ...insertCols.map((c) => e.row[c] ?? null));
      target.set(e.id, Number(res.lastInsertRowid));
      if (deleteLeadMessage.run(e.id, p.leadId).changes !== 1) throw new Error(`lead message ${e.id} is gone`);
    }
    for (const d of p.drop) {
      target.set(d.id, d.kept.client != null ? d.kept.client : target.get(d.kept.moved));
      if (deleteLeadMessage.run(d.id, p.leadId).changes !== 1) throw new Error(`lead message ${d.id} is gone`);
    }
    for (const q of p.checks) {
      const payload = JSON.parse(q.payload || "{}");
      const to = target.get(payload.messageId);
      if (to == null) throw new Error(`reply check ${q.id} has no message to follow`);
      db.prepare("UPDATE automation_queue SET payload = ? WHERE id = ?").run(JSON.stringify({ ...payload, messageId: to, messageOwner: "client" }), q.id);
    }
    db.prepare(
      `INSERT INTO conversation_reads (owner_type, owner_id, channel, read_at)
       SELECT 'client', ?, channel, read_at FROM conversation_reads WHERE owner_type = 'lead' AND owner_id = ?
       ON CONFLICT(owner_type, owner_id, channel) DO UPDATE SET read_at = MAX(read_at, excluded.read_at)`,
    ).run(p.clientId, p.leadId);
    db.prepare("DELETE FROM conversation_reads WHERE owner_type = 'lead' AND owner_id = ?").run(p.leadId);
    db.prepare(
      "DELETE FROM conversation_tags WHERE owner_type = 'lead' AND owner_id = ? AND tag_id IN (SELECT tag_id FROM conversation_tags WHERE owner_type = 'client' AND owner_id = ?)",
    ).run(p.leadId, p.clientId);
    db.prepare("UPDATE conversation_tags SET owner_type = 'client', owner_id = ? WHERE owner_type = 'lead' AND owner_id = ?").run(p.clientId, p.leadId);
  }
});

try {
  // Immediate: the write lock is taken before the re-check, so nothing lands in between.
  run.immediate();
} catch (err) {
  console.error(`failed, nothing written: ${err instanceof Error ? err.message : String(err)}`);
  db.close();
  process.exit(1);
}
console.log("applied.");
db.close();
