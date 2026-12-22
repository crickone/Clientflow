import "server-only";

import { and, asc, desc, eq, inArray } from "drizzle-orm";

import {
  assignClientCircuit,
  assignClientNutritionPlan,
  assignClientWorkoutProgram,
  unassignClientCircuit,
  unassignClientNutritionPlan,
  unassignClientWorkoutProgram,
  type TriggerNotifier,
} from "@/lib/coaching/assignments";
import { db } from "@/lib/db";
import {
  clients,
  gaaEventRsvps,
  gaaEvents,
  gaaSquadMembers,
  gaaSquads,
  gaaTeamSheets,
  gaaTeamSheetSlots,
  type GaaEvent,
  type GaaSquad,
} from "@/lib/db/schema";
import {
  normaliseGaaFormat,
  type GaaAvailabilityStatus,
  type GaaCode,
  type GaaEventKind,
  type GaaEventStatus,
  type GaaFormat,
  type GaaHomeAway,
  type GaaPositionGroup,
  type GaaPreferredSide,
  type GaaRoleBadge,
  type GaaRsvpStatus,
  type GaaTeamSheetStatus,
} from "./model";

/**
 * GAA Squads, Fixtures & Team Sheets (CONTEXT.md): the single server seam for
 * multi-squad club rosters, matches/pitch training sessions, player RSVPs,
 * injury flags, 1–15 pitch team sheets, and bulk squad coaching assignments.
 */

export interface SquadSummary extends GaaSquad {
  memberCount: number;
  fitCount: number;
  doubtfulCount: number;
  injuredCount: number;
  nextEvent: GaaEvent | null;
}

export interface SquadMemberView {
  id: number;
  squadId: number;
  clientId: number;
  firstName: string;
  lastName: string;
  fullName: string;
  phone: string;
  email: string | null;
  primaryPosition: string | null;
  secondaryPosition: string | null;
  positionGroup: GaaPositionGroup | null;
  defaultJersey: number | null;
  preferredSide: GaaPreferredSide | null;
  availabilityStatus: GaaAvailabilityStatus;
  availabilityNote: string | null;
}

export interface GaaEventView extends GaaEvent {
  squadName: string;
  squadCode: GaaCode;
  rsvpCounts: { in: number; doubtful: number; out: number; pending: number };
  teamSheetId: number | null;
  teamSheetStatus: GaaTeamSheetStatus | null;
}

export interface TeamSheetSlotView {
  slotNumber: number;
  clientId: number | null;
  playerName: string | null;
  customLabel: string | null;
  roleBadge: GaaRoleBadge | null;
  note: string | null;
  availabilityStatus: GaaAvailabilityStatus | null;
  rsvpStatus: GaaRsvpStatus | null;
}

export interface TeamSheetView {
  id: number;
  squadId: number;
  squadName: string;
  squadCode: GaaCode;
  primaryColour: string | null;
  secondaryColour: string | null;
  eventId: number | null;
  event: GaaEvent | null;
  title: string;
  format: GaaFormat;
  status: GaaTeamSheetStatus;
  publishedAt: number | null;
  tacticalNotes: string | null;
  slots: TeamSheetSlotView[];
}

// ── Squads ────────────────────────────────────────────────────────────────────

export function listSquads(opts: { includeArchived?: boolean } = {}): SquadSummary[] {
  const squads = opts.includeArchived
    ? db.select().from(gaaSquads).orderBy(asc(gaaSquads.name)).all()
    : db.select().from(gaaSquads).where(eq(gaaSquads.isArchived, false)).orderBy(asc(gaaSquads.name)).all();
  if (squads.length === 0) return [];

  const squadIds = squads.map((s) => s.id);
  const members = db
    .select({
      squadId: gaaSquadMembers.squadId,
      availabilityStatus: gaaSquadMembers.availabilityStatus,
    })
    .from(gaaSquadMembers)
    .where(inArray(gaaSquadMembers.squadId, squadIds))
    .all();

  const today = new Date().toISOString().slice(0, 10);
  const events = db
    .select()
    .from(gaaEvents)
    .where(and(inArray(gaaEvents.squadId, squadIds), eq(gaaEvents.status, "scheduled")))
    .orderBy(asc(gaaEvents.date), asc(gaaEvents.startTime))
    .all();

  return squads.map((s) => {
    const ms = members.filter((m) => m.squadId === s.id);
    const nextEvent = events.find((e) => e.squadId === s.id && e.date >= today) ?? null;
    return {
      ...s,
      memberCount: ms.length,
      fitCount: ms.filter((m) => m.availabilityStatus === "fit").length,
      doubtfulCount: ms.filter((m) => m.availabilityStatus === "doubtful").length,
      injuredCount: ms.filter((m) => m.availabilityStatus === "injured" || m.availabilityStatus === "unavailable").length,
      nextEvent,
    };
  });
}

export function getSquad(squadId: number): GaaSquad | null {
  return db.select().from(gaaSquads).where(eq(gaaSquads.id, squadId)).get() ?? null;
}

export function createSquad(input: {
  name: string;
  code?: GaaCode;
  ageGroup?: string | null;
  season?: string | null;
  defaultFormat?: number;
  primaryColour?: string | null;
  secondaryColour?: string | null;
}): GaaSquad {
  const now = Date.now();
  const [row] = db
    .insert(gaaSquads)
    .values({
      name: input.name.trim() || "New Squad",
      code: input.code ?? "hurling",
      ageGroup: input.ageGroup?.trim() || null,
      season: input.season?.trim() || String(new Date().getFullYear()),
      defaultFormat: normaliseGaaFormat(input.defaultFormat),
      primaryColour: input.primaryColour?.trim() || null,
      secondaryColour: input.secondaryColour?.trim() || null,
      isArchived: false,
      createdAt: now,
      updatedAt: now,
    })
    .returning()
    .all();
  return row;
}

