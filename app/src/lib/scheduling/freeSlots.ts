/**
 * PURE: which free slots go in a message to a lead. No DB, no `server-only`.
 *
 * Which times are free is the Booking rules' answer (./bookingRules `offer`,
 * run over the lead engine's window by ./availability). This module only
 * picks a few of them to put in front of a person.
 */

export interface FreeSlot {
  date: string;
  startTime: string;
  endTime: string;
}

/**
 * Pick the slots to actually put in a message. Spreading them over different
 * days beats offering 18:00, 18:15 and 18:30 on the same evening — two
 * genuinely different options read as a choice, three near-identical ones read
 * as a machine reciting a diary.
 */
export function spreadSlots(slots: FreeSlot[], count: number): FreeSlot[] {
  const byDay = new Map<string, FreeSlot[]>();
  for (const s of slots) {
    const list = byDay.get(s.date);
    if (list) list.push(s);
    else byDay.set(s.date, [s]);
  }
  const picked: FreeSlot[] = [];
  // One per day in date order, then a second pass for the remainder, so a
  // tenant with only one open day still gets `count` offers.
  for (let round = 0; picked.length < count && round < 8; round++) {
    let addedThisRound = false;
    for (const list of byDay.values()) {
      if (picked.length >= count) break;
      const next = list[round];
      if (!next) continue;
      picked.push(next);
      addedThisRound = true;
    }
    if (!addedThisRound) break;
  }
  return picked.sort((a, b) => (a.date + a.startTime).localeCompare(b.date + b.startTime));
}
