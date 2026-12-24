import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { LATEST_MIGRATION_VERSION, runMigrations } from "./migrations";

export function openDatabase(dbPath?: string): Database.Database {
  const resolved =
    dbPath ||
    process.env.SEO_TRACKER_DB_PATH ||
    path.join(process.cwd(), "data", "seo-tracker.db");

  if (resolved !== ":memory:") {
    fs.mkdirSync(path.dirname(resolved), { recursive: true });
  }

  const db = new Database(resolved);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.pragma("busy_timeout = 5000");

  runMigrations(db);
  return db;
}

const globalForDb = globalThis as unknown as {
  __seoTrackerDb?: Database.Database;
  __seoTrackerDbPath?: string;
  __seoTrackerMigrationVersion?: number;
};

export function getDb(): Database.Database {
  const targetPath =
    process.env.SEO_TRACKER_DB_PATH ||
    path.join(process.cwd(), "data", "seo-tracker.db");

  if (
    globalForDb.__seoTrackerDb &&
    globalForDb.__seoTrackerDbPath === targetPath
  ) {
    if (globalForDb.__seoTrackerMigrationVersion !== LATEST_MIGRATION_VERSION) {
      runMigrations(globalForDb.__seoTrackerDb);
      globalForDb.__seoTrackerMigrationVersion = LATEST_MIGRATION_VERSION;
    }
    return globalForDb.__seoTrackerDb;
  }

  if (globalForDb.__seoTrackerDb) {
    try {
      globalForDb.__seoTrackerDb.close();
    } catch {
      // ignore close errors during path switches
    }
  }

  const db = openDatabase(targetPath);
  globalForDb.__seoTrackerDb = db;
  globalForDb.__seoTrackerDbPath = targetPath;
  globalForDb.__seoTrackerMigrationVersion = LATEST_MIGRATION_VERSION;
  return db;
}