export function updateSquad(
  squadId: number,
  patch: Partial<{
    name: string;
    code: GaaCode;
    ageGroup: string | null;
    season: string | null;
    defaultFormat: number;
    primaryColour: string | null;
    secondaryColour: string | null;
    isArchived: boolean;
  }>,
): boolean {
  const res = db
    .update(gaaSquads)
    .set({
      ...(patch.name !== undefined ? { name: patch.name.trim() || "Squad" } : {}),
      ...(patch.code !== undefined ? { code: patch.code } : {}),
      ...(patch.ageGroup !== undefined ? { ageGroup: patch.ageGroup?.trim() || null } : {}),
      ...(patch.season !== undefined ? { season: patch.season?.trim() || null } : {}),
      ...(patch.defaultFormat !== undefined ? { defaultFormat: normaliseGaaFormat(patch.defaultFormat) } : {}),
      ...(patch.primaryColour !== undefined ? { primaryColour: patch.primaryColour?.trim() || null } : {}),
      ...(patch.secondaryColour !== undefined ? { secondaryColour: patch.secondaryColour?.trim() || null } : {}),
      ...(patch.isArchived !== undefined ? { isArchived: patch.isArchived } : {}),
      updatedAt: Date.now(),
    })
    .where(eq(gaaSquads.id, squadId))
    .run();
  return res.changes > 0;
}

export function deleteSquad(squadId: number): boolean {
  return db.delete(gaaSquads).where(eq(gaaSquads.id, squadId)).run().changes > 0;
}

// ── Squad Members ─────────────────────────────────────────────────────────────

export function listSquadMembers(squadId: number): SquadMemberView[] {
  const rows = db
    .select({
      id: gaaSquadMembers.id,
      squadId: gaaSquadMembers.squadId,
      clientId: gaaSquadMembers.clientId,
      firstName: clients.firstName,
      lastName: clients.lastName,
      phone: clients.phone,
      email: clients.email,
      primaryPosition: gaaSquadMembers.primaryPosition,
      secondaryPosition: gaaSquadMembers.secondaryPosition,
      positionGroup: gaaSquadMembers.positionGroup,
      defaultJersey: gaaSquadMembers.defaultJersey,
      preferredSide: gaaSquadMembers.preferredSide,
      availabilityStatus: gaaSquadMembers.availabilityStatus,
      availabilityNote: gaaSquadMembers.availabilityNote,
    })
    .from(gaaSquadMembers)
    .innerJoin(clients, eq(clients.id, gaaSquadMembers.clientId))
    .where(eq(gaaSquadMembers.squadId, squadId))
    .orderBy(asc(gaaSquadMembers.defaultJersey), asc(clients.firstName), asc(clients.lastName))
    .all();

  return rows.map((r) => ({
    ...r,
    fullName: `${r.firstName} ${r.lastName}`.trim(),
  }));
}

export function listClientSquads(clientId: number): Array<GaaSquad & { availabilityStatus: GaaAvailabilityStatus; positionGroup: GaaPositionGroup | null }> {
  return db
    .select({
      id: gaaSquads.id,
      name: gaaSquads.name,
      code: gaaSquads.code,
      ageGroup: gaaSquads.ageGroup,
      season: gaaSquads.season,
      defaultFormat: gaaSquads.defaultFormat,
      primaryColour: gaaSquads.primaryColour,
      secondaryColour: gaaSquads.secondaryColour,
      isArchived: gaaSquads.isArchived,
      createdAt: gaaSquads.createdAt,
      updatedAt: gaaSquads.updatedAt,
      availabilityStatus: gaaSquadMembers.availabilityStatus,
      positionGroup: gaaSquadMembers.positionGroup,
    })
    .from(gaaSquadMembers)
    .innerJoin(gaaSquads, eq(gaaSquads.id, gaaSquadMembers.squadId))
    .where(and(eq(gaaSquadMembers.clientId, clientId), eq(gaaSquads.isArchived, false)))
    .orderBy(asc(gaaSquads.name))
    .all();
}

export function upsertSquadMember(input: {
  squadId: number;
  clientId: number;
  primaryPosition?: string | null;
  secondaryPosition?: string | null;
  positionGroup?: GaaPositionGroup | null;
  defaultJersey?: number | null;
  preferredSide?: GaaPreferredSide | null;
  availabilityStatus?: GaaAvailabilityStatus;
  availabilityNote?: string | null;
}): void {
  const existing = db
    .select({ id: gaaSquadMembers.id })
    .from(gaaSquadMembers)
    .where(and(eq(gaaSquadMembers.squadId, input.squadId), eq(gaaSquadMembers.clientId, input.clientId)))
    .get();

  if (existing) {
    db.update(gaaSquadMembers)
      .set({
        ...(input.primaryPosition !== undefined ? { primaryPosition: input.primaryPosition?.trim() || null } : {}),
        ...(input.secondaryPosition !== undefined ? { secondaryPosition: input.secondaryPosition?.trim() || null } : {}),
        ...(input.positionGroup !== undefined ? { positionGroup: input.positionGroup } : {}),
        ...(input.defaultJersey !== undefined ? { defaultJersey: input.defaultJersey } : {}),
        ...(input.preferredSide !== undefined ? { preferredSide: input.preferredSide } : {}),
        ...(input.availabilityStatus !== undefined ? { availabilityStatus: input.availabilityStatus } : {}),
        ...(input.availabilityNote !== undefined ? { availabilityNote: input.availabilityNote?.trim() || null } : {}),
      })
      .where(eq(gaaSquadMembers.id, existing.id))
      .run();
    return;
  }

  db.insert(gaaSquadMembers)
    .values({
      squadId: input.squadId,
      clientId: input.clientId,
      primaryPosition: input.primaryPosition?.trim() || null,
      secondaryPosition: input.secondaryPosition?.trim() || null,
      positionGroup: input.positionGroup ?? null,
      defaultJersey: input.defaultJersey ?? null,
      preferredSide: input.preferredSide ?? null,
      availabilityStatus: input.availabilityStatus ?? "fit",
      availabilityNote: input.availabilityNote?.trim() || null,
      addedAt: Date.now(),
    })
    .run();
}

export function removeSquadMember(squadId: number, clientId: number): boolean {
  return (
    db
      .delete(gaaSquadMembers)
      .where(and(eq(gaaSquadMembers.squadId, squadId), eq(gaaSquadMembers.clientId, clientId)))
      .run().changes > 0
  );
}

