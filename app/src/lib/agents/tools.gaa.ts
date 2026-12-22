import "server-only";

import { eq, like, or } from "drizzle-orm";

import { defineTool, type ToolDefinition } from "@/lib/agents/toolDefinition";
import { tdb, type ToolContext } from "@/lib/agents/toolKit";
import { findByTitle, findOneClient, num, str } from "@/lib/agents/toolLookups";
import { circuits, clients, gaaEvents, gaaSquads, nutritionPlans, workoutPrograms } from "@/lib/db/schema";
import { runWithTenant } from "@/lib/db/tenant";
import {
  firstSubSlotNumber,
  formationLines,
  formatGaaScore,
  normaliseGaaFormat,
  type GaaAvailabilityStatus,
  type GaaCode,
  type GaaEventKind,
  type GaaEventStatus,
  type GaaHomeAway,
  type GaaPositionGroup,
  type GaaPreferredSide,
  type GaaRoleBadge,
  type GaaRsvpStatus,
  type GaaTeamSheetStatus,
} from "@/lib/gaa/model";
import {
  assignToSquad,
  copyPreviousTeamSheetSlots,
  createGaaEvent,
  createSquad,
  deleteGaaEvent,
  deleteSquad,
  getGaaEvent,
  getOrCreateTeamSheetForEvent,
  getSquad,
  getTeamSheet,
  listEventAvailability,
  listGaaEvents,
  listSquadMembers,
  listSquads,
  listSquadTeamSheets,
  removeSquadMember,
  saveTeamSheet,
  setEventAttendance,
  setEventRsvp,
  unassignFromSquad,
  updateGaaEvent,
  updateSquad,
  upsertSquadMember,
  type SaveTeamSheetSlotInput,
} from "@/lib/gaa/store";

/**
 * Full GAA Club control suite for Adonis — layered ON TOP of every existing
 * Adonis tool whenever the tenant's `gaa` module is enabled (gated in
 * chatAgent.ts). Every built-in GAA operation (squads, rosters, injury flags,
 * bulk training assignments, fixtures, pitch training, scorelines, RSVPs,
 * attendance/minutes, and 1–15 matchday team sheets) is readable and editable
 * directly from the chat window.
 */

function resolveSquad(
  ctx: ToolContext,
  input: Record<string, unknown>,
): { id: number; name: string } | { error: string } {
  const db = tdb(ctx);
  const rawId = Number(input.squadId);
  if (Number.isInteger(rawId) && rawId > 0) {
    const row = db
      .select({ id: gaaSquads.id, name: gaaSquads.name })
      .from(gaaSquads)
      .where(eq(gaaSquads.id, rawId))
      .get();
    if (!row) return { error: `No squad with id ${rawId}.` };
    return row;
  }
  const term = String(input.squadName || "").trim();
  if (!term) return { error: "Provide squadId or squadName." };
  const rows = db
    .select({ id: gaaSquads.id, name: gaaSquads.name })
    .from(gaaSquads)
    .where(like(gaaSquads.name, `%${term}%`))
    .limit(10)
    .all();
  const hit = findByTitle(
    rows.map((r) => ({ id: r.id, title: r.name })),
    term,
  );
  if (!hit) return { error: `No squad matching "${term}".` };
  if ("ambiguous" in hit) return { error: `Multiple squads match: ${hit.ambiguous.join(", ")}. Pass squadId.` };
  return { id: hit.id, name: hit.title };
}

function resolveEvent(
  ctx: ToolContext,
  input: Record<string, unknown>,
): { id: number; title: string } | { error: string } {
  const db = tdb(ctx);
  const rawId = Number(input.eventId);
  if (Number.isInteger(rawId) && rawId > 0) {
    const row = db
      .select({ id: gaaEvents.id, title: gaaEvents.title })
      .from(gaaEvents)
      .where(eq(gaaEvents.id, rawId))
      .get();
    if (!row) return { error: `No fixture/session with id ${rawId}.` };
    return row;
  }
  const term = String(input.eventTitle || input.opponent || "").trim();
  if (!term) return { error: "Provide eventId or eventTitle/opponent." };
  const rows = db
    .select({ id: gaaEvents.id, title: gaaEvents.title, date: gaaEvents.date })
    .from(gaaEvents)
    .where(or(like(gaaEvents.title, `%${term}%`), like(gaaEvents.opponent, `%${term}%`)))
    .limit(15)
    .all();
  const dateFilter = str(input.matchDate) || str(input.eventDate);
  const narrowed = dateFilter ? rows.filter((r) => r.date === dateFilter) : rows;
  const pool = narrowed.length > 0 ? narrowed : rows;
  const hit = findByTitle(pool, term);
  if (!hit) return { error: `No fixture matching "${term}".` };
  if ("ambiguous" in hit) {
    return { error: `Multiple fixtures match: ${hit.ambiguous.join(", ")}. Pass eventId.` };
  }
  return hit;
}

function resolvePlayer(
  ctx: ToolContext,
  raw: { clientId?: unknown; clientName?: unknown; playerName?: unknown },
): { id: number; name: string } | { error: string } {
  const db = tdb(ctx);
  const cid = Number(raw.clientId);
  if (Number.isInteger(cid) && cid > 0) {
    const row = db
      .select({ id: clients.id, firstName: clients.firstName, lastName: clients.lastName })
      .from(clients)
      .where(eq(clients.id, cid))
      .get();
    if (!row) return { error: `No player with clientId ${cid}.` };
    return { id: row.id, name: `${row.firstName} ${row.lastName}`.trim() };
  }
  const term = String(raw.clientName || raw.playerName || "").trim();
  if (!term) return { error: "Provide clientId or playerName." };
  const c = findOneClient(db, term);
  if (!c) return { error: `No player matching "${term}".` };
  if ("ambiguous" in c) return { error: `Multiple players match "${term}": ${c.ambiguous.join(", ")}. Pass clientId.` };
  return c;
}

function resolveAssignmentTarget(
  ctx: ToolContext,
  kind: "workout_program" | "circuit" | "nutrition_plan",
  input: Record<string, unknown>,
): { targetId: number; targetTitle: string } | { error: string } {
  const db = tdb(ctx);
  let targetId = Number(input.targetId);
  let targetTitle = str(input.targetTitle) ?? "";

  if (Number.isInteger(targetId) && targetId > 0) {
    return { targetId, targetTitle: targetTitle || `#${targetId}` };
  }
  if (!targetTitle) return { error: "Provide targetId or targetTitle." };

  if (kind === "workout_program") {
    const rows = db
      .select({ id: workoutPrograms.id, title: workoutPrograms.title })
      .from(workoutPrograms)
      .where(like(workoutPrograms.title, `%${targetTitle}%`))
      .limit(10)
      .all();
    const hit = findByTitle(rows, targetTitle);
    if (!hit) return { error: `No workout program matching "${targetTitle}".` };
    if ("ambiguous" in hit) return { error: `Multiple programs match: ${hit.ambiguous.join(", ")}. Pass targetId.` };
    return { targetId: hit.id, targetTitle: hit.title };
  }
  if (kind === "circuit") {
    const rows = db
      .select({ id: circuits.id, title: circuits.name })
      .from(circuits)
      .where(like(circuits.name, `%${targetTitle}%`))
      .limit(10)
      .all();
    const hit = findByTitle(rows, targetTitle);
    if (!hit) return { error: `No circuit matching "${targetTitle}".` };
    if ("ambiguous" in hit) return { error: `Multiple circuits match: ${hit.ambiguous.join(", ")}. Pass targetId.` };
    return { targetId: hit.id, targetTitle: hit.title };
  }
  const rows = db
    .select({ id: nutritionPlans.id, title: nutritionPlans.title })
    .from(nutritionPlans)
    .where(like(nutritionPlans.title, `%${targetTitle}%`))
    .limit(10)
    .all();
  const hit = findByTitle(rows, targetTitle);
  if (!hit) return { error: `No nutrition plan matching "${targetTitle}".` };
  if ("ambiguous" in hit) return { error: `Multiple nutrition plans match: ${hit.ambiguous.join(", ")}. Pass targetId.` };
  return { targetId: hit.id, targetTitle: hit.title };
}

