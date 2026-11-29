#!/usr/bin/env node
/**
 * One-off: join duplicate Facebook lead-ad leads that came in twice, once as
 * the lead ad (source "facebook") and once as Meta's Messenger / Instagram
 * copy of the form (source "messenger" / "instagram"). The live code does
 * this itself from now on (src/lib/leads/mergeDmLead.ts); this script fixes
 * the pairs that came in before.
 *
 * For each pair "keepId:dropId" it moves the DM lead's conversation onto the
 * form lead (social contacts, messages, conversation tags and read markers,
 * notification links), fills empty name/email/phone on the form lead from the
 * DM lead, and deletes the DM lead with its automatic history (stage events,
 * unsent follow-ups, flow runs, queued AI calls). All pairs in one
 * transaction: if one is refused, nothing is written.
 *
 * Refuses a pair unless: both leads exist; keep is a lead-ad lead (source
 * starting "facebook"); drop is a Messenger / Instagram lead; they share an
 * email (any case) or a phone (normalised, Irish default); and nothing a
 * person did hangs off the drop lead (linked client, a stage move by a
 * person or Adonis, a logged or AI call, a client-link decision, a
 * GoHighLevel import row, a follow-up already sent).
 *
 * Dry run by default: prints what it would do and writes nothing. With
 * --apply it first writes a JSON backup of every row it changes or deletes to
 * data/backups/, then applies.
 *
 *   node scripts/merge-duplicate-dm-leads.cjs <tenant-slug> <keepId:dropId> [...] [--apply]
 *   TENANT_SLUG=<slug> PAIRS="12:34,56:78" APPLY=1 node scripts/merge-duplicate-dm-leads.cjs
 *
 * Run from app/ (it reads data/control.db and the tenant's database file).
 * Against production that means inside the container (scripts/railway-run-node.sh,
 * whose PASS list forwards env vars: add TENANT_SLUG, PAIRS and APPLY there).
 */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const Database = require("better-sqlite3");

const DATA_DIR = path.join(process.cwd(), "data");
const DM_SOURCES = ["messenger", "instagram"];
const AUTOMATIC_ACTORS = ["system", "automation"];

function fail(msg) {
  console.error(`refused: ${msg}`);
  process.exit(1);
}

// ── arguments ──
const argv = process.argv.slice(2);
const apply = argv.includes("--apply") || process.env.APPLY === "1";
const positional = argv.filter((a) => !a.startsWith("--"));
const slug = positional[0] || process.env.TENANT_SLUG || "";
const pairArgs = positional.length > 1 ? positional.slice(1) : String(process.env.PAIRS || "").split(",");
const pairs = pairArgs
  .map((p) => p.trim())
  .filter(Boolean)
  .map((p) => {
    const m = /^(\d+):(\d+)$/.exec(p);
    if (!m) fail(`"${p}" is not keepId:dropId`);
    return { keepId: Number(m[1]), dropId: Number(m[2]) };
  });
if (!slug) fail("no tenant slug (first argument or TENANT_SLUG)");
if (pairs.length === 0) fail("no pairs (keepId:dropId arguments or PAIRS)");
const ids = pairs.flatMap((p) => [p.keepId, p.dropId]);
if (new Set(ids).size !== ids.length) fail("each lead may appear in one pair only, once");

// ── the tenant's database ──
const controlPath = path.join(DATA_DIR, "control.db");
if (!fs.existsSync(controlPath)) fail(`no ${controlPath}; run from app/`);
const control = new Database(controlPath, { readonly: true });
const tenant = control.prepare("SELECT id, slug, db_file FROM tenants WHERE slug = ?").get(slug);
control.close();
if (!tenant) fail(`no tenant "${slug}"`);
const dbPath = path.isAbsolute(tenant.db_file) ? tenant.db_file : path.join(DATA_DIR, tenant.db_file);
if (!fs.existsSync(dbPath)) fail(`no database file for "${slug}"`);
const db = new Database(dbPath);
db.pragma("foreign_keys = ON");
db.pragma("busy_timeout = 5000");