/**
 * Bulk assign a workout program, standalone circuit, or nutrition plan to every
 * player in a squad (optionally filtered by position group). Delegates every
 * player write through the canonical Coaching assignments seam.
 */
export async function assignToSquad(input: {
  squadId: number;
  kind: "workout_program" | "circuit" | "nutrition_plan";
  targetId: number;
  positionGroup?: GaaPositionGroup | null;
  startWeek?: number | null;
  notify?: TriggerNotifier;
}): Promise<{ assignedCount: number; alreadyAssignedCount: number; totalTargeted: number }> {
  const members = listSquadMembers(input.squadId).filter((m) =>
    input.positionGroup ? m.positionGroup === input.positionGroup : true,
  );
  let assignedCount = 0;
  let alreadyAssignedCount = 0;

  for (const m of members) {
    if (input.kind === "workout_program") {
      const res = await assignClientWorkoutProgram(m.clientId, input.targetId, {
        startWeek: input.startWeek,
        notify: input.notify,
      });
      if (res.ok) {
        if (res.alreadyAssigned) alreadyAssignedCount++;
        else assignedCount++;
      }
    } else if (input.kind === "circuit") {
      const res = await assignClientCircuit(m.clientId, input.targetId, { notify: input.notify });
      if (res.alreadyAssigned) alreadyAssignedCount++;
      else assignedCount++;
    } else {
      const res = await assignClientNutritionPlan(m.clientId, input.targetId, { notify: input.notify });
      if (res.alreadyAssigned) alreadyAssignedCount++;
      else assignedCount++;
    }
  }
  return { assignedCount, alreadyAssignedCount, totalTargeted: members.length };
}

/**
 * Bulk remove a workout program, standalone circuit, or nutrition plan from
 * every player in a squad (optionally filtered by position group).
 */
export function unassignFromSquad(input: {
  squadId: number;
  kind: "workout_program" | "circuit" | "nutrition_plan";
  targetId: number;
  positionGroup?: GaaPositionGroup | null;
}): { removedCount: number; notAssignedCount: number; totalTargeted: number } {
  const members = listSquadMembers(input.squadId).filter((m) =>
    input.positionGroup ? m.positionGroup === input.positionGroup : true,
  );
  let removedCount = 0;
  let notAssignedCount = 0;

  for (const m of members) {
    const res =
      input.kind === "workout_program"
        ? unassignClientWorkoutProgram(m.clientId, input.targetId)
        : input.kind === "circuit"
          ? unassignClientCircuit(m.clientId, input.targetId)
          : unassignClientNutritionPlan(m.clientId, input.targetId);
    if (res.removed) removedCount++;
    else notAssignedCount++;
  }
  return { removedCount, notAssignedCount, totalTargeted: members.length };
}

// ── Fixtures & Pitch Training Sessions ────────────────────────────────────────

export function listGaaEvents(opts: {
  squadId?: number;
  kind?: GaaEventKind;
  limit?: number;
} = {}): GaaEventView[] {
  const conds = [];
  if (opts.squadId) conds.push(eq(gaaEvents.squadId, opts.squadId));
  if (opts.kind) conds.push(eq(gaaEvents.kind, opts.kind));

  const rows = db
    .select({
      event: gaaEvents,
      squadName: gaaSquads.name,
      squadCode: gaaSquads.code,
    })
    .from(gaaEvents)
    .innerJoin(gaaSquads, eq(gaaSquads.id, gaaEvents.squadId))
    .where(conds.length ? and(...conds) : undefined)
    .orderBy(desc(gaaEvents.date), desc(gaaEvents.startTime))
    .limit(opts.limit ?? 100)
    .all();

  if (rows.length === 0) return [];
  const eventIds = rows.map((r) => r.event.id);
  const squadIds = [...new Set(rows.map((r) => r.event.squadId))];

  const rsvps = db
    .select({ eventId: gaaEventRsvps.eventId, status: gaaEventRsvps.status })
    .from(gaaEventRsvps)
    .where(inArray(gaaEventRsvps.eventId, eventIds))
    .all();

  const members = db
    .select({ squadId: gaaSquadMembers.squadId })
    .from(gaaSquadMembers)
    .where(inArray(gaaSquadMembers.squadId, squadIds))
    .all();

  const sheets = db
    .select({ id: gaaTeamSheets.id, eventId: gaaTeamSheets.eventId, status: gaaTeamSheets.status })
    .from(gaaTeamSheets)
    .where(inArray(gaaTeamSheets.eventId, eventIds))
    .all();

  const memberCountBySquad = new Map<number, number>();
  for (const m of members) memberCountBySquad.set(m.squadId, (memberCountBySquad.get(m.squadId) ?? 0) + 1);
  const sheetByEvent = new Map(sheets.filter((s) => s.eventId != null).map((s) => [s.eventId!, s]));

  return rows.map(({ event, squadName, squadCode }) => {
    const evRsvps = rsvps.filter((r) => r.eventId === event.id);
    const inCount = evRsvps.filter((r) => r.status === "in").length;
    const doubtfulCount = evRsvps.filter((r) => r.status === "doubtful").length;
    const outCount = evRsvps.filter((r) => r.status === "out").length;
    const squadSize = memberCountBySquad.get(event.squadId) ?? 0;
    const sheet = sheetByEvent.get(event.id);
    return {
      ...event,
      squadName,
      squadCode,
      rsvpCounts: {
        in: inCount,
        doubtful: doubtfulCount,
        out: outCount,
        pending: Math.max(0, squadSize - inCount - doubtfulCount - outCount),
      },
      teamSheetId: sheet?.id ?? null,
      teamSheetStatus: sheet?.status ?? null,
    };
  });
}

