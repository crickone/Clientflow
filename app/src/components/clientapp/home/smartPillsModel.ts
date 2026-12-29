/**
 * Pure model for the Option A Smart Functional Top Action Strip on Home (`/app`).
 * Strictly avoids duplicating the bottom navigation tabs (Home, Classes/Fixtures/Progress,
 * Nutrition, Workouts, Profile) and adapts automatically to gym, clinic, and GAA venues.
 */

export type VenueMode = "gym" | "clinic" | "gaa";

export type SmartPillIcon =
  | "calendar"
  | "habits"
  | "checkin"
  | "progress"
  | "freestyle"
  | "rebook"
  | "credits"
  | "receipts"
  | "assistant"
  | "teamsheet";

export type SmartPill =
  | {
      key: string;
      kind: "action";
      action: "open_week" | "start_freestyle";
      label: string;
      count?: string;
      accent?: boolean;
      dot?: boolean;
      icon: SmartPillIcon;
    }
  | {
      key: string;
      kind: "link";
      href: string;
      label: string;
      count?: string;
      accent?: boolean;
      dot?: boolean;
      icon: SmartPillIcon;
    };

export interface SmartPillsInput {
  venueMode: VenueMode;
  hasWeekSchedule: boolean;
  /** True when the bottom nav already has a dedicated Progress tab (non-class, non-GAA tenants). */
  hasProgressTab: boolean;
  habits: { done: number; total: number } | null;
  checkin: { due: boolean; daysLate: number } | null;
  /** Active credit count for package/credit-capped members (clinics & capped gym plans). */
  creditsLeft: number | null;
  /** True when member can start a freestyle workout (workouts module on and no open session). */
  canFreestyle: boolean;
  /** Count of unbooked usual-week class slots ready for 1-tap rebook. */
  usualRebookCount: number;
  /** Published GAA team sheets count (GAA mode). */
  gaaTeamSheetsCount: number;
}

export function buildSmartPills(input: SmartPillsInput): SmartPill[] {
  const pills: SmartPill[] = [];

  if (input.venueMode === "clinic") {
    if (input.creditsLeft !== null) {
      pills.push({
        key: "credits",
        kind: "link",
        href: "/app/membership",
        label: input.creditsLeft === 1 ? "1 Credit" : `${input.creditsLeft} Credits`,
        accent: input.creditsLeft > 0,
        icon: "credits",
      });
    }
    pills.push({
      key: "receipts",
      kind: "link",
      href: "/app/receipts",
      label: "Receipts",
      icon: "receipts",
    });
    pills.push({
      key: "assistant",
      kind: "link",
      href: "/app/concierge",
      label: "Ask",
      icon: "assistant",
    });
    if (input.checkin) {
      pills.push({
        key: "checkin",
        kind: "link",
        href: "/app/checkin",
        label: "Check-in",
        accent: input.checkin.due,
        dot: input.checkin.due,
        icon: "checkin",
      });
    }
    if (input.habits && input.habits.total > 0) {
      pills.push({
        key: "habits",
        kind: "link",
        href: "/app/habits",
        label: "Habits",
        count: `${input.habits.done}/${input.habits.total}`,
        accent: input.habits.done === input.habits.total,
        icon: "habits",
      });
    }
    if (!input.hasProgressTab) {
      pills.push({
        key: "progress",
        kind: "link",
        href: "/app/progress",
        label: "Progress",
        icon: "progress",
      });
    }
    return pills;
  }

  if (input.venueMode === "gaa") {
    if (input.gaaTeamSheetsCount > 0) {
      pills.push({
        key: "teamsheets",
        kind: "link",
        href: "/app/fixtures?tab=sheets",
        label: "Team Sheets",
        count: String(input.gaaTeamSheetsCount),
        accent: true,
        dot: true,
        icon: "teamsheet",
      });
    }
    if (input.hasWeekSchedule) {
      pills.push({
        key: "week",
        kind: "action",
        action: "open_week",
        label: "This Week",
        icon: "calendar",
      });
    }
    if (input.checkin) {
      pills.push({
        key: "checkin",
        kind: "link",
        href: "/app/checkin",
        label: "Check-in",
        accent: input.checkin.due,
        dot: input.checkin.due,
        icon: "checkin",
      });
    }
    if (input.habits && input.habits.total > 0) {
      pills.push({
        key: "habits",
        kind: "link",
        href: "/app/habits",
        label: "Habits",
        count: `${input.habits.done}/${input.habits.total}`,
        accent: input.habits.done === input.habits.total,
        icon: "habits",
      });
    }
    if (!input.hasProgressTab) {
      pills.push({
        key: "progress",
        kind: "link",
        href: "/app/progress",
        label: "Progress",
        icon: "progress",
      });
    }
    if (input.canFreestyle) {
      pills.push({
        key: "freestyle",
        kind: "action",
        action: "start_freestyle",
        label: "Freestyle",
        icon: "freestyle",
      });
    }
    return pills;
  }

  // Gym mode: high-frequency actions with zero overlap with Home / Classes / Nutrition / Workouts / Profile
  if (input.hasWeekSchedule) {
    pills.push({
      key: "week",
      kind: "action",
      action: "open_week",
      label: "This Week",
      icon: "calendar",
    });
  }
  if (input.habits && input.habits.total > 0) {
    pills.push({
      key: "habits",
      kind: "link",
      href: "/app/habits",
      label: "Habits",
      count: `${input.habits.done}/${input.habits.total}`,
      accent: input.habits.done === input.habits.total,
      icon: "habits",
    });
  }
  if (input.checkin) {
    pills.push({
      key: "checkin",
      kind: "link",
      href: "/app/checkin",
      label: "Check-in",
      accent: input.checkin.due,
      dot: input.checkin.due,
      icon: "checkin",
    });
  }
  if (input.usualRebookCount > 0) {
    pills.push({
      key: "rebook",
      kind: "link",
      href: "#usual-week",
      label: "Rebook",
      count: String(input.usualRebookCount),
      accent: true,
      icon: "rebook",
    });
  }
  if (!input.hasProgressTab) {
    pills.push({
      key: "progress",
      kind: "link",
      href: "/app/progress",
      label: "Progress",
      icon: "progress",
    });
  }
  if (input.canFreestyle) {
    pills.push({
      key: "freestyle",
      kind: "action",
      action: "start_freestyle",
      label: "Freestyle",
      icon: "freestyle",
    });
  }
  return pills;
}
