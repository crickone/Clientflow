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
 * whose PASS list forwards TENANT_SLUG, PAIRS, APPLY, MOVE_ALL and SAME_PERSON).
 *
 * MOVE_ALL=1 (or --move-all): the owner approved merging every duplicate,
 * worked or not. Instead of refusing a drop lead a person worked, every row
 * that refers to it moves onto the keep lead: sent / failed / cancelled
 * follow-ups, flow runs (an active run is stopped, its unsent steps are gone),
 * stage events (all actors), calls, AI calls and the dialler queue, client-link
 * decisions, the GoHighLevel import row, the conversation (contacts, messages,
 * tags, read markers), notification links and the lead link in a booked
 * call's diary entry. Only the drop lead row and its unsent follow-ups
 * (status queued / held) are deleted, so the person is not messaged twice.
 * The drop lead's client is copied onto the keep lead when keep has none.
 * When a person (or Adonis) moved the drop lead more recently than the keep
 * lead, the keep lead takes the drop lead's column (matched on the keep
 * lead's own board by role, system key or name) with a 'system' stage event.
 * Refuses a pair when: both leads have different clients; both have a
 * GoHighLevel import row; both have a client-link decision for the same
 * client; both have a pending AI call; the drop lead's column has no match
 * on the keep lead's board. Refuses everything when a table refers to leads
 * that the script does not know how to move. The tables are found at run
 * time (PRAGMA foreign_key_list, lead_id columns, owner_type / owner_id).
 *
 * SAME_PERSON=1 (or --same-person): the owner asked to join any two leads of
 * the tenant that are the same person, whatever their source or board (for
 * example a GoHighLevel lead and a newer offer lead). MOVE_ALL is implied:
 * every row moves to the keep lead, and only the drop lead's unsent follow-ups
 * and the drop lead row are deleted. The source rules are dropped; instead the
 * pair must share an email (any case) or a phone (normalised), AND the first
 * names must be compatible: equal ignoring case, spaces, punctuation and
 * accents, or either one empty, or one a prefix of the other. Refuses
 * otherwise, naming the reason (never the names). Also refuses when the keep
 * lead is Inbox only but the drop lead is on a board (the person would drop
 * off the board). The keep lead stays on its own board and column unless the
 * stage rule above applies (then the column is matched onto the keep lead's
 * board, and the pair is refused when nothing matches). The client is copied
 * from the drop lead when keep has none (refused when both differ). Empty
 * first / last name, email and phone on keep are filled from the drop lead,
 * never overwritten; a keep lead with no name gets the drop lead's name. The
 * GoHighLevel import row moves to keep (refused when keep has one already).
 *
 * DB_PATH=<file> (local testing only, never in PASS): use that database file
 * instead of looking the tenant up in data/control.db; backups then go to
 * a backups/ folder next to it.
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
const samePerson = argv.includes("--same-person") || process.env.SAME_PERSON === "1";
const moveAll = samePerson || argv.includes("--move-all") || process.env.MOVE_ALL === "1";
const MODE = samePerson ? "SAME_PERSON" : "MOVE_ALL";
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
let tenant;
let dbPath;
if (process.env.DB_PATH) {
  // Local testing against a scratch database: no control-plane lookup.
  dbPath = path.resolve(process.env.DB_PATH);
  if (!fs.existsSync(dbPath)) fail(`no database file at DB_PATH`);
  tenant = { id: "DB_PATH", slug, db_file: dbPath };
} else {
  const controlPath = path.join(DATA_DIR, "control.db");
  if (!fs.existsSync(controlPath)) fail(`no ${controlPath}; run from app/`);
  const control = new Database(controlPath, { readonly: true });
  tenant = control.prepare("SELECT id, slug, db_file FROM tenants WHERE slug = ?").get(slug);
  control.close();
  if (!tenant) fail(`no tenant "${slug}"`);
  dbPath = path.isAbsolute(tenant.db_file) ? tenant.db_file : path.join(DATA_DIR, tenant.db_file);
  if (!fs.existsSync(dbPath)) fail(`no database file for "${slug}"`);
}
const BACKUP_DIR = process.env.DB_PATH ? path.join(path.dirname(dbPath), "backups") : path.join(DATA_DIR, "backups");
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

