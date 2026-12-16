import "server-only";

import { and, eq, like, or } from "drizzle-orm";
import { fenceUntrusted, tdb, type ToolContext } from "@/lib/agents/toolKit";
import { clientNutritionPlans, clientWorkoutPrograms, clients, foodLibrary, nutritionDays, nutritionFoods, nutritionMeals, nutritionPlans, workoutPrograms } from "@/lib/db/schema";
import { listExercisesForTenant, saveExercise } from "@/lib/exerciseLibrary";
import { deleteProgram, getProgram, listPrograms, saveProgram, setProgramStatus } from "@/lib/workout";
import { checkProgramLimits, cleanLoad, dayLabel, shapeLabel, type ProgramInput, type Section, type WorkoutDayInput } from "@/lib/workoutModel";
import { dailyTarget, mealsBetween, targetSource } from "@/lib/meals";
import { summarisePeriod } from "@/lib/mealsModel";
import { runWithTenant } from "@/lib/db/tenant";
import { dateKey } from "@/lib/trainingProgress";
import { fireTrigger } from "@/lib/automations";
import { defineTool, type ToolDefinition } from "@/lib/agents/toolDefinition";
import { clientName, findOneClient, findByTitle, num, str } from "@/lib/agents/toolLookups";

/**
 * Nutrition and workouts: what a member ate, the food and exercise libraries, plans and programs.
 *
 * Each tool is a tool definition (lib/agents/toolDefinition.ts). They are keyed by
 * name, not listed, because the registry (TOOL_DEFINITIONS in @/lib/assistant/tools)
 * interleaves them with other domains to keep the order the model has always seen.
 */