// ── the same-enquiry match (src/lib/leads/sameEnquiryModel.ts) ──
function emailKey(raw) {
  const s = String(raw || "").trim().toLowerCase();
  return s.includes("@") ? s : "";
}
function normalizePhone(raw) {
  if (!raw) return "";
  let s = String(raw).replace(/[^\d+]/g, "");
  if (s.startsWith("+")) s = s.slice(1);
  else if (s.startsWith("00")) s = s.slice(2);
  else if (s.startsWith("0")) s = "353" + s.slice(1);
  return s.replace(/\D/g, "");
}
function phoneKey(raw) {
  const d = normalizePhone(raw);
  return d.length >= 7 ? d : "";
}

const tableExists = (name) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name);
const countWhere = (sql, ...args) => Number(db.prepare(sql).get(...args).n || 0);
const rowsWhere = (table, where, ...args) => (tableExists(table) ? db.prepare(`SELECT * FROM ${table} WHERE ${where}`).all(...args) : []);

/** What stops the drop lead from being deleted (src/lib/leads/mergeDmLead.ts dmLeadKeepReasons). */
function keepReasons(lead) {
  const out = [];
  if (lead.client_id != null) out.push("it is linked to a client");
  if (countWhere(`SELECT count(*) AS n FROM lead_stage_events WHERE lead_id = ? AND actor NOT IN (${AUTOMATIC_ACTORS.map(() => "?").join(",")})`, lead.id, ...AUTOMATIC_ACTORS))
    out.push("it was moved on the board by a person");
  if (tableExists("lead_calls") && countWhere("SELECT count(*) AS n FROM lead_calls WHERE lead_id = ?", lead.id)) out.push("a call is logged on it");
  if (tableExists("voice_calls") && countWhere("SELECT count(*) AS n FROM voice_calls WHERE lead_id = ?", lead.id)) out.push("an AI call was made to it");
  if (tableExists("person_link_decisions") && countWhere("SELECT count(*) AS n FROM person_link_decisions WHERE lead_id = ?", lead.id)) out.push("staff linked it to a client");
  if (tableExists("ghl_import_people") && countWhere("SELECT count(*) AS n FROM ghl_import_people WHERE lead_id = ?", lead.id)) out.push("it came from the GoHighLevel import");
  if (countWhere("SELECT count(*) AS n FROM automation_queue WHERE lead_id = ? AND status = 'sent'", lead.id)) out.push("a follow-up was already sent from it");
  return out;
}

/** Why a pair may not be merged (empty when it may). Run before the plan and again inside the apply transaction. */
function checkPair(keep, drop) {
  const why = [];
  if (!String(keep.source || "").startsWith("facebook")) why.push(`keep #${keep.id} is source "${keep.source}", not a lead-ad lead`);
  if (!DM_SOURCES.includes(drop.source)) why.push(`drop #${drop.id} is source "${drop.source}", not a Messenger / Instagram lead`);
  const sameEmail = emailKey(keep.email) !== "" && emailKey(keep.email) === emailKey(drop.email);
  const samePhone = phoneKey(keep.phone) !== "" && phoneKey(keep.phone) === phoneKey(drop.phone);
  if (!sameEmail && !samePhone) why.push("they share no email or phone");
  why.push(...keepReasons(drop).map((r) => `drop #${drop.id}: ${r}`));
  return { why, sameEmail, samePhone };
}

const stageName = (id) => (id == null ? "(none, Inbox only)" : (db.prepare("SELECT name FROM pipeline_stages WHERE id = ?").get(id) || {}).name || `#${id}`);
const when = (ms) => (ms ? new Date(Number(ms)).toISOString() : "?");

// ── check every pair before anything is written ──
const plan = [];
const refusals = [];
for (const { keepId, dropId } of pairs) {
  const keep = db.prepare("SELECT * FROM leads WHERE id = ?").get(keepId);
  const drop = db.prepare("SELECT * FROM leads WHERE id = ?").get(dropId);
  const label = `${keepId}:${dropId}`;
  if (!keep || !drop) {
    refusals.push(`${label}: lead #${keep ? dropId : keepId} not found`);
    continue;
  }
  const { why, sameEmail, samePhone } = checkPair(keep, drop);
  if (why.length) {
    refusals.push(`${label}: ${why.join("; ")}`);
    continue;
  }
  const gapH = Math.abs(Number(keep.created_at) - Number(drop.created_at)) / 3600000;
  plan.push({
    keep,
    drop,
    matchedOn: [sameEmail && "email", samePhone && "phone"].filter(Boolean).join(" + "),
    gapH,
    messages: countWhere("SELECT count(*) AS n FROM lead_messages WHERE lead_id = ?", dropId),
    contacts: countWhere("SELECT count(*) AS n FROM social_contacts WHERE owner_type = 'lead' AND owner_id = ?", dropId),
    stageEvents: countWhere("SELECT count(*) AS n FROM lead_stage_events WHERE lead_id = ?", dropId),
    queued: countWhere("SELECT count(*) AS n FROM automation_queue WHERE lead_id = ?", dropId),
  });
}

