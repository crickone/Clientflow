#!/usr/bin/env node
/**
 * Import clients + dynamic custom fields from a pre-parsed JSON payload into a
 * tenant DB, using AdonisAgent's exact same-person deduplication rule
 * (shared email or Irish-normalized phone AND compatible first name).
 *
 * Also optionally backfills existing Facebook leads' `raw_payload.answers`
 * into `custom_fields` / `custom_field_values` (and copies to linked clients).
 *
 * Dry-run by default. Pass APPLY=1 (or --apply) to write changes inside a
 * single immediate transaction (after saving a backup snapshot).
 *
 * Usage:
 *   TENANT_SLUG=optimal-health JSON_FILE=/tmp/optimal-health.json node scripts/import-clients-custom-fields.cjs
 *   APPLY=1 TENANT_SLUG=optimal-health JSON_FILE=/tmp/optimal-health.json node scripts/import-clients-custom-fields.cjs
 */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const Database = require("better-sqlite3");

const DATA_DIR = path.join(process.cwd(), "data");
const argv = process.argv.slice(2);
const apply = argv.includes("--apply") || process.env.APPLY === "1";
const backfillFb = argv.includes("--backfill-fb") || process.env.BACKFILL_FB !== "0";
const slug = process.env.TENANT_SLUG || argv.find((a) => !a.startsWith("--")) || "";
const jsonFile = process.env.JSON_FILE || "";

function fail(msg) {
  console.error(`refused: ${msg}`);
  process.exit(1);
}

if (!slug) fail("TENANT_SLUG is required");

// ── Resolve tenant DB ──
let dbPath;
if (process.env.DB_PATH) {
  dbPath = path.resolve(process.env.DB_PATH);
} else {
  const controlPath = path.join(DATA_DIR, "control.db");
  if (!fs.existsSync(controlPath)) fail(`no ${controlPath}; run from app/`);
  const control = new Database(controlPath, { readonly: true });
  const tenant = control.prepare("SELECT id, slug, name, db_file FROM tenants WHERE slug = ?").get(slug);
  control.close();
  if (!tenant) fail(`no tenant "${slug}"`);
  dbPath = path.isAbsolute(tenant.db_file) ? tenant.db_file : path.join(DATA_DIR, tenant.db_file);
}
if (!fs.existsSync(dbPath)) fail(`no database file at ${dbPath}`);

const db = new Database(dbPath);
db.pragma("foreign_keys = ON");
db.pragma("busy_timeout = 5000");

// ── Ensure custom_fields tables exist (idempotent) ──
const ensureTablesSql = `
  CREATE TABLE IF NOT EXISTS custom_fields (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    key TEXT NOT NULL UNIQUE,
    label TEXT NOT NULL,
    source TEXT NOT NULL DEFAULT 'manual',
    sensitive INTEGER NOT NULL DEFAULT 0,
    archived INTEGER NOT NULL DEFAULT 0,
    position INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
  );
  CREATE UNIQUE INDEX IF NOT EXISTS uq_custom_fields_key ON custom_fields(key);
  CREATE TABLE IF NOT EXISTS custom_field_values (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    entity_type TEXT NOT NULL,
    entity_id INTEGER NOT NULL,
    field_id INTEGER NOT NULL REFERENCES custom_fields(id) ON DELETE CASCADE,
    value TEXT NOT NULL,
    source TEXT NOT NULL DEFAULT 'manual',
    updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
  );
  CREATE UNIQUE INDEX IF NOT EXISTS uq_custom_field_values_entity_field ON custom_field_values(entity_type, entity_id, field_id);
  CREATE INDEX IF NOT EXISTS idx_custom_field_values_entity ON custom_field_values(entity_type, entity_id);
  CREATE INDEX IF NOT EXISTS idx_custom_field_values_field ON custom_field_values(field_id);
`;

const hasCfTable = Boolean(
  db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='custom_fields'").get(),
);
if (apply && !hasCfTable) {
  db.exec(ensureTablesSql);
}