export function getGaaEvent(eventId: number): GaaEventView | null {
  const row = db
    .select({
      event: gaaEvents,
      squadName: gaaSquads.name,
      squadCode: gaaSquads.code,
    })
    .from(gaaEvents)
    .innerJoin(gaaSquads, eq(gaaSquads.id, gaaEvents.squadId))
    .where(eq(gaaEvents.id, eventId))
    .get();
  if (!row) return null;

  const evRsvps = db
    .select({ status: gaaEventRsvps.status })
    .from(gaaEventRsvps)
    .where(eq(gaaEventRsvps.eventId, eventId))
    .all();
  const squadSize = db
    .select({ id: gaaSquadMembers.id })
    .from(gaaSquadMembers)
    .where(eq(gaaSquadMembers.squadId, row.event.squadId))
    .all().length;
  const sheet = db
    .select({ id: gaaTeamSheets.id, status: gaaTeamSheets.status })
    .from(gaaTeamSheets)
    .where(eq(gaaTeamSheets.eventId, eventId))
    .get();

  const inCount = evRsvps.filter((r) => r.status === "in").length;
  const doubtfulCount = evRsvps.filter((r) => r.status === "doubtful").length;
  const outCount = evRsvps.filter((r) => r.status === "out").length;
  return {
    ...row.event,
    squadName: row.squadName,
    squadCode: row.squadCode,
    rsvpCounts: {
      in: inCount,
      doubtful: doubtfulCount,
      out: outCount,
      pending: Math.max(0, squadSize - inCount - doubtfulCount - outCount),
    },
    teamSheetId: sheet?.id ?? null,
    teamSheetStatus: sheet?.status ?? null,
  };
}

export function createGaaEvent(input: {
  squadId: number;
  kind: GaaEventKind;
  title?: string;
  opponent?: string | null;
  competition?: string | null;
  homeAway?: GaaHomeAway;
  date: string;
  startTime: string;
  meetTime?: string | null;
  venueName?: string | null;
  venueAddress?: string | null;
  venueEircode?: string | null;
  venueMapsUrl?: string | null;
  notes?: string | null;
}): GaaEvent {
  const now = Date.now();
  const squad = getSquad(input.squadId);
  const autoTitle =
    input.title?.trim() ||
    (input.kind === "match" && input.opponent?.trim()
      ? `${squad?.name ?? "Match"} vs ${input.opponent.trim()}`
      : `${squad?.name ?? "Squad"} ${input.kind === "match" ? "Match" : "Training"}`);

  const [row] = db
    .insert(gaaEvents)
    .values({
      squadId: input.squadId,
      kind: input.kind,
      title: autoTitle,
      opponent: input.opponent?.trim() || null,
      competition: input.competition?.trim() || null,
      homeAway: input.homeAway ?? "home",
      date: input.date,
      startTime: input.startTime,
      meetTime: input.meetTime?.trim() || null,
      venueName: input.venueName?.trim() || null,
      venueAddress: input.venueAddress?.trim() || null,
      venueEircode: input.venueEircode?.trim() || null,
      venueMapsUrl: input.venueMapsUrl?.trim() || null,
      notes: input.notes?.trim() || null,
      status: "scheduled",
      createdAt: now,
      updatedAt: now,
    })
    .returning()
    .all();
  return row;
}

export function updateGaaEvent(
  eventId: number,
  patch: Partial<{
    title: string;
    opponent: string | null;
    competition: string | null;
    homeAway: GaaHomeAway;
    date: string;
    startTime: string;
    meetTime: string | null;
    venueName: string | null;
    venueAddress: string | null;
    venueEircode: string | null;
    venueMapsUrl: string | null;
    notes: string | null;
    status: GaaEventStatus;
    ourGoals: number | null;
    ourPoints: number | null;
    oppGoals: number | null;
    oppPoints: number | null;
  }>,
): boolean {
  const res = db
    .update(gaaEvents)
    .set({
      ...(patch.title !== undefined ? { title: patch.title.trim() || "Fixture" } : {}),
      ...(patch.opponent !== undefined ? { opponent: patch.opponent?.trim() || null } : {}),
      ...(patch.competition !== undefined ? { competition: patch.competition?.trim() || null } : {}),
      ...(patch.homeAway !== undefined ? { homeAway: patch.homeAway } : {}),
      ...(patch.date !== undefined ? { date: patch.date } : {}),
      ...(patch.startTime !== undefined ? { startTime: patch.startTime } : {}),
      ...(patch.meetTime !== undefined ? { meetTime: patch.meetTime?.trim() || null } : {}),
      ...(patch.venueName !== undefined ? { venueName: patch.venueName?.trim() || null } : {}),
      ...(patch.venueAddress !== undefined ? { venueAddress: patch.venueAddress?.trim() || null } : {}),
      ...(patch.venueEircode !== undefined ? { venueEircode: patch.venueEircode?.trim() || null } : {}),
      ...(patch.venueMapsUrl !== undefined ? { venueMapsUrl: patch.venueMapsUrl?.trim() || null } : {}),
      ...(patch.notes !== undefined ? { notes: patch.notes?.trim() || null } : {}),
      ...(patch.status !== undefined ? { status: patch.status } : {}),
      ...(patch.ourGoals !== undefined ? { ourGoals: patch.ourGoals } : {}),
      ...(patch.ourPoints !== undefined ? { ourPoints: patch.ourPoints } : {}),
      ...(patch.oppGoals !== undefined ? { oppGoals: patch.oppGoals } : {}),
      ...(patch.oppPoints !== undefined ? { oppPoints: patch.oppPoints } : {}),
      updatedAt: Date.now(),
    })
    .where(eq(gaaEvents.id, eventId))
    .run();
  return res.changes > 0;
}

export function deleteGaaEvent(eventId: number): boolean {
  return db.delete(gaaEvents).where(eq(gaaEvents.id, eventId)).run().changes > 0;
}

// ── Player RSVPs & Availability ───────────────────────────────────────────────

export function setEventRsvp(input: {
  eventId: number;
  clientId: number;
  status: GaaRsvpStatus;
  reason?: string | null;
}): void {
  const now = Date.now();
  db.insert(gaaEventRsvps)
    .values({
      eventId: input.eventId,
      clientId: input.clientId,
      status: input.status,
      reason: input.reason?.trim().slice(0, 200) || null,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [gaaEventRsvps.eventId, gaaEventRsvps.clientId],
      set: {
        status: input.status,
        reason: input.reason?.trim().slice(0, 200) || null,
        updatedAt: now,
      },
    })
    .run();
}