console.log(`tenant ${slug} (#${tenant.id}), ${pairs.length} pair(s), ${apply ? "APPLY" : "dry run"}`);
for (const p of plan) {
  console.log(
    `  keep #${p.keep.id} (${p.keep.source}, ${stageName(p.keep.stage_id)}, created ${when(p.keep.created_at)})` +
      ` <- drop #${p.drop.id} (${p.drop.source}, ${stageName(p.drop.stage_id)}${p.drop.inbox_only ? ", Inbox only" : ""}, created ${when(p.drop.created_at)})`,
  );
  console.log(
    `    same ${p.matchedOn}; moves ${p.messages} message(s), ${p.contacts} social contact(s); deletes ${p.stageEvents} stage event(s), ${p.queued} unsent follow-up row(s)` +
      (p.gapH > 24 ? `; NOTE created ${p.gapH.toFixed(1)} hours apart` : ""),
  );
}
if (refusals.length) {
  for (const r of refusals) console.error(`  refused ${r}`);
  db.close();
  fail(`${refusals.length} pair(s) refused; nothing written`);
}
if (!apply) {
  console.log("dry run: nothing written. Add --apply (or APPLY=1) to merge.");
  db.close();
  process.exit(0);
}

// ── backup first ──
const backup = {
  script: "merge-duplicate-dm-leads",
  tenant: slug,
  at: new Date().toISOString(),
  pairs: plan.map(({ keep, drop }) => ({
    keepLeadBefore: keep,
    dropLead: drop,
    leadMessages: rowsWhere("lead_messages", "lead_id = ?", drop.id),
    socialContacts: rowsWhere("social_contacts", "owner_type = 'lead' AND owner_id = ?", drop.id),
    conversationTags: rowsWhere("conversation_tags", "owner_type = 'lead' AND owner_id = ?", drop.id),
    conversationReads: rowsWhere("conversation_reads", "owner_type = 'lead' AND owner_id = ?", drop.id),
    keepConversationReads: rowsWhere("conversation_reads", "owner_type = 'lead' AND owner_id = ?", keep.id),
    leadStageEvents: rowsWhere("lead_stage_events", "lead_id = ?", drop.id),
    automationQueue: rowsWhere("automation_queue", "lead_id = ?", drop.id),
    leadFlowRuns: rowsWhere("lead_flow_runs", "lead_id = ?", drop.id),
    voiceCallQueue: rowsWhere("voice_call_queue", "lead_id = ?", drop.id),
    notifications: rowsWhere("notifications", "href IN (?, ?)", `/leads/${drop.id}`, convHref(drop.id)),
  })),
};
function convHref(id) {
  return `/communication?open=${encodeURIComponent(`conv:lead-${id}`)}`;
}
const backupDir = path.join(DATA_DIR, "backups");
fs.mkdirSync(backupDir, { recursive: true });
const backupFile = path.join(backupDir, `merge-duplicate-dm-leads-${slug}-${backup.at.replace(/[:.]/g, "-")}.json`);
fs.writeFileSync(backupFile, JSON.stringify(backup, null, 2));
console.log(`backup written: ${backupFile}`);