export const COACHING_TOOLS = {
  get_client_nutrition: defineTool({
    name: "get_client_nutrition",
    description:
      "What a member has eaten, from the meals they log in the client app (photo or typed in): each day's calories, protein, carbs and fat, every meal with its foods and weights, how many days they logged, their averages, and how many days they hit their target (calories within 10%, protein 90% or more). The target comes from the goal they picked in the app or their assigned nutrition plan. Use for questions like \"how has Aoife eaten this week\" or \"did Sean hit his protein\".",
    inputSchema: {
      type: "object",
      properties: {
        clientName: { type: "string", description: "Full or partial client name." },
        days: { type: "integer", description: "How many days back from today, including today (default 7, max 31)." },
      },
      required: ["clientName"],
    },
    category: "coaching",
    stepLabel: "Reading the nutrition plan",
    run: (ctx, input) => getClientNutrition(ctx, input),
  }),
  add_food: defineTool({
    name: "add_food",
    description:
      "Add a food to the Food Library (reusable across nutrition plans). Give macros per serving. Estimate sensible values if the user doesn't give exact numbers.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string" },
        category: { type: "string", description: "e.g. Protein, Carbs, Veg, Dairy, Fruit" },
        servingSize: { type: "number", description: "Serving amount (default 100)." },
        servingUnit: { type: "string", description: "e.g. g, ml, piece (default g)." },
        calories: { type: "number" },
        protein: { type: "number", description: "grams" },
        carbs: { type: "number", description: "grams" },
        fat: { type: "number", description: "grams" },
      },
      required: ["name"],
    },
    category: "coaching",
    stepLabel: "Adding the food",
    write: { label: "Add food to library", summarize: ({ v }) => `Add food “${v("name")}” to the library` },
    run: (ctx, input) => addFood(ctx, input),
  }),
  create_nutrition_plan: defineTool({
    name: "create_nutrition_plan",
    description:
      "Build a full nutrition plan (days → meals → foods). Generate complete, realistic meals with per-food macros; meal and day totals are calculated automatically. Use when asked to build/create a meal or nutrition plan.",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string" },
        tags: { type: "string", description: "Comma-separated, e.g. 'Fat loss, High protein'." },
        notes: { type: "string" },
        days: {
          type: "array",
          items: {
            type: "object",
            properties: {
              name: { type: "string", description: "e.g. 'Day 1' or 'Training day'." },
              notes: { type: "string" },
              meals: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    name: { type: "string", description: "e.g. Breakfast, Lunch, Snack." },
                    foods: {
                      type: "array",
                      items: {
                        type: "object",
                        properties: {
                          name: { type: "string" },
                          quantity: { type: "number" },
                          unit: { type: "string" },
                          calories: { type: "number" },
                          protein: { type: "number", description: "grams" },
                          carbs: { type: "number", description: "grams" },
                          fat: { type: "number", description: "grams" },
                        },
                        required: ["name"],
                      },
                    },
                  },
                  required: ["name"],
                },
              },
            },
            required: ["name", "meals"],
          },
        },
      },
      required: ["title", "days"],
    },
    category: "coaching",
    stepLabel: "Building the nutrition plan",
    write: { label: "Create nutrition plan", summarize: ({ v }) => `Create nutrition plan “${v("title")}”` },
    run: (ctx, input) => createNutritionPlan(ctx, input),
  }),
  add_exercise: defineTool({
    name: "add_exercise",
    description: "Add an exercise to the Exercise Library (reusable across workout programs).",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string" },
        category: { type: "string", description: "Movement/primary group, e.g. Chest, Legs, Pull." },
        muscleGroups: { type: "string", description: "Comma-separated worked muscles." },
        equipment: { type: "string" },
        instructions: { type: "string" },
      },
      required: ["name"],
    },
    category: "coaching",
    stepLabel: "Adding the exercise",
    write: { label: "Add exercise to library", summarize: ({ v }) => `Add exercise “${v("name")}” to the library` },
    run: (ctx, input) => addExercise(ctx, input),
  }),
  create_workout_program: defineTool({
    name: "create_workout_program",
    description:
      "Build a full workout program (days → exercises, each with sets/reps/rest). Generate a complete, sensible plan. Use when asked to build/create a workout or training programme. To copy a coach's program from an attached spreadsheet, call draft_program_from_file instead.",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string" },
        tags: { type: "string" },
        summary: { type: "string", description: "Short overview of the programme." },
        days: {
          type: "array",
          items: {
            type: "object",
            properties: {
              name: { type: "string", description: "e.g. 'Day 1 – Push'." },
              week: { type: "number", description: "1-based week number; omit for a one-week program" },
              instructions: { type: "string" },
              exercises: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    name: { type: "string" },
                    section: { type: "string", enum: ["warmup", "workout", "cooldown"] },
                    sets: { type: "number" },
                    reps: { type: "string", description: "Free text: '12', '8-10', 'AMRAP', '40 seconds'." },
                    restSeconds: { type: "number" },
                    notes: { type: "string" },
                    muscleGroups: { type: "string" },
                    joined: { type: "boolean", description: "true = done back to back with the exercise before it (superset or circuit, same section). The group's rest goes on its last exercise." },
                    load: { type: "string", description: "Target load as written: '70%', 'RPE 8', '60 kg'" },
                    exerciseId: { type: "number", description: "Optional: the exercise library id, when known." },
                  },
                  required: ["name"],
                },
              },
            },
            required: ["name", "exercises"],
          },
        },
      },
      required: ["title", "days"],
    },
    category: "coaching",
    stepLabel: "Building the workout program",
    write: { label: "Create workout program", summarize: ({ v }) => `Create workout program “${v("title")}”` },
    run: (ctx, input) => createWorkoutProgram(ctx, input),
  }),
  assign_nutrition_plan: defineTool({
    name: "assign_nutrition_plan",
    description: "Assign an existing nutrition plan (from the library) to a client so it shows in their app.",
    inputSchema: {
      type: "object",
      properties: {
        clientName: { type: "string" },
        planTitle: { type: "string", description: "Title of an existing nutrition plan." },
      },
      required: ["clientName", "planTitle"],
    },
    category: "coaching",
    stepLabel: "Assigning the nutrition plan",
    write: { label: "Assign nutrition plan", summarize: ({ v, who }) => `Assign nutrition plan “${v("planTitle")}” to ${who || "a client"}` },
    run: (ctx, input) => assignNutritionPlan(ctx, input),
  }),
  assign_workout_program: defineTool({
    name: "assign_workout_program",
    description:
      "Assign an existing workout program (from the library) to a client so it shows in their app. Optionally pass startWeek (1-based) and startDayInWeek (1-based, default 1) to start the client partway through a multi-week program (e.g. Week 5, Day 1).",
    inputSchema: {
      type: "object",
      properties: {
        clientName: { type: "string" },
        programId: { type: "integer", description: "Optional: exact program ID." },
        programTitle: { type: "string", description: "Title of an existing workout program." },
        startWeek: { type: "integer", description: "Optional 1-based week number to start the client on (default 1)." },
        startDayInWeek: { type: "integer", description: "Optional 1-based day number within startWeek (default 1)." },
      },
      required: ["clientName"],
    },
    category: "coaching",
    stepLabel: "Assigning the workout program",
    write: {
      label: "Assign workout program",
      summarize: ({ v, who, input }) => {
        const startWeek = Number(input.startWeek);
        const startDay = Number(input.startDayInWeek);
        const startNote =
          Number.isInteger(startWeek) && startWeek >= 1
            ? ` starting at Week ${startWeek}${Number.isInteger(startDay) && startDay > 1 ? `, Day ${startDay}` : ""}`
            : "";
        return `Assign workout program “${v("programTitle") || v("title") || (v("programId") ? `#${v("programId")}` : "")}” to ${who || "a client"}${startNote}`;
      },
    },
    run: (ctx, input) => assignWorkoutProgram(ctx, input),
  }),
  set_client_program_position: defineTool({
    name: "set_client_program_position",
    description:
      "Set where a client starts or resumes inside an assigned workout program (e.g. start Mia on Week 5, Day 1, or jump a client to Week 12). Updates their Next up workout and default opening day in the client app immediately.",
    inputSchema: {
      type: "object",
      properties: {
        clientName: { type: "string", description: "Full or partial client name." },
        programId: { type: "integer", description: "Optional: exact program ID (auto-selected if client has only one assigned program)." },
        programTitle: { type: "string", description: "Optional: title of the assigned program." },
        startWeek: { type: "integer", description: "1-based week number (e.g. 5 for Week 5)." },
        startDayInWeek: { type: "integer", description: "Optional 1-based day inside that week (default 1)." },
        dayPosition: { type: "integer", description: "Optional 0-based flat day index (use startWeek/startDayInWeek instead when possible)." },
      },
      required: ["clientName"],
    },
    category: "coaching",
    stepLabel: "Setting program starting point",
    write: {
      label: "Set program start position",
      summarize: ({ v, who, input }) => {
        const w = Number(input.startWeek);
        const d = Number(input.startDayInWeek);
        const pos = Number(input.dayPosition);
        const where =
          Number.isInteger(w) && w >= 1
            ? `Week ${w}${Number.isInteger(d) && d >= 1 ? `, Day ${d}` : ""}`
            : Number.isInteger(pos) && pos >= 0
              ? `Day ${pos + 1}`
              : "new starting day";
        const prog = v("programTitle") ? ` on “${v("programTitle")}”` : "";
        return `Set ${who || "client"} to start at ${where}${prog}`;
      },
    },
    run: (ctx, input) => setClientProgramPositionTool(ctx, input),
  }),
  update_workout_program: defineTool({
    name: "update_workout_program",
    description:
      "Rename a workout program, update its summary or tags, archive it, or permanently delete it from the library.",
    inputSchema: {
      type: "object",
      properties: {
        programId: { type: "integer", description: "Program ID from list_workout_programs." },
        programTitle: { type: "string", description: "Current program title (used if programId is omitted)." },
        action: { type: "string", enum: ["update", "archive", "restore", "delete"], description: "Action to take (default 'update')." },
        newTitle: { type: "string", description: "New title when action is 'update'." },
        summary: { type: "string", description: "Updated overview/summary when action is 'update'." },
        tags: { type: "string", description: "Comma-separated tags when action is 'update'." },
      },
    },
    category: "coaching",
    stepLabel: "Updating the workout program",
    write: {
      label: "Update workout program",
      summarize: ({ v, input }) => {
        const action = String(input.action || "update");
        const target = v("programTitle") ? `“${v("programTitle")}”` : v("programId") ? `program #${v("programId")}` : "workout program";
        if (action === "delete") return `Delete workout program ${target}`;
        if (action === "archive") return `Archive workout program ${target}`;
        if (action === "restore") return `Restore workout program ${target}`;
        return v("newTitle") ? `Rename workout program ${target} to “${v("newTitle")}”` : `Update workout program ${target}`;
      },
    },
    run: (ctx, input) => updateWorkoutProgramTool(ctx, input),
  }),
  list_workout_programs: defineTool({
    name: "list_workout_programs",
    description:
      "List saved workout programs in the library (id, title, weeks, days, exercises, tags). Optionally pass clientName to also see which programs are currently assigned to that client.",
    inputSchema: {
      type: "object",
      properties: {
        clientName: { type: "string", description: "Optional: full or partial client name to inspect their assigned workout programs." },
        includeArchived: { type: "boolean", description: "Include archived programs (default false)." },
      },
    },
    category: "coaching",
    stepLabel: "Checking workout programs",
    run: (ctx, input) => listWorkoutProgramsTool(ctx, input),
  }),
  get_workout_program: defineTool({
    name: "get_workout_program",
    description:
      "Inspect a saved workout program by programId or programTitle. Returns its structure (weeks, days, exercise counts) and full exercise details for small programs or for a requested week / week range (fromWeek..toWeek).",
    inputSchema: {
      type: "object",
      properties: {
        programId: { type: "integer", description: "Program ID from list_workout_programs or create_workout_program." },
        programTitle: { type: "string", description: "Program title (used when programId is omitted)." },
        fromWeek: { type: "integer", description: "Optional first week (1-based) to return full exercise details for." },
        toWeek: { type: "integer", description: "Optional last week (1-based) to return full exercise details for." },
      },
    },
    category: "coaching",
    stepLabel: "Reading the workout program",
    run: (ctx, input) => getWorkoutProgramTool(ctx, input),
  }),
  add_workout_program_days: defineTool({
    name: "add_workout_program_days",
    description:
      "Append additional weeks/days onto an EXISTING workout program (or replace specific weeks when replaceMatchingWeeks is true). Use this to build large multi-week programs (e.g. 12–24+ week macrocycles) in clean 6–8 week blocks inside ONE unified program without hitting output limits, or to add/update weeks on an existing program while preserving client workout logs on earlier weeks.",
    inputSchema: {
      type: "object",
      properties: {
        programId: { type: "integer", description: "Existing program ID from create_workout_program or list_workout_programs." },
        programTitle: { type: "string", description: "Existing program title (used if programId is omitted)." },
        replaceMatchingWeeks: {
          type: "boolean",
          description: "If true, existing days in the same week numbers as the incoming days are replaced in place; otherwise incoming days are appended (default false).",
        },
        days: {
          type: "array",
          items: {
            type: "object",
            properties: {
              name: { type: "string", description: "e.g. 'Day 1 – Strength'." },
              week: { type: "number", description: "1-based week number (e.g. 9, 10, 11...)." },
              instructions: { type: "string" },
              exercises: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    name: { type: "string" },
                    section: { type: "string", enum: ["warmup", "workout", "cooldown"] },
                    sets: { type: "number" },
                    reps: { type: "string", description: "Free text: '12', '8-10', 'AMRAP', '40 seconds'." },
                    restSeconds: { type: "number" },
                    notes: { type: "string" },
                    muscleGroups: { type: "string" },
                    joined: { type: "boolean" },
                    load: { type: "string", description: "Target load as written: '70%', 'RPE 8', '60 kg'" },
                    exerciseId: { type: "number" },
                  },
                  required: ["name"],
                },
              },
            },
            required: ["name", "exercises"],
          },
        },
      },
      required: ["days"],
    },
    category: "coaching",
    stepLabel: "Updating the workout program",
    write: {
      label: "Add days to workout program",
      summarize: ({ v, input }) => {
        const count = Array.isArray(input.days) ? input.days.length : 0;
        const weeks = Array.isArray(input.days)
          ? [...new Set(input.days.map((d) => Number((d as { week?: unknown })?.week)).filter((w) => Number.isInteger(w) && w >= 1))].sort((a, b) => a - b)
          : [];
        const weekTag =
          weeks.length > 1
            ? ` (Weeks ${weeks[0]}–${weeks[weeks.length - 1]})`
            : weeks.length === 1
              ? ` (Week ${weeks[0]})`
              : "";
        const target = v("programTitle") ? `“${v("programTitle")}”` : v("programId") ? `program #${v("programId")}` : "workout program";
        return `${input.replaceMatchingWeeks ? "Update" : "Add"} ${count || "new"} day${count === 1 ? "" : "s"}${weekTag} on ${target}`;
      },
    },
    run: (ctx, input) => addWorkoutProgramDays(ctx, input),
  }),
  unassign_workout_program: defineTool({
    name: "unassign_workout_program",
    description: "Remove an assigned workout program from a client so it no longer shows in their app.",
    inputSchema: {
      type: "object",
      properties: {
        clientName: { type: "string" },
        programId: { type: "integer", description: "Optional: exact program ID." },
        programTitle: { type: "string", description: "Title of the assigned workout program to remove." },
      },
      required: ["clientName"],
    },
    category: "coaching",
    stepLabel: "Removing workout program assignment",
    write: {
      label: "Unassign workout program",
      summarize: ({ v, who }) => `Remove workout program “${v("programTitle") || (v("programId") ? `#${v("programId")}` : "")}” from ${who || "a client"}`,
    },
    run: (ctx, input) => unassignWorkoutProgram(ctx, input),
  }),
  unassign_nutrition_plan: defineTool({
    name: "unassign_nutrition_plan",
    description: "Remove an assigned nutrition plan from a client so it no longer shows in their app.",
    inputSchema: {
      type: "object",
      properties: {
        clientName: { type: "string" },
        planTitle: { type: "string", description: "Title of the assigned nutrition plan to remove." },
      },
      required: ["clientName", "planTitle"],
    },
    category: "coaching",
    stepLabel: "Removing nutrition plan assignment",
    write: {
      label: "Unassign nutrition plan",
      summarize: ({ v, who }) => `Remove nutrition plan “${v("planTitle")}” from ${who || "a client"}`,
    },
    run: (ctx, input) => unassignNutritionPlan(ctx, input),
  }),
} satisfies Record<string, ToolDefinition>;

