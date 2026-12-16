// Run: npm test -- src/lib/nutritionGroceryModel.test.ts
import assert from "node:assert/strict";

import { buildGroceryList, formatGroceryAmount, plannedMealToLogPayload } from "./nutritionGroceryModel";
import type { DayInput, MealInput } from "./nutritionModel";

let passed = 0;
function check(name: string, cond: boolean) {
  assert.ok(cond, name);
  passed++;
}

const food = (name: string, quantity: number, unit: string | null, calories = 200, protein = 20, carbs = 10, fat = 5) => ({
  name,
  quantity,
  unit,
  calories,
  protein,
  carbs,
  fat,
});

const days: DayInput[] = [
  {
    name: "Monday",
    notes: null,
    protein: 0,
    carbs: 0,
    fat: 0,
    calories: 0,
    meals: [
      {
        name: "Lunch",
        notes: null,
        protein: 0,
        carbs: 0,
        fat: 0,
        calories: 0,
        foods: [food("Chicken Breast", 180, "g"), food("Basmati Rice", 150, "grams")],
      },
    ],
  },
  {
    name: "Tuesday",
    notes: null,
    protein: 0,
    carbs: 0,
    fat: 0,
    calories: 0,
    meals: [
      {
        name: "Dinner",
        notes: null,
        protein: 0,
        carbs: 0,
        fat: 0,
        calories: 0,
        foods: [food("  chicken   breast ", 200, "grams"), food("Eggs", 3, "large")],
      },
    ],
  },
];

const list = buildGroceryList(days);
check("grocery list is sorted alphabetically", JSON.stringify(list.map((i) => i.name)) === JSON.stringify(["Basmati Rice", "Chicken Breast", "Eggs"]));

const chicken = list.find((i) => i.name === "Chicken Breast")!;
check("matching foods sum across days regardless of case/unit spelling", chicken.quantity === 380 && chicken.unit === "g" && chicken.occurrences === 2 && chicken.days.length === 2);

const mixedUnits = buildGroceryList([
  {
    name: "Day 1",
    notes: null,
    protein: 0,
    carbs: 0,
    fat: 0,
    calories: 0,
    meals: [
      {
        name: "Shake",
        notes: null,
        protein: 0,
        carbs: 0,
        fat: 0,
        calories: 0,
        foods: [food("Whey Protein", 1, "scoop"), food("Whey Protein", 30, "g")],
      },
    ],
  },
]);
check("different units stay separate", mixedUnits.length === 2);

check("formats thousand-separated grams", formatGroceryAmount(1050, "g") === "1,050 g");
check("formats fractional units", formatGroceryAmount(1.5, "tbsp") === "1.5 tbsp");
check("formats unitless count", formatGroceryAmount(3, "") === "3");
check("formats zero quantity with unit label", formatGroceryAmount(0, "pinch") === "pinch");

const fullMeal: MealInput = {
  name: "Breakfast",
  notes: null,
  protein: 0,
  carbs: 0,
  fat: 0,
  calories: 0,
  foods: [
    food("Rolled Oats", 80, "g", 300, 10, 54, 5),
    food("Whey Protein", 1, "scoop", 120, 24, 2, 1),
  ],
};
const fullPayload = plannedMealToLogPayload(fullMeal, "full", null);
check("full meal payload computes totals and preserves food items", fullPayload.name === "Breakfast" && fullPayload.calories === 420 && fullPayload.protein === 34 && fullPayload.items.length === 2 && fullPayload.items[0].grams === 80 && fullPayload.items[1].grams === null && fullPayload.items[1].portion === "1 scoop");

const macroMeal: MealInput = {
  name: "Post-workout",
  notes: null,
  protein: 40,
  carbs: 65,
  fat: 10,
  calories: 510,
  foods: [],
};
const macroPayload = plannedMealToLogPayload(macroMeal, "macro", "per_meal");
check("per-meal macro payload maps macros with empty items", macroPayload.calories === 510 && macroPayload.protein === 40 && macroPayload.items.length === 0);

console.log(`nutritionGroceryModel.test.ts: ${passed} passed`);