export function setEventAttendance(input: {
  eventId: number;
  clientId: number;
  attended: boolean;
  minutesPlayed?: number | null;
}): void {
  const now = Date.now();
  const existing = db
    .select({ id: gaaEventRsvps.id })
    .from(gaaEventRsvps)
    .where(and(eq(gaaEventRsvps.eventId, input.eventId), eq(gaaEventRsvps.clientId, input.clientId)))
    .get();
  if (existing) {
    db.update(gaaEventRsvps)
      .set({
        attended: input.attended,
        ...(input.minutesPlayed !== undefined ? { minutesPlayed: input.minutesPlayed } : {}),
        updatedAt: now,
      })
      .where(eq(gaaEventRsvps.id, existing.id))
      .run();
  } else {
    db.insert(gaaEventRsvps)
      .values({
        eventId: input.eventId,
        clientId: input.clientId,
        status: input.attended ? "in" : "out",
        attended: input.attended,
        minutesPlayed: input.minutesPlayed ?? null,
        updatedAt: now,
      })
      .run();
  }
}

export interface EventRosterRow extends SquadMemberView {
  rsvpStatus: GaaRsvpStatus | null;
  rsvpReason: string | null;
  attended: boolean | null;
  minutesPlayed: number | null;
}

export function listEventAvailability(eventId: number): EventRosterRow[] {
  const ev = db.select({ squadId: gaaEvents.squadId }).from(gaaEvents).where(eq(gaaEvents.id, eventId)).get();
  if (!ev) return [];
  const members = listSquadMembers(ev.squadId);
  const rsvps = db.select().from(gaaEventRsvps).where(eq(gaaEventRsvps.eventId, eventId)).all();
  const byClient = new Map(rsvps.map((r) => [r.clientId, r]));

  return members.map((m) => {
    const r = byClient.get(m.clientId);
    return {
      ...m,
      rsvpStatus: r?.status ?? null,
      rsvpReason: r?.reason ?? null,
      attended: r?.attended ?? null,
      minutesPlayed: r?.minutesPlayed ?? null,
    };
  });
}

export interface ClientGaaEventView extends GaaEvent {
  squadName: string;
  squadCode: GaaCode;
  primaryColour: string | null;
  secondaryColour: string | null;
  isMySquad: boolean;
  myRsvp: GaaRsvpStatus | null;
  myReason: string | null;
  publishedTeamSheetId: number | null;
  publishedTeamSheetTitle: string | null;
  publishedTeamSheetFormat: GaaFormat | null;
  mySelectedSlot: number | null;
  myRoleBadge: GaaRoleBadge | null;
}

export interface ClientPublishedTeamSheetSummary {
  id: number;
  squadId: number;
  squadName: string;
  squadCode: GaaCode;
  primaryColour: string | null;
  secondaryColour: string | null;
  isMySquad: boolean;
  eventId: number | null;
  eventTitle: string | null;
  eventDate: string | null;
  eventStartTime: string | null;
  eventOpponent: string | null;
  eventVenueName: string | null;
  eventCompetition: string | null;
  title: string;
  format: GaaFormat;
  publishedAt: number | null;
  starterCount: number;
  subCount: number;
  mySelectedSlot: number | null;
  myRoleBadge: GaaRoleBadge | null;
}

export interface ListClientGaaEventsOptions {
  limit?: number;
  /** When true (default), unassigned club members see all active club squads' fixtures. */
  includeClubFallback?: boolean;
  /** When true, return fixtures across all active club squads (tagged with `isMySquad`). */
  includeAllClub?: boolean;
  /** When true (default), include completed and postponed fixtures alongside scheduled ones. */
  includeCompleted?: boolean;
}

/**
 * Fixtures & pitch sessions visible to a club member in the Player App.
 *
 * - Players assigned to one or more squads see their squad(s)' events by default
 *   (or all club squads tagged with `isMySquad` when `includeAllClub` is true).
 * - Club members not yet assigned to a specific squad still see all active club
 *   squads' fixtures and published team sheets so app access works immediately.
 */
