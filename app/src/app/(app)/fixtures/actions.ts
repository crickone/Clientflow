"use server";

import { revalidatePath } from "next/cache";

import { requireUser } from "@/lib/auth";
import {
  copyPreviousTeamSheetSlots,
  createGaaEvent,
  deleteGaaEvent,
  saveTeamSheet,
  setEventAttendance,
  setEventRsvp,
  updateGaaEvent,
  type SaveTeamSheetSlotInput,
} from "@/lib/gaa/store";
import type {
  GaaEventKind,
  GaaEventStatus,
  GaaHomeAway,
  GaaRsvpStatus,
  GaaTeamSheetStatus,
} from "@/lib/gaa/model";

type ActionResult<T = Record<string, unknown>> = ({ ok: true } & T) | { ok: false; error: string };

export async function createGaaEventAction(input: {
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
}): Promise<ActionResult<{ id: number }>> {
  await requireUser();
  if (!input.squadId) return { ok: false, error: "Select a squad." };
  if (!input.date || !input.startTime) return { ok: false, error: "Date and time are required." };
  const ev = createGaaEvent(input);
  revalidatePath("/fixtures");
  revalidatePath("/squads");
  revalidatePath(`/squads/${input.squadId}`);
  return { ok: true, id: ev.id };
}

export async function updateGaaEventAction(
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
): Promise<ActionResult> {
  await requireUser();
  const ok = updateGaaEvent(eventId, patch);
  if (!ok) return { ok: false, error: "Fixture not found." };
  revalidatePath("/fixtures");
  revalidatePath(`/fixtures/${eventId}`);
  return { ok: true };
}

export async function deleteGaaEventAction(eventId: number): Promise<ActionResult> {
  await requireUser();
  const ok = deleteGaaEvent(eventId);
  if (!ok) return { ok: false, error: "Fixture not found." };
  revalidatePath("/fixtures");
  return { ok: true };
}

export async function coachSetRsvpAction(input: {
  eventId: number;
  clientId: number;
  status: GaaRsvpStatus;
  reason?: string | null;
}): Promise<ActionResult> {
  await requireUser();
  setEventRsvp(input);
  revalidatePath(`/fixtures/${input.eventId}`);
  revalidatePath(`/fixtures/${input.eventId}/team-sheet`);
  return { ok: true };
}

export async function setEventAttendanceAction(input: {
  eventId: number;
  clientId: number;
  attended: boolean;
  minutesPlayed?: number | null;
}): Promise<ActionResult> {
  await requireUser();
  setEventAttendance(input);
  revalidatePath(`/fixtures/${input.eventId}`);
  return { ok: true };
}

export async function saveTeamSheetAction(
  teamSheetId: number,
  eventId: number | null,
  input: {
    title?: string;
    format?: number;
    status?: GaaTeamSheetStatus;
    tacticalNotes?: string | null;
    slots?: SaveTeamSheetSlotInput[];
  },
): Promise<ActionResult> {
  await requireUser();
  const saved = saveTeamSheet(teamSheetId, input);
  if (!saved) return { ok: false, error: "Team sheet not found." };
  revalidatePath("/fixtures");
  if (eventId) {
    revalidatePath(`/fixtures/${eventId}`);
    revalidatePath(`/fixtures/${eventId}/team-sheet`);
  }
  return { ok: true };
}

export async function copyPreviousTeamSheetAction(
  teamSheetId: number,
  eventId: number | null,
): Promise<ActionResult> {
  await requireUser();
  const copied = copyPreviousTeamSheetSlots(teamSheetId);
  if (!copied) return { ok: false, error: "Team sheet not found." };
  if (eventId) {
    revalidatePath(`/fixtures/${eventId}/team-sheet`);
  }
  return { ok: true };
}