/** The checks every mode makes: the right sources, and the same person by email or phone. */
function samePersonChecks(keep, drop) {
  const why = [];
  if (!String(keep.source || "").startsWith("facebook")) why.push(`keep #${keep.id} is source "${keep.source}", not a lead-ad lead`);
  if (!DM_SOURCES.includes(drop.source)) why.push(`drop #${drop.id} is source "${drop.source}", not a Messenger / Instagram lead`);
  const sameEmail = emailKey(keep.email) !== "" && emailKey(keep.email) === emailKey(drop.email);
  const samePhone = phoneKey(keep.phone) !== "" && phoneKey(keep.phone) === phoneKey(drop.phone);
  if (!sameEmail && !samePhone) why.push("they share no email or phone");
  return { why, sameEmail, samePhone };
}

/** First names compare on letters and digits only: case, spaces, punctuation and accents ignored. */
const nameKey = (v) =>
  String(v == null ? "" : v)
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");
/** How two first names are compatible ("equal", "one empty", "prefix"), or "" when they are not. */
function firstNameMatch(a, b) {
  const x = nameKey(a);
  const y = nameKey(b);
  if (x === "" || y === "") return "one empty";
  if (x === y) return "equal";
  if (x.startsWith(y) || y.startsWith(x)) return "prefix";
  return "";
}

/** SAME_PERSON mode: any two leads of the tenant, matched on email or phone plus a compatible first name. */
function personMatchChecks(keep, drop) {
  const why = [];
  const sameEmail = emailKey(keep.email) !== "" && emailKey(keep.email) === emailKey(drop.email);
  const samePhone = phoneKey(keep.phone) !== "" && phoneKey(keep.phone) === phoneKey(drop.phone);
  if (!sameEmail && !samePhone) why.push("they share no email or phone");
  const nameMatch = firstNameMatch(keep.first_name, drop.first_name);
  if (!nameMatch) why.push("their first names do not match (not equal, neither empty, neither a prefix of the other)");
  if (keep.inbox_only && !drop.inbox_only) why.push(`keep #${keep.id} is Inbox only but drop #${drop.id} is on a board; the person would leave the board`);
  return { why, sameEmail, samePhone, nameMatch };
}

/** Why a pair may not be merged (empty when it may). Run before the plan and again inside the apply transaction. */
function checkPair(keep, drop) {
  const { why, sameEmail, samePhone } = samePersonChecks(keep, drop);
  why.push(...keepReasons(drop).map((r) => `drop #${drop.id}: ${r}`));
  return { why, sameEmail, samePhone };
}

const stageName = (id) => (id == null ? "(none, Inbox only)" : (db.prepare("SELECT name FROM pipeline_stages WHERE id = ?").get(id) || {}).name || `#${id}`);
const when = (ms) => (ms ? new Date(Number(ms)).toISOString() : "?");

// ════════════════════════════════════════════════════════════════════════
// MOVE_ALL mode
// ════════════════════════════════════════════════════════════════════════

/** Tables whose lead_id column this mode re-points (automation_queue: unsent rows are deleted instead). */
const LEAD_ID_TABLES = [
  "lead_messages",
  "automation_queue",
  "lead_flow_runs",
  "lead_stage_events",
  "lead_calls",
  "voice_calls",
  "voice_call_queue",
  "person_link_decisions",
  "ghl_import_people",
];
/** Tables keyed by (owner_type, owner_id) that this mode re-points for owner_type 'lead'. */
const OWNER_TABLES = ["social_contacts", "conversation_tags", "conversation_reads"];
/** automation_queue rows that could still go out: deleted, never moved. */
const UNSENT_STATUSES = ["queued", "held"];
const PERSON_ACTORS = ["user", "agent"];
/** lib/pipeline/roles.ts ROLE_TO_LEGACY_KEY: the frozen pipeline_stage text writeStageId dual-writes. */
const ROLE_TO_LEGACY_KEY = {
  new: "new_lead",
  engaged: "hot_lead",
  booked: "consultation_booked",
  no_show: "no_show",
  attended: "attended",
  won: "sale",
  repeat: "repeat_customer",
  lapsed: "lapsed",
  lost: "lost",
};

