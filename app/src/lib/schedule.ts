import "server-only";
import { db } from "./db";
import { blockOuts, type BlockOut } from "./db/schema";
import { getSettings } from "./settings";
import { dayOfWeek, hmToMin, minToHm } from "./scheduling/clock";

export function listBlockOuts(): BlockOut[] {
  return db.select().from(blockOuts).all();
}

/**
 * Returns the appointment-friendly working window for a given date based on
 * settings. Used by the calendar header to know how many rows to render.
 */
export function dayWindow(dateIso: string): {
  closed: boolean;
  open: string;
  close: string;
} {
  const dow = dayOfWeek(dateIso);
  const oh = getSettings().openingHours.find((o) => o.dow === dow);
  if (!oh || oh.closed) return { closed: true, open: "00:00", close: "00:00" };
  return { closed: false, open: oh.open ?? "08:00", close: oh.close ?? "20:00" };
}

/**
 * Calendar grid bounds = the union of every weekday's open/close pair, so all
 * days fit in the same vertical range.
 */
export function weekWindow(): { open: string; close: string } {
  const settings = getSettings();
  let min = 24 * 60;
  let max = 0;
  for (const oh of settings.openingHours) {
    if (oh.closed) continue;
    min = Math.min(min, hmToMin(oh.open ?? "08:00"));
    max = Math.max(max, hmToMin(oh.close ?? "20:00"));
  }
  if (max === 0) {
    min = 8 * 60;
    max = 20 * 60;
  }
  return { open: minToHm(min), close: minToHm(max) };
}