// ── apply, all pairs in one transaction ──
const empty = (v) => v == null || String(v).trim() === "";
const run = db.transaction(() => {
  for (const { keep: plannedKeep, drop: plannedDrop } of plan) {
    // Re-read both leads inside the transaction: a webhook, a person or the
    // ticker may have touched them since the plan was made. Anything changed
    // refuses the pair, and the throw rolls every pair back.
    const keep = db.prepare("SELECT * FROM leads WHERE id = ?").get(plannedKeep.id);
    const drop = db.prepare("SELECT * FROM leads WHERE id = ?").get(plannedDrop.id);
    const label = `${plannedKeep.id}:${plannedDrop.id}`;
    if (!keep || !drop) throw new Error(`${label}: a lead is gone since the plan was made`);
    if (JSON.stringify(keep) !== JSON.stringify(plannedKeep) || JSON.stringify(drop) !== JSON.stringify(plannedDrop))
      throw new Error(`${label}: a lead changed since the plan was made`);
    const again = checkPair(keep, drop).why;
    if (again.length) throw new Error(`${label}: ${again.join("; ")}`);
    const from = drop.id;
    const to = keep.id;
    db.prepare("UPDATE social_contacts SET owner_id = ? WHERE owner_type = 'lead' AND owner_id = ?").run(to, from);
    db.prepare("UPDATE lead_messages SET lead_id = ? WHERE lead_id = ?").run(to, from);
    db.prepare(
      "DELETE FROM conversation_tags WHERE owner_type = 'lead' AND owner_id = ? AND tag_id IN (SELECT tag_id FROM conversation_tags WHERE owner_type = 'lead' AND owner_id = ?)",
    ).run(from, to);
    db.prepare("UPDATE conversation_tags SET owner_id = ? WHERE owner_type = 'lead' AND owner_id = ?").run(to, from);
    db.prepare(
      `INSERT INTO conversation_reads (owner_type, owner_id, channel, read_at)
       SELECT 'lead', ?, channel, read_at FROM conversation_reads WHERE owner_type = 'lead' AND owner_id = ?
       ON CONFLICT(owner_type, owner_id, channel) DO UPDATE SET read_at = MAX(read_at, excluded.read_at)`,
    ).run(to, from);
    db.prepare("DELETE FROM conversation_reads WHERE owner_type = 'lead' AND owner_id = ?").run(from);
    if (tableExists("notifications")) {
      db.prepare("UPDATE notifications SET href = ? WHERE href = ?").run(`/leads/${to}`, `/leads/${from}`);
      db.prepare("UPDATE notifications SET href = ? WHERE href = ?").run(convHref(to), convHref(from));
    }
    // Fill only what is empty on the kept lead; a name is filled as a pair.
    const set = {};
    if (empty(keep.first_name) && empty(keep.last_name) && !empty(drop.first_name)) {
      set.first_name = drop.first_name;
      if (!empty(drop.last_name)) set.last_name = drop.last_name;
    }
    if (empty(keep.email) && !empty(drop.email)) set.email = drop.email;
    if (empty(keep.phone) && !empty(drop.phone)) set.phone = drop.phone;
    const cols = Object.keys(set);
    db.prepare(`UPDATE leads SET ${cols.map((c) => `${c} = @${c}, `).join("")}updated_at = @now WHERE id = @id`).run({ ...set, now: Date.now(), id: to });

    db.prepare("DELETE FROM automation_queue WHERE lead_id = ?").run(from);
    db.prepare("DELETE FROM lead_flow_runs WHERE lead_id = ?").run(from);
    db.prepare("DELETE FROM lead_stage_events WHERE lead_id = ?").run(from);
    if (tableExists("voice_call_queue")) db.prepare("DELETE FROM voice_call_queue WHERE lead_id = ?").run(from);
    const left = countWhere("SELECT count(*) AS n FROM lead_messages WHERE lead_id = ?", from) + countWhere("SELECT count(*) AS n FROM social_contacts WHERE owner_type = 'lead' AND owner_id = ?", from);
    if (left) throw new Error(`lead #${from} still has rows after the move`);
    db.prepare("DELETE FROM leads WHERE id = ?").run(from);
    db.prepare("INSERT INTO activity_log (type, message, meta) VALUES (?, ?, ?)").run(
      "lead.merged",
      `Duplicate lead #${from} joined to this lead (same enquiry, merge script)`,
      JSON.stringify({ leadId: to, fromLeadId: from }),
    );
  }
});
try {
  run();
} catch (err) {
  db.close();
  fail(`${err instanceof Error ? err.message : "the merge failed"}; nothing written (the backup file above is unused)`);
}
console.log(`merged ${plan.length} pair(s).`);
db.close();