/**
 * Every table that refers to a lead, found from the database itself: a
 * foreign key to leads, a lead_id / *_lead_id column, or an owner_type +
 * owner_id pair. Anything not in the two lists above is "unknown".
 */
function discoverLeadReferences() {
  const unknown = [];
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all().map((r) => r.name);
  for (const t of tables) {
    if (t === "leads") continue; // source_lead_id there is Meta's id, not ours
    const cols = db.prepare(`PRAGMA table_info("${t}")`).all().map((c) => c.name);
    const fkCols = db.prepare(`PRAGMA foreign_key_list("${t}")`).all().filter((f) => f.table === "leads").map((f) => f.from);
    const leadCols = [...new Set([...cols.filter((c) => c === "lead_id" || c.endsWith("_lead_id")), ...fkCols])];
    if (leadCols.length && !(LEAD_ID_TABLES.includes(t) && leadCols.length === 1 && leadCols[0] === "lead_id")) unknown.push(`${t}(${leadCols.join(", ")})`);
    if (cols.includes("owner_type") && cols.includes("owner_id") && !OWNER_TABLES.includes(t)) unknown.push(`${t}(owner_type, owner_id)`);
  }
  return unknown;
}

const n = (sql, ...args) => countWhere(sql, ...args);
const byLead = (table, id, extra = "", ...args) => (tableExists(table) ? n(`SELECT count(*) AS n FROM ${table} WHERE lead_id = ?${extra}`, id, ...args) : 0);
const byOwner = (table, id) => (tableExists(table) ? n(`SELECT count(*) AS n FROM ${table} WHERE owner_type = 'lead' AND owner_id = ?`, id) : 0);
const lastPersonMove = (id) => {
  const row = db.prepare(`SELECT max(at) AS at FROM lead_stage_events WHERE lead_id = ? AND actor IN (${PERSON_ACTORS.map(() => "?").join(",")})`).get(id, ...PERSON_ACTORS);
  return row && row.at != null ? Number(row.at) : null;
};
const unsentIn = UNSENT_STATUSES.map(() => "?").join(",");
const callEventIds = (leadId) =>
  tableExists("lead_calls") && tableExists("calendar_events")
    ? db.prepare("SELECT DISTINCT calendar_event_id AS id FROM lead_calls WHERE lead_id = ? AND calendar_event_id IS NOT NULL").all(leadId).map((r) => r.id)
    : [];
const leadLinkRe = (id) => new RegExp(`/leads/${id}(?!\\d)`, "g");

/**
 * The keep lead's column after the merge. It takes the drop lead's column
 * only when a person (or Adonis) moved the drop lead more recently than
 * anyone moved the keep lead. The column is found on the keep lead's own
 * board: the same stage, else the same role, system key or name.
 */
function stagePlan(keep, drop) {
  const dropAt = lastPersonMove(drop.id);
  if (dropAt == null) return { change: null, why: "no person moved the drop lead" };
  const keepAt = lastPersonMove(keep.id);
  if (keepAt != null && keepAt >= dropAt) return { change: null, why: "a person moved the keep lead more recently" };
  if (drop.stage_id == null) return { change: null, why: "the drop lead is in no column" };
  if (keep.inbox_only) return { change: null, why: "the keep lead is Inbox only (the app's stage writer leaves those alone)" };
  const src = db.prepare("SELECT * FROM pipeline_stages WHERE id = ?").get(drop.stage_id);
  if (!src) return { error: `the drop lead's column #${drop.stage_id} no longer exists` };
  let target = Number(src.pipeline_id) === Number(keep.pipeline_id) ? src : null;
  if (!target && src.role) target = db.prepare("SELECT * FROM pipeline_stages WHERE pipeline_id = ? AND role = ?").get(keep.pipeline_id, src.role);
  if (!target && src.system_key) target = db.prepare("SELECT * FROM pipeline_stages WHERE pipeline_id = ? AND system_key = ?").get(keep.pipeline_id, src.system_key);
  if (!target) target = db.prepare("SELECT * FROM pipeline_stages WHERE pipeline_id = ? AND lower(trim(name)) = lower(trim(?)) ORDER BY position LIMIT 1").get(keep.pipeline_id, src.name);
  if (!target) return { error: `the drop lead's column #${src.id} has no match on the keep lead's board #${keep.pipeline_id}` };
  if (keep.stage_id != null && Number(target.id) === Number(keep.stage_id)) return { change: null, why: "the keep lead is already in that column" };
  return {
    change: {
      fromStageId: keep.stage_id == null ? null : Number(keep.stage_id),
      toStageId: Number(target.id),
      pipelineId: Number(keep.pipeline_id),
      legacy: target.role ? ROLE_TO_LEGACY_KEY[target.role] || null : null,
      dropMovedAt: dropAt,
      keepMovedAt: keepAt,
    },
  };
}