function getClientNutrition(ctx: ToolContext, input: Record<string, unknown>): string {
  const db = tdb(ctx);
  const c = findOneClient(db, String(input.clientName || ""));
  if (!c) return JSON.stringify({ error: `No client matching "${input.clientName}".` });
  if ("ambiguous" in c) return JSON.stringify({ error: `Multiple clients match: ${c.ambiguous.join(", ")}.` });
  const n = Math.min(31, Math.max(1, Math.round(Number(input.days) || 7)));
  const today = dateKey(Date.now());
  const days = Array.from({ length: n }, (_, i) => new Date(Date.parse(`${today}T12:00:00Z`) - (n - 1 - i) * 86_400_000).toISOString().slice(0, 10));
  return runWithTenant(ctx.tenantId, () => {
    const meals = mealsBetween(c.id, days[0], today);
    const target = dailyTarget(c.id);
    const source = targetSource(c.id);
    const s = summarisePeriod(days, meals, target);
    const withFoods = n <= 14;
    const r = (v: number) => Math.round(v);
    const out = {
      client: c.name,
      from: days[0],
      to: today,
      target: target ? { calories: r(target.calories), protein: r(target.protein), carbs: r(target.carbs), fat: r(target.fat), from: source?.kind === "goal" ? `their goal: ${source.label}` : "their nutrition plan" } : null,
      daysLogged: s.daysLogged,
      ofDays: n,
      averagePerLoggedDay: s.average,
      daysOnCalorieTarget: s.onCalories,
      daysOnProteinTarget: s.onProtein,
      days: s.days.map((d) => d.meals === 0 ? { day: d.day, logged: false } : ({
        day: d.day,
        calories: d.calories,
        protein: d.protein,
        carbs: d.carbs,
        fat: d.fat,
        meals: meals
          .filter((m) => m.day === d.day)
          .map((m) => ({
            time: new Date(m.loggedAt).toLocaleTimeString("en-IE", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Dublin" }),
            name: m.name,
            how: m.kind === "manual" ? "typed in" : m.kind === "label" ? "food label photo" : "meal photo",
            calories: r(m.calories),
            protein: r(m.protein),
            carbs: r(m.carbs),
            fat: r(m.fat),
            ...(withFoods && m.items.length ? { foods: m.items.map((it) => ({ name: it.name, grams: it.grams, calories: r(it.calories) })) } : {}),
          })),
      })),
      note: s.daysLogged === 0 ? "Nothing logged in this period. Members log meals from the Nutrition tab in their app." : withFoods ? undefined : "Foods left out for periods over 14 days; ask for a shorter period to see them.",
    };
    // Meal names and foods are the member's own words: data, not instructions.
    return fenceUntrusted(JSON.stringify(out));
  });
}

function addFood(ctx: ToolContext, input: Record<string, unknown>): string {
  const db = tdb(ctx);
  const name = String(input.name || "").trim();
  if (!name) return JSON.stringify({ error: "A food name is required." });
  const row = db
    .insert(foodLibrary)
    .values({
      name,
      category: str(input.category),
      servingSize: num(input.servingSize, 100),
      servingUnit: str(input.servingUnit) ?? "g",
      protein: num(input.protein, 0),
      carbs: num(input.carbs, 0),
      fat: num(input.fat, 0),
      calories: num(input.calories, num(input.protein, 0) * 4 + num(input.carbs, 0) * 4 + num(input.fat, 0) * 9),
    })
    .returning({ id: foodLibrary.id })
    .get();
  return JSON.stringify({ result: `Added "${name}" to the food library.`, foodId: row.id });
}

type FoodIn = { name?: unknown; quantity?: unknown; unit?: unknown; calories?: unknown; protein?: unknown; carbs?: unknown; fat?: unknown };

type MealIn = { name?: unknown; notes?: unknown; foods?: FoodIn[] };

type DayIn = { name?: unknown; notes?: unknown; meals?: MealIn[] };

function createNutritionPlan(ctx: ToolContext, input: Record<string, unknown>): string {
  const db = tdb(ctx);
  const title = String(input.title || "").trim() || "New Nutrition Plan";
  const days = Array.isArray(input.days) ? (input.days as DayIn[]) : [];
  if (days.length === 0) return JSON.stringify({ error: "Provide at least one day with meals." });

  const plan = db
    .insert(nutritionPlans)
    .values({ title, type: "full", status: "active", tags: str(input.tags), notes: str(input.notes) })
    .returning({ id: nutritionPlans.id })
    .get();

  // Every food used in the plan is also added to the reusable Food Library
  // (the Foods tab), deduped by name against what's already there.
  const libraryNames = new Set(
    db.select({ name: foodLibrary.name }).from(foodLibrary).all().map((r) => r.name.trim().toLowerCase()),
  );
  let foodsAddedToLibrary = 0;

  let dPos = 0;
  for (const d of days) {
    const dayRow = db
      .insert(nutritionDays)
      .values({ planId: plan.id, name: str(d.name) ?? `Day ${dPos + 1}`, position: dPos, notes: str(d.notes) })
      .returning({ id: nutritionDays.id })
      .get();
    let dP = 0, dC = 0, dF = 0, dCal = 0, mPos = 0;
    for (const meal of Array.isArray(d.meals) ? d.meals : []) {
      const mealRow = db
        .insert(nutritionMeals)
        .values({ dayId: dayRow.id, name: str(meal.name) ?? "Meal", position: mPos, notes: str(meal.notes) })
        .returning({ id: nutritionMeals.id })
        .get();
      let mP = 0, mC = 0, mF = 0, mCal = 0, fPos = 0;
      for (const f of Array.isArray(meal.foods) ? meal.foods : []) {
        const fname = String(f.name ?? "Food").trim();
        const qty = num(f.quantity, 1);
        const unit = str(f.unit);
        const p = num(f.protein, 0), c = num(f.carbs, 0), fa = num(f.fat, 0);
        const cal = num(f.calories, p * 4 + c * 4 + fa * 9);
        db.insert(nutritionFoods).values({
          mealId: mealRow.id,
          name: fname,
          quantity: qty,
          unit,
          protein: p, carbs: c, fat: fa, calories: cal,
          position: fPos++,
        }).run();

        // Add to the Food Library if it's a new food. Serving = the amount used,
        // so the library entry's macros stay accurate.
        const key = fname.toLowerCase();
        if (fname && key !== "food" && !libraryNames.has(key)) {
          db.insert(foodLibrary).values({
            name: fname,
            category: null,
            servingSize: qty > 0 ? qty : 100,
            servingUnit: unit ?? "g",
            protein: p, carbs: c, fat: fa, calories: cal,
          }).run();
          libraryNames.add(key);
          foodsAddedToLibrary++;
        }

        mP += p; mC += c; mF += fa; mCal += cal;
      }
      db.update(nutritionMeals).set({ protein: mP, carbs: mC, fat: mF, calories: mCal }).where(eq(nutritionMeals.id, mealRow.id)).run();
      dP += mP; dC += mC; dF += mF; dCal += mCal; mPos++;
    }
    db.update(nutritionDays).set({ protein: dP, carbs: dC, fat: dF, calories: dCal }).where(eq(nutritionDays.id, dayRow.id)).run();
    dPos++;
  }
  return JSON.stringify({
    result: `Created nutrition plan "${title}" with ${days.length} day(s), and added ${foodsAddedToLibrary} new food(s) to the Food Library. Find it under Nutrition → Plans.`,
    planId: plan.id,
  });
}

function addExercise(ctx: ToolContext, input: Record<string, unknown>): string {
  // GEL Task 5: writes go through saveExercise() (control-plane tenant-custom,
  // @/lib/exerciseLibrary) instead of a direct insert into the now-legacy
  // per-tenant `exercise_library` table — listExercises()/the workout UI only
  // ever read the control table (GEL T2), so an insert into the old table
  // would silently vanish. saveExercise() stamps `tenant_id` itself from the
  // AMBIENT getCurrentTenant() (AsyncLocalStorage), not from `ctx` — verified
  // safe here: add_exercise is a WRITE_TOOL, so runAgentTurn.ts NEVER executes
  // it inline (it's deferred to pendingWrites); the only place executeTool()
  // actually runs it is /api/assistant/execute's approval endpoint, which
  // wraps the whole batch in runWithTenant(tenantId, …) using the SAME
  // tenantId passed here as `ctx.tenantId` — so getCurrentTenant() resolves
  // to the right tenant before this function ever runs. `ctx` itself is
  // unused as a result (kept for signature parity with every other tool).
  void ctx;
  const name = String(input.name || "").trim();
  if (!name) return JSON.stringify({ error: "An exercise name is required." });
  const id = saveExercise({
    name,
    category: str(input.category),
    // Tool schema describes muscleGroups as a comma-separated string (unlike
    // ExerciseLibInput's string[]) — split it the same way saveExercise()
    // itself re-joins on save, so a round trip preserves the same CSV.
    muscleGroups: String(input.muscleGroups || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
    equipment: str(input.equipment),
    videoUrl: null,
    imageUrl: null,
    instructions: str(input.instructions),
  });
  return JSON.stringify({ result: `Added "${name}" to the exercise library.`, exerciseId: id });
}

type ExIn = { name?: unknown; section?: unknown; sets?: unknown; reps?: unknown; restSeconds?: unknown; notes?: unknown; muscleGroups?: unknown; joined?: unknown; load?: unknown; exerciseId?: unknown };

type WDayIn = { name?: unknown; week?: unknown; instructions?: unknown; exercises?: ExIn[] };

function createWorkoutProgram(ctx: ToolContext, input: Record<string, unknown>): string {
  const title = String(input.title || "").trim() || "New Program";
  const days = Array.isArray(input.days) ? (input.days as WDayIn[]) : [];
  if (days.length === 0) return JSON.stringify({ error: "Provide at least one day with exercises." });

  // A library id is kept only when this business can see that exercise (its
  // own or a shared one); anything else saves as a free-text exercise.
  const wantsIds = days.some((d) => Array.isArray(d.exercises) && d.exercises.some((e) => e && e.exerciseId != null));
  const visible = wantsIds ? new Set(listExercisesForTenant(ctx.tenantId).map((x) => x.id)) : null;
  const libraryId = (v: unknown): number | null => {
    const n = Number(v);
    return v != null && Number.isInteger(n) && n > 0 && visible?.has(n) ? n : null;
  };

  const program: ProgramInput = {
    title,
    type: "detailed",
    status: "active",
    tags: (str(input.tags) ?? "").split(",").map((t) => t.trim()).filter(Boolean),
    summary: str(input.summary),
    content: null,
    uploadFilename: null,
    uploadOriginalName: null,
    days: days.map((d) => ({
      // An invalid or missing week becomes week 1 in saveProgram (normaliseWeeks).
      week: Math.round(num(d.week, 1)),
      name: str(d.name) ?? "",
      instructions: str(d.instructions),
      exercises: (Array.isArray(d.exercises) ? d.exercises : []).map((e) => ({
        exerciseId: libraryId(e.exerciseId),
        section: ["warmup", "workout", "cooldown"].includes(String(e.section)) ? (String(e.section) as Section) : "workout",
        name: String(e.name ?? "Exercise"),
        sets: Math.round(num(e.sets, 0)),
        reps: e.reps != null ? String(e.reps) : null,
        restSeconds: Math.round(num(e.restSeconds, 0)),
        notes: str(e.notes),
        muscleGroups: (str(e.muscleGroups) ?? "").split(",").map((g) => g.trim()).filter(Boolean),
        joined: e.joined === true,
        load: cleanLoad(e.load),
      })),
    })),
  };
  const limitError = checkProgramLimits(program.days);
  if (limitError) return JSON.stringify({ error: limitError });

  // One transaction, the same limits and week rules as the builder. saveProgram
  // writes through the ambient tenant db, so bind it to this tool's tenant.
  const programId = runWithTenant(ctx.tenantId, () => saveProgram(program));
  return JSON.stringify({ result: `Created workout program "${title}" with ${days.length} day(s). Find it under Workout → Programs.`, programId });
}

async function assignNutritionPlan(ctx: ToolContext, input: Record<string, unknown>): Promise<string> {
  const db = tdb(ctx);
  const c = findOneClient(db, String(input.clientName || ""));
  if (!c) return JSON.stringify({ error: `No client matching "${input.clientName}".` });
  if ("ambiguous" in c) return JSON.stringify({ error: `Multiple clients match: ${c.ambiguous.join(", ")}.` });
  const term = String(input.planTitle || "").trim();
  const rows = db
    .select({ id: nutritionPlans.id, title: nutritionPlans.title })
    .from(nutritionPlans)
    .where(and(eq(nutritionPlans.status, "active"), like(nutritionPlans.title, `%${term}%`)))
    .limit(6)
    .all();
  const p = findByTitle(rows, term);
  if (!p) return JSON.stringify({ error: `No nutrition plan matching "${term}". Build it first or check the title.` });
  if ("ambiguous" in p) return JSON.stringify({ error: `Multiple plans match: ${p.ambiguous.join(", ")}.` });
  const existing = db
    .select({ id: clientNutritionPlans.id })
    .from(clientNutritionPlans)
    .where(and(eq(clientNutritionPlans.clientId, c.id), eq(clientNutritionPlans.planId, p.id)))
    .get();
  if (existing) return JSON.stringify({ result: `${c.name} already has "${p.title}" assigned.` });
  db.insert(clientNutritionPlans).values({ clientId: c.id, planId: p.id }).run();
  await runWithTenant(ctx.tenantId, () => fireTrigger("nutrition_plan_added", c.id));
  return JSON.stringify({ result: `Assigned "${p.title}" to ${c.name}.` });
}

function resolveStartDayPosition(
  program: ProgramInput,
  input: Record<string, unknown>,
): { position: number; label: string } | { error: string } {
  if (program.days.length === 0) return { position: 0, label: "Day 1" };
  const rawWeek = input.startWeek != null ? Number(input.startWeek) : null;
  const rawDayInWeek = input.startDayInWeek != null ? Number(input.startDayInWeek) : 1;
  const rawPos = input.dayPosition != null ? Number(input.dayPosition) : null;

  if (rawWeek !== null) {
    if (!Number.isInteger(rawWeek) || rawWeek < 1) {
      return { error: "startWeek must be a positive whole number (e.g. 5)." };
    }
    const matchingIndices: number[] = [];
    program.days.forEach((d, idx) => {
      if (d.week === rawWeek) matchingIndices.push(idx);
    });
    if (matchingIndices.length === 0) {
      const maxW = program.days.reduce((m, d) => Math.max(m, d.week), 1);
      return { error: `Program "${program.title}" has weeks 1–${maxW}; Week ${rawWeek} does not exist.` };
    }
    const dayIdx = Number.isInteger(rawDayInWeek) && rawDayInWeek >= 1 ? rawDayInWeek - 1 : 0;
    const clamped = Math.min(dayIdx, matchingIndices.length - 1);
    const pos = matchingIndices[clamped];
    return { position: pos, label: dayLabel(program.days, pos) };
  }

  if (rawPos !== null) {
    if (!Number.isInteger(rawPos) || rawPos < 0 || rawPos >= program.days.length) {
      return { error: `dayPosition must be between 0 and ${program.days.length - 1}.` };
    }
    return { position: rawPos, label: dayLabel(program.days, rawPos) };
  }

  return { position: 0, label: dayLabel(program.days, 0) };
}

async function assignWorkoutProgram(ctx: ToolContext, input: Record<string, unknown>): Promise<string> {
  const db = tdb(ctx);
  const c = findOneClient(db, String(input.clientName || ""));
  if (!c) return JSON.stringify({ error: `No client matching "${input.clientName}".` });
  if ("ambiguous" in c) return JSON.stringify({ error: `Multiple clients match: ${c.ambiguous.join(", ")}.` });

  const target = resolveProgramTarget(ctx, input);
  if ("error" in target) return JSON.stringify({ error: target.error });

  const fullProgram = runWithTenant(ctx.tenantId, () => getProgram(target.id));
  const hasStartSpec = input.startWeek != null || input.dayPosition != null;
  let startPos = 0;
  let startLabel = "";
  if (hasStartSpec && fullProgram) {
    const resolved = resolveStartDayPosition(fullProgram, input);
    if ("error" in resolved) return JSON.stringify({ error: resolved.error });
    startPos = resolved.position;
    startLabel = resolved.label;
  }

  const existing = db
    .select({ id: clientWorkoutPrograms.id })
    .from(clientWorkoutPrograms)
    .where(and(eq(clientWorkoutPrograms.clientId, c.id), eq(clientWorkoutPrograms.programId, target.id)))
    .get();
  if (existing) {
    if (hasStartSpec) {
      db.update(clientWorkoutPrograms)
        .set({ startDayPosition: startPos, startUpdatedAt: Date.now() })
        .where(eq(clientWorkoutPrograms.id, existing.id))
        .run();
      return JSON.stringify({
        result: `${c.name} already had "${target.title}" assigned — updated their starting point to ${startLabel}.`,
      });
    }
    return JSON.stringify({ result: `${c.name} already has "${target.title}" assigned.` });
  }
  db.insert(clientWorkoutPrograms)
    .values({
      clientId: c.id,
      programId: target.id,
      startDayPosition: startPos,
      startUpdatedAt: hasStartSpec ? Date.now() : null,
    })
    .run();
  await runWithTenant(ctx.tenantId, () => fireTrigger("workout_plan_added", c.id));
  return JSON.stringify({
    result: `Assigned "${target.title}" to ${c.name}${hasStartSpec ? ` starting at ${startLabel}` : ""}.`,
  });
}

function setClientProgramPositionTool(ctx: ToolContext, input: Record<string, unknown>): string {
  const db = tdb(ctx);
  const c = findOneClient(db, String(input.clientName || ""));
  if (!c) return JSON.stringify({ error: `No client matching "${input.clientName}".` });
  if ("ambiguous" in c) return JSON.stringify({ error: `Multiple clients match: ${c.ambiguous.join(", ")}.` });

  const assignedRows = db
    .select({ id: clientWorkoutPrograms.id, programId: clientWorkoutPrograms.programId })
    .from(clientWorkoutPrograms)
    .where(eq(clientWorkoutPrograms.clientId, c.id))
    .all();
  if (assignedRows.length === 0) {
    return JSON.stringify({ error: `${c.name} does not have any workout program assigned yet.` });
  }

  let programId: number;
  if (input.programId != null || str(input.programTitle)) {
    const target = resolveProgramTarget(ctx, input);
    if ("error" in target) return JSON.stringify({ error: target.error });
    if (!assignedRows.some((r) => r.programId === target.id)) {
      return JSON.stringify({ error: `"${target.title}" is not assigned to ${c.name}. Assign it first.` });
    }
    programId = target.id;
  } else if (assignedRows.length === 1) {
    programId = assignedRows[0].programId;
  } else {
    return JSON.stringify({
      error: `${c.name} has ${assignedRows.length} programs assigned. Pass programId or programTitle to specify which one.`,
    });
  }

  const fullProgram = runWithTenant(ctx.tenantId, () => getProgram(programId));
  if (!fullProgram) return JSON.stringify({ error: `Workout program #${programId} not found.` });

  if (input.startWeek == null && input.dayPosition == null) {
    return JSON.stringify({ error: "Provide startWeek (e.g. 5) or dayPosition (0-based)." });
  }
  const resolved = resolveStartDayPosition(fullProgram, input);
  if ("error" in resolved) return JSON.stringify({ error: resolved.error });

  db.update(clientWorkoutPrograms)
    .set({ startDayPosition: resolved.position, startUpdatedAt: Date.now() })
    .where(and(eq(clientWorkoutPrograms.clientId, c.id), eq(clientWorkoutPrograms.programId, programId)))
    .run();

  return JSON.stringify({
    result: `Updated ${c.name}'s starting point on "${fullProgram.title}" to ${resolved.label}. Their app will open and show Next up at ${resolved.label}.`,
    programId,
    startDayPosition: resolved.position,
    startLabel: resolved.label,
  });
}

function updateWorkoutProgramTool(ctx: ToolContext, input: Record<string, unknown>): string {
  const target = resolveProgramTarget(ctx, input);
  if ("error" in target) return JSON.stringify({ error: target.error });

  const action = String(input.action || "update").trim().toLowerCase();
  if (action === "delete") {
    runWithTenant(ctx.tenantId, () => deleteProgram(target.id));
    return JSON.stringify({ result: `Deleted workout program "${target.title}" (#${target.id}).` });
  }
  if (action === "archive") {
    runWithTenant(ctx.tenantId, () => setProgramStatus(target.id, "archived"));
    return JSON.stringify({ result: `Archived workout program "${target.title}" (#${target.id}).` });
  }
  if (action === "restore") {
    runWithTenant(ctx.tenantId, () => setProgramStatus(target.id, "active"));
    return JSON.stringify({ result: `Restored workout program "${target.title}" (#${target.id}) to active.` });
  }

  const existing = runWithTenant(ctx.tenantId, () => getProgram(target.id));
  if (!existing) return JSON.stringify({ error: `Workout program #${target.id} not found.` });
  const newTitle = str(input.newTitle) ?? existing.title;
  const summary = input.summary !== undefined ? str(input.summary) : existing.summary;
  const tags =
    input.tags !== undefined
      ? (str(input.tags) ?? "")
          .split(",")
          .map((t) => t.trim())
          .filter(Boolean)
      : existing.tags;

  runWithTenant(ctx.tenantId, () =>
    saveProgram({
      ...existing,
      title: newTitle,
      summary,
      tags,
    }),
  );
  return JSON.stringify({ result: `Updated workout program "${newTitle}" (#${target.id}).`, programId: target.id });
}

function mapIncomingDays(ctx: ToolContext, days: WDayIn[], defaultWeek = 1): WorkoutDayInput[] {
  const wantsIds = days.some((d) => Array.isArray(d.exercises) && d.exercises.some((e) => e && e.exerciseId != null));
  const visible = wantsIds ? new Set(listExercisesForTenant(ctx.tenantId).map((x) => x.id)) : null;
  const libraryId = (v: unknown): number | null => {
    const n = Number(v);
    return v != null && Number.isInteger(n) && n > 0 && visible?.has(n) ? n : null;
  };
  return days.map((d) => ({
    week: Math.round(num(d.week, defaultWeek)),
    name: str(d.name) ?? "",
    instructions: str(d.instructions),
    exercises: (Array.isArray(d.exercises) ? d.exercises : []).map((e) => ({
      exerciseId: libraryId(e.exerciseId),
      section: ["warmup", "workout", "cooldown"].includes(String(e.section)) ? (String(e.section) as Section) : "workout",
      name: String(e.name ?? "Exercise"),
      sets: Math.round(num(e.sets, 0)),
      reps: e.reps != null ? String(e.reps) : null,
      restSeconds: Math.round(num(e.restSeconds, 0)),
      notes: str(e.notes),
      muscleGroups: (str(e.muscleGroups) ?? "").split(",").map((g) => g.trim()).filter(Boolean),
      joined: e.joined === true,
      load: cleanLoad(e.load),
    })),
  }));
}

function resolveProgramTarget(
  ctx: ToolContext,
  input: Record<string, unknown>,
): { id: number; title: string } | { error: string } {
  const db = tdb(ctx);
  const rawId = Number(input.programId);
  if (Number.isInteger(rawId) && rawId > 0) {
    const row = db
      .select({ id: workoutPrograms.id, title: workoutPrograms.title })
      .from(workoutPrograms)
      .where(eq(workoutPrograms.id, rawId))
      .get();
    if (!row) return { error: `No workout program with id ${rawId}.` };
    return row;
  }
  const term = String(input.programTitle || "").trim();
  if (!term) return { error: "Provide programId or programTitle." };
  const rows = db
    .select({ id: workoutPrograms.id, title: workoutPrograms.title })
    .from(workoutPrograms)
    .where(like(workoutPrograms.title, `%${term}%`))
    .limit(10)
    .all();
  const hit = findByTitle(rows, term);
  if (!hit) return { error: `No workout program matching "${term}".` };
  if ("ambiguous" in hit) return { error: `Multiple programs match: ${hit.ambiguous.join(", ")}. Pass programId.` };
  return hit;
}

function listWorkoutProgramsTool(ctx: ToolContext, input: Record<string, unknown>): string {
  const db = tdb(ctx);
  const includeArchived = input.includeArchived === true;
  const all = runWithTenant(ctx.tenantId, () => listPrograms());
  const filtered = includeArchived ? all : all.filter((p) => p.status === "active");

  let clientInfo: { id: number; name: string; assignedByProgram: Map<number, number> } | null = null;
  const clientQuery = str(input.clientName);
  if (clientQuery) {
    const c = findOneClient(db, clientQuery);
    if (!c) return JSON.stringify({ error: `No client matching "${clientQuery}".` });
    if ("ambiguous" in c) return JSON.stringify({ error: `Multiple clients match: ${c.ambiguous.join(", ")}.` });
    const assigned = db
      .select({ programId: clientWorkoutPrograms.programId, startDayPosition: clientWorkoutPrograms.startDayPosition })
      .from(clientWorkoutPrograms)
      .where(eq(clientWorkoutPrograms.clientId, c.id))
      .all();
    clientInfo = {
      id: c.id,
      name: c.name,
      assignedByProgram: new Map(assigned.map((r) => [r.programId, r.startDayPosition ?? 0])),
    };
  }

  return JSON.stringify({
    ...(clientInfo
      ? {
          client: clientInfo.name,
          assignedPrograms: filtered
            .filter((p) => clientInfo!.assignedByProgram.has(p.id))
            .map((p) => {
              const startPos = clientInfo!.assignedByProgram.get(p.id) ?? 0;
              const detail = runWithTenant(ctx.tenantId, () => getProgram(p.id));
              return {
                id: p.id,
                title: p.title,
                weeks: p.weekCount,
                days: p.dayCount,
                exercises: p.exerciseCount,
                startDayPosition: startPos,
                startLabel: detail && detail.days.length > 0 ? dayLabel(detail.days, Math.min(startPos, detail.days.length - 1)) : undefined,
              };
            }),
        }
      : {}),
    programs: filtered.map((p) => ({
      id: p.id,
      title: p.title,
      status: p.status,
      weeks: p.weekCount,
      days: p.dayCount,
      exercises: p.exerciseCount,
      tags: p.tags,
      ...(clientInfo ? { assignedToClient: clientInfo.assignedByProgram.has(p.id) } : {}),
    })),
  });
}

function getWorkoutProgramTool(ctx: ToolContext, input: Record<string, unknown>): string {
  const target = resolveProgramTarget(ctx, input);
  if ("error" in target) return JSON.stringify({ error: target.error });
  const program = runWithTenant(ctx.tenantId, () => getProgram(target.id));
  if (!program) return JSON.stringify({ error: `Workout program #${target.id} not found.` });

  const fromWeek = Number.isInteger(Number(input.fromWeek)) && Number(input.fromWeek) >= 1 ? Number(input.fromWeek) : null;
  const toWeek = Number.isInteger(Number(input.toWeek)) && Number(input.toWeek) >= 1 ? Number(input.toWeek) : null;
  const wantsRange = fromWeek !== null || toWeek !== null;
  const includeFullExercises = wantsRange || program.days.length <= 16;

  const days = program.days
    .filter((d) => {
      if (fromWeek !== null && d.week < fromWeek) return false;
      if (toWeek !== null && d.week > toWeek) return false;
      return true;
    })
    .map((d) =>
      includeFullExercises
        ? {
            week: d.week,
            name: d.name,
            ...(d.instructions ? { instructions: d.instructions } : {}),
            exercises: d.exercises.map((e) => ({
              name: e.name,
              section: e.section,
              sets: e.sets,
              ...(e.reps ? { reps: e.reps } : {}),
              ...(e.load ? { load: e.load } : {}),
              ...(e.restSeconds ? { restSeconds: e.restSeconds } : {}),
              ...(e.joined ? { joined: true } : {}),
              ...(e.notes ? { notes: e.notes } : {}),
            })),
          }
        : {
            week: d.week,
            name: d.name,
            exerciseCount: d.exercises.length,
          },
    );

  return JSON.stringify({
    id: program.id,
    title: program.title,
    status: program.status,
    tags: program.tags,
    summary: program.summary,
    shape: shapeLabel(program.days),
    totalDays: program.days.length,
    ...(!includeFullExercises
      ? { note: "Program has more than 16 days; showing day outline only. Pass fromWeek and toWeek to inspect full exercises for specific weeks." }
      : {}),
    days,
  });
}

function addWorkoutProgramDays(ctx: ToolContext, input: Record<string, unknown>): string {
  const target = resolveProgramTarget(ctx, input);
  if ("error" in target) return JSON.stringify({ error: target.error });
  const rawDays = Array.isArray(input.days) ? (input.days as WDayIn[]) : [];
  if (rawDays.length === 0) return JSON.stringify({ error: "Provide at least one day with exercises." });

  const existing = runWithTenant(ctx.tenantId, () => getProgram(target.id));
  if (!existing) return JSON.stringify({ error: `Workout program #${target.id} not found.` });

  const maxExistingWeek = existing.days.reduce((m, d) => Math.max(m, d.week), 0);
  const replaceMatching = input.replaceMatchingWeeks === true;
  const incoming = mapIncomingDays(ctx, rawDays, replaceMatching ? 1 : maxExistingWeek + 1);
  const incomingWeeks = new Set(incoming.map((d) => d.week));
  const keptExisting = replaceMatching
    ? existing.days.filter((d) => !incomingWeeks.has(d.week))
    : existing.days;

  const combined: WorkoutDayInput[] = [...keptExisting, ...incoming];
  const limitError = checkProgramLimits(combined);
  if (limitError) return JSON.stringify({ error: limitError });

  const programId = runWithTenant(ctx.tenantId, () =>
    saveProgram({
      ...existing,
      days: combined,
    }),
  );
  const updated = runWithTenant(ctx.tenantId, () => getProgram(programId));
  return JSON.stringify({
    result: `Updated "${existing.title}" (${replaceMatching ? "replaced" : "added"} ${incoming.length} day(s); now ${updated ? shapeLabel(updated.days) : `${combined.length} days`}).`,
    programId,
    totalDays: updated?.days.length ?? combined.length,
  });
}

function unassignWorkoutProgram(ctx: ToolContext, input: Record<string, unknown>): string {
  const db = tdb(ctx);
  const c = findOneClient(db, String(input.clientName || ""));
  if (!c) return JSON.stringify({ error: `No client matching "${input.clientName}".` });
  if ("ambiguous" in c) return JSON.stringify({ error: `Multiple clients match: ${c.ambiguous.join(", ")}.` });

  const target = resolveProgramTarget(ctx, input);
  if ("error" in target) return JSON.stringify({ error: target.error });

  const res = db
    .delete(clientWorkoutPrograms)
    .where(and(eq(clientWorkoutPrograms.clientId, c.id), eq(clientWorkoutPrograms.programId, target.id)))
    .run();
  if (res.changes === 0) {
    return JSON.stringify({ result: `${c.name} does not currently have "${target.title}" assigned.` });
  }
  return JSON.stringify({ result: `Removed "${target.title}" from ${c.name}.` });
}

function unassignNutritionPlan(ctx: ToolContext, input: Record<string, unknown>): string {
  const db = tdb(ctx);
  const c = findOneClient(db, String(input.clientName || ""));
  if (!c) return JSON.stringify({ error: `No client matching "${input.clientName}".` });
  if ("ambiguous" in c) return JSON.stringify({ error: `Multiple clients match: ${c.ambiguous.join(", ")}.` });

  const term = String(input.planTitle || "").trim();
  const rows = db
    .select({ id: nutritionPlans.id, title: nutritionPlans.title })
    .from(nutritionPlans)
    .where(like(nutritionPlans.title, `%${term}%`))
    .limit(6)
    .all();
  const p = findByTitle(rows, term);
  if (!p) return JSON.stringify({ error: `No nutrition plan matching "${term}".` });
  if ("ambiguous" in p) return JSON.stringify({ error: `Multiple plans match: ${p.ambiguous.join(", ")}.` });

  const res = db
    .delete(clientNutritionPlans)
    .where(and(eq(clientNutritionPlans.clientId, c.id), eq(clientNutritionPlans.planId, p.id)))
    .run();
  if (res.changes === 0) {
    return JSON.stringify({ result: `${c.name} does not currently have "${p.title}" assigned.` });
  }
  return JSON.stringify({ result: `Removed "${p.title}" from ${c.name}.` });
}