export function listClientGaaEvents(
  clientId: number,
  limitOrOpts: number | ListClientGaaEventsOptions = 40,
): ClientGaaEventView[] {
  const opts: ListClientGaaEventsOptions =
    typeof limitOrOpts === "number" ? { limit: limitOrOpts } : limitOrOpts;
  const limit = opts.limit ?? 40;
  const includeClubFallback = opts.includeClubFallback ?? true;
  const includeAllClub = opts.includeAllClub ?? false;
  const includeCompleted = opts.includeCompleted ?? true;

  const mySquads = listClientSquads(clientId);
  const mySquadIds = new Set(mySquads.map((s) => s.id));

  let targetSquads: GaaSquad[];
  if (includeAllClub || (mySquads.length === 0 && includeClubFallback)) {
    targetSquads = db
      .select()
      .from(gaaSquads)
      .where(eq(gaaSquads.isArchived, false))
      .orderBy(asc(gaaSquads.name))
      .all();
  } else {
    targetSquads = mySquads;
  }

  if (targetSquads.length === 0) return [];
  const squadIds = targetSquads.map((s) => s.id);
  const squadMap = new Map(targetSquads.map((s) => [s.id, s]));

  const allowedStatuses: GaaEventStatus[] = includeCompleted
    ? ["scheduled", "completed", "postponed"]
    : ["scheduled"];

  const rows = db
    .select()
    .from(gaaEvents)
    .where(and(inArray(gaaEvents.squadId, squadIds), inArray(gaaEvents.status, allowedStatuses)))
    .orderBy(asc(gaaEvents.date), asc(gaaEvents.startTime))
    .limit(limit)
    .all();

  if (rows.length === 0) return [];
  const eventIds = rows.map((r) => r.id);
  const myRsvps = db
    .select()
    .from(gaaEventRsvps)
    .where(and(eq(gaaEventRsvps.clientId, clientId), inArray(gaaEventRsvps.eventId, eventIds)))
    .all();
  const rsvpMap = new Map(myRsvps.map((r) => [r.eventId, r]));

  const publishedSheets = db
    .select({
      id: gaaTeamSheets.id,
      eventId: gaaTeamSheets.eventId,
      title: gaaTeamSheets.title,
      format: gaaTeamSheets.format,
    })
    .from(gaaTeamSheets)
    .where(and(inArray(gaaTeamSheets.eventId, eventIds), eq(gaaTeamSheets.status, "published")))
    .all();
  const sheetByEvent = new Map(
    publishedSheets.filter((s) => s.eventId != null).map((s) => [s.eventId!, s]),
  );

  const sheetIds = publishedSheets.map((s) => s.id);
  const mySlots = sheetIds.length
    ? db
        .select({
          teamSheetId: gaaTeamSheetSlots.teamSheetId,
          slotNumber: gaaTeamSheetSlots.slotNumber,
          roleBadge: gaaTeamSheetSlots.roleBadge,
        })
        .from(gaaTeamSheetSlots)
        .where(
          and(
            inArray(gaaTeamSheetSlots.teamSheetId, sheetIds),
            eq(gaaTeamSheetSlots.clientId, clientId),
          ),
        )
        .all()
    : [];
  const mySlotBySheet = new Map(mySlots.map((s) => [s.teamSheetId, s]));

  return rows.map((ev) => {
    const sq = squadMap.get(ev.squadId);
    const r = rsvpMap.get(ev.id);
    const sheet = sheetByEvent.get(ev.id);
    const mySlot = sheet ? mySlotBySheet.get(sheet.id) : undefined;
    return {
      ...ev,
      squadName: sq?.name ?? "Squad",
      squadCode: sq?.code ?? "hurling",
      primaryColour: sq?.primaryColour ?? null,
      secondaryColour: sq?.secondaryColour ?? null,
      isMySquad: mySquadIds.has(ev.squadId),
      myRsvp: r?.status ?? null,
      myReason: r?.reason ?? null,
      publishedTeamSheetId: sheet?.id ?? null,
      publishedTeamSheetTitle: sheet?.title ?? null,
      publishedTeamSheetFormat: sheet ? normaliseGaaFormat(sheet.format) : null,
      mySelectedSlot: mySlot?.slotNumber ?? null,
      myRoleBadge: mySlot?.roleBadge ?? null,
    };
  });
}

/**
 * Published team sheets visible to a club member in the Player App.
 * Never returns draft team sheets; includes active non-archived squads in this club.
 */
export function listClientPublishedTeamSheets(
  clientId: number,
  opts: { includeAllClub?: boolean; limit?: number } = {},
): ClientPublishedTeamSheetSummary[] {
  const limit = opts.limit ?? 30;
  const mySquads = listClientSquads(clientId);
  const mySquadIds = new Set(mySquads.map((s) => s.id));

  const targetSquads =
    opts.includeAllClub || mySquads.length === 0
      ? db
          .select()
          .from(gaaSquads)
          .where(eq(gaaSquads.isArchived, false))
          .orderBy(asc(gaaSquads.name))
          .all()
      : mySquads;

  if (targetSquads.length === 0) return [];
  const squadIds = targetSquads.map((s) => s.id);
  const squadMap = new Map(targetSquads.map((s) => [s.id, s]));

  const sheets = db
    .select()
    .from(gaaTeamSheets)
    .where(and(inArray(gaaTeamSheets.squadId, squadIds), eq(gaaTeamSheets.status, "published")))
    .orderBy(desc(gaaTeamSheets.publishedAt), desc(gaaTeamSheets.updatedAt))
    .limit(limit)
    .all();

  if (sheets.length === 0) return [];

  const eventIds = sheets.map((s) => s.eventId).filter((id): id is number => id != null);
  const events = eventIds.length
    ? db.select().from(gaaEvents).where(inArray(gaaEvents.id, eventIds)).all()
    : [];
  const eventMap = new Map(events.map((e) => [e.id, e]));

  const sheetIds = sheets.map((s) => s.id);
  const allSlots = db
    .select({
      teamSheetId: gaaTeamSheetSlots.teamSheetId,
      slotNumber: gaaTeamSheetSlots.slotNumber,
      clientId: gaaTeamSheetSlots.clientId,
      roleBadge: gaaTeamSheetSlots.roleBadge,
    })
    .from(gaaTeamSheetSlots)
    .where(inArray(gaaTeamSheetSlots.teamSheetId, sheetIds))
    .all();

  return sheets.map((sheet) => {
    const sq = squadMap.get(sheet.squadId);
    const ev = sheet.eventId != null ? (eventMap.get(sheet.eventId) ?? null) : null;
    const fmt = normaliseGaaFormat(sheet.format);
    const firstSub = fmt === 9 ? 10 : 16;
    const slots = allSlots.filter((s) => s.teamSheetId === sheet.id);
    const starterCount = slots.filter((s) => s.slotNumber < firstSub).length;
    const subCount = slots.filter((s) => s.slotNumber >= firstSub).length;
    const mine = slots.find((s) => s.clientId === clientId) ?? null;
    return {
      id: sheet.id,
      squadId: sheet.squadId,
      squadName: sq?.name ?? "Squad",
      squadCode: sq?.code ?? "hurling",
      primaryColour: sq?.primaryColour ?? null,
      secondaryColour: sq?.secondaryColour ?? null,
      isMySquad: mySquadIds.has(sheet.squadId),
      eventId: sheet.eventId,
      eventTitle: ev?.title ?? null,
      eventDate: ev?.date ?? null,
      eventStartTime: ev?.startTime ?? null,
      eventOpponent: ev?.opponent ?? null,
      eventVenueName: ev?.venueName ?? null,
      eventCompetition: ev?.competition ?? null,
      title: sheet.title,
      format: fmt,
      publishedAt: sheet.publishedAt,
      starterCount,
      subCount,
      mySelectedSlot: mine?.slotNumber ?? null,
      myRoleBadge: mine?.roleBadge ?? null,
    };
  });
}