/** Which empty contact fields on keep are filled from drop (a name is filled as a pair). Never overwrites. */
const isEmpty = (v) => v == null || String(v).trim() === "";
function contactFill(keep, drop) {
  const set = {};
  if (samePerson) {
    // First and last name fill on their own, but never into a mixed name: an empty
    // first name is filled only when the last names agree (or the drop lead has none).
    const kf = isEmpty(keep.first_name);
    const kl = isEmpty(keep.last_name);
    if (kl && !isEmpty(drop.last_name)) set.last_name = drop.last_name;
    if (kf && !isEmpty(drop.first_name) && (kl || isEmpty(drop.last_name) || nameKey(keep.last_name) === nameKey(drop.last_name))) set.first_name = drop.first_name;
    if (isEmpty(keep.email) && !isEmpty(drop.email)) set.email = drop.email;
    if (isEmpty(keep.phone) && !isEmpty(drop.phone)) set.phone = drop.phone;
    return set;
  }
  if (isEmpty(keep.first_name) && isEmpty(keep.last_name) && !isEmpty(drop.first_name)) {
    set.first_name = drop.first_name;
    if (!isEmpty(drop.last_name)) set.last_name = drop.last_name;
  }
  if (isEmpty(keep.email) && !isEmpty(drop.email)) set.email = drop.email;
  if (isEmpty(keep.phone) && !isEmpty(drop.phone)) set.phone = drop.phone;
  return set;
}

/**
 * Everything the merge of one pair will do, as plain counts and ids (no
 * names, emails or phones). Deterministic on the database's state: the
 * apply transaction recomputes it and refuses when it differs.
 */
