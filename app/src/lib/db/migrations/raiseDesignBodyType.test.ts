// Run: npm test -- src/lib/db/migrations/raiseDesignBodyType.test.ts
import assert from "node:assert/strict";
import Database from "better-sqlite3";

import { composeDesignSystem, defaultPalette } from "@/lib/design/direction";
import { BOLD, EVIDENCE, SAGE_FIELD } from "@/lib/design/directions";
import { parseDesignSystem } from "@/lib/design/parse";
import { raiseDesignBodyTypeForTenant } from "./raiseDesignBodyType";

function makeDb(): Database.Database {
  const db = new Database(":memory:");
  db.exec("CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
  return db;
}

function readSystem(db: Database.Database) {
  const row = db
    .prepare("SELECT value FROM settings WHERE key = 'design_system'")
    .get() as { value: string } | undefined;
  return row ? parseDesignSystem(JSON.parse(row.value)) : null;
}

// 1. Inspire-shaped Evidence tenant (legacy body: 21, subhead: 28, label: 13, font override only)
{
  const db = makeDb();
  const base = composeDesignSystem(EVIDENCE, defaultPalette(EVIDENCE));
  const legacy = {
    ...base,
    font: "Anton",
    type: {
      ...base.type,
      subhead: { size: 28, leading: 1.3, tracking: 0, weight: 500 },
      body: { size: 21, leading: 1.5, tracking: 0, weight: 400 },
      label: { size: 13, leading: 1.2, tracking: 0.16, weight: 600, upper: true },
    },
  };
  db.prepare("INSERT INTO settings (key, value) VALUES (?, ?)").run(
    "design_system",
    JSON.stringify(legacy),
  );
  db.prepare("INSERT INTO settings (key, value) VALUES (?, ?)").run(
    "design_direction",
    JSON.stringify({
      directionId: "evidence",
      palette: { volt: "#d4af37" },
      overrides: { font: "Anton" },
    }),
  );

  assert.equal(raiseDesignBodyTypeForTenant(db), true);
  const upgraded = readSystem(db);
  assert.ok(upgraded);
  assert.equal(upgraded.font, "Anton", "keeps operator font override");
  assert.equal(upgraded.type.display.size, 88, "display untouched");
  assert.equal(upgraded.type.headline.size, 62, "headline untouched");
  assert.equal(upgraded.type.subhead.size, 34, "subhead raised to Evidence target");
  assert.equal(upgraded.type.body.size, 28, "body raised 21 -> 28");
  assert.equal(upgraded.type.body.leading, 1.45, "body leading tightened to 1.45");
  assert.equal(upgraded.type.label.size, 17, "label raised 13 -> 17");
  assert.equal(upgraded.type.label.tracking, 0.14, "label tracking tightened to 0.14");

  // Idempotent on second call
  assert.equal(raiseDesignBodyTypeForTenant(db), false);
  db.close();
}

// 2. Hand-authored custom system without design_direction (Optimal Health shape)
{
  const db = makeDb();
  const base = composeDesignSystem(SAGE_FIELD, defaultPalette(SAGE_FIELD));
  const legacy = {
    ...base,
    type: {
      ...base.type,
      headline: { size: 50, leading: 1.02, tracking: -0.03, weight: 600 },
      subhead: { size: 30, leading: 1.26, tracking: -0.01, weight: 500 },
      body: { size: 23, leading: 1.52, tracking: 0, weight: 400 },
      label: { size: 15, leading: 1, tracking: 0.2, weight: 600, upper: true },
    },
  };
  db.prepare("INSERT INTO settings (key, value) VALUES (?, ?)").run(
    "design_system",
    JSON.stringify(legacy),
  );

  assert.equal(raiseDesignBodyTypeForTenant(db), true);
  const upgraded = readSystem(db);
  assert.ok(upgraded);
  assert.equal(upgraded.type.headline.size, 50, "does not alter custom headline");
  assert.equal(upgraded.type.subhead.size, 35, "subhead raised to Sage Field target");
  assert.equal(upgraded.type.body.size, 28, "body raised 23 -> 28");
  assert.equal(upgraded.type.body.leading, 1.46, "body leading tightened");
  assert.equal(upgraded.type.label.size, 18, "label raised 15 -> 18");
  db.close();
}

// 3. Bold direction tenant (Clientflow shape: body 24 -> 30)
{
  const db = makeDb();
  const base = composeDesignSystem(BOLD, defaultPalette(BOLD));
  const legacy = {
    ...base,
    type: {
      ...base.type,
      subhead: { size: 32, leading: 1.2, tracking: -0.01, weight: 600 },
      body: { size: 24, leading: 1.45, tracking: 0, weight: 500 },
      label: { size: 16, leading: 1, tracking: 0.16, weight: 700, upper: true },
    },
  };
  db.prepare("INSERT INTO settings (key, value) VALUES (?, ?)").run(
    "design_system",
    JSON.stringify(legacy),
  );
  db.prepare("INSERT INTO settings (key, value) VALUES (?, ?)").run(
    "design_direction",
    JSON.stringify({ directionId: "bold", palette: {}, overrides: {} }),
  );

  assert.equal(raiseDesignBodyTypeForTenant(db), true);
  const upgraded = readSystem(db);
  assert.ok(upgraded);
  assert.equal(upgraded.type.subhead.size, 38);
  assert.equal(upgraded.type.body.size, 30);
  assert.equal(upgraded.type.body.leading, 1.42);
  assert.equal(upgraded.type.label.size, 19);
  db.close();
}

// 4. Respects explicit operator overrides on body size and never shrinks larger custom sizes
{
  const db = makeDb();
  const base = composeDesignSystem(EVIDENCE, defaultPalette(EVIDENCE));
  const custom = {
    ...base,
    type: {
      ...base.type,
      subhead: { size: 42, leading: 1.2, tracking: 0, weight: 500 },
      body: { size: 22, leading: 1.5, tracking: 0, weight: 400 },
      label: { size: 13, leading: 1.2, tracking: 0.16, weight: 600, upper: true },
    },
  };
  db.prepare("INSERT INTO settings (key, value) VALUES (?, ?)").run(
    "design_system",
    JSON.stringify(custom),
  );
  db.prepare("INSERT INTO settings (key, value) VALUES (?, ?)").run(
    "design_direction",
    JSON.stringify({
      directionId: "evidence",
      palette: {},
      overrides: { type: { body: { size: 22 } } },
    }),
  );

  assert.equal(raiseDesignBodyTypeForTenant(db), true);
  const upgraded = readSystem(db);
  assert.ok(upgraded);
  assert.equal(upgraded.type.subhead.size, 42, "larger custom subhead not shrunk");
  assert.equal(upgraded.type.body.size, 22, "explicit body override respected");
  assert.equal(upgraded.type.label.size, 17, "non-overridden label still raised");
  db.close();
}

// 5. No-op when no design_system or malformed JSON
{
  const db = makeDb();
  assert.equal(raiseDesignBodyTypeForTenant(db), false);
  db.prepare("INSERT INTO settings (key, value) VALUES (?, ?)").run("design_system", "{broken");
  assert.equal(raiseDesignBodyTypeForTenant(db), false);
  db.close();
}

console.log("migrations/raiseDesignBodyType.test.ts: all assertions passed");