// ── GAA 1–15 Team Sheets ──────────────────────────────────────────────────────

export function getOrCreateTeamSheetForEvent(eventId: number): TeamSheetView | null {
  const ev = db.select().from(gaaEvents).where(eq(gaaEvents.id, eventId)).get();
  if (!ev) return null;
  const existing = db.select({ id: gaaTeamSheets.id }).from(gaaTeamSheets).where(eq(gaaTeamSheets.eventId, eventId)).get();
  if (existing) return getTeamSheet(existing.id);

  const squad = getSquad(ev.squadId);
  const now = Date.now();
  const [created] = db
    .insert(gaaTeamSheets)
    .values({
      squadId: ev.squadId,
      eventId: ev.id,
      title: ev.title,
      format: normaliseGaaFormat(squad?.defaultFormat),
      status: "draft",
      createdAt: now,
      updatedAt: now,
    })
    .returning()
    .all();
  return getTeamSheet(created.id);
}

export function getTeamSheet(teamSheetId: number): TeamSheetView | null {
  const sheet = db.select().from(gaaTeamSheets).where(eq(gaaTeamSheets.id, teamSheetId)).get();
  if (!sheet) return null;
  const squad = getSquad(sheet.squadId);
  if (!squad) return null;
  const event = sheet.eventId
    ? (db.select().from(gaaEvents).where(eq(gaaEvents.id, sheet.eventId)).get() ?? null)
    : null;

  const slotRows = db
    .select()
    .from(gaaTeamSheetSlots)
    .where(eq(gaaTeamSheetSlots.teamSheetId, sheet.id))
    .orderBy(asc(gaaTeamSheetSlots.slotNumber))
    .all();

  const members = listSquadMembers(sheet.squadId);
  const memberByClient = new Map(members.map((m) => [m.clientId, m]));

  // Also fetch any client assigned to a slot who isn't on the squad roster yet
  const missingClientIds = slotRows
    .map((s) => s.clientId)
    .filter((cid): cid is number => cid != null && !memberByClient.has(cid));
  const extraClients = missingClientIds.length
    ? db.select().from(clients).where(inArray(clients.id, missingClientIds)).all()
    : [];
  const extraByClient = new Map(extraClients.map((c) => [c.id, `${c.firstName} ${c.lastName}`.trim()]));

  const rsvps = sheet.eventId
    ? db.select().from(gaaEventRsvps).where(eq(gaaEventRsvps.eventId, sheet.eventId)).all()
    : [];
  const rsvpByClient = new Map(rsvps.map((r) => [r.clientId, r.status]));

  return {
    id: sheet.id,
    squadId: sheet.squadId,
    squadName: squad.name,
    squadCode: squad.code,
    primaryColour: squad.primaryColour,
    secondaryColour: squad.secondaryColour,
    eventId: sheet.eventId,
    event,
    title: sheet.title,
    format: normaliseGaaFormat(sheet.format),
    status: sheet.status,
    publishedAt: sheet.publishedAt,
    tacticalNotes: sheet.tacticalNotes,
    slots: slotRows.map((s) => {
      const m = s.clientId != null ? memberByClient.get(s.clientId) : undefined;
      const playerName =
        m?.fullName ??
        (s.clientId != null ? extraByClient.get(s.clientId) ?? null : null) ??
        s.customLabel ??
        null;
      return {
        slotNumber: s.slotNumber,
        clientId: s.clientId,
        playerName,
        customLabel: s.customLabel,
        roleBadge: s.roleBadge,
        note: s.note,
        availabilityStatus: m?.availabilityStatus ?? null,
        rsvpStatus: s.clientId != null ? (rsvpByClient.get(s.clientId) ?? null) : null,
      };
    }),
  };
}

export interface SaveTeamSheetSlotInput {
  slotNumber: number;
  clientId?: number | null;
  customLabel?: string | null;
  roleBadge?: GaaRoleBadge | null;
  note?: string | null;
}

export function saveTeamSheet(
  teamSheetId: number,
  input: {
    title?: string;
    format?: number;
    status?: GaaTeamSheetStatus;
    tacticalNotes?: string | null;
    slots?: SaveTeamSheetSlotInput[];
  },
): TeamSheetView | null {
  const existing = db.select().from(gaaTeamSheets).where(eq(gaaTeamSheets.id, teamSheetId)).get();
  if (!existing) return null;

  const now = Date.now();
  db.transaction((tx) => {
    const nextStatus = input.status ?? existing.status;
    tx.update(gaaTeamSheets)
      .set({
        ...(input.title !== undefined ? { title: input.title.trim() || existing.title } : {}),
        ...(input.format !== undefined ? { format: normaliseGaaFormat(input.format) } : {}),
        status: nextStatus,
        publishedAt:
          nextStatus === "published" ? (existing.publishedAt ?? now) : null,
        ...(input.tacticalNotes !== undefined ? { tacticalNotes: input.tacticalNotes?.trim() || null } : {}),
        updatedAt: now,
      })
      .where(eq(gaaTeamSheets.id, teamSheetId))
      .run();

    if (input.slots !== undefined) {
      tx.delete(gaaTeamSheetSlots).where(eq(gaaTeamSheetSlots.teamSheetId, teamSheetId)).run();
      // Deduplicate by slotNumber and ensure a client only sits in one slot
      const seenSlots = new Set<number>();
      const seenClients = new Set<number>();
      for (const s of input.slots) {
        const slotNum = Math.floor(s.slotNumber);
        if (!Number.isInteger(slotNum) || slotNum < 1 || slotNum > 40) continue;
        if (seenSlots.has(slotNum)) continue;
        const cid = s.clientId != null && s.clientId > 0 ? s.clientId : null;
        if (cid !== null) {
          if (seenClients.has(cid)) continue;
          seenClients.add(cid);
        }
        const label = s.customLabel?.trim() || null;
        if (cid === null && !label) continue;
        seenSlots.add(slotNum);
        tx.insert(gaaTeamSheetSlots)
          .values({
            teamSheetId,
            slotNumber: slotNum,
            clientId: cid,
            customLabel: label,
            roleBadge: s.roleBadge ?? null,
            note: s.note?.trim() || null,
          })
          .run();
      }
    }
  });

  return getTeamSheet(teamSheetId);
}

