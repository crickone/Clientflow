import type { Database as BetterSqlite3 } from "better-sqlite3";
import { getDirection, SAGE_FIELD } from "@/lib/design/directions";
import { parseDesignSystem, type DesignSystem, type TypeStep } from "@/lib/design/parse";

interface StoredDirectionLite {
  directionId?: unknown;
  overrides?: {
    type?: {
      subhead?: { size?: unknown; leading?: unknown };
      body?: { size?: unknown; leading?: unknown };
      label?: { size?: unknown; tracking?: unknown };
    };
  };
}

function readJsonSetting(sqlite: BetterSqlite3, key: string): unknown {
  const row = sqlite
    .prepare("SELECT value FROM settings WHERE key = ?")
    .get(key) as { value: string } | undefined;
  if (!row) return null;
  try {
    return JSON.parse(row.value);
  } catch {
    return null;
  }
}

function hasNumericOverride(
  dir: StoredDirectionLite | null,
  level: "subhead" | "body" | "label",
  field: "size" | "leading" | "tracking",
): boolean {
  const step = dir?.overrides?.type?.[level] as Record<string, unknown> | undefined;
  return typeof step?.[field] === "number" && Number.isFinite(step[field] as number);
}

/**
 * Migration 0020: raise legacy small body / subhead / label sizes in existing
 * tenants' stored `design_system` blobs so mobile feed posts stay legible.
 *
 * - Uses the tenant's chosen direction's updated scale when `design_direction`
 *   exists (e.g. Evidence 21 -> 28px body, Bold 24 -> 30px body), or the
 *   Sage Field baseline (35 / 28 / 18) for hand-authored custom systems.
 * - Never overwrites a level where the operator saved an explicit size
 *   override in `design_direction.overrides.type`.
 * - Only raises sizes that are below the new target (never shrinks a larger
 *   custom size).
 * - Returns true if `design_system` was updated.
 */
export function raiseDesignBodyTypeForTenant(sqlite: BetterSqlite3): boolean {
  const rawSystem = readJsonSetting(sqlite, "design_system");
  const system = parseDesignSystem(rawSystem);
  if (!system) return false;

  const rawDir = readJsonSetting(sqlite, "design_direction");
  const storedDir: StoredDirectionLite | null =
    rawDir && typeof rawDir === "object" && !Array.isArray(rawDir)
      ? (rawDir as StoredDirectionLite)
      : null;

  const direction =
    typeof storedDir?.directionId === "string"
      ? getDirection(storedDir.directionId)
      : null;
  const targetType = (direction ?? SAGE_FIELD).type;

  let changed = false;
  const nextType: DesignSystem["type"] = {
    display: { ...system.type.display },
    headline: { ...system.type.headline },
    subhead: { ...system.type.subhead },
    body: { ...system.type.body },
    label: { ...system.type.label },
  };

  const bumpLevel = (level: "subhead" | "body" | "label") => {
    if (hasNumericOverride(storedDir, level, "size")) return;
    const current: TypeStep = nextType[level];
    const target: TypeStep = targetType[level];
    if (current.size >= target.size) return;

    const updated: TypeStep = { ...current, size: target.size };
    if (
      level === "body" &&
      !hasNumericOverride(storedDir, "body", "leading") &&
      current.leading > target.leading
    ) {
      updated.leading = target.leading;
    }
    if (
      level === "label" &&
      !hasNumericOverride(storedDir, "label", "tracking") &&
      current.tracking > target.tracking
    ) {
      updated.tracking = target.tracking;
    }
    nextType[level] = updated;
    changed = true;
  };

  bumpLevel("subhead");
  bumpLevel("body");
  bumpLevel("label");

  if (!changed) return false;

  const validated = parseDesignSystem({ ...system, type: nextType });
  if (!validated) return false;

  sqlite
    .prepare("UPDATE settings SET value = ? WHERE key = 'design_system'")
    .run(JSON.stringify(validated));
  return true;
}
