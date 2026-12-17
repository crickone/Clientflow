export type PlanKey = "gaa_club" | "coach" | "book" | "studio" | "marketing" | "growth" | "custom";

export interface PlanOption {
  key: Exclude<PlanKey, "custom">;
  name: string;
  monthlyEur: number;
  aiCreditsEur: number;
  tagline: string;
  recommendedFor: Array<"gym" | "clinic" | "gaa_club">;
}

export const PLAN_OPTIONS: PlanOption[] = [
  {
    key: "gaa_club",
    name: "Adonis GAA Club",
    monthlyEur: 99,
    aiCreditsEur: 20,
    tagline: "Squads, fixtures, 1–15 team sheets, cardio & circuits, player app, club memberships & Adonis AI.",
    recommendedFor: ["gaa_club"],
  },
  {
    key: "growth",
    name: "Adonis Growth",
    monthlyEur: 129,
    aiCreditsEur: 25,
    tagline: "Flagship all-in: bookings, coaching, leads, ads, Content Studio, website & full Adonis AI.",
    recommendedFor: ["gym", "clinic"],
  },
  {
    key: "studio",
    name: "Adonis Studio",
    monthlyEur: 59,
    aiCreditsEur: 10,
    tagline: "All-in-one ops + coaching: bookings, memberships, workouts, nutrition & app.",
    recommendedFor: ["gym", "clinic"],
  },
  {
    key: "marketing",
    name: "Adonis Marketing",
    monthlyEur: 79,
    aiCreditsEur: 15,
    tagline: "No-migration growth: leads, follow-ups, email, ads, Content Studio & Adonis AI.",
    recommendedFor: ["gym", "clinic", "gaa_club"],
  },
  {
    key: "book",
    name: "Adonis Book",
    monthlyEur: 39,
    aiCreditsEur: 5,
    tagline: "Bookings starter: calendar/timetable, memberships, packages, vouchers & app.",
    recommendedFor: ["gym", "clinic"],
  },
  {
    key: "coach",
    name: "Adonis Coach",
    monthlyEur: 29,
    aiCreditsEur: 5,
    tagline: "Coaching starter: workouts, cardio & circuits, nutrition, check-ins & app.",
    recommendedFor: ["gym", "clinic"],
  },
];

export function defaultPlanForVenue(venue: "gym" | "clinic" | "gaa_club"): PlanOption {
  return PLAN_OPTIONS.find((p) => p.key === (venue === "gaa_club" ? "gaa_club" : "growth")) ?? PLAN_OPTIONS[0];
}