// ── Exact samePersonModel helpers ──
function normalizePhone(raw) {
  const digits = String(raw || "").replace(/\D/g, "");
  if (!digits) return "";
  if (digits.startsWith("00")) return digits.slice(2);
  if (digits.startsWith("0") && digits.length >= 9 && digits.length <= 10) return "353" + digits.slice(1);
  return digits;
}

function personPhoneKey(raw) {
  const key = normalizePhone(raw);
  if (key.length < 7) return "";
  const national = String(raw || "").replace(/\D/g, "").replace(/^0+/, "");
  if (national.length === 0 || /^(\d)\1*$/.test(national)) return "";
  return key;
}

function emailKey(raw) {
  const s = String(raw || "").trim().toLowerCase();
  return s.includes("@") ? s : "";
}

const PLACEHOLDER_FIRST_NAMES = new Set(["unknown", "online", "member"]);
function firstNameKey(raw) {
  const s = String(raw || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");
  return PLACEHOLDER_FIRST_NAMES.has(s) ? "" : s;
}

function firstNamesCompatible(a, b) {
  const ka = firstNameKey(a);
  const kb = firstNameKey(b);
  if (!ka || !kb) return true;
  if (ka === kb) return true;
  const [short, long] = ka.length < kb.length ? [ka, kb] : [kb, ka];
  return short.length >= 3 && long.startsWith(short);
}

function isBlankValue(v) {
  const s = String(v || "").trim().toLowerCase();
  return s === "" || s === "—" || s === "–" || s === "-" || s === "n/a";
}

function nameScore(a, b) {
  const ka = firstNameKey(a);
  const kb = firstNameKey(b);
  if (!ka || !kb) return 0;
  return ka === kb ? 2 : 1;
}

function findSamePerson(want, candidates) {
  const wantEmail = emailKey(want.email);
  const wantPhone = personPhoneKey(want.phone);
  let best = null;
  let bestRank = -1;
  for (const c of candidates) {
    const shareEmail = wantEmail && wantEmail === emailKey(c.email);
    const sharePhone = wantPhone && wantPhone === personPhoneKey(c.phone);
    if (!shareEmail && !sharePhone) continue;
    if (!firstNamesCompatible(want.firstName, c.firstName)) continue;
    const rank = nameScore(want.firstName, c.firstName) * 10 + (shareEmail ? 2 : 1);
    if (rank > bestRank) {
      bestRank = rank;
      best = c;
    }
  }
  return best;
}

// ── Custom field helpers (mirror src/lib/customFields/model.ts) ──
const PLACEHOLDER_VALUES = new Set([
  "type here",
  "if yes, please let us know.",
  "if yes, please let us know",
  "if yes please let us know",
  "if yes please let us know.",
  "enter your answer",
  "enter your answer here",
  "write here",
  "n/a",
  "na",
  "-",
  "—",
  "–",
]);

const SENSITIVE_PATTERNS = [
  /\bmedical\b/i,
  /\bhealth\b/i,
  /\bcondition(s)?\b/i,
  /\binjur(y|ies)\b/i,
  /\bmedication(s)?\b/i,
  /\bmedicine(s)?\b/i,
  /\ballerg(y|ies)\b/i,
  /\bsurger(y|ies)\b/i,
  /\bpregnan(t|cy)\b/i,
  /\bdoctor\b/i,
  /\bgp\b/i,
  /\billness(es)?\b/i,
  /\bdiagnos(is|es|ed)\b/i,
  /\bcontraindication(s)?\b/i,
  /\bchronic\b/i,
  /\bprescription(s)?\b/i,
  /\bdisability\b/i,
  /\bheart\b/i,
  /\bblood\s*pressure\b/i,
  /\bdiabetes\b/i,
  /\bepilepsy\b/i,
  /\bpacemaker\b/i,
];

function normalizeFieldKey(raw) {
  return String(raw || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/['’`]/g, "")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 64)
    .replace(/_+$/, "");
}

function humanizeFieldLabel(raw) {
  const trimmed = String(raw || "").replace(/\s+/g, " ").trim();
  if (!trimmed) return "";
  if (/\s/.test(trimmed) && !/_/.test(trimmed)) return trimmed;
  const words = trimmed.replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : "";
}

function cleanValue(raw) {
  if (raw === null || raw === undefined) return null;
  const text = String(raw)
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .split("\n")
    .map((l) => l.replace(/[ \t]+/g, " ").trim())
    .filter(Boolean)
    .join("\n")
    .trim();
  if (!text) return null;
  if (PLACEHOLDER_VALUES.has(text.toLowerCase())) return null;
  return text;
}

function isLikelySensitive(keyOrLabel) {
  const s = String(keyOrLabel || "").replace(/[_-]+/g, " ");
  return SENSITIVE_PATTERNS.some((re) => re.test(s));
}

// ── Load existing state ──
const existingClients = db
  .prepare("SELECT id, first_name AS firstName, last_name AS lastName, email, phone FROM clients ORDER BY id ASC")
  .all();
const existingFields = hasCfTable
  ? db.prepare("SELECT id, key, label, sensitive, source FROM custom_fields").all()
  : [];
const existingClientValues = hasCfTable
  ? db
      .prepare("SELECT entity_id AS entityId, field_id AS fieldId, value, source FROM custom_field_values WHERE entity_type = 'client'")
      .all()
  : [];
const existingLeadValues = hasCfTable
  ? db
      .prepare("SELECT entity_id AS entityId, field_id AS fieldId, value, source FROM custom_field_values WHERE entity_type = 'lead'")
      .all()
  : [];

const fieldByKey = new Map(existingFields.map((f) => [f.key, f]));
const clientValSet = new Set(existingClientValues.map((v) => `${v.entityId}:${v.fieldId}`));
const leadValSet = new Set(existingLeadValues.map((v) => `${v.entityId}:${v.fieldId}`));

// Build lookup index for clients
const byEmail = new Map();
const byPhone = new Map();
function indexClient(c) {
  const ek = emailKey(c.email);
  if (ek) {
    if (!byEmail.has(ek)) byEmail.set(ek, []);
    byEmail.get(ek).push(c);
  }
  const pk = personPhoneKey(c.phone);
  if (pk) {
    if (!byPhone.has(pk)) byPhone.set(pk, []);
    byPhone.get(pk).push(c);
  }
}
for (const c of existingClients) indexClient(c);

function findClientInIndex(want) {
  const seen = new Set();
  const cands = [];
  const ek = emailKey(want.email);
  if (ek && byEmail.has(ek)) {
    for (const c of byEmail.get(ek)) {
      if (!seen.has(c.id)) {
        seen.add(c.id);
        cands.push(c);
      }
    }
  }
  const pk = personPhoneKey(want.phone);
  if (pk && byPhone.has(pk)) {
    for (const c of byPhone.get(pk)) {
      if (!seen.has(c.id)) {
        seen.add(c.id);
        cands.push(c);
      }
    }
  }
  return findSamePerson(want, cands);
}

function hasSharedContactDifferentName(want) {
  const ek = emailKey(want.email);
  const pk = personPhoneKey(want.phone);
  const cands = [
    ...(ek && byEmail.has(ek) ? byEmail.get(ek) : []),
    ...(pk && byPhone.has(pk) ? byPhone.get(pk) : []),
  ];
  return cands.some((c) => !firstNamesCompatible(want.firstName, c.firstName));
}

// ── Parse input JSON payload ──
let payload = { fields: [], rows: [] };
if (jsonFile) {
  if (!fs.existsSync(jsonFile)) fail(`JSON_FILE not found: ${jsonFile}`);
  payload = JSON.parse(fs.readFileSync(jsonFile, "utf8"));
}

// ── Simulate / Execute ──
const summary = {
  tenant: slug,
  mode: apply ? "APPLY" : "DRY_RUN",
  existingClientsBefore: existingClients.length,
  spreadsheetRows: payload.rows.length,
  newClients: 0,
  matchedExistingClients: 0,
  matchedExistingUpdated: 0,
  matchedExistingUnchanged: 0,
  inFileRepeats: 0,
  householdSharedContactNew: 0,
  invalidRows: 0,
  fieldsToCreate: [],
  customValuesPerField: {},
  totalCustomValuesWritten: 0,
  fbLeadsScanned: 0,
  fbLeadsWithAnswers: 0,
  fbLeadValuesToBackfill: 0,
  fbClientValuesToCopy: 0,
};

// Track virtual IDs in dry-run
let nextVirtualClientId = -1;
const createdInFile = new Set();
const plannedFields = new Map(existingFields.map((f) => [f.key, { ...f }]));
const virtualClientVals = new Set(clientValSet);

function planField(rawKey, labelOverride, sensitiveOverride, source) {
  const key = normalizeFieldKey(rawKey);
  if (!key) return null;
  if (plannedFields.has(key)) return plannedFields.get(key);
  const label = (labelOverride || humanizeFieldLabel(rawKey) || key).trim();
  const sensitive = sensitiveOverride !== undefined ? Boolean(sensitiveOverride) : isLikelySensitive(`${key} ${label}`);
  const f = { id: -(plannedFields.size + 1), key, label, sensitive, source };
  plannedFields.set(key, f);
  summary.fieldsToCreate.push({ key, label, sensitive, source });
  return f;
}

// Pre-register declared fields from payload
const payloadFieldMeta = new Map((payload.fields || []).map((f) => [normalizeFieldKey(f.key || f.label), f]));

const ops = [];
for (const row of payload.rows) {
  const firstName = String(row.firstName || "").trim();
  const lastName = String(row.lastName || "").trim();
  const email = emailKey(row.email) || null;
  const phone = String(row.phone || "").trim().replace(/^'+/, "").trim();
  if (!firstName && !lastName) {
    summary.invalidRows++;
    continue;
  }

  // Clean custom values for this row
  const rowCustom = [];
  for (const [rawKey, rawVal] of Object.entries(row.custom || {})) {
    const val = cleanValue(rawVal);
    if (!val) continue;
    const normKey = normalizeFieldKey(rawKey);
    const meta = payloadFieldMeta.get(normKey);
    const f = planField(rawKey, meta?.label, meta?.sensitive, "import");
    if (!f) continue;
    rowCustom.push({ key: f.key, label: f.label, sensitive: f.sensitive, value: val });
  }

  const same = findClientInIndex({ firstName, email, phone });
  if (same) {
    const isRepeat = createdInFile.has(same.id);
    if (isRepeat) summary.inFileRepeats++;
    else summary.matchedExistingClients++;

    let blanksFilled = false;
    const fill = {};
    if (isBlankValue(same.lastName) && !isBlankValue(lastName) && firstNameKey(firstName) === firstNameKey(same.firstName)) {
      fill.lastName = lastName;
      same.lastName = lastName;
      blanksFilled = true;
    }
    if (!emailKey(same.email) && email) {
      fill.email = email;
      same.email = email;
      blanksFilled = true;
    }
    if (!personPhoneKey(same.phone) && isBlankValue(same.phone) && !isBlankValue(phone)) {
      fill.phone = phone;
      same.phone = phone;
      blanksFilled = true;
    }

    let cfAdded = 0;
    const toWriteCf = [];
    for (const cf of rowCustom) {
      const f = plannedFields.get(cf.key);
      const pairKey = `${same.id}:${f.id}`;
      if (!virtualClientVals.has(pairKey)) {
        virtualClientVals.add(pairKey);
        toWriteCf.push(cf);
        cfAdded++;
        summary.customValuesPerField[cf.label] = (summary.customValuesPerField[cf.label] || 0) + 1;
        summary.totalCustomValuesWritten++;
      }
    }

    if (!isRepeat) {
      if (blanksFilled || cfAdded > 0) summary.matchedExistingUpdated++;
      else summary.matchedExistingUnchanged++;
    }
    ops.push({ type: "update", clientId: same.id, fill, custom: toWriteCf });
  } else {
    if (hasSharedContactDifferentName({ firstName, email, phone })) {
      summary.householdSharedContactNew++;
    }
    summary.newClients++;
    const vid = nextVirtualClientId--;
    const newClient = { id: vid, firstName: firstName || lastName || "Member", lastName: firstName ? lastName : "", email, phone };
    indexClient(newClient);
    createdInFile.add(vid);
    for (const cf of rowCustom) {
      const f = plannedFields.get(cf.key);
      virtualClientVals.add(`${vid}:${f.id}`);
      summary.customValuesPerField[cf.label] = (summary.customValuesPerField[cf.label] || 0) + 1;
      summary.totalCustomValuesWritten++;
    }
    ops.push({ type: "insert", virtualId: vid, client: newClient, custom: rowCustom });
  }
}

// ── Also inspect existing Facebook leads with raw_payload.answers ──
const fbBackfillOps = [];
if (backfillFb) {
  const leadsWithRaw = db
    .prepare("SELECT id, client_id AS clientId, raw_payload AS rawPayload FROM leads WHERE raw_payload IS NOT NULL AND raw_payload != ''")
    .all();
  summary.fbLeadsScanned = leadsWithRaw.length;
  for (const l of leadsWithRaw) {
    let parsed;
    try {
      parsed = JSON.parse(l.rawPayload);
    } catch {
      continue;
    }
    const answers = parsed && typeof parsed === "object" ? parsed.answers : null;
    if (!answers || typeof answers !== "object" || Array.isArray(answers)) continue;
    const entries = [];
    for (const [k, v] of Object.entries(answers)) {
      const val = cleanValue(v);
      if (!val) continue;
      const f = planField(k, undefined, undefined, "facebook");
      if (!f) continue;
      entries.push({ key: f.key, label: f.label, sensitive: f.sensitive, value: val });
    }
    if (entries.length === 0) continue;
    summary.fbLeadsWithAnswers++;
    let newLeadVals = 0;
    for (const e of entries) {
      const f = plannedFields.get(e.key);
      if (!leadValSet.has(`${l.id}:${f.id}`)) newLeadVals++;
    }
    summary.fbLeadValuesToBackfill += newLeadVals;
    if (l.clientId) {
      for (const e of entries) {
        const f = plannedFields.get(e.key);
        if (!virtualClientVals.has(`${l.clientId}:${f.id}`)) {
          summary.fbClientValuesToCopy++;
        }
      }
    }
    fbBackfillOps.push({ leadId: l.id, clientId: l.clientId, entries });
  }
}

if (!apply) {
  console.log(JSON.stringify(summary, null, 2));
  process.exit(0);
}

// ── APPLY inside one immediate transaction ──
const backupDir = path.join(DATA_DIR, "backups");
fs.mkdirSync(backupDir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const backupPath = path.join(backupDir, `import-custom-fields-${slug}-${stamp}.json`);
fs.writeFileSync(
  backupPath,
  JSON.stringify({
    tenant: slug,
    at: new Date().toISOString(),
    existingClientsCount: existingClients.length,
    existingFields,
    summary,
  }, null, 2),
);

const now = Date.now();
const insertFieldStmt = db.prepare(
  `INSERT OR IGNORE INTO custom_fields (key, label, source, sensitive, archived, position, created_at, updated_at)
   VALUES (?, ?, ?, ?, 0, ?, ?, ?)`,
);
const selectFieldStmt = db.prepare("SELECT id FROM custom_fields WHERE key = ?");
const maxPosStmt = db.prepare("SELECT coalesce(max(position), -1) AS m FROM custom_fields");
const insertClientStmt = db.prepare(
  `INSERT INTO clients (first_name, last_name, email, phone, created_at, updated_at)
   VALUES (?, ?, ?, ?, ?, ?)`,
);
const upsertCfValIgnoreStmt = db.prepare(
  `INSERT OR IGNORE INTO custom_field_values (entity_type, entity_id, field_id, value, source, updated_at)
   VALUES (?, ?, ?, ?, ?, ?)`,
);

const realFieldIds = new Map(existingFields.map((f) => [f.key, f.id]));
function ensureRealFieldId(key, label, sensitive, source) {
  if (realFieldIds.has(key)) return realFieldIds.get(key);
  const pos = (maxPosStmt.get()?.m ?? -1) + 1;
  insertFieldStmt.run(key, label, source, sensitive ? 1 : 0, pos, now, now);
  const row = selectFieldStmt.get(key);
  realFieldIds.set(key, row.id);
  return row.id;
}

const tx = db.transaction(() => {
  const virtualToReal = new Map();
  let actualInserted = 0;
  let actualUpdated = 0;
  let actualCfValues = 0;

  for (const op of ops) {
    if (op.type === "insert") {
      const info = insertClientStmt.run(
        op.client.firstName,
        op.client.lastName,
        op.client.email,
        op.client.phone || "",
        now,
        now,
      );
      const realId = Number(info.lastInsertRowid);
      virtualToReal.set(op.virtualId, realId);
      actualInserted++;
      for (const cf of op.custom) {
        const fid = ensureRealFieldId(cf.key, cf.label, cf.sensitive, "import");
        const res = upsertCfValIgnoreStmt.run("client", realId, fid, cf.value, "import", now);
        actualCfValues += res.changes;
      }
    } else if (op.type === "update") {
      const realId = op.clientId < 0 ? virtualToReal.get(op.clientId) : op.clientId;
      if (!realId) continue;
      let changed = false;
      if (op.fill && Object.keys(op.fill).length > 0) {
        const sets = [];
        const vals = [];
        if (op.fill.lastName !== undefined) {
          sets.push("last_name = ?");
          vals.push(op.fill.lastName);
        }
        if (op.fill.email !== undefined) {
          sets.push("email = ?");
          vals.push(op.fill.email);
        }
        if (op.fill.phone !== undefined) {
          sets.push("phone = ?");
          vals.push(op.fill.phone);
        }
        if (sets.length > 0) {
          sets.push("updated_at = ?");
          vals.push(now, realId);
          db.prepare(`UPDATE clients SET ${sets.join(", ")} WHERE id = ?`).run(...vals);
          changed = true;
        }
      }
      for (const cf of op.custom) {
        const fid = ensureRealFieldId(cf.key, cf.label, cf.sensitive, "import");
        const res = upsertCfValIgnoreStmt.run("client", realId, fid, cf.value, "import", now);
        if (res.changes > 0) {
          actualCfValues += res.changes;
          changed = true;
        }
      }
      if (changed && op.clientId > 0) actualUpdated++;
    }
  }

  let actualFbLeadVals = 0;
  let actualFbClientVals = 0;
  for (const fb of fbBackfillOps) {
    for (const e of fb.entries) {
      const fid = ensureRealFieldId(e.key, e.label, e.sensitive, "facebook");
      actualFbLeadVals += upsertCfValIgnoreStmt.run("lead", fb.leadId, fid, e.value, "facebook", now).changes;
      if (fb.clientId) {
        actualFbClientVals += upsertCfValIgnoreStmt.run("client", fb.clientId, fid, e.value, "lead_copy", now).changes;
      }
    }
  }

  return { actualInserted, actualUpdated, actualCfValues, actualFbLeadVals, actualFbClientVals };
});

const result = tx.immediate();
console.log(JSON.stringify({ ...summary, backupPath, applied: result }, null, 2));
