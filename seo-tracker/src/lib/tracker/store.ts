import crypto from "node:crypto";
import type Database from "better-sqlite3";
import type { DeviceType, MapsEntry, OrganicEntry, ProviderId, SearchType } from "@/lib/serp/types";
import { matchMaps, matchOrganic, normalizeDomain } from "./matcher";

export type ScheduleCadence = "manual" | "daily" | "weekly";

export interface BusinessRecord {
  id: number;
  name: string;
  domain: string;
  normalizedDomain: string;
  gbpName: string | null;
  placeId: string | null;
  defaultLocation: string;
  countryCode: string;
  languageCode: string;
  scheduleCadence: ScheduleCadence;
  scheduleDayOfWeek: number;
  scheduleHour: number;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CompetitorRecord {
  id: number;
  businessId: number;
  name: string;
  domain: string | null;
  normalizedDomain: string | null;
  gbpName: string | null;
  placeId: string | null;
  createdAt: string;
}

export interface KeywordRecord {
  id: number;
  businessId: number;
  term: string;
  location: string;
  countryCode: string;
  languageCode: string;
  device: DeviceType;
  tags: string[];
  isActive: boolean;
  createdAt: string;
}

export interface CheckRunRecord {
  id: number;
  businessId: number | null;
  trigger: "manual" | "scheduled" | "quick_lookup";
  provider: ProviderId;
  status: "running" | "completed" | "partial" | "failed";
  totalKeywords: number;
  completedKeywords: number;
  failedKeywords: number;
  estimatedCostUsd: number;
  errorSummary: string | null;
  startedAt: string;
  finishedAt: string | null;
}

export interface CheckRunErrorRecord {
  id: number;
  checkRunId: number;
  keywordId: number | null;
  term: string;
  searchType: SearchType;
  errorMessage: string;
  createdAt: string;
}

export interface SerpSnapshotRecord {
  id: number;
  checkRunId: number;
  keywordId: number | null;
  queryKey: string;
  term: string;
  location: string;
  countryCode: string;
  languageCode: string;
  device: DeviceType;
  searchType: SearchType;
  provider: ProviderId;
  entries: OrganicEntry[] | MapsEntry[];
  localPack: MapsEntry[];
  costUsd: number;
  fetchedAt: string;
}

export interface ShareLinkRecord {
  id: number;
  businessId: number;
  token: string;
  label: string;
  includeCompetitors: boolean;
  expiresAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

function mapBusinessRow(row: Record<string, unknown>): BusinessRecord {
  return {
    id: Number(row.id),
    name: String(row.name),
    domain: String(row.domain),
    normalizedDomain: String(row.normalized_domain),
    gbpName: row.gbp_name ? String(row.gbp_name) : null,
    placeId: row.place_id ? String(row.place_id) : null,
    defaultLocation: String(row.default_location),
    countryCode: String(row.country_code),
    languageCode: String(row.language_code),
    scheduleCadence: row.schedule_cadence as ScheduleCadence,
    scheduleDayOfWeek: Number(row.schedule_day_of_week),
    scheduleHour: Number(row.schedule_hour),
    notes: row.notes ? String(row.notes) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapCompetitorRow(row: Record<string, unknown>): CompetitorRecord {
  return {
    id: Number(row.id),
    businessId: Number(row.business_id),
    name: String(row.name),
    domain: row.domain ? String(row.domain) : null,
    normalizedDomain: row.normalized_domain ? String(row.normalized_domain) : null,
    gbpName: row.gbp_name ? String(row.gbp_name) : null,
    placeId: row.place_id ? String(row.place_id) : null,
    createdAt: String(row.created_at),
  };
}

function mapKeywordRow(row: Record<string, unknown>): KeywordRecord {
  let tags: string[] = [];
  try {
    const parsed = JSON.parse(String(row.tags_json || "[]"));
    if (Array.isArray(parsed)) {
      tags = parsed.filter((t): t is string => typeof t === "string");
    }
  } catch {
    tags = [];
  }
  return {
    id: Number(row.id),
    businessId: Number(row.business_id),
    term: String(row.term),
    location: String(row.location),
    countryCode: String(row.country_code),
    languageCode: String(row.language_code),
    device: row.device as DeviceType,
    tags,
    isActive: Number(row.is_active) === 1,
    createdAt: String(row.created_at),
  };
}

function mapCheckRunRow(row: Record<string, unknown>): CheckRunRecord {
  return {
    id: Number(row.id),
    businessId: row.business_id !== null && row.business_id !== undefined ? Number(row.business_id) : null,
    trigger: row.trigger as CheckRunRecord["trigger"],
    provider: row.provider as ProviderId,
    status: row.status as CheckRunRecord["status"],
    totalKeywords: Number(row.total_keywords),
    completedKeywords: Number(row.completed_keywords),
    failedKeywords: Number(row.failed_keywords),
    estimatedCostUsd: Number(row.estimated_cost_usd),
    errorSummary: row.error_summary ? String(row.error_summary) : null,
    startedAt: String(row.started_at),
    finishedAt: row.finished_at ? String(row.finished_at) : null,
  };
}

function mapShareRow(row: Record<string, unknown>): ShareLinkRecord {
  return {
    id: Number(row.id),
    businessId: Number(row.business_id),
    token: String(row.token),
    label: String(row.label),
    includeCompetitors: Number(row.include_competitors) === 1,
    expiresAt: row.expires_at ? String(row.expires_at) : null,
    revokedAt: row.revoked_at ? String(row.revoked_at) : null,
    createdAt: String(row.created_at),
  };
}

export function getAllSettings(db: Database.Database): Record<string, string> {
  const rows = db
    .prepare("SELECT key, value FROM app_settings")
    .all() as Array<{ key: string; value: string }>;
  return Object.fromEntries(rows.map((r) => [r.key, r.value]));
}

export function updateSettings(
  db: Database.Database,
  patch: Record<string, string>,
): Record<string, string> {
  const now = new Date().toISOString();
  const stmt = db.prepare(
    `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  );
  const tx = db.transaction(() => {
    for (const [key, value] of Object.entries(patch)) {
      stmt.run(key, String(value), now);
    }
  });
  tx();
  return getAllSettings(db);
}

export function getMonthToDateSpendUsd(
  db: Database.Database,
  now: Date = new Date(),
): number {
  const monthStart = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0, 0),
  ).toISOString();
  const checkRow = db
    .prepare(
      `SELECT COALESCE(SUM(estimated_cost_usd), 0) AS total
       FROM check_runs
       WHERE started_at >= ?`,
    )
    .get(monthStart) as { total: number };
  const researchRow = db
    .prepare(
      `SELECT COALESCE(SUM(estimated_cost_usd), 0) AS total
       FROM research_sessions
       WHERE created_at >= ?`,
    )
    .get(monthStart) as { total: number };
  return Number(((checkRow.total ?? 0) + (researchRow.total ?? 0)).toFixed(6));
}

export function listBusinesses(db: Database.Database): BusinessRecord[] {
  const rows = db
    .prepare("SELECT * FROM businesses ORDER BY created_at DESC, id DESC")
    .all() as Array<Record<string, unknown>>;
  return rows.map(mapBusinessRow);
}

export function getBusiness(
  db: Database.Database,
  id: number,
): BusinessRecord | null {
  const row = db
    .prepare("SELECT * FROM businesses WHERE id = ?")
    .get(id) as Record<string, unknown> | undefined;
  return row ? mapBusinessRow(row) : null;
}

export interface CreateBusinessInput {
  name: string;
  domain: string;
  gbpName?: string | null;
  placeId?: string | null;
  defaultLocation: string;
  countryCode?: string;
  languageCode?: string;
  scheduleCadence?: ScheduleCadence;
  scheduleDayOfWeek?: number;
  scheduleHour?: number;
  notes?: string | null;
}

export function createBusiness(
  db: Database.Database,
  input: CreateBusinessInput,
): BusinessRecord {
  const now = new Date().toISOString();
  const normalizedDomain = normalizeDomain(input.domain);
  if (!normalizedDomain) {
    throw new Error("Please enter a valid website domain (e.g. example.ie).");
  }

  const res = db
    .prepare(
      `INSERT INTO businesses (
         name, domain, normalized_domain, gbp_name, place_id,
         default_location, country_code, language_code,
         schedule_cadence, schedule_day_of_week, schedule_hour,
         notes, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      input.name.trim(),
      input.domain.trim(),
      normalizedDomain,
      input.gbpName?.trim() || null,
      input.placeId?.trim() || null,
      input.defaultLocation.trim(),
      (input.countryCode || "IE").trim().toUpperCase(),
      (input.languageCode || "en").trim().toLowerCase(),
      input.scheduleCadence || "manual",
      input.scheduleDayOfWeek ?? 1,
      input.scheduleHour ?? 7,
      input.notes?.trim() || null,
      now,
      now,
    );

  return getBusiness(db, Number(res.lastInsertRowid))!;
}

export type UpdateBusinessInput = Partial<CreateBusinessInput>;

export function updateBusiness(
  db: Database.Database,
  id: number,
  patch: UpdateBusinessInput,
): BusinessRecord | null {
  const existing = getBusiness(db, id);
  if (!existing) return null;

  const domain = patch.domain !== undefined ? patch.domain.trim() : existing.domain;
  const normalizedDomain = normalizeDomain(domain);
  if (!normalizedDomain) {
    throw new Error("Please enter a valid website domain (e.g. example.ie).");
  }

  const now = new Date().toISOString();
  db.prepare(
    `UPDATE businesses SET
       name = ?,
       domain = ?,
       normalized_domain = ?,
       gbp_name = ?,
       place_id = ?,
       default_location = ?,
       country_code = ?,
       language_code = ?,
       schedule_cadence = ?,
       schedule_day_of_week = ?,
       schedule_hour = ?,
       notes = ?,
       updated_at = ?
     WHERE id = ?`,
  ).run(
    patch.name !== undefined ? patch.name.trim() : existing.name,
    domain,
    normalizedDomain,
    patch.gbpName !== undefined ? patch.gbpName?.trim() || null : existing.gbpName,
    patch.placeId !== undefined ? patch.placeId?.trim() || null : existing.placeId,
    patch.defaultLocation !== undefined ? patch.defaultLocation.trim() : existing.defaultLocation,
    patch.countryCode !== undefined
      ? patch.countryCode.trim().toUpperCase()
      : existing.countryCode,
    patch.languageCode !== undefined
      ? patch.languageCode.trim().toLowerCase()
      : existing.languageCode,
    patch.scheduleCadence ?? existing.scheduleCadence,
    patch.scheduleDayOfWeek ?? existing.scheduleDayOfWeek,
    patch.scheduleHour ?? existing.scheduleHour,
    patch.notes !== undefined ? patch.notes?.trim() || null : existing.notes,
    now,
    id,
  );

  return getBusiness(db, id);
}

export function deleteBusiness(db: Database.Database, id: number): boolean {
  const res = db.prepare("DELETE FROM businesses WHERE id = ?").run(id);
  return res.changes > 0;
}

export function listCompetitors(
  db: Database.Database,
  businessId: number,
): CompetitorRecord[] {
  const rows = db
    .prepare(
      "SELECT * FROM competitors WHERE business_id = ? ORDER BY created_at ASC, id ASC",
    )
    .all(businessId) as Array<Record<string, unknown>>;
  return rows.map(mapCompetitorRow);
}

export function backfillCompetitorHistory(
  db: Database.Database,
  businessId: number,
  competitorId: number,
): number {
  const compRow = db
    .prepare("SELECT * FROM competitors WHERE id = ? AND business_id = ?")
    .get(competitorId, businessId) as Record<string, unknown> | undefined;
  if (!compRow) return 0;

  const competitor = mapCompetitorRow(compRow);

  // Pull all snapshots associated with this business's keywords grouped by (keyword_id, check_run_id)
  const snapshotRows = db
    .prepare(
      `SELECT s.id, s.check_run_id, s.keyword_id, s.search_type, s.entries_json, s.local_pack_json, s.fetched_at
       FROM serp_snapshots s
       INNER JOIN keywords k ON k.id = s.keyword_id
       WHERE k.business_id = ?
       ORDER BY s.fetched_at ASC`,
    )
    .all(businessId) as Array<{
    id: number;
    check_run_id: number;
    keyword_id: number;
    search_type: SearchType;
    entries_json: string;
    local_pack_json: string;
    fetched_at: string;
  }>;

  const grouped = new Map<
    string,
    {
      keywordId: number;
      checkRunId: number;
      checkedAt: string;
      organicSnap?: { id: number; entries: OrganicEntry[]; localPack: MapsEntry[] };
      mapsSnap?: { id: number; entries: MapsEntry[] };
    }
  >();

  for (const row of snapshotRows) {
    const key = `${row.keyword_id}:${row.check_run_id}`;
    let bucket = grouped.get(key);
    if (!bucket) {
      bucket = {
        keywordId: row.keyword_id,
        checkRunId: row.check_run_id,
        checkedAt: row.fetched_at,
      };
      grouped.set(key, bucket);
    }
    if (row.fetched_at > bucket.checkedAt) {
      bucket.checkedAt = row.fetched_at;
    }

    try {
      if (row.search_type === "organic") {
        bucket.organicSnap = {
          id: row.id,
          entries: JSON.parse(row.entries_json) as OrganicEntry[],
          localPack: JSON.parse(row.local_pack_json || "[]") as MapsEntry[],
        };
      } else {
        bucket.mapsSnap = {
          id: row.id,
          entries: JSON.parse(row.entries_json) as MapsEntry[],
        };
      }
    } catch {
      // Ignore malformed legacy JSON safely
    }
  }

  const upsert = db.prepare(
    `INSERT INTO rank_history (
       business_id, subject_type, competitor_id, keyword_id, check_run_id,
       organic_snapshot_id, maps_snapshot_id,
       organic_rank, organic_url, local_pack_rank,
       maps_rank, maps_rating, maps_review_count, checked_at
     ) VALUES (?, 'competitor', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(business_id, subject_type, COALESCE(competitor_id, 0), keyword_id, check_run_id)
     DO UPDATE SET
       organic_snapshot_id = excluded.organic_snapshot_id,
       maps_snapshot_id = excluded.maps_snapshot_id,
       organic_rank = excluded.organic_rank,
       organic_url = excluded.organic_url,
       local_pack_rank = excluded.local_pack_rank,
       maps_rank = excluded.maps_rank,
       maps_rating = excluded.maps_rating,
       maps_review_count = excluded.maps_review_count,
       checked_at = excluded.checked_at`,
  );

  let count = 0;
  const tx = db.transaction(() => {
    for (const bucket of grouped.values()) {
      const orgMatch =
        bucket.organicSnap && competitor.normalizedDomain
          ? matchOrganic(bucket.organicSnap.entries, competitor.normalizedDomain)
          : null;
      const localPackMatch = bucket.organicSnap
        ? matchMaps(bucket.organicSnap.localPack, {
            name: competitor.name,
            domain: competitor.domain,
            normalizedDomain: competitor.normalizedDomain,
            gbpName: competitor.gbpName,
            placeId: competitor.placeId,
          })
        : null;
      const mapsMatch = bucket.mapsSnap
        ? matchMaps(bucket.mapsSnap.entries, {
            name: competitor.name,
            domain: competitor.domain,
            normalizedDomain: competitor.normalizedDomain,
            gbpName: competitor.gbpName,
            placeId: competitor.placeId,
          })
        : null;

      upsert.run(
        businessId,
        competitorId,
        bucket.keywordId,
        bucket.checkRunId,
        bucket.organicSnap?.id ?? null,
        bucket.mapsSnap?.id ?? null,
        orgMatch?.rank ?? null,
        orgMatch?.url ?? null,
        localPackMatch?.rank ?? null,
        mapsMatch?.rank ?? null,
        mapsMatch?.rating ?? localPackMatch?.rating ?? null,
        mapsMatch?.reviewCount ?? localPackMatch?.reviewCount ?? null,
        bucket.checkedAt,
      );
      count++;
    }
  });
  tx();

  return count;
}

export interface AddCompetitorInput {
  name: string;
  domain?: string | null;
  gbpName?: string | null;
  placeId?: string | null;
}

export function addCompetitor(
  db: Database.Database,
  businessId: number,
  input: AddCompetitorInput,
): { competitor: CompetitorRecord; backfilledSnapshots: number } {
  const now = new Date().toISOString();
  const normalizedDomain = input.domain ? normalizeDomain(input.domain) || null : null;

  const res = db
    .prepare(
      `INSERT INTO competitors (
         business_id, name, domain, normalized_domain, gbp_name, place_id, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      businessId,
      input.name.trim(),
      input.domain?.trim() || null,
      normalizedDomain,
      input.gbpName?.trim() || null,
      input.placeId?.trim() || null,
      now,
    );

  const compId = Number(res.lastInsertRowid);
  const backfilledSnapshots = backfillCompetitorHistory(db, businessId, compId);
  const row = db
    .prepare("SELECT * FROM competitors WHERE id = ?")
    .get(compId) as Record<string, unknown>;

  return { competitor: mapCompetitorRow(row), backfilledSnapshots };
}

export function deleteCompetitor(
  db: Database.Database,
  businessId: number,
  competitorId: number,
): boolean {
  const res = db
    .prepare("DELETE FROM competitors WHERE id = ? AND business_id = ?")
    .run(competitorId, businessId);
  return res.changes > 0;
}

export function listKeywords(
  db: Database.Database,
  businessId: number,
  opts: { activeOnly?: boolean } = {},
): KeywordRecord[] {
  const sql = opts.activeOnly
    ? "SELECT * FROM keywords WHERE business_id = ? AND is_active = 1 ORDER BY id ASC"
    : "SELECT * FROM keywords WHERE business_id = ? ORDER BY is_active DESC, id ASC";
  const rows = db.prepare(sql).all(businessId) as Array<Record<string, unknown>>;
  return rows.map(mapKeywordRow);
}

export interface BulkKeywordInput {
  terms: string[];
  location?: string;
  countryCode?: string;
  languageCode?: string;
  device?: DeviceType;
  tags?: string[];
}

export function addKeywordsBulk(
  db: Database.Database,
  businessId: number,
  input: BulkKeywordInput,
): { added: KeywordRecord[]; skipped: number } {
  const business = getBusiness(db, businessId);
  if (!business) throw new Error("Business not found.");

  const location = (input.location || business.defaultLocation).trim();
  const countryCode = (input.countryCode || business.countryCode).trim().toUpperCase();
  const languageCode = (input.languageCode || business.languageCode).trim().toLowerCase();
  const device: DeviceType = input.device || "desktop";
  const tagsJson = JSON.stringify(
    Array.from(new Set((input.tags ?? []).map((t) => t.trim()).filter(Boolean))),
  );
  const now = new Date().toISOString();

  const insert = db.prepare(
    `INSERT OR IGNORE INTO keywords (
       business_id, term, location, country_code, language_code, device, tags_json, is_active, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)`,
  );
  const fetchInserted = db.prepare("SELECT * FROM keywords WHERE id = ?");

  const added: KeywordRecord[] = [];
  let skipped = 0;

  const seen = new Set<string>();
  const tx = db.transaction(() => {
    for (const rawTerm of input.terms) {
      const term = rawTerm.trim().replace(/\s+/g, " ");
      if (!term) continue;
      const dedupKey = term.toLowerCase();
      if (seen.has(dedupKey)) {
        skipped++;
        continue;
      }
      seen.add(dedupKey);
      const res = insert.run(
        businessId,
        term,
        location,
        countryCode,
        languageCode,
        device,
        tagsJson,
        now,
      );
      if (res.changes > 0) {
        const row = fetchInserted.get(Number(res.lastInsertRowid)) as Record<string, unknown>;
        added.push(mapKeywordRow(row));
      } else {
        skipped++;
      }
    }
  });
  tx();

  return { added, skipped };
}

export function updateKeyword(
  db: Database.Database,
  businessId: number,
  keywordId: number,
  patch: { isActive?: boolean; tags?: string[]; location?: string; device?: DeviceType },
): KeywordRecord | null {
  const existingRow = db
    .prepare("SELECT * FROM keywords WHERE id = ? AND business_id = ?")
    .get(keywordId, businessId) as Record<string, unknown> | undefined;
  if (!existingRow) return null;
  const existing = mapKeywordRow(existingRow);

  db.prepare(
    `UPDATE keywords SET
       location = ?,
       device = ?,
       tags_json = ?,
       is_active = ?
     WHERE id = ? AND business_id = ?`,
  ).run(
    patch.location !== undefined ? patch.location.trim() : existing.location,
    patch.device ?? existing.device,
    patch.tags !== undefined
      ? JSON.stringify(Array.from(new Set(patch.tags.map((t) => t.trim()).filter(Boolean))))
      : JSON.stringify(existing.tags),
    patch.isActive !== undefined ? (patch.isActive ? 1 : 0) : existing.isActive ? 1 : 0,
    keywordId,
    businessId,
  );

  const updated = db
    .prepare("SELECT * FROM keywords WHERE id = ?")
    .get(keywordId) as Record<string, unknown>;
  return mapKeywordRow(updated);
}

export function deleteKeyword(
  db: Database.Database,
  businessId: number,
  keywordId: number,
): boolean {
  const res = db
    .prepare("DELETE FROM keywords WHERE id = ? AND business_id = ?")
    .run(keywordId, businessId);
  return res.changes > 0;
}

export function listCheckRuns(
  db: Database.Database,
  businessId: number,
  limit = 25,
): Array<CheckRunRecord & { errors: CheckRunErrorRecord[] }> {
  const rows = db
    .prepare(
      `SELECT * FROM check_runs
       WHERE business_id = ?
       ORDER BY started_at DESC, id DESC
       LIMIT ?`,
    )
    .all(businessId, limit) as Array<Record<string, unknown>>;

  const runs = rows.map(mapCheckRunRow);
  const errStmt = db.prepare(
    `SELECT * FROM check_run_errors WHERE check_run_id = ? ORDER BY id ASC`,
  );

  return runs.map((run) => {
    const errRows = errStmt.all(run.id) as Array<Record<string, unknown>>;
    return {
      ...run,
      errors: errRows.map((e) => ({
        id: Number(e.id),
        checkRunId: Number(e.check_run_id),
        keywordId: e.keyword_id !== null && e.keyword_id !== undefined ? Number(e.keyword_id) : null,
        term: String(e.term),
        searchType: e.search_type as SearchType,
        errorMessage: String(e.error_message),
        createdAt: String(e.created_at),
      })),
    };
  });
}

export function getSnapshotById(
  db: Database.Database,
  snapshotId: number,
): SerpSnapshotRecord | null {
  const row = db
    .prepare("SELECT * FROM serp_snapshots WHERE id = ?")
    .get(snapshotId) as Record<string, unknown> | undefined;
  if (!row) return null;

  return {
    id: Number(row.id),
    checkRunId: Number(row.check_run_id),
    keywordId: row.keyword_id !== null && row.keyword_id !== undefined ? Number(row.keyword_id) : null,
    queryKey: String(row.query_key),
    term: String(row.term),
    location: String(row.location),
    countryCode: String(row.country_code),
    languageCode: String(row.language_code),
    device: row.device as DeviceType,
    searchType: row.search_type as SearchType,
    provider: row.provider as ProviderId,
    entries: JSON.parse(String(row.entries_json || "[]")),
    localPack: JSON.parse(String(row.local_pack_json || "[]")),
    costUsd: Number(row.cost_usd),
    fetchedAt: String(row.fetched_at),
  };
}

export function listShareLinks(
  db: Database.Database,
  businessId: number,
): ShareLinkRecord[] {
  const rows = db
    .prepare(
      `SELECT * FROM share_links WHERE business_id = ? ORDER BY created_at DESC, id DESC`,
    )
    .all(businessId) as Array<Record<string, unknown>>;
  return rows.map(mapShareRow);
}

export function createShareLink(
  db: Database.Database,
  businessId: number,
  input: { label?: string; includeCompetitors?: boolean; expiresInDays?: number | null },
): ShareLinkRecord {
  const now = new Date();
  const token = crypto.randomBytes(24).toString("hex");
  const expiresAt =
    input.expiresInDays && input.expiresInDays > 0
      ? new Date(now.getTime() + input.expiresInDays * 86_400_000).toISOString()
      : null;

  const res = db
    .prepare(
      `INSERT INTO share_links (
         business_id, token, label, include_competitors, expires_at, created_at
       ) VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(
      businessId,
      token,
      input.label?.trim() || "Client Report",
      input.includeCompetitors === false ? 0 : 1,
      expiresAt,
      now.toISOString(),
    );

  const row = db
    .prepare("SELECT * FROM share_links WHERE id = ?")
    .get(Number(res.lastInsertRowid)) as Record<string, unknown>;
  return mapShareRow(row);
}

export function revokeShareLink(
  db: Database.Database,
  businessId: number,
  shareId: number,
): boolean {
  const res = db
    .prepare(
      `UPDATE share_links SET revoked_at = ?
       WHERE id = ? AND business_id = ? AND revoked_at IS NULL`,
    )
    .run(new Date().toISOString(), shareId, businessId);
  return res.changes > 0;
}

export function getActiveShareLinkByToken(
  db: Database.Database,
  token: string,
  now: Date = new Date(),
): ShareLinkRecord | null {
  const row = db
    .prepare("SELECT * FROM share_links WHERE token = ?")
    .get(token) as Record<string, unknown> | undefined;
  if (!row) return null;
  const link = mapShareRow(row);
  if (link.revokedAt) return null;
  if (link.expiresAt && link.expiresAt < now.toISOString()) return null;
  return link;
}
