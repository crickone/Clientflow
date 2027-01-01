"use server";

import { revalidatePath } from "next/cache";

import { requireUser } from "@/lib/auth";
import {
  assignToSquad,
  createSquad,
  deleteSquad,
  removeSquadMember,
  updateSquad,
  upsertSquadMember,
} from "@/lib/gaa/store";
import type {
  GaaAvailabilityStatus,
  GaaCode,
  GaaPositionGroup,
  GaaPreferredSide,
} from "@/lib/gaa/model";

type ActionResult<T = Record<string, unknown>> = ({ ok: true } & T) | { ok: false; error: string };

export async function createSquadAction(input: {
  name: string;
  code: GaaCode;
  ageGroup?: string | null;
  season?: string | null;
  defaultFormat?: number;
  primaryColour?: string | null;
  secondaryColour?: string | null;
}): Promise<ActionResult<{ id: number }>> {
  await requireUser();
  if (!input.name.trim()) return { ok: false, error: "Squad name is required." };
  const created = createSquad(input);
  revalidatePath("/squads");
  return { ok: true, id: created.id };
}

export async function updateSquadAction(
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
): Promise<ActionResult> {
  await requireUser();
  const ok = updateSquad(squadId, patch);
  if (!ok) return { ok: false, error: "Squad not found." };
  revalidatePath("/squads");
  revalidatePath(`/squads/${squadId}`);
  return { ok: true };
}

export async function deleteSquadAction(squadId: number): Promise<ActionResult> {
  await requireUser();
  const ok = deleteSquad(squadId);
  if (!ok) return { ok: false, error: "Squad not found." };
  revalidatePath("/squads");
  return { ok: true };
}

export async function upsertSquadMemberAction(input: {
  squadId: number;
  clientId: number;
  primaryPosition?: string | null;
  secondaryPosition?: string | null;
  positionGroup?: GaaPositionGroup | null;
  defaultJersey?: number | null;
  preferredSide?: GaaPreferredSide | null;
  availabilityStatus?: GaaAvailabilityStatus;
  availabilityNote?: string | null;
}): Promise<ActionResult> {
  await requireUser();
  if (!input.squadId || !input.clientId) return { ok: false, error: "Choose a player first." };
  upsertSquadMember(input);
  revalidatePath("/squads");
  revalidatePath(`/squads/${input.squadId}`);
  revalidatePath("/fixtures");
  return { ok: true };
}

export async function removeSquadMemberAction(squadId: number, clientId: number): Promise<ActionResult> {
  await requireUser();
  removeSquadMember(squadId, clientId);
  revalidatePath("/squads");
  revalidatePath(`/squads/${squadId}`);
  return { ok: true };
}

export async function assignToSquadAction(input: {
  squadId: number;
  kind: "workout_program" | "circuit" | "nutrition_plan";
  targetId: number;
  positionGroup?: GaaPositionGroup | null;
  startWeek?: number;
}): Promise<ActionResult<{ assignedCount: number; alreadyAssignedCount: number; totalTargeted: number }>> {
  await requireUser();
  if (!input.squadId || !input.targetId) return { ok: false, error: "Select a squad and item to assign." };
  const res = await assignToSquad(input);
  revalidatePath(`/squads/${input.squadId}`);
  return { ok: true, ...res };
}