function planMoveAll(keep, drop) {
  const { why, sameEmail, samePhone, nameMatch } = samePerson ? personMatchChecks(keep, drop) : samePersonChecks(keep, drop);
  const d = drop.id;
  const k = keep.id;
  if (drop.client_id != null && keep.client_id != null && Number(drop.client_id) !== Number(keep.client_id))
    why.push(`keep #${k} and drop #${d} are linked to different clients`);
  if (byLead("ghl_import_people", d) && byLead("ghl_import_people", k)) why.push(`keep #${k} and drop #${d} both have a GoHighLevel import row`);
  if (tableExists("person_link_decisions") && n("SELECT count(*) AS n FROM person_link_decisions a JOIN person_link_decisions b ON a.client_id = b.client_id WHERE a.lead_id = ? AND b.lead_id = ?", d, k))
    why.push(`keep #${k} and drop #${d} both have a client-link decision for the same client`);
  if (byLead("voice_call_queue", d, " AND status = 'pending'") && byLead("voice_call_queue", k, " AND status = 'pending'"))
    why.push(`keep #${k} and drop #${d} both have a pending AI call`);
  const stage = stagePlan(keep, drop);
  if (stage.error) why.push(stage.error);

  const unsentByKind = db
    .prepare(`SELECT kind, count(*) AS n FROM automation_queue WHERE lead_id = ? AND status IN (${unsentIn}) GROUP BY kind ORDER BY kind`)
    .all(d, ...UNSENT_STATUSES)
    .map((r) => `${r.kind} ${r.n}`);
  const moves = {
    lead_messages: byLead("lead_messages", d),
    social_contacts: byOwner("social_contacts", d),
    conversation_tags: tableExists("conversation_tags")
      ? n("SELECT count(*) AS n FROM conversation_tags WHERE owner_type = 'lead' AND owner_id = ? AND tag_id NOT IN (SELECT tag_id FROM conversation_tags WHERE owner_type = 'lead' AND owner_id = ?)", d, k)
      : 0,
    automation_queue: byLead("automation_queue", d, ` AND status NOT IN (${unsentIn})`, ...UNSENT_STATUSES),
    lead_flow_runs: byLead("lead_flow_runs", d),
    lead_stage_events: byLead("lead_stage_events", d),
    lead_calls: byLead("lead_calls", d),
    voice_calls: byLead("voice_calls", d),
    voice_call_queue: byLead("voice_call_queue", d),
    person_link_decisions: byLead("person_link_decisions", d),
    ghl_import_people: byLead("ghl_import_people", d),
    notifications: tableExists("notifications") ? n("SELECT count(*) AS n FROM notifications WHERE href IN (?, ?)", `/leads/${d}`, convHref(d)) : 0,
    calendar_events: callEventIds(d).length,
  };
  return {
    why,
    matchedOn: [sameEmail && "email", samePhone && "phone"].filter(Boolean).join(" + "),
    nameMatch: nameMatch || null,
    moves,
    merges: {
      duplicateTags: byOwner("conversation_tags", d) - moves.conversation_tags,
      readMarkers: byOwner("conversation_reads", d),
    },
    activeRunsStopped: byLead("lead_flow_runs", d, " AND status = 'active'"),
    deletes: { unsentFollowUps: byLead("automation_queue", d, ` AND status IN (${unsentIn})`, ...UNSENT_STATUSES), unsentByKind, leadRow: 1 },
    clientCopied: drop.client_id != null && keep.client_id == null ? Number(drop.client_id) : null,
    fills: Object.keys(contactFill(keep, drop)),
    stage,
  };
}

