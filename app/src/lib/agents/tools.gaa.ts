import "server-only";

import { and, eq, like } from "drizzle-orm";

import { defineTool, type ToolDefinition } from "@/lib/agents/toolDefinition";
import { tdb, type ToolContext } from "@/lib/agents/toolKit";
import { findByTitle, findOneClient, num, str } from "@/lib/agents/toolLookups";
import { circuits, gaaEvents, gaaSquads, nutritionPlans, workoutPrograms } from "@/lib/db/schema";
import { runWithTenant } from "@/lib/db/tenant";
import {
  formatGaaScore,
  normaliseGaaFormat,
  type GaaAvailabilityStatus,
  type GaaCode,
  type GaaEventKind,
  type GaaEventStatus,
  type GaaHomeAway,
  type GaaPositionGroup,
  type GaaRoleBadge,
  type GaaTeamSheetStatus,
} from "@/lib/gaa/model";
import {
  assignToSquad,
  createGaaEvent,
  createSquad,
  getGaaEvent,
  getOrCreateTeamSheetForEvent,
  getSquad,
  listEventAvailability,
  listGaaEvents,
  listSquadMembers,
  listSquads,
  removeSquadMember,
  saveTeamSheet,
  updateGaaEvent,
  updateSquad,
  upsertSquadMember,
  type SaveTeamSheetSlotInput,
} from "@/lib/gaa/store";

/**
 * GAA Club tools for Adonis — layered ON TOP of every existing Adonis tool
 * whenever the tenant's `gaa` module is enabled (gated in chatAgent.ts).
 */

