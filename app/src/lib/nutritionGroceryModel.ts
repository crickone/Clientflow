/**
 * Pure helpers for turning an assigned nutrition plan into:
 *   1. An aggregated weekly grocery shopping list across all plan days.
 *   2. A structured MealItem[] + macro payload for 1-tap meal logging.
 *
 * No server-only imports so both client components and tests can use it directly.
 */

import type { MealItem } from "@/lib/mealsModel";
import {
  mealTotals,
  roundMacros,
  type DayInput,
  type MacroMode,
  type MealInput,
  type PlanType,
} from "@/lib/nutritionModel";

export interface GroceryItem {
  /** Stable deduplication key: normalised name + normalised unit. */
  key: string;
  /** Display name (first seen, trimmed). */
  name: string;
  /** Summed quantity across all matching foods in the plan. */
  quantity: number;
  /** Display unit (first seen, trimmed — empty string when unitless). */
  unit: string;
  /** How many meal entries across the plan contain this ingredient. */
  occurrences: number;
  /** Distinct day names where this ingredient appears. */
  days: string[];
}

function cleanText(raw: string | null | undefined): string {
  return (raw ?? "").replace(/\s+/g, " ").trim();
}

function normaliseUnit(raw: string | null | undefined): string {
  const u = cleanText(raw).toLowerCase();
  if (u === "gram" || u === "grams" || u === "gr" || u === "gms") return "g";
  if (u === "millilitre" || u === "millilitres" || u === "milliliter" || u === "milliliters") return "ml";
  if (u === "kilogram" || u === "kilograms" || u === "kgs") return "kg";
  if (u === "litre" || u === "litres" || u === "liter" || u === "liters") return "l";
  if (u === "tablespoon" || u === "tablespoons" || u === "tbsps") return "tbsp";
  if (u === "teaspoon" || u === "teaspoons" || u === "tsps") return "tsp";
  return u;
}

/**
 * Aggregate every food across the plan's days into a deduplicated shopping list.
 * Same food + same normalised unit gets summed; different units stay separate
 * so we never add grams to scoops.
 */
export function buildGroceryList(days: DayInput[]): GroceryItem[] {
  const byKey = new Map<string, GroceryItem>();

  days.forEach((day, di) => {
    const dayName = cleanText(day.name) || `Day ${di + 1}`;
    for (const meal of day.meals) {
      for (const food of meal.foods) {
        const displayName = cleanText(food.name);
        if (!displayName) continue;
        const normUnit = normaliseUnit(food.unit);
        const key = `${displayName.toLowerCase()}||${normUnit}`;
        const qty = Number.isFinite(food.quantity) && food.quantity > 0 ? food.quantity : 0;

        const existing = byKey.get(key);
        if (existing) {
          existing.quantity += qty;
          existing.occurrences += 1;
          if (!existing.days.includes(dayName)) existing.days.push(dayName);
        } else {
          byKey.set(key, {
            key,
            name: displayName,
            quantity: qty,
            unit: normUnit || cleanText(food.unit),
            occurrences: 1,
            days: [dayName],
          });
        }
      }
    }
  });

  return [...byKey.values()].sort((a, b) => a.name.localeCompare(b.name, "en-IE"));
}

/** Format a grocery quantity cleanly: "1,050 g", "3 slices", "1.5 tbsp", or "" when 0. */
export function formatGroceryAmount(quantity: number, unit: string | null | undefined): string {
  const u = cleanText(unit);
  if (!Number.isFinite(quantity) || quantity <= 0) return u;
  const rounded = Math.round(quantity * 10) / 10;
  const formatted = rounded.toLocaleString("en-IE", { maximumFractionDigits: 1 });
  return u ? `${formatted} ${u}` : formatted;
}

export interface PlannedMealLogPayload {
  name: string;
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  items: MealItem[];
}

/**
 * Turn a planned meal from a coach's nutrition plan into a clean payload ready
 * for `logPlannedMealAction`.
 */
export function plannedMealToLogPayload(
  meal: MealInput,
  type: PlanType,
  macroMode: MacroMode | null,
): PlannedMealLogPayload {
  const totals = roundMacros(mealTotals(meal, type, macroMode));
  const items: MealItem[] =
    type === "full"
      ? meal.foods
          .filter((f) => cleanText(f.name).length > 0)
          .slice(0, 30)
          .map((f) => {
            const normUnit = normaliseUnit(f.unit);
            const grams = normUnit === "g" && f.quantity > 0 ? Math.round(f.quantity) : null;
            const portion = formatGroceryAmount(f.quantity, f.unit) || null;
            return {
              name: cleanText(f.name).slice(0, 60),
              portion: portion ? portion.slice(0, 60) : null,
              grams,
              calories: Math.max(0, Math.round(f.calories)),
              protein: Math.max(0, Math.round(f.protein)),
              carbs: Math.max(0, Math.round(f.carbs)),
              fat: Math.max(0, Math.round(f.fat)),
            };
          })
      : [];

  return {
    name: cleanText(meal.name).slice(0, 80) || "Planned meal",
    calories: Math.max(0, totals.calories),
    protein: Math.max(0, totals.protein),
    carbs: Math.max(0, totals.carbs),
    fat: Math.max(0, totals.fat),
    items,
  };
}