/** Copy slots from the most recent other team sheet for this squad (huge time saver for selectors). */
export function copyPreviousTeamSheetSlots(teamSheetId: number): TeamSheetView | null {
  const current = db.select().from(gaaTeamSheets).where(eq(gaaTeamSheets.id, teamSheetId)).get();
  if (!current) return null;

  const others = db
    .select()
    .from(gaaTeamSheets)
    .where(eq(gaaTeamSheets.squadId, current.squadId))
    .orderBy(desc(gaaTeamSheets.updatedAt))
    .all()
    .filter((s) => s.id !== teamSheetId);

  for (const prev of others) {
    const prevSlots = db
      .select()
      .from(gaaTeamSheetSlots)
      .where(eq(gaaTeamSheetSlots.teamSheetId, prev.id))
      .orderBy(asc(gaaTeamSheetSlots.slotNumber))
      .all();
    if (prevSlots.length > 0) {
      return saveTeamSheet(teamSheetId, {
        format: prev.format,
        slots: prevSlots.map((s) => ({
          slotNumber: s.slotNumber,
          clientId: s.clientId,
          customLabel: s.customLabel,
          roleBadge: s.roleBadge,
          note: s.note,
        })),
      });
    }
  }
  return getTeamSheet(teamSheetId);
}

/**
 * Look up a published team sheet for a fixture for any authenticated member of
 * this club tenant (never returns drafts or sheets from archived squads).
 */
export function getClientPublishedTeamSheet(clientId: number, eventId: number): TeamSheetView | null {
  const clientRow = db
    .select({ id: clients.id })
    .from(clients)
    .where(eq(clients.id, clientId))
    .get();
  if (!clientRow) return null;

  const ev = db
    .select({ squadId: gaaEvents.squadId })
    .from(gaaEvents)
    .where(eq(gaaEvents.id, eventId))
    .get();
  if (!ev) return null;

  const squad = db
    .select({ id: gaaSquads.id, isArchived: gaaSquads.isArchived })
    .from(gaaSquads)
    .where(eq(gaaSquads.id, ev.squadId))
    .get();
  if (!squad || squad.isArchived) return null;

  const sheet = db
    .select({ id: gaaTeamSheets.id })
    .from(gaaTeamSheets)
    .where(and(eq(gaaTeamSheets.eventId, eventId), eq(gaaTeamSheets.status, "published")))
    .get();
  if (!sheet) return null;
  return getTeamSheet(sheet.id);
}

export interface SquadTeamSheetListRow {
  id: number;
  squadId: number;
  squadName: string;
  eventId: number | null;
  eventTitle: string | null;
  eventDate: string | null;
  title: string;
  format: GaaFormat;
  status: GaaTeamSheetStatus;
  publishedAt: number | null;
  slotCount: number;
  updatedAt: number;
}

/** List team sheets (both draft and published) for a squad or the entire club. */
export function listSquadTeamSheets(squadId?: number, limit = 40): SquadTeamSheetListRow[] {
  const rows = db
    .select({
      sheet: gaaTeamSheets,
      squadName: gaaSquads.name,
    })
    .from(gaaTeamSheets)
    .innerJoin(gaaSquads, eq(gaaSquads.id, gaaTeamSheets.squadId))
    .where(squadId ? eq(gaaTeamSheets.squadId, squadId) : undefined)
    .orderBy(desc(gaaTeamSheets.updatedAt))
    .limit(limit)
    .all();

  if (rows.length === 0) return [];
  const sheetIds = rows.map((r) => r.sheet.id);
  const eventIds = rows.map((r) => r.sheet.eventId).filter((id): id is number => id != null);

  const slots = db
    .select({ teamSheetId: gaaTeamSheetSlots.teamSheetId })
    .from(gaaTeamSheetSlots)
    .where(inArray(gaaTeamSheetSlots.teamSheetId, sheetIds))
    .all();
  const countBySheet = new Map<number, number>();
  for (const s of slots) countBySheet.set(s.teamSheetId, (countBySheet.get(s.teamSheetId) ?? 0) + 1);

  const events = eventIds.length
    ? db
        .select({ id: gaaEvents.id, title: gaaEvents.title, date: gaaEvents.date })
        .from(gaaEvents)
        .where(inArray(gaaEvents.id, eventIds))
        .all()
    : [];
  const eventById = new Map(events.map((e) => [e.id, e]));

  return rows.map(({ sheet, squadName }) => {
    const ev = sheet.eventId != null ? (eventById.get(sheet.eventId) ?? null) : null;
    return {
      id: sheet.id,
      squadId: sheet.squadId,
      squadName,
      eventId: sheet.eventId,
      eventTitle: ev?.title ?? null,
      eventDate: ev?.date ?? null,
      title: sheet.title,
      format: normaliseGaaFormat(sheet.format),
      status: sheet.status,
      publishedAt: sheet.publishedAt,
      slotCount: countBySheet.get(sheet.id) ?? 0,
      updatedAt: sheet.updatedAt,
    };
  });
}

/** Look up a published team sheet by ID for any authenticated member of this club tenant. */
export function getClientPublishedTeamSheetById(
  clientId: number,
  teamSheetId: number,
): TeamSheetView | null {
  const clientRow = db
    .select({ id: clients.id })
    .from(clients)
    .where(eq(clients.id, clientId))
    .get();
  if (!clientRow) return null;

  const sheet = db
    .select({ id: gaaTeamSheets.id, squadId: gaaTeamSheets.squadId, status: gaaTeamSheets.status })
    .from(gaaTeamSheets)
    .where(eq(gaaTeamSheets.id, teamSheetId))
    .get();
  if (!sheet || sheet.status !== "published") return null;

  const squad = db
    .select({ id: gaaSquads.id, isArchived: gaaSquads.isArchived })
    .from(gaaSquads)
    .where(eq(gaaSquads.id, sheet.squadId))
    .get();
  if (!squad || squad.isArchived) return null;

  return getTeamSheet(sheet.id);
}