function printPlan(keep, drop, p) {
  console.log(
    `  keep #${keep.id} (${keep.source}, ${stageName(keep.stage_id)}, created ${when(keep.created_at)})` +
      ` <- drop #${drop.id} (${drop.source}, ${stageName(drop.stage_id)}${drop.inbox_only ? ", Inbox only" : ""}, created ${when(drop.created_at)})`,
  );
  const gapH = Math.abs(Number(keep.created_at) - Number(drop.created_at)) / 3600000;
  console.log(`    same ${p.matchedOn || "(none)"}${p.nameMatch ? `; first names ${p.nameMatch}` : ""}${gapH > 24 ? `; NOTE created ${gapH.toFixed(1)} hours apart` : ""}`);
  if (samePerson)
    console.log(`    boards: keep #${keep.pipeline_id}, drop #${drop.pipeline_id}${Number(keep.pipeline_id) !== Number(drop.pipeline_id) ? " (different; keep stays on its own)" : ""}`);
  const moved = Object.entries(p.moves).filter(([, c]) => c > 0);
  console.log(`    moves to keep: ${moved.length ? moved.map(([t, c]) => `${t} ${c}`).join(", ") : "nothing"}`);
  if (p.activeRunsStopped) console.log(`    stops ${p.activeRunsStopped} active flow run(s) (moved; their unsent steps are deleted)`);
  if (p.merges.duplicateTags || p.merges.readMarkers)
    console.log(`    merges into keep's own: ${p.merges.duplicateTags} tag(s) keep already has, ${p.merges.readMarkers} read marker(s) (later time kept)`);
  console.log(
    `    deletes: ${p.deletes.unsentFollowUps} unsent follow-up row(s)${p.deletes.unsentByKind.length ? ` (${p.deletes.unsentByKind.join(", ")})` : ""}, and the drop lead row #${drop.id}`,
  );
  console.log(`    client: ${p.clientCopied != null ? `copies client #${p.clientCopied} onto keep` : keep.client_id != null ? `keep stays on client #${keep.client_id}` : "none"}`);
  console.log(`    fills empty on keep: ${p.fills.length ? p.fills.join(", ") : "nothing"}`);
  const s = p.stage;
  if (s.error) console.log(`    stage: cannot place (${s.error})`);
  else if (s.change)
    console.log(
      `    stage: keep moves ${stageName(s.change.fromStageId)} -> ${stageName(s.change.toStageId)}` +
        ` (drop moved by a person ${when(s.change.dropMovedAt)}, keep ${s.change.keepMovedAt == null ? "never" : when(s.change.keepMovedAt)}); system stage event added`,
    );
  else console.log(`    stage: keep stays in ${stageName(keep.stage_id)} (${s.why})`);
}

function runMoveAll() {
  const unknown = discoverLeadReferences();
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
    const p = planMoveAll(keep, drop);
    if (p.why.length) {
      refusals.push(`${label}: ${p.why.join("; ")}`);
      continue;
    }
    plan.push({ keep, drop, p });
  }

  console.log(`tenant ${slug} (#${tenant.id}), ${pairs.length} pair(s), ${apply ? "APPLY" : "dry run"}, ${MODE} (every row moves to the keep lead)`);
  for (const { keep, drop, p } of plan) printPlan(keep, drop, p);
  if (unknown.length) refusals.push(`these tables refer to leads and the script does not know how to move them: ${unknown.join(", ")}`);
  if (refusals.length) {
    for (const r of refusals) console.error(`  refused ${r}`);
    db.close();
    fail(`${refusals.length} refusal(s); nothing written`);
  }
  if (!apply) {
    console.log("dry run: nothing written. Add --apply (or APPLY=1) to merge.");
    db.close();
    process.exit(0);
  }

  // ── backup first: every row this mode changes or deletes ──
  const ownerRows = (table, id) => rowsWhere(table, "owner_type = 'lead' AND owner_id = ?", id);
  const backup = {
    script: "merge-duplicate-dm-leads",
    mode: MODE,
    tenant: slug,
    at: new Date().toISOString(),
    pairs: plan.map(({ keep, drop }) => {
      const eventIds = callEventIds(drop.id);
      const out = { keepLeadBefore: keep, dropLead: drop };
      for (const t of LEAD_ID_TABLES) out[t] = rowsWhere(t, "lead_id = ?", drop.id);
      for (const t of OWNER_TABLES) {
        out[t] = ownerRows(t, drop.id);
        out[`keep_${t}`] = ownerRows(t, keep.id);
      }
      out.notifications = rowsWhere("notifications", "href IN (?, ?)", `/leads/${drop.id}`, convHref(drop.id));
      out.calendar_events = eventIds.length ? rowsWhere("calendar_events", `id IN (${eventIds.map(() => "?").join(",")})`, ...eventIds) : [];
      return out;
    }),
  };
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const backupFile = path.join(BACKUP_DIR, `merge-duplicate-dm-leads-${samePerson ? "same-person" : "move-all"}-${slug}-${backup.at.replace(/[:.]/g, "-")}.json`);
  fs.writeFileSync(backupFile, JSON.stringify(backup, null, 2));
  console.log(`backup written: ${backupFile}`);

  // ── apply, all pairs in one transaction ──
  const run = db.transaction(() => {
    const stillUnknown = discoverLeadReferences();
    if (stillUnknown.length) throw new Error(`unknown tables refer to leads: ${stillUnknown.join(", ")}`);
    for (const { keep: plannedKeep, drop: plannedDrop, p: planned } of plan) {
      // Re-read and re-plan inside the transaction: a webhook, a person or the
      // ticker may have touched either lead or its rows since the plan (and
      // the backup). Any difference refuses, and the throw rolls back all pairs.
      const keep = db.prepare("SELECT * FROM leads WHERE id = ?").get(plannedKeep.id);
      const drop = db.prepare("SELECT * FROM leads WHERE id = ?").get(plannedDrop.id);
      const label = `${plannedKeep.id}:${plannedDrop.id}`;
      if (!keep || !drop) throw new Error(`${label}: a lead is gone since the plan was made`);
      if (JSON.stringify(keep) !== JSON.stringify(plannedKeep) || JSON.stringify(drop) !== JSON.stringify(plannedDrop))
        throw new Error(`${label}: a lead changed since the plan was made`);
      const p = planMoveAll(keep, drop);
      if (p.why.length) throw new Error(`${label}: ${p.why.join("; ")}`);
      if (JSON.stringify(p) !== JSON.stringify(planned)) throw new Error(`${label}: its rows changed since the plan was made`);

      const from = drop.id;
      const to = keep.id;
      const now = Date.now();
      const eventIds = callEventIds(from);

      // The conversation, as the default mode moves it.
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

      // Follow-ups: what could still go out is deleted; what went (or failed, or was cancelled) moves.
      db.prepare(`DELETE FROM automation_queue WHERE lead_id = ? AND status IN (${unsentIn})`).run(from, ...UNSENT_STATUSES);
      db.prepare("UPDATE automation_queue SET lead_id = ? WHERE lead_id = ?").run(to, from);
      // Its unsent steps are gone, so an active run cannot go on: stop it, then move it.
      db.prepare("UPDATE lead_flow_runs SET status = 'stopped', stop_reason = ?, ended_at = ? WHERE lead_id = ? AND status = 'active'").run(
        `merged into lead #${to}`,
        now,
        from,
      );
      for (const t of ["lead_flow_runs", "lead_stage_events", "lead_calls", "voice_calls", "voice_call_queue", "person_link_decisions", "ghl_import_people"])
        if (tableExists(t)) db.prepare(`UPDATE ${t} SET lead_id = ? WHERE lead_id = ?`).run(to, from);
      // A booked call's diary entry carries the lead's link in its text.
      for (const id of eventIds) {
        const ev = db.prepare("SELECT description FROM calendar_events WHERE id = ?").get(id);
        if (ev && ev.description) db.prepare("UPDATE calendar_events SET description = ? WHERE id = ?").run(ev.description.replace(leadLinkRe(from), `/leads/${to}`), id);
      }

      // The keep lead: client, empty contact fields, column.
      const set = contactFill(keep, drop);
      if (p.clientCopied != null) set.client_id = p.clientCopied;
      const s = p.stage.change;
      if (s) {
        set.stage_id = s.toStageId;
        if (s.legacy) set.pipeline_stage = s.legacy;
      }
      const cols = Object.keys(set);
      db.prepare(`UPDATE leads SET ${cols.map((c) => `${c} = @${c}, `).join("")}updated_at = @now WHERE id = @id`).run({ ...set, now, id: to });
      if (s) {
        db.prepare("INSERT INTO lead_stage_events (lead_id, pipeline_id, from_stage_id, to_stage_id, actor, at) VALUES (?, ?, ?, ?, 'system', ?)").run(
          to,
          s.pipelineId,
          s.fromStageId,
          s.toStageId,
          now,
        );
        db.prepare("INSERT INTO activity_log (type, message, meta) VALUES (?, ?, ?)").run(
          "pipeline.stage",
          `Merged duplicate lead #${from}; kept the column a person chose (${stageName(s.toStageId)})`,
          JSON.stringify({ leadId: to }),
        );
      }

      // Nothing may still point at the drop lead before its row goes.
      const left = [];
      for (const t of LEAD_ID_TABLES) if (byLead(t, from)) left.push(t);
      for (const t of OWNER_TABLES) if (byOwner(t, from)) left.push(t);
      if (left.length) throw new Error(`lead #${from} still has rows after the move: ${left.join(", ")}`);
      db.prepare("DELETE FROM leads WHERE id = ?").run(from);
      db.prepare("INSERT INTO activity_log (type, message, meta) VALUES (?, ?, ?)").run(
        "lead.merged",
        `Duplicate lead #${from} joined to this lead (${samePerson ? "same person" : "same enquiry"}, merge script, everything moved)`,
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
  console.log(`merged ${plan.length} pair(s), everything moved.`);
  db.close();
  process.exit(0);
}

if (moveAll) runMoveAll(); // exits; the code below is the default (refusing) mode

// ════════════════════════════════════════════════════════════════════════
// Default mode: refuse a drop lead a person worked
// ════════════════════════════════════════════════════════════════════════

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
const backupDir = BACKUP_DIR;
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