function positionLabelMap(format: number): Map<number, { shortLabel: string; fullLabel: string }> {
  const m = new Map<number, { shortLabel: string; fullLabel: string }>();
  for (const line of formationLines(format)) {
    for (const s of line.slots) {
      m.set(s.slot, { shortLabel: s.shortLabel, fullLabel: s.fullLabel });
    }
  }
  return m;
}

export const GAA_TOOLS: readonly ToolDefinition[] = [
  defineTool({
    name: "list_squads",
    description:
      "List the club's GAA squads (e.g. Senior Hurling, Senior Ladies Football, U21s, Camogie) with jersey colours, player counts, fit/doubtful/injured tallies, and each squad's next fixture. Pass squadId or squadName to include that squad's full player roster with primary/secondary positions, preferred side, jersey numbers, and injury notes.",
    inputSchema: {
      type: "object",
      properties: {
        squadId: { type: "integer", description: "Optional: include the full player roster for this squad." },
        squadName: { type: "string", description: "Optional: partial squad name to include its roster." },
        includeArchived: { type: "boolean", description: "Optional: set true to include archived squads." },
      },
    },
    category: "coaching",
    stepLabel: "Checking club squads",
    run: (ctx, input) =>
      runWithTenant(ctx.tenantId, () => {
        const squads = listSquads({ includeArchived: Boolean(input.includeArchived) });
        const wantsRoster = input.squadId != null || Boolean(str(input.squadName));
        if (!wantsRoster) {
          return JSON.stringify({
            squads: squads.map((s) => ({
              id: s.id,
              name: s.name,
              code: s.code,
              ageGroup: s.ageGroup,
              season: s.season,
              defaultFormat: s.defaultFormat,
              primaryColour: s.primaryColour,
              secondaryColour: s.secondaryColour,
              isArchived: s.isArchived,
              players: s.memberCount,
              fit: s.fitCount,
              doubtful: s.doubtfulCount,
              injured: s.injuredCount,
              nextEvent: s.nextEvent
                ? { id: s.nextEvent.id, title: s.nextEvent.title, date: s.nextEvent.date, startTime: s.nextEvent.startTime }
                : null,
            })),
          });
        }
        const resolved = resolveSquad(ctx, input);
        if ("error" in resolved) return JSON.stringify({ error: resolved.error });
        const squad = getSquad(resolved.id);
        const roster = listSquadMembers(resolved.id);
        return JSON.stringify({
          squad,
          roster: roster.map((m) => ({
            clientId: m.clientId,
            name: m.fullName,
            phone: m.phone,
            email: m.email,
            position: m.primaryPosition,
            secondaryPosition: m.secondaryPosition,
            positionGroup: m.positionGroup,
            defaultJersey: m.defaultJersey,
            preferredSide: m.preferredSide,
            availabilityStatus: m.availabilityStatus,
            availabilityNote: m.availabilityNote,
          })),
        });
      }),
  }),

  defineTool({
    name: "manage_squad",
    description:
      "Full control over GAA squads and rosters: create a squad, rename/edit/archive/restore a squad, permanently delete a squad, add/update one or many players on a squad (primary/secondary position, positionGroup, defaultJersey, preferredSide, availabilityStatus, availabilityNote), or remove one or more players from a squad.",
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: [
            "create_squad",
            "update_squad",
            "delete_squad",
            "upsert_member",
            "bulk_upsert_members",
            "remove_member",
          ],
          description: "Operation to perform.",
        },
        squadId: { type: "integer" },
        squadName: { type: "string", description: "Squad name (used to create or look up the squad)." },
        newName: { type: "string", description: "For update_squad: rename the squad to this name." },
        code: { type: "string", enum: ["hurling", "football", "camogie", "lgfa"] },
        ageGroup: { type: "string" },
        season: { type: "string" },
        defaultFormat: { type: "integer", enum: [15, 13, 11, 9] },
        primaryColour: { type: "string", description: "Hex jersey colour, e.g. #166534." },
        secondaryColour: { type: "string", description: "Hex trim colour, e.g. #facc15." },
        isArchived: { type: "boolean", description: "For update_squad: true to archive, false to restore." },
        clientId: { type: "integer", description: "Optional exact player clientId for upsert_member / remove_member." },
        clientName: { type: "string", description: "Player name for upsert_member / remove_member." },
        clientNames: {
          type: "array",
          items: { type: "string" },
          description: "Optional list of player names to remove in one call (remove_member).",
        },
        primaryPosition: { type: "string", description: "e.g. GK, FB, CB, MF, CF, FF." },
        secondaryPosition: { type: "string", description: "Optional cover/secondary position." },
        positionGroup: { type: "string", enum: ["goalkeeper", "backs", "midfield", "forwards"] },
        defaultJersey: { type: "integer" },
        preferredSide: { type: "string", enum: ["right", "left", "both"] },
        availabilityStatus: { type: "string", enum: ["fit", "doubtful", "injured", "unavailable"] },
        availabilityNote: { type: "string", description: "Optional injury or availability note." },
        members: {
          type: "array",
          description: "For bulk_upsert_members: list of players to add or update on this squad in one call.",
          items: {
            type: "object",
            properties: {
              clientId: { type: "integer" },
              clientName: { type: "string" },
              primaryPosition: { type: "string" },
              secondaryPosition: { type: "string" },
              positionGroup: { type: "string", enum: ["goalkeeper", "backs", "midfield", "forwards"] },
              defaultJersey: { type: "integer" },
              preferredSide: { type: "string", enum: ["right", "left", "both"] },
              availabilityStatus: { type: "string", enum: ["fit", "doubtful", "injured", "unavailable"] },
              availabilityNote: { type: "string" },
            },
          },
        },
      },
      required: ["action"],
    },
    category: "coaching",
    stepLabel: "Updating the squad",
    write: {
      label: "Update GAA squad",
      summarize: ({ v, input }) => {
        const act = String(input.action || "");
        const sq = v("squadName") || (v("squadId") ? `#${v("squadId")}` : "squad");
        if (act === "create_squad") return `Create squad “${v("squadName") || "New Squad"}”`;
        if (act === "delete_squad") return `Delete squad “${sq}”`;
        if (act === "update_squad") {
          if (input.isArchived === true) return `Archive squad “${sq}”`;
          if (input.isArchived === false) return `Restore squad “${sq}”`;
          return v("newName") ? `Rename squad “${sq}” to “${v("newName")}”` : `Update squad “${sq}”`;
        }
        if (act === "bulk_upsert_members") {
          const n = Array.isArray(input.members) ? input.members.length : 0;
          return `Update ${n} player${n === 1 ? "" : "s"} on ${sq}`;
        }
        if (act === "remove_member") {
          const many = Array.isArray(input.clientNames) ? input.clientNames.length : 0;
          const who = many > 0 ? `${many} player${many === 1 ? "" : "s"}` : v("clientName") || "player";
          return `Remove ${who} from ${sq}`;
        }
        return `Update ${v("clientName") || (v("clientId") ? `player #${v("clientId")}` : "player")} on ${sq}`;
      },
    },
    run: (ctx, input) =>
      runWithTenant(ctx.tenantId, () => {
        const action = String(input.action || "");
        if (action === "create_squad") {
          const name = str(input.squadName);
          if (!name) return JSON.stringify({ error: "Provide squadName." });
          const created = createSquad({
            name,
            code: (str(input.code) as GaaCode) || "hurling",
            ageGroup: str(input.ageGroup),
            season: str(input.season),
            defaultFormat: input.defaultFormat != null ? Number(input.defaultFormat) : 15,
            primaryColour: str(input.primaryColour),
            secondaryColour: str(input.secondaryColour),
          });
          return JSON.stringify({
            result: `Created squad "${created.name}" (#${created.id}).`,
            squadId: created.id,
            url: `/squads/${created.id}`,
          });
        }

        const resolved = resolveSquad(ctx, input);
        if ("error" in resolved) return JSON.stringify({ error: resolved.error });

        if (action === "delete_squad") {
          const ok = deleteSquad(resolved.id);
          if (!ok) return JSON.stringify({ error: `Could not delete squad "${resolved.name}".` });
          return JSON.stringify({ result: `Deleted squad "${resolved.name}".`, squadId: resolved.id });
        }

        if (action === "update_squad") {
          const newName = str(input.newName);
          updateSquad(resolved.id, {
            ...(newName ? { name: newName } : {}),
            ...(input.code ? { code: str(input.code) as GaaCode } : {}),
            ...(input.ageGroup !== undefined ? { ageGroup: str(input.ageGroup) } : {}),
            ...(input.season !== undefined ? { season: str(input.season) } : {}),
            ...(input.defaultFormat != null ? { defaultFormat: Number(input.defaultFormat) } : {}),
            ...(input.primaryColour !== undefined ? { primaryColour: str(input.primaryColour) } : {}),
            ...(input.secondaryColour !== undefined ? { secondaryColour: str(input.secondaryColour) } : {}),
            ...(typeof input.isArchived === "boolean" ? { isArchived: input.isArchived } : {}),
          });
          return JSON.stringify({
            result: `Updated squad "${newName || resolved.name}".`,
            squadId: resolved.id,
            url: `/squads/${resolved.id}`,
          });
        }

        if (action === "bulk_upsert_members") {
          const rawList = Array.isArray(input.members)
            ? (input.members as Array<Record<string, unknown>>)
            : [];
          if (rawList.length === 0) return JSON.stringify({ error: "Provide at least one item in members." });
          const updated: string[] = [];
          const errors: string[] = [];
          for (const item of rawList) {
            const p = resolvePlayer(ctx, item);
            if ("error" in p) {
              errors.push(p.error);
              continue;
            }
            upsertSquadMember({
              squadId: resolved.id,
              clientId: p.id,
              ...(item.primaryPosition !== undefined ? { primaryPosition: str(item.primaryPosition) } : {}),
              ...(item.secondaryPosition !== undefined ? { secondaryPosition: str(item.secondaryPosition) } : {}),
              ...(item.positionGroup !== undefined
                ? { positionGroup: (str(item.positionGroup) as GaaPositionGroup) || null }
                : {}),
              ...(item.defaultJersey !== undefined
                ? { defaultJersey: item.defaultJersey != null ? Math.round(num(item.defaultJersey, 0)) : null }
                : {}),
              ...(item.preferredSide !== undefined
                ? { preferredSide: (str(item.preferredSide) as GaaPreferredSide) || null }
                : {}),
              ...(item.availabilityStatus !== undefined
                ? { availabilityStatus: str(item.availabilityStatus) as GaaAvailabilityStatus }
                : {}),
              ...(item.availabilityNote !== undefined ? { availabilityNote: str(item.availabilityNote) } : {}),
            });
            updated.push(p.name);
          }
          return JSON.stringify({
            result: `Updated ${updated.length} player(s) on "${resolved.name}".`,
            squadId: resolved.id,
            updated,
            ...(errors.length ? { errors } : {}),
          });
        }

        if (action === "remove_member") {
          const names = Array.isArray(input.clientNames)
            ? (input.clientNames as unknown[]).map((x) => String(x || "").trim()).filter(Boolean)
            : [];
          if (names.length > 0) {
            const removed: string[] = [];
            const errors: string[] = [];
            for (const name of names) {
              const p = resolvePlayer(ctx, { clientName: name });
              if ("error" in p) {
                errors.push(p.error);
                continue;
              }
              removeSquadMember(resolved.id, p.id);
              removed.push(p.name);
            }
            return JSON.stringify({
              result: `Removed ${removed.length} player(s) from "${resolved.name}".`,
              removed,
              ...(errors.length ? { errors } : {}),
            });
          }
          const p = resolvePlayer(ctx, input);
          if ("error" in p) return JSON.stringify({ error: p.error });
          removeSquadMember(resolved.id, p.id);
          return JSON.stringify({ result: `Removed ${p.name} from "${resolved.name}".`, clientId: p.id });
        }

        const p = resolvePlayer(ctx, input);
        if ("error" in p) return JSON.stringify({ error: p.error });
        upsertSquadMember({
          squadId: resolved.id,
          clientId: p.id,
          ...(input.primaryPosition !== undefined ? { primaryPosition: str(input.primaryPosition) } : {}),
          ...(input.secondaryPosition !== undefined ? { secondaryPosition: str(input.secondaryPosition) } : {}),
          ...(input.positionGroup !== undefined
            ? { positionGroup: (str(input.positionGroup) as GaaPositionGroup) || null }
            : {}),
          ...(input.defaultJersey !== undefined
            ? { defaultJersey: input.defaultJersey != null ? Math.round(num(input.defaultJersey, 0)) : null }
            : {}),
          ...(input.preferredSide !== undefined
            ? { preferredSide: (str(input.preferredSide) as GaaPreferredSide) || null }
            : {}),
          ...(input.availabilityStatus !== undefined
            ? { availabilityStatus: str(input.availabilityStatus) as GaaAvailabilityStatus }
            : {}),
          ...(input.availabilityNote !== undefined ? { availabilityNote: str(input.availabilityNote) } : {}),
        });
        return JSON.stringify({
          result: `Updated ${p.name} on "${resolved.name}".`,
          squadId: resolved.id,
          clientId: p.id,
        });
      }),
  }),

  defineTool({
    name: "assign_to_squad",
    description:
      "Bulk-assign an existing workout/conditioning program, standalone circuit, or nutrition plan to an entire GAA squad (or filter by positionGroup: goalkeeper, backs, midfield, forwards).",
    inputSchema: {
      type: "object",
      properties: {
        squadId: { type: "integer" },
        squadName: { type: "string" },
        kind: { type: "string", enum: ["workout_program", "circuit", "nutrition_plan"] },
        targetId: { type: "integer", description: "Optional exact ID of the program, circuit, or nutrition plan." },
        targetTitle: { type: "string", description: "Title of the program, circuit, or nutrition plan." },
        positionGroup: {
          type: "string",
          enum: ["goalkeeper", "backs", "midfield", "forwards"],
          description: "Optional: assign only to this unit.",
        },
        startWeek: { type: "integer", description: "Optional 1-based start week for workout programs." },
      },
      required: ["kind"],
    },
    category: "coaching",
    stepLabel: "Assigning to squad",
    write: {
      label: "Assign training to squad",
      summarize: ({ v, input }) => {
        const grp = v("positionGroup") ? ` (${v("positionGroup")})` : "";
        return `Assign ${v("targetTitle") || (v("targetId") ? `#${v("targetId")}` : String(input.kind || "item"))} to ${v("squadName") || (v("squadId") ? `squad #${v("squadId")}` : "squad")}${grp}`;
      },
    },
    run: async (ctx, input) => {
      const resolved = resolveSquad(ctx, input);
      if ("error" in resolved) return JSON.stringify({ error: resolved.error });
      const kind = String(input.kind || "") as "workout_program" | "circuit" | "nutrition_plan";
      if (!["workout_program", "circuit", "nutrition_plan"].includes(kind)) {
        return JSON.stringify({ error: "kind must be workout_program, circuit, or nutrition_plan." });
      }
      const target = resolveAssignmentTarget(ctx, kind, input);
      if ("error" in target) return JSON.stringify({ error: target.error });

      const res = await runWithTenant(ctx.tenantId, () =>
        assignToSquad({
          squadId: resolved.id,
          kind,
          targetId: target.targetId,
          positionGroup: (str(input.positionGroup) as GaaPositionGroup) || null,
          startWeek: input.startWeek != null ? Math.round(num(input.startWeek, 1)) : undefined,
        }),
      );
      return JSON.stringify({
        result: `Assigned "${target.targetTitle}" to ${res.assignedCount} player(s) in "${resolved.name}" (${res.alreadyAssignedCount} already had it).`,
        ...res,
      });
    },
  }),

  defineTool({
    name: "unassign_from_squad",
    description:
      "Bulk-remove a workout/conditioning program, standalone circuit, or nutrition plan from an entire GAA squad (or filter by positionGroup: goalkeeper, backs, midfield, forwards).",
    inputSchema: {
      type: "object",
      properties: {
        squadId: { type: "integer" },
        squadName: { type: "string" },
        kind: { type: "string", enum: ["workout_program", "circuit", "nutrition_plan"] },
        targetId: { type: "integer" },
        targetTitle: { type: "string" },
        positionGroup: { type: "string", enum: ["goalkeeper", "backs", "midfield", "forwards"] },
      },
      required: ["kind"],
    },
    category: "coaching",
    stepLabel: "Removing squad assignment",
    write: {
      label: "Remove training from squad",
      summarize: ({ v, input }) => {
        const grp = v("positionGroup") ? ` (${v("positionGroup")})` : "";
        return `Remove ${v("targetTitle") || (v("targetId") ? `#${v("targetId")}` : String(input.kind || "item"))} from ${v("squadName") || (v("squadId") ? `squad #${v("squadId")}` : "squad")}${grp}`;
      },
    },
    run: (ctx, input) =>
      runWithTenant(ctx.tenantId, () => {
        const resolved = resolveSquad(ctx, input);
        if ("error" in resolved) return JSON.stringify({ error: resolved.error });
        const kind = String(input.kind || "") as "workout_program" | "circuit" | "nutrition_plan";
        if (!["workout_program", "circuit", "nutrition_plan"].includes(kind)) {
          return JSON.stringify({ error: "kind must be workout_program, circuit, or nutrition_plan." });
        }
        const target = resolveAssignmentTarget(ctx, kind, input);
        if ("error" in target) return JSON.stringify({ error: target.error });
        const res = unassignFromSquad({
          squadId: resolved.id,
          kind,
          targetId: target.targetId,
          positionGroup: (str(input.positionGroup) as GaaPositionGroup) || null,
        });
        return JSON.stringify({
          result: `Removed "${target.targetTitle}" from ${res.removedCount} player(s) in "${resolved.name}".`,
          ...res,
        });
      }),
  }),

  defineTool({
    name: "list_gaa_events",
    description:
      "List upcoming, past, completed, postponed, or cancelled GAA matches and pitch training sessions with dates, throw-in/meet times, venues, addresses, Eircodes, notes, RSVP tallies, scorelines, and team sheet IDs & status.",
    inputSchema: {
      type: "object",
      properties: {
        squadId: { type: "integer" },
        squadName: { type: "string" },
        kind: { type: "string", enum: ["match", "training"] },
        status: { type: "string", enum: ["scheduled", "completed", "postponed", "cancelled"] },
        fromDate: { type: "string", description: "YYYY-MM-DD" },
        toDate: { type: "string", description: "YYYY-MM-DD" },
      },
    },
    category: "coaching",
    stepLabel: "Checking fixtures and training",
    run: (ctx, input) =>
      runWithTenant(ctx.tenantId, () => {
        let squadId: number | undefined;
        if (input.squadId != null || str(input.squadName)) {
          const resolved = resolveSquad(ctx, input);
          if ("error" in resolved) return JSON.stringify({ error: resolved.error });
          squadId = resolved.id;
        }
        const fromDate = str(input.fromDate);
        const toDate = str(input.toDate);
        const statusFilter = str(input.status) as GaaEventStatus | null;
        const events = listGaaEvents({
          squadId,
          kind: (str(input.kind) as GaaEventKind) || undefined,
          limit: 100,
        })
          .filter(
            (ev) =>
              (!fromDate || ev.date >= fromDate) &&
              (!toDate || ev.date <= toDate) &&
              (!statusFilter || ev.status === statusFilter),
          )
          .slice(0, 50);
        return JSON.stringify({
          events: events.map((ev) => ({
            id: ev.id,
            squadId: ev.squadId,
            squadName: ev.squadName,
            kind: ev.kind,
            title: ev.title,
            opponent: ev.opponent,
            competition: ev.competition,
            homeAway: ev.homeAway,
            date: ev.date,
            startTime: ev.startTime,
            meetTime: ev.meetTime,
            venueName: ev.venueName,
            venueAddress: ev.venueAddress,
            venueEircode: ev.venueEircode,
            venueMapsUrl: ev.venueMapsUrl,
            notes: ev.notes,
            status: ev.status,
            score:
              ev.ourGoals != null || ev.ourPoints != null
                ? `${formatGaaScore(ev.ourGoals, ev.ourPoints)} v ${formatGaaScore(ev.oppGoals, ev.oppPoints)}`
                : null,
            ourGoals: ev.ourGoals,
            ourPoints: ev.ourPoints,
            oppGoals: ev.oppGoals,
            oppPoints: ev.oppPoints,
            rsvpCounts: ev.rsvpCounts,
            teamSheetId: ev.teamSheetId,
            teamSheetStatus: ev.teamSheetStatus,
            url: `/fixtures/${ev.id}`,
          })),
        });
      }),
  }),

  defineTool({
    name: "create_gaa_event",
    description:
      "Schedule a GAA match or pitch training session for a squad, including date, throw-in/start time, meet time, venue name, address, Eircode, Google Maps URL, opponent, competition, home/away/neutral, and coach notes.",
    inputSchema: {
      type: "object",
      properties: {
        squadId: { type: "integer" },
        squadName: { type: "string" },
        kind: { type: "string", enum: ["match", "training"] },
        title: { type: "string" },
        opponent: { type: "string" },
        competition: { type: "string" },
        homeAway: { type: "string", enum: ["home", "away", "neutral"] },
        date: { type: "string", description: "YYYY-MM-DD" },
        startTime: { type: "string", description: "HH:MM (24h)" },
        meetTime: { type: "string", description: "Optional meet time HH:MM" },
        venueName: { type: "string" },
        venueAddress: { type: "string" },
        venueEircode: { type: "string" },
        venueMapsUrl: { type: "string" },
        notes: { type: "string" },
      },
      required: ["kind", "date", "startTime"],
    },
    category: "coaching",
    stepLabel: "Scheduling fixture",
    write: {
      label: "Schedule GAA fixture / training",
      summarize: ({ v, input }) => {
        const label = v("title") || (v("opponent") ? `v ${v("opponent")}` : String(input.kind || "event"));
        return `Schedule ${label} on ${v("date") || "date"} at ${v("startTime") || "time"}`;
      },
    },
    run: (ctx, input) =>
      runWithTenant(ctx.tenantId, () => {
        const resolved = resolveSquad(ctx, input);
        if ("error" in resolved) return JSON.stringify({ error: resolved.error });
        const date = str(input.date);
        const startTime = str(input.startTime);
        if (!date || !startTime) return JSON.stringify({ error: "date and startTime are required." });
        const ev = createGaaEvent({
          squadId: resolved.id,
          kind: (str(input.kind) as GaaEventKind) === "training" ? "training" : "match",
          title: str(input.title) || undefined,
          opponent: str(input.opponent),
          competition: str(input.competition),
          homeAway: (str(input.homeAway) as GaaHomeAway) || "home",
          date,
          startTime,
          meetTime: str(input.meetTime),
          venueName: str(input.venueName),
          venueAddress: str(input.venueAddress),
          venueEircode: str(input.venueEircode),
          venueMapsUrl: str(input.venueMapsUrl),
          notes: str(input.notes),
        });
        return JSON.stringify({
          result: `Scheduled "${ev.title}" for ${resolved.name} on ${ev.date} at ${ev.startTime}.`,
          eventId: ev.id,
          url: `/fixtures/${ev.id}`,
        });
      }),
  }),

  defineTool({
    name: "update_gaa_event",
    description:
      "Edit ANY detail of a GAA match or pitch training session: title, opponent, competition, home/away/neutral, date, throw-in/start time, meet time, venue name/address/Eircode/Maps URL, notes, status (scheduled/completed/postponed/cancelled), or final GAA Goals-Points scoreline.",
    inputSchema: {
      type: "object",
      properties: {
        eventId: { type: "integer" },
        eventTitle: { type: "string", description: "Current title or opponent name to find the fixture." },
        title: { type: "string", description: "New title for the fixture/session." },
        opponent: { type: "string", description: "New opponent name (when eventId or eventTitle is also passed, or used to find the fixture otherwise)." },
        newOpponent: { type: "string", description: "Explicit new opponent name." },
        competition: { type: "string" },
        homeAway: { type: "string", enum: ["home", "away", "neutral"] },
        date: { type: "string", description: "YYYY-MM-DD" },
        startTime: { type: "string", description: "HH:MM (24h)" },
        meetTime: { type: "string" },
        venueName: { type: "string" },
        venueAddress: { type: "string" },
        venueEircode: { type: "string" },
        venueMapsUrl: { type: "string" },
        notes: { type: "string" },
        status: { type: "string", enum: ["scheduled", "completed", "postponed", "cancelled"] },
        ourGoals: { type: "integer" },
        ourPoints: { type: "integer" },
        oppGoals: { type: "integer" },
        oppPoints: { type: "integer" },
      },
    },
    category: "coaching",
    stepLabel: "Updating fixture",
    write: {
      label: "Update GAA fixture",
      summarize: ({ v }) =>
        `Update fixture ${v("eventTitle") || v("title") || (v("eventId") ? `#${v("eventId")}` : "")}`.trim(),
    },
    run: (ctx, input) =>
      runWithTenant(ctx.tenantId, () => {
        const resolved = resolveEvent(ctx, input);
        if ("error" in resolved) return JSON.stringify({ error: resolved.error });
        const hasExplicitLookup = input.eventId != null || Boolean(str(input.eventTitle));
        const opponentPatch =
          input.newOpponent !== undefined
            ? { opponent: str(input.newOpponent) }
            : hasExplicitLookup && input.opponent !== undefined
              ? { opponent: str(input.opponent) }
              : {};
        updateGaaEvent(resolved.id, {
          ...(input.title !== undefined ? { title: String(input.title) } : {}),
          ...opponentPatch,
          ...(input.competition !== undefined ? { competition: str(input.competition) } : {}),
          ...(input.homeAway !== undefined ? { homeAway: str(input.homeAway) as GaaHomeAway } : {}),
          ...(input.date !== undefined ? { date: String(input.date) } : {}),
          ...(input.startTime !== undefined ? { startTime: String(input.startTime) } : {}),
          ...(input.meetTime !== undefined ? { meetTime: str(input.meetTime) } : {}),
          ...(input.venueName !== undefined ? { venueName: str(input.venueName) } : {}),
          ...(input.venueAddress !== undefined ? { venueAddress: str(input.venueAddress) } : {}),
          ...(input.venueEircode !== undefined ? { venueEircode: str(input.venueEircode) } : {}),
          ...(input.venueMapsUrl !== undefined ? { venueMapsUrl: str(input.venueMapsUrl) } : {}),
          ...(input.notes !== undefined ? { notes: str(input.notes) } : {}),
          ...(input.status !== undefined ? { status: str(input.status) as GaaEventStatus } : {}),
          ...(input.ourGoals !== undefined ? { ourGoals: input.ourGoals != null ? Number(input.ourGoals) : null } : {}),
          ...(input.ourPoints !== undefined ? { ourPoints: input.ourPoints != null ? Number(input.ourPoints) : null } : {}),
          ...(input.oppGoals !== undefined ? { oppGoals: input.oppGoals != null ? Number(input.oppGoals) : null } : {}),
          ...(input.oppPoints !== undefined ? { oppPoints: input.oppPoints != null ? Number(input.oppPoints) : null } : {}),
        });
        return JSON.stringify({
          result: `Updated "${str(input.title) || resolved.title}".`,
          eventId: resolved.id,
          url: `/fixtures/${resolved.id}`,
        });
      }),
  }),

  defineTool({
    name: "delete_gaa_event",
    description: "Permanently delete a GAA match or pitch training session (along with its RSVPs and linked team sheet).",
    inputSchema: {
      type: "object",
      properties: {
        eventId: { type: "integer" },
        eventTitle: { type: "string" },
        opponent: { type: "string" },
      },
    },
    category: "coaching",
    stepLabel: "Deleting fixture",
    write: {
      label: "Delete GAA fixture / training",
      summarize: ({ v }) =>
        `Delete fixture ${v("eventTitle") || v("opponent") || (v("eventId") ? `#${v("eventId")}` : "")}`.trim(),
    },
    run: (ctx, input) =>
      runWithTenant(ctx.tenantId, () => {
        const resolved = resolveEvent(ctx, input);
        if ("error" in resolved) return JSON.stringify({ error: resolved.error });
        const ok = deleteGaaEvent(resolved.id);
        if (!ok) return JSON.stringify({ error: `Could not delete "${resolved.title}".` });
        return JSON.stringify({ result: `Deleted "${resolved.title}".`, eventId: resolved.id });
      }),
  }),

  defineTool({
    name: "get_squad_availability",
    description:
      "Check who is In, Doubtful, Out, or awaiting reply for a specific GAA match or pitch training session, alongside each player's squad fitness/injury flag, attendance, and minutes played.",
    inputSchema: {
      type: "object",
      properties: {
        eventId: { type: "integer" },
        eventTitle: { type: "string" },
        opponent: { type: "string" },
      },
    },
    category: "coaching",
    stepLabel: "Checking player availability",
    run: (ctx, input) =>
      runWithTenant(ctx.tenantId, () => {
        const resolved = resolveEvent(ctx, input);
        if ("error" in resolved) return JSON.stringify({ error: resolved.error });
        const ev = getGaaEvent(resolved.id);
        const roster = listEventAvailability(resolved.id);
        return JSON.stringify({
          event: ev
            ? { id: ev.id, title: ev.title, squadName: ev.squadName, date: ev.date, startTime: ev.startTime, status: ev.status }
            : null,
          counts: ev?.rsvpCounts ?? null,
          players: roster.map((r) => ({
            clientId: r.clientId,
            name: r.fullName,
            position: r.primaryPosition,
            secondaryPosition: r.secondaryPosition,
            positionGroup: r.positionGroup,
            defaultJersey: r.defaultJersey,
            fitness: r.availabilityStatus,
            fitnessNote: r.availabilityNote,
            rsvp: r.rsvpStatus ?? "pending",
            rsvpReason: r.rsvpReason,
            attended: r.attended,
            minutesPlayed: r.minutesPlayed,
          })),
        });
      }),
  }),

  defineTool({
    name: "set_gaa_rsvp",
    description:
      "Set or update one or many players' RSVP availability (in, doubtful, out, plus optional reason) for a GAA match or pitch training session.",
    inputSchema: {
      type: "object",
      properties: {
        eventId: { type: "integer" },
        eventTitle: { type: "string" },
        opponent: { type: "string" },
        clientId: { type: "integer", description: "Single-player update: player's clientId." },
        playerName: { type: "string", description: "Single-player update: player's name." },
        status: { type: "string", enum: ["in", "doubtful", "out"], description: "Single-player update status." },
        reason: { type: "string", description: "Optional reason (e.g. work, exams, hamstring knock)." },
        updates: {
          type: "array",
          description: "Batch updates: set RSVPs for multiple players in one approval.",
          items: {
            type: "object",
            properties: {
              clientId: { type: "integer" },
              playerName: { type: "string" },
              status: { type: "string", enum: ["in", "doubtful", "out"] },
              reason: { type: "string" },
            },
            required: ["status"],
          },
        },
      },
    },
    category: "coaching",
    stepLabel: "Updating player RSVPs",
    write: {
      label: "Update GAA player RSVP",
      summarize: ({ v, input }) => {
        const ev = v("eventTitle") || v("opponent") || (v("eventId") ? `fixture #${v("eventId")}` : "fixture");
        if (Array.isArray(input.updates) && input.updates.length > 0) {
          return `Update ${input.updates.length} RSVP${input.updates.length === 1 ? "" : "s"} for ${ev}`;
        }
        return `Mark ${v("playerName") || (v("clientId") ? `player #${v("clientId")}` : "player")} as ${v("status") || "updated"} for ${ev}`;
      },
    },
    run: (ctx, input) =>
      runWithTenant(ctx.tenantId, () => {
        const resolved = resolveEvent(ctx, input);
        if ("error" in resolved) return JSON.stringify({ error: resolved.error });

        const list =
          Array.isArray(input.updates) && input.updates.length > 0
            ? (input.updates as Array<Record<string, unknown>>)
            : [{ clientId: input.clientId, playerName: input.playerName, status: input.status, reason: input.reason }];

        const applied: Array<{ name: string; status: GaaRsvpStatus }> = [];
        const errors: string[] = [];

        for (const item of list) {
          const st = String(item.status || "") as GaaRsvpStatus;
          if (!["in", "doubtful", "out"].includes(st)) {
            errors.push(`Invalid RSVP status "${item.status}".`);
            continue;
          }
          const p = resolvePlayer(ctx, item);
          if ("error" in p) {
            errors.push(p.error);
            continue;
          }
          setEventRsvp({
            eventId: resolved.id,
            clientId: p.id,
            status: st,
            reason: str(item.reason),
          });
          applied.push({ name: p.name, status: st });
        }

        if (applied.length === 0 && errors.length > 0) {
          return JSON.stringify({ error: errors.join(" ") });
        }
        return JSON.stringify({
          result: `Updated RSVP for ${applied.length} player(s) on "${resolved.title}".`,
          eventId: resolved.id,
          applied,
          ...(errors.length ? { errors } : {}),
        });
      }),
  }),

  defineTool({
    name: "set_gaa_attendance",
    description:
      "Record post-session or matchday attendance (attended true/false) and minutes played for one or many players on a GAA fixture or pitch training session. Pass markAllInAttended: true to quickly mark everyone who RSVPed In as attended.",
    inputSchema: {
      type: "object",
      properties: {
        eventId: { type: "integer" },
        eventTitle: { type: "string" },
        opponent: { type: "string" },
        markAllInAttended: {
          type: "boolean",
          description: "If true, marks every squad player who RSVPed 'in' as attended.",
        },
        clientId: { type: "integer" },
        playerName: { type: "string" },
        attended: { type: "boolean" },
        minutesPlayed: { type: "integer" },
        updates: {
          type: "array",
          items: {
            type: "object",
            properties: {
              clientId: { type: "integer" },
              playerName: { type: "string" },
              attended: { type: "boolean" },
              minutesPlayed: { type: "integer" },
            },
            required: ["attended"],
          },
        },
      },
    },
    category: "coaching",
    stepLabel: "Logging GAA attendance",
    write: {
      label: "Record GAA attendance",
      summarize: ({ v, input }) => {
        const ev = v("eventTitle") || v("opponent") || (v("eventId") ? `fixture #${v("eventId")}` : "session");
        if (input.markAllInAttended === true) return `Mark all 'In' players attended for ${ev}`;
        if (Array.isArray(input.updates) && input.updates.length > 0) {
          return `Record attendance for ${input.updates.length} player${input.updates.length === 1 ? "" : "s"} (${ev})`;
        }
        return `Record attendance for ${v("playerName") || "player"} (${ev})`;
      },
    },
    run: (ctx, input) =>
      runWithTenant(ctx.tenantId, () => {
        const resolved = resolveEvent(ctx, input);
        if ("error" in resolved) return JSON.stringify({ error: resolved.error });

        const applied: Array<{ name: string; attended: boolean; minutesPlayed: number | null }> = [];
        const errors: string[] = [];

        if (input.markAllInAttended === true) {
          const roster = listEventAvailability(resolved.id);
          for (const row of roster) {
            if (row.rsvpStatus === "in") {
              setEventAttendance({ eventId: resolved.id, clientId: row.clientId, attended: true });
              applied.push({ name: row.fullName, attended: true, minutesPlayed: row.minutesPlayed });
            }
          }
        }

        const list =
          Array.isArray(input.updates) && input.updates.length > 0
            ? (input.updates as Array<Record<string, unknown>>)
            : input.clientId != null || str(input.playerName)
              ? [
                  {
                    clientId: input.clientId,
                    playerName: input.playerName,
                    attended: input.attended ?? true,
                    minutesPlayed: input.minutesPlayed,
                  },
                ]
              : [];

        for (const item of list) {
          const p = resolvePlayer(ctx, item);
          if ("error" in p) {
            errors.push(p.error);
            continue;
          }
          const attended = Boolean(item.attended);
          const minutes =
            item.minutesPlayed != null ? Math.max(0, Math.round(num(item.minutesPlayed, 0))) : undefined;
          setEventAttendance({
            eventId: resolved.id,
            clientId: p.id,
            attended,
            ...(minutes !== undefined ? { minutesPlayed: minutes } : {}),
          });
          applied.push({ name: p.name, attended, minutesPlayed: minutes ?? null });
        }

        if (applied.length === 0 && errors.length > 0) {
          return JSON.stringify({ error: errors.join(" ") });
        }
        return JSON.stringify({
          result: `Recorded attendance for ${applied.length} player(s) on "${resolved.title}".`,
          eventId: resolved.id,
          applied,
          ...(errors.length ? { errors } : {}),
        });
      }),
  }),

  defineTool({
    name: "get_team_sheet",
    description:
      "Read a GAA matchday team sheet (1–15 / 13 / 11 / 9-a-side starters with positions, substitutes bench, captain/vice-captain badges, draft/published status, tactical notes, and PNG image URL). Pass eventId, eventTitle, or teamSheetId to read one sheet, or omit them (optionally pass squadName) to list all team sheets.",
    inputSchema: {
      type: "object",
      properties: {
        teamSheetId: { type: "integer" },
        eventId: { type: "integer" },
        eventTitle: { type: "string" },
        opponent: { type: "string" },
        squadId: { type: "integer" },
        squadName: { type: "string" },
      },
    },
    category: "coaching",
    stepLabel: "Reading team sheet",
    run: (ctx, input) =>
      runWithTenant(ctx.tenantId, () => {
        const rawSheetId = Number(input.teamSheetId);
        const wantsSingle =
          (Number.isInteger(rawSheetId) && rawSheetId > 0) ||
          input.eventId != null ||
          Boolean(str(input.eventTitle)) ||
          Boolean(str(input.opponent));

        if (!wantsSingle) {
          let squadId: number | undefined;
          if (input.squadId != null || str(input.squadName)) {
            const resolvedSq = resolveSquad(ctx, input);
            if ("error" in resolvedSq) return JSON.stringify({ error: resolvedSq.error });
            squadId = resolvedSq.id;
          }
          return JSON.stringify({ teamSheets: listSquadTeamSheets(squadId) });
        }

        let sheet = Number.isInteger(rawSheetId) && rawSheetId > 0 ? getTeamSheet(rawSheetId) : null;
        if (!sheet) {
          const resolved = resolveEvent(ctx, input);
          if ("error" in resolved) return JSON.stringify({ error: resolved.error });
          const ev = getGaaEvent(resolved.id);
          if (!ev?.teamSheetId) {
            return JSON.stringify({
              event: ev ? { id: ev.id, title: ev.title, date: ev.date } : null,
              teamSheet: null,
              note: "No team sheet created for this fixture yet. Use set_team_sheet (or set_team_sheet with copyPrevious: true) to build one.",
            });
          }
          sheet = getTeamSheet(ev.teamSheetId);
        }

        if (!sheet) return JSON.stringify({ error: "Team sheet not found." });

        const posLabels = positionLabelMap(sheet.format);
        const firstSub = firstSubSlotNumber(sheet.format);
        const starters = sheet.slots
          .filter((s) => s.slotNumber < firstSub)
          .map((s) => ({
            slotNumber: s.slotNumber,
            position: posLabels.get(s.slotNumber)?.shortLabel ?? `#${s.slotNumber}`,
            positionFull: posLabels.get(s.slotNumber)?.fullLabel ?? null,
            clientId: s.clientId,
            playerName: s.playerName,
            roleBadge: s.roleBadge,
            note: s.note,
            fitness: s.availabilityStatus,
            rsvp: s.rsvpStatus,
          }));
        const subs = sheet.slots
          .filter((s) => s.slotNumber >= firstSub)
          .map((s) => ({
            slotNumber: s.slotNumber,
            clientId: s.clientId,
            playerName: s.playerName,
            roleBadge: s.roleBadge,
            note: s.note,
            fitness: s.availabilityStatus,
            rsvp: s.rsvpStatus,
          }));

        return JSON.stringify({
          teamSheetId: sheet.id,
          eventId: sheet.eventId,
          squadName: sheet.squadName,
          title: sheet.title,
          format: sheet.format,
          status: sheet.status,
          publishedAt: sheet.publishedAt,
          tacticalNotes: sheet.tacticalNotes,
          starters,
          subs,
          url: sheet.eventId ? `/fixtures/${sheet.eventId}/team-sheet` : null,
          imageUrl: `/api/gaa/team-sheets/${sheet.id}/image?download=1`,
        });
      }),
  }),

  defineTool({
    name: "set_team_sheet",
    description:
      "Full OR surgical control over a GAA 1–15 (or 13/11/9-a-side) matchday team sheet: build a full lineup, patch specific jersey slots without losing others, swap any two slots (pitch or bench), clear slots, copy the previous match's lineup (copyPrevious: true), set Captain/Vice-Captain badges, edit title or tactical notes, publish to the Player App (status: 'published'), or unpublish back to draft (status: 'draft').",
    inputSchema: {
      type: "object",
      properties: {
        teamSheetId: { type: "integer" },
        eventId: { type: "integer" },
        eventTitle: { type: "string" },
        opponent: { type: "string" },
        mode: {
          type: "string",
          enum: ["patch", "replace"],
          description:
            "Default 'patch' when modifying an existing sheet (preserves untouched slots); use 'replace' to overwrite the whole lineup with the supplied slots.",
        },
        title: { type: "string", description: "Optional new team sheet title." },
        format: { type: "integer", enum: [15, 13, 11, 9] },
        status: {
          type: "string",
          enum: ["draft", "published"],
          description: "Optional: 'published' makes it live in the Player App; 'draft' hides/unpublishes it. Omit to keep current status.",
        },
        tacticalNotes: { type: "string" },
        copyPrevious: {
          type: "boolean",
          description: "If true, copy slots from this squad's most recent previous match before applying any swaps or slot overrides.",
        },
        swaps: {
          type: "array",
          description: "Swap pairs of jersey slots (e.g. [{ slotA: 11, slotB: 14 }] or starter-with-sub [{ slotA: 7, slotB: 18 }]).",
          items: {
            type: "object",
            properties: {
              slotA: { type: "integer" },
              slotB: { type: "integer" },
            },
            required: ["slotA", "slotB"],
          },
        },
        clearSlots: {
          type: "array",
          items: { type: "integer" },
          description: "Jersey slot numbers to vacate/clear.",
        },
        slots: {
          type: "array",
          description: "Slots to place or update. In 'patch' mode only these slots change; in 'replace' mode these become the full lineup.",
          items: {
            type: "object",
            properties: {
              slotNumber: { type: "integer", description: "1–15 for starters, 16+ for substitutes." },
              clientId: { type: "integer", description: "Optional exact player clientId." },
              playerName: {
                type: "string",
                description: "Player name (matched against club players; falls back to custom label if guest/trialist).",
              },
              roleBadge: { type: "string", enum: ["captain", "vice_captain"] },
              note: { type: "string" },
            },
            required: ["slotNumber"],
          },
        },
      },
    },
    category: "coaching",
    stepLabel: "Updating the team sheet",
    write: {
      label: "Update GAA team sheet",
      summarize: ({ v, input }) => {
        const target =
          v("eventTitle") ||
          v("opponent") ||
          (v("eventId") ? `fixture #${v("eventId")}` : v("teamSheetId") ? `sheet #${v("teamSheetId")}` : "match");
        const count = Array.isArray(input.slots) ? input.slots.length : 0;
        const swapCount = Array.isArray(input.swaps) ? input.swaps.length : 0;
        const clearCount = Array.isArray(input.clearSlots) ? input.clearSlots.length : 0;
        if (input.copyPrevious === true && count === 0 && swapCount === 0) {
          return `Copy previous lineup for ${target}`;
        }
        if (count === 0 && swapCount === 0 && clearCount === 0) {
          if (input.status === "published") return `Publish team sheet for ${target}`;
          if (input.status === "draft") return `Unpublish team sheet for ${target}`;
          return `Update team sheet details for ${target}`;
        }
        const verb = input.status === "published" ? "Publish" : input.status === "draft" ? "Save draft" : "Update";
        if (swapCount > 0 && count === 0) {
          return `${verb} team sheet (${swapCount} swap${swapCount === 1 ? "" : "s"}) for ${target}`;
        }
        return `${verb} team sheet (${count} player${count === 1 ? "" : "s"}) for ${target}`;
      },
    },
    run: (ctx, input) =>
      runWithTenant(ctx.tenantId, () => {
        const rawSheetId = Number(input.teamSheetId);
        let sheet = Number.isInteger(rawSheetId) && rawSheetId > 0 ? getTeamSheet(rawSheetId) : null;
        let resolvedEventId: number | null = sheet?.eventId ?? null;
        let displayTitle = sheet?.title ?? "";

        if (!sheet) {
          const resolved = resolveEvent(ctx, input);
          if ("error" in resolved) return JSON.stringify({ error: resolved.error });
          resolvedEventId = resolved.id;
          displayTitle = resolved.title;
          sheet = getOrCreateTeamSheetForEvent(resolved.id);
        }
        if (!sheet) return JSON.stringify({ error: "Could not initialise team sheet." });

        // 1. Optional: copy previous match's slots first
        if (input.copyPrevious === true) {
          const copied = copyPreviousTeamSheetSlots(sheet.id);
          if (copied) sheet = copied;
        }

        const rawSlots = Array.isArray(input.slots) ? (input.slots as Array<Record<string, unknown>>) : null;
        const swaps = Array.isArray(input.swaps) ? (input.swaps as Array<Record<string, unknown>>) : [];
        const clearSlots = Array.isArray(input.clearSlots)
          ? (input.clearSlots as unknown[]).map((x) => Math.round(num(x, 0))).filter((n) => n >= 1)
          : [];

        const explicitMode = str(input.mode);
        const shouldMutateSlots =
          rawSlots !== null || swaps.length > 0 || clearSlots.length > 0;

        let nextSlots: SaveTeamSheetSlotInput[] | undefined;

        if (shouldMutateSlots) {
          const db = tdb(ctx);
          const parseIncomingSlot = (s: Record<string, unknown>): SaveTeamSheetSlotInput | null => {
            const slotNumber = Math.round(num(s.slotNumber, 0));
            if (slotNumber < 1 || slotNumber > 40) return null;
            const explicitCid = Number(s.clientId);
            let clientId: number | null = Number.isInteger(explicitCid) && explicitCid > 0 ? explicitCid : null;
            const pname = String(s.playerName || "").trim();
            if (clientId == null && pname) {
              const hit = findOneClient(db, pname);
              clientId = hit && !("ambiguous" in hit) ? hit.id : null;
            }
            const customLabel = clientId ? null : pname || null;
            if (clientId == null && !customLabel) return null;
            return {
              slotNumber,
              clientId,
              customLabel,
              roleBadge:
                s.roleBadge === "captain" || s.roleBadge === "vice_captain"
                  ? (s.roleBadge as GaaRoleBadge)
                  : null,
              note: str(s.note),
            };
          };

          // Default to patch whenever existing slots exist unless caller explicitly asked for "replace"
          // or sent a full fresh sheet with no swaps/clearSlots and no existing slots.
          const useReplace =
            explicitMode === "replace" ||
            (explicitMode !== "patch" && sheet.slots.length === 0 && rawSlots !== null);

          const slotMap = new Map<number, SaveTeamSheetSlotInput>();
          if (!useReplace) {
            for (const existing of sheet.slots) {
              slotMap.set(existing.slotNumber, {
                slotNumber: existing.slotNumber,
                clientId: existing.clientId,
                customLabel: existing.customLabel,
                roleBadge: existing.roleBadge,
                note: existing.note,
              });
            }
          }

          // Clear requested slots
          for (const n of clearSlots) {
            slotMap.delete(n);
          }

          // Apply swaps cleanly (preserves player, roleBadge, note across slots)
          for (const sw of swaps) {
            const a = Math.round(num(sw.slotA, 0));
            const b = Math.round(num(sw.slotB, 0));
            if (a < 1 || b < 1 || a === b) continue;
            const entryA = slotMap.get(a);
            const entryB = slotMap.get(b);
            slotMap.delete(a);
            slotMap.delete(b);
            if (entryA) slotMap.set(b, { ...entryA, slotNumber: b });
            if (entryB) slotMap.set(a, { ...entryB, slotNumber: a });
          }

          // Apply incoming slot assignments (vacating any old slot held by the same player so no duplicates occur)
          if (rawSlots) {
            for (const raw of rawSlots) {
              const parsed = parseIncomingSlot(raw);
              if (!parsed) continue;
              if (parsed.clientId != null) {
                for (const [existingNum, existingEntry] of slotMap.entries()) {
                  if (existingEntry.clientId === parsed.clientId && existingNum !== parsed.slotNumber) {
                    slotMap.delete(existingNum);
                  }
                }
              }
              slotMap.set(parsed.slotNumber, parsed);
            }
          }

          nextSlots = [...slotMap.values()].sort((a, b) => a.slotNumber - b.slotNumber);
        }

        const nextStatus =
          input.status === "published" || input.status === "draft"
            ? (input.status as GaaTeamSheetStatus)
            : sheet.status;

        const saved = saveTeamSheet(sheet.id, {
          ...(input.title !== undefined ? { title: String(input.title) } : {}),
          ...(input.format != null ? { format: normaliseGaaFormat(Number(input.format)) } : {}),
          status: nextStatus,
          ...(input.tacticalNotes !== undefined ? { tacticalNotes: str(input.tacticalNotes) } : {}),
          ...(nextSlots !== undefined ? { slots: nextSlots } : {}),
        })!;

        return JSON.stringify({
          result: `${saved.status === "published" ? "Published" : "Saved draft"} team sheet for "${displayTitle || saved.title}" with ${saved.slots.length} player(s).`,
          teamSheetId: saved.id,
          status: saved.status,
          slotCount: saved.slots.length,
          url: resolvedEventId ? `/fixtures/${resolvedEventId}/team-sheet` : null,
          imageUrl: `/api/gaa/team-sheets/${saved.id}/image?download=1`,
        });
      }),
  }),
];

export const GAA_TOOL_SET: ReadonlySet<string> = new Set(GAA_TOOLS.map((t) => t.name));