function resolveSquad(ctx: ToolContext, input: Record<string, unknown>): { id: number; name: string } | { error: string } {
  const db = tdb(ctx);
  const rawId = Number(input.squadId);
  if (Number.isInteger(rawId) && rawId > 0) {
    const row = db.select({ id: gaaSquads.id, name: gaaSquads.name }).from(gaaSquads).where(eq(gaaSquads.id, rawId)).get();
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
  const hit = findByTitle(rows.map((r) => ({ id: r.id, title: r.name })), term);
  if (!hit) return { error: `No squad matching "${term}".` };
  if ("ambiguous" in hit) return { error: `Multiple squads match: ${hit.ambiguous.join(", ")}. Pass squadId.` };
  return { id: hit.id, name: hit.title };
}

function resolveEvent(ctx: ToolContext, input: Record<string, unknown>): { id: number; title: string } | { error: string } {
  const db = tdb(ctx);
  const rawId = Number(input.eventId);
  if (Number.isInteger(rawId) && rawId > 0) {
    const row = db.select({ id: gaaEvents.id, title: gaaEvents.title }).from(gaaEvents).where(eq(gaaEvents.id, rawId)).get();
    if (!row) return { error: `No fixture/session with id ${rawId}.` };
    return row;
  }
  const term = String(input.eventTitle || input.opponent || "").trim();
  if (!term) return { error: "Provide eventId or opponent/eventTitle." };
  const rows = db
    .select({ id: gaaEvents.id, title: gaaEvents.title })
    .from(gaaEvents)
    .where(like(gaaEvents.title, `%${term}%`))
    .limit(10)
    .all();
  const hit = findByTitle(rows, term);
  if (!hit) return { error: `No fixture matching "${term}".` };
  if ("ambiguous" in hit) return { error: `Multiple fixtures match: ${hit.ambiguous.join(", ")}. Pass eventId.` };
  return hit;
}

export const GAA_TOOLS: readonly ToolDefinition[] = [
  defineTool({
    name: "list_squads",
    description:
      "List the club's GAA squads (e.g. Senior Hurling, Junior Football, U21s, Camogie) with player counts, fit/doubtful/injured tallies, and each squad's next fixture. Optionally pass squadId or squadName to include that squad's full player roster with positions, jersey numbers, and injury notes.",
    inputSchema: {
      type: "object",
      properties: {
        squadId: { type: "integer", description: "Optional: include the full player roster for this squad." },
        squadName: { type: "string", description: "Optional: partial squad name to include its roster." },
      },
    },
    category: "coaching",
    stepLabel: "Checking club squads",
    run: (ctx, input) =>
      runWithTenant(ctx.tenantId, () => {
        const squads = listSquads();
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
            position: m.primaryPosition,
            positionGroup: m.positionGroup,
            defaultJersey: m.defaultJersey,
            availabilityStatus: m.availabilityStatus,
            availabilityNote: m.availabilityNote,
          })),
        });
      }),
  }),

  defineTool({
    name: "manage_squad",
    description:
      "Create or update a GAA squad, or add/update/remove a player on a squad (including position, positionGroup, jersey number, and injury/availability status).",
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["create_squad", "update_squad", "upsert_member", "remove_member"],
          description: "Operation to perform.",
        },
        squadId: { type: "integer" },
        squadName: { type: "string", description: "Squad name (used to create or look up the squad)." },
        code: { type: "string", enum: ["hurling", "football", "camogie", "lgfa"] },
        ageGroup: { type: "string" },
        season: { type: "string" },
        defaultFormat: { type: "integer", enum: [15, 13, 11, 9] },
        primaryColour: { type: "string", description: "Hex jersey colour, e.g. #1d4ed8." },
        secondaryColour: { type: "string", description: "Hex trim colour, e.g. #facc15." },
        clientName: { type: "string", description: "Player name for upsert_member / remove_member." },
        primaryPosition: { type: "string", description: "e.g. GK, FB, CB, MF, CF, FF." },
        positionGroup: { type: "string", enum: ["goalkeeper", "backs", "midfield", "forwards"] },
        defaultJersey: { type: "integer" },
        availabilityStatus: { type: "string", enum: ["fit", "doubtful", "injured", "unavailable"] },
        availabilityNote: { type: "string", description: "Optional injury or availability note." },
      },
      required: ["action"],
    },
    category: "coaching",
    stepLabel: "Updating the squad",
    write: {
      label: "Update GAA squad",
      summarize: ({ v, input }) => {
        const act = String(input.action || "");
        if (act === "create_squad") return `Create squad “${v("squadName") || "New Squad"}”`;
        if (act === "update_squad") return `Update squad “${v("squadName") || (v("squadId") ? `#${v("squadId")}` : "")}”`;
        if (act === "remove_member") return `Remove ${v("clientName") || "player"} from ${v("squadName") || "squad"}`;
        return `Update ${v("clientName") || "player"} on ${v("squadName") || "squad"}`;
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
          return JSON.stringify({ result: `Created squad "${created.name}" (#${created.id}).`, squadId: created.id });
        }

        const resolved = resolveSquad(ctx, input);
        if ("error" in resolved) return JSON.stringify({ error: resolved.error });

        if (action === "update_squad") {
          updateSquad(resolved.id, {
            ...(input.code ? { code: str(input.code) as GaaCode } : {}),
            ...(input.ageGroup !== undefined ? { ageGroup: str(input.ageGroup) } : {}),
            ...(input.season !== undefined ? { season: str(input.season) } : {}),
            ...(input.defaultFormat != null ? { defaultFormat: Number(input.defaultFormat) } : {}),
            ...(input.primaryColour !== undefined ? { primaryColour: str(input.primaryColour) } : {}),
            ...(input.secondaryColour !== undefined ? { secondaryColour: str(input.secondaryColour) } : {}),
          });
          return JSON.stringify({ result: `Updated squad "${resolved.name}".`, squadId: resolved.id });
        }

        const db = tdb(ctx);
        const c = findOneClient(db, String(input.clientName || ""));
        if (!c) return JSON.stringify({ error: `No player matching "${input.clientName}".` });
        if ("ambiguous" in c) return JSON.stringify({ error: `Multiple players match: ${c.ambiguous.join(", ")}.` });

        if (action === "remove_member") {
          removeSquadMember(resolved.id, c.id);
          return JSON.stringify({ result: `Removed ${c.name} from "${resolved.name}".` });
        }

        upsertSquadMember({
          squadId: resolved.id,
          clientId: c.id,
          ...(input.primaryPosition !== undefined ? { primaryPosition: str(input.primaryPosition) } : {}),
          ...(input.positionGroup !== undefined ? { positionGroup: (str(input.positionGroup) as GaaPositionGroup) || null } : {}),
          ...(input.defaultJersey !== undefined ? { defaultJersey: input.defaultJersey != null ? Math.round(num(input.defaultJersey, 0)) : null } : {}),
          ...(input.availabilityStatus !== undefined ? { availabilityStatus: str(input.availabilityStatus) as GaaAvailabilityStatus } : {}),
          ...(input.availabilityNote !== undefined ? { availabilityNote: str(input.availabilityNote) } : {}),
        });
        return JSON.stringify({ result: `Updated ${c.name} on "${resolved.name}".`, squadId: resolved.id, clientId: c.id });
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
        positionGroup: { type: "string", enum: ["goalkeeper", "backs", "midfield", "forwards"], description: "Optional: assign only to this unit." },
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

      const db = tdb(ctx);
      let targetId = Number(input.targetId);
      let targetTitle = str(input.targetTitle) ?? "";

      if (!Number.isInteger(targetId) || targetId <= 0) {
        if (!targetTitle) return JSON.stringify({ error: "Provide targetId or targetTitle." });
        if (kind === "workout_program") {
          const rows = db.select({ id: workoutPrograms.id, title: workoutPrograms.title }).from(workoutPrograms).where(like(workoutPrograms.title, `%${targetTitle}%`)).limit(8).all();
          const hit = findByTitle(rows, targetTitle);
          if (!hit) return JSON.stringify({ error: `No workout program matching "${targetTitle}".` });
          if ("ambiguous" in hit) return JSON.stringify({ error: `Multiple programs match: ${hit.ambiguous.join(", ")}.` });
          targetId = hit.id;
          targetTitle = hit.title;
        } else if (kind === "circuit") {
          const rows = db.select({ id: circuits.id, title: circuits.name }).from(circuits).where(like(circuits.name, `%${targetTitle}%`)).limit(8).all();
          const hit = findByTitle(rows, targetTitle);
          if (!hit) return JSON.stringify({ error: `No circuit matching "${targetTitle}".` });
          if ("ambiguous" in hit) return JSON.stringify({ error: `Multiple circuits match: ${hit.ambiguous.join(", ")}.` });
          targetId = hit.id;
          targetTitle = hit.title;
        } else {
          const rows = db.select({ id: nutritionPlans.id, title: nutritionPlans.title }).from(nutritionPlans).where(like(nutritionPlans.title, `%${targetTitle}%`)).limit(8).all();
          const hit = findByTitle(rows, targetTitle);
          if (!hit) return JSON.stringify({ error: `No nutrition plan matching "${targetTitle}".` });
          if ("ambiguous" in hit) return JSON.stringify({ error: `Multiple nutrition plans match: ${hit.ambiguous.join(", ")}.` });
          targetId = hit.id;
          targetTitle = hit.title;
        }
      }

      const res = await runWithTenant(ctx.tenantId, () =>
        assignToSquad({
          squadId: resolved.id,
          kind,
          targetId,
          positionGroup: (str(input.positionGroup) as GaaPositionGroup) || null,
          startWeek: input.startWeek != null ? Math.round(num(input.startWeek, 1)) : undefined,
        }),
      );
      return JSON.stringify({
        result: `Assigned "${targetTitle || `#${targetId}`}" to ${res.assignedCount} player(s) in "${resolved.name}" (${res.alreadyAssignedCount} already had it).`,
        ...res,
      });
    },
  }),

  defineTool({
    name: "list_gaa_events",
    description:
      "List upcoming or past GAA matches and pitch training sessions with dates, throw-in/meet times, venues, RSVP tallies, scorelines, and team sheet status.",
    inputSchema: {
      type: "object",
      properties: {
        squadId: { type: "integer" },
        squadName: { type: "string" },
        kind: { type: "string", enum: ["match", "training"] },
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
        const events = listGaaEvents({
          squadId,
          kind: (str(input.kind) as GaaEventKind) || undefined,
          limit: 80,
        })
          .filter((ev) => (!fromDate || ev.date >= fromDate) && (!toDate || ev.date <= toDate))
          .slice(0, 40);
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
            venueEircode: ev.venueEircode,
            status: ev.status,
            score:
              ev.ourGoals != null || ev.ourPoints != null
                ? `${formatGaaScore(ev.ourGoals, ev.ourPoints)} v ${formatGaaScore(ev.oppGoals, ev.oppPoints)}`
                : null,
            rsvpCounts: ev.rsvpCounts,
            teamSheetStatus: ev.teamSheetStatus,
          })),
        });
      }),
  }),

  defineTool({
    name: "create_gaa_event",
    description:
      "Schedule a GAA match or pitch training session for a squad, including date, throw-in/start time, meet time, venue name, address, Eircode, opponent, and competition.",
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
      "Update a GAA match or pitch training session: reschedule date/time/venue, change status (completed/postponed/cancelled), or record the final GAA Goals-Points scoreline.",
    inputSchema: {
      type: "object",
      properties: {
        eventId: { type: "integer" },
        eventTitle: { type: "string" },
        date: { type: "string" },
        startTime: { type: "string" },
        meetTime: { type: "string" },
        venueName: { type: "string" },
        venueEircode: { type: "string" },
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
      summarize: ({ v }) => `Update fixture ${v("eventTitle") || (v("eventId") ? `#${v("eventId")}` : "")}`,
    },
    run: (ctx, input) =>
      runWithTenant(ctx.tenantId, () => {
        const resolved = resolveEvent(ctx, input);
        if ("error" in resolved) return JSON.stringify({ error: resolved.error });
        updateGaaEvent(resolved.id, {
          ...(input.date !== undefined ? { date: String(input.date) } : {}),
          ...(input.startTime !== undefined ? { startTime: String(input.startTime) } : {}),
          ...(input.meetTime !== undefined ? { meetTime: str(input.meetTime) } : {}),
          ...(input.venueName !== undefined ? { venueName: str(input.venueName) } : {}),
          ...(input.venueEircode !== undefined ? { venueEircode: str(input.venueEircode) } : {}),
          ...(input.notes !== undefined ? { notes: str(input.notes) } : {}),
          ...(input.status !== undefined ? { status: str(input.status) as GaaEventStatus } : {}),
          ...(input.ourGoals !== undefined ? { ourGoals: input.ourGoals != null ? Number(input.ourGoals) : null } : {}),
          ...(input.ourPoints !== undefined ? { ourPoints: input.ourPoints != null ? Number(input.ourPoints) : null } : {}),
          ...(input.oppGoals !== undefined ? { oppGoals: input.oppGoals != null ? Number(input.oppGoals) : null } : {}),
          ...(input.oppPoints !== undefined ? { oppPoints: input.oppPoints != null ? Number(input.oppPoints) : null } : {}),
        });
        return JSON.stringify({ result: `Updated "${resolved.title}".`, eventId: resolved.id });
      }),
  }),

  defineTool({
    name: "get_squad_availability",
    description:
      "Check who is In, Doubtful, Out, or still awaiting reply for a specific GAA match or pitch training session, alongside each player's squad injury/fitness flag.",
    inputSchema: {
      type: "object",
      properties: {
        eventId: { type: "integer" },
        eventTitle: { type: "string" },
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
          event: ev ? { id: ev.id, title: ev.title, squadName: ev.squadName, date: ev.date, startTime: ev.startTime } : null,
          counts: ev?.rsvpCounts ?? null,
          players: roster.map((r) => ({
            clientId: r.clientId,
            name: r.fullName,
            position: r.primaryPosition,
            defaultJersey: r.defaultJersey,
            fitness: r.availabilityStatus,
            fitnessNote: r.availabilityNote,
            rsvp: r.rsvpStatus ?? "pending",
            rsvpReason: r.rsvpReason,
          })),
        });
      }),
  }),

  defineTool({
    name: "set_team_sheet",
    description:
      "Draft or publish a GAA 1–15 (or 13/11/9-a-side) matchday team sheet for a fixture, assigning players to jersey slots 1–15 and subs 16+, with optional Captain/Vice-Captain badges and tactical notes.",
    inputSchema: {
      type: "object",
      properties: {
        eventId: { type: "integer" },
        eventTitle: { type: "string" },
        format: { type: "integer", enum: [15, 13, 11, 9] },
        status: { type: "string", enum: ["draft", "published"], description: "Default draft; set published to show players in the Player App." },
        tacticalNotes: { type: "string" },
        slots: {
          type: "array",
          items: {
            type: "object",
            properties: {
              slotNumber: { type: "integer", description: "1–15 for starters, 16+ for substitutes." },
              playerName: { type: "string", description: "Player name (matched against club players; falls back to custom label if not found)." },
              roleBadge: { type: "string", enum: ["captain", "vice_captain"] },
            },
            required: ["slotNumber", "playerName"],
          },
        },
      },
      required: ["slots"],
    },
    category: "coaching",
    stepLabel: "Building the team sheet",
    write: {
      label: "Save GAA team sheet",
      summarize: ({ v, input }) => {
        const count = Array.isArray(input.slots) ? input.slots.length : 0;
        const pub = input.status === "published" ? "Publish" : "Save draft";
        return `${pub} team sheet (${count} players) for ${v("eventTitle") || (v("eventId") ? `fixture #${v("eventId")}` : "match")}`;
      },
    },
    run: (ctx, input) =>
      runWithTenant(ctx.tenantId, () => {
        const resolved = resolveEvent(ctx, input);
        if ("error" in resolved) return JSON.stringify({ error: resolved.error });
        const sheet = getOrCreateTeamSheetForEvent(resolved.id);
        if (!sheet) return JSON.stringify({ error: "Could not initialise team sheet." });

        const db = tdb(ctx);
        const rawSlots = Array.isArray(input.slots) ? (input.slots as Array<Record<string, unknown>>) : [];
        const mapped: SaveTeamSheetSlotInput[] = [];
        for (const s of rawSlots) {
          const slotNumber = Math.round(num(s.slotNumber, 0));
          const pname = String(s.playerName || "").trim();
          if (slotNumber < 1 || !pname) continue;
          const hit = findOneClient(db, pname);
          const clientId = hit && !("ambiguous" in hit) ? hit.id : null;
          mapped.push({
            slotNumber,
            clientId,
            customLabel: clientId ? null : pname,
            roleBadge:
              s.roleBadge === "captain" || s.roleBadge === "vice_captain"
                ? (s.roleBadge as GaaRoleBadge)
                : null,
          });
        }

        const saved = saveTeamSheet(sheet.id, {
          ...(input.format != null ? { format: normaliseGaaFormat(Number(input.format)) } : {}),
          status: (str(input.status) as GaaTeamSheetStatus) === "published" ? "published" : "draft",
          ...(input.tacticalNotes !== undefined ? { tacticalNotes: str(input.tacticalNotes) } : {}),
          slots: mapped,
        })!;

        return JSON.stringify({
          result: `${saved.status === "published" ? "Published" : "Saved draft"} team sheet for "${resolved.title}" with ${saved.slots.length} player(s).`,
          teamSheetId: saved.id,
          url: `/fixtures/${resolved.id}/team-sheet`,
          imageUrl: `/api/gaa/team-sheets/${saved.id}/image?download=1`,
        });
      }),
  }),
];

export const GAA_TOOL_SET: ReadonlySet<string> = new Set(GAA_TOOLS.map((t) => t.name));
