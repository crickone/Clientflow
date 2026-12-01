#!/usr/bin/env node
/**
 * One-off: give each linked lead's WhatsApp / Messenger / Instagram chat to
 * its client. Since the single-owner rule (src/lib/messaging/conversationOwner.ts)
 * a lead linked to a client (leads.client_id) has its chat on the client;
 * before it, the same chat could be stored on both records, so the inbox
 * showed two conversations for one person.
 *
 * For each lead with a client_id whose client exists:
 *   - each of the lead's chat messages (channel whatsapp, messenger or
 *     instagram) that the client does not have yet moves to client_messages;
 *   - each one the client already has is deleted from lead_messages. Two
 *     messages are the same when they carry the same provider message id;
 *     when either has none, when channel, direction, the second it was sent
 *     and the words all match (src/lib/messaging/conversationOwnerModel.ts
 *     fallbackKey, the same rule the inbox reads with);
 *   - unsent drafts and the lead's email, notes and other channels stay on
 *     the lead;
 *   - the lead's Messenger / Instagram contacts (social_contacts), read
 *     markers (conversation_reads, latest wins) and conversation tags
 *     (conversation_tags, one per tag) move to the client.
 *
 * Prints counts only (no names, numbers or message text). Dry run by default.
 * With APPLY=1 (or --apply) it first writes a JSON backup of every row it
 * changes or deletes to data/backups/, then applies everything in one
 * transaction: if anything fails, nothing is written.
 *
 *   node scripts/merge-duplicate-chats.cjs <tenant-slug> [--apply]
 *   TENANT_SLUG=<slug> APPLY=1 node scripts/merge-duplicate-chats.cjs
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

// ── the same-message rule (src/lib/messaging/conversationOwnerModel.ts) ──
function fallbackKey(m) {
  const at = Math.floor(Number(m.sent_at ?? m.created_at ?? 0) / 1000);
  return `${m.channel ?? ""}|${m.direction}|${at}|${String(m.content ?? "").trim()}`;
}
function messageSet() {
  const ids = new Set();
  const keysWithoutId = new Set();
  const allKeys = new Set();
  return {
    has(m) {
      const key = fallbackKey(m);
      if (m.provider_message_id) return ids.has(m.provider_message_id) || keysWithoutId.has(key);
      return allKeys.has(key);
    },
    add(m) {
      const key = fallbackKey(m);
      if (m.provider_message_id) ids.add(m.provider_message_id);
      else keysWithoutId.add(key);
      allKeys.add(key);
    },
  };
}

// ── the plan ──
const cols = (table) => db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
const leadCols = cols("lead_messages");
const clientCols = new Set(cols("client_messages"));
/** Columns copied when a row moves: every column both tables have, except the row id and the owner. */
const copyCols = leadCols.filter((c) => clientCols.has(c) && c !== "id" && c !== "lead_id" && c !== "client_id");

function plan() {
  const links = db
    .prepare("SELECT l.id AS leadId, c.id AS clientId FROM leads l JOIN clients c ON c.id = l.client_id ORDER BY l.id")
    .all();
  const seenByClient = new Map();
  const seenFor = (clientId) => {
    let set = seenByClient.get(clientId);
    if (!set) {
      set = messageSet();
      for (const m of db.prepare("SELECT * FROM client_messages WHERE client_id = ? ORDER BY created_at, id").all(clientId)) set.add(m);
      seenByClient.set(clientId, set);
    }
    return set;
  };
  const placeholders = CHAT_CHANNELS.map(() => "?").join(",");
  const out = [];
  for (const { leadId, clientId } of links) {
    const seen = seenFor(clientId);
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
      if (seen.has(m)) drop.push(m);
      else {
        seen.add(m);
        move.push(m);
      }
    }
    const contacts = db.prepare("SELECT * FROM social_contacts WHERE owner_type = 'lead' AND owner_id = ?").all(leadId);
    const reads = db.prepare("SELECT * FROM conversation_reads WHERE owner_type = 'lead' AND owner_id = ?").all(leadId);
    const tags = db.prepare("SELECT * FROM conversation_tags WHERE owner_type = 'lead' AND owner_id = ?").all(leadId);
    if (move.length || drop.length || contacts.length || reads.length || tags.length) out.push({ leadId, clientId, move, drop, contacts, reads, tags });
  }
  return out;
}

const planned = plan();
const total = (k) => planned.reduce((n, p) => n + p[k].length, 0);
const counts = {
  linkedLeads: planned.length,
  messagesMoved: total("move"),
  duplicatesDeleted: total("drop"),
  socialContacts: total("contacts"),
  readMarkers: total("reads"),
  tags: total("tags"),
};
console.log(`tenant: ${slug}`);
console.log(`linked leads with something to move: ${counts.linkedLeads}`);
console.log(`chat messages to move to the client: ${counts.messagesMoved}`);
console.log(`duplicate chat messages to delete from the lead: ${counts.duplicatesDeleted}`);
console.log(`Messenger / Instagram contacts to re-point: ${counts.socialContacts}`);
console.log(`read markers to re-point: ${counts.readMarkers}`);
console.log(`conversation tags to re-point: ${counts.tags}`);
for (const p of planned) {
  console.log(`  lead ${p.leadId} -> client ${p.clientId}: move ${p.move.length}, delete ${p.drop.length}, contacts ${p.contacts.length}, reads ${p.reads.length}, tags ${p.tags.length}`);
}

if (!apply) {
  console.log("dry run: nothing written. Run again with APPLY=1 to apply.");
  db.close();
  process.exit(0);
}
if (planned.length === 0) {
  console.log("nothing to do.");
  db.close();
  process.exit(0);
}

// ── backup, then apply in one transaction ──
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
      leads: planned.map((p) => ({
        leadId: p.leadId,
        clientId: p.clientId,
        movedLeadMessages: p.move,
        deletedLeadMessages: p.drop,
        socialContacts: p.contacts,
        conversationReads: p.reads,
        conversationTags: p.tags,
      })),
    },
    null,
    2,
  ),
);
console.log(`backup written: ${backupPath}`);

const insertClientMessage = db.prepare(
  `INSERT INTO client_messages (client_id, ${copyCols.join(", ")}) VALUES (?, ${copyCols.map(() => "?").join(", ")})`,
);
const deleteLeadMessage = db.prepare("DELETE FROM lead_messages WHERE id = ? AND lead_id = ?");

const run = db.transaction(() => {
  // Nothing may have changed since the plan was made.
  const again = plan();
  if (JSON.stringify(again) !== JSON.stringify(planned)) throw new Error("rows changed since the plan was made; run again");
  for (const p of planned) {
    for (const m of p.move) {
      insertClientMessage.run(p.clientId, ...copyCols.map((c) => m[c]));
      if (deleteLeadMessage.run(m.id, p.leadId).changes !== 1) throw new Error(`lead message ${m.id} is gone`);
    }
    for (const m of p.drop) {
      if (deleteLeadMessage.run(m.id, p.leadId).changes !== 1) throw new Error(`lead message ${m.id} is gone`);
    }
    db.prepare("UPDATE social_contacts SET owner_type = 'client', owner_id = ? WHERE owner_type = 'lead' AND owner_id = ?").run(p.clientId, p.leadId);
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
  run();
} catch (err) {
  console.error(`failed, nothing written: ${err instanceof Error ? err.message : String(err)}`);
  db.close();
  process.exit(1);
}
console.log("applied.");
db.close();
