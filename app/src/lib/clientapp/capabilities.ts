import { isModuleOn, type FeatureFlags } from "@/lib/features";
import { hasAppointments, hasTimetable, type SchedulingMode } from "@/lib/scheduling/mode";
import type { VenueType } from "@/lib/vocabulary";

/**
 * Single capability policy for the entire Member / Client App (`/app`).
 *
 * Replaces 5 conflicting `isClinic` / `isHybrid` checks that previously
 * drifted across `app/layout.tsx`, `app/app/page.tsx`, `app/app/recovery/page.tsx`,
 * `lib/clientapp/identity.ts`, `lib/clientapp/conciergeModel.ts`,
 * `lib/clientapp/biometricCoach.ts`, and `/api/app/appointments*`.
 */
export interface ClientAppCapabilities {
  readonly venueType: VenueType;
  readonly schedulingMode: SchedulingMode;
  readonly isClub: boolean;
  /** Pure 1:1 clinic/recovery venue (appointments-only mode on a clinic venue). */
  readonly isClinicOnly: boolean;
  /** Performance gym / studio running BOTH classes and a 1:1 recovery suite. */
  readonly isHybrid: boolean;
  /** True when the member app may expose and execute 1:1 appointment self-booking. */
  readonly canSelfBookAppointments: boolean;
  /** True when the member app exposes the group class timetable. */
  readonly showClasses: boolean;
  /** True when the bottom nav / home exposes the dedicated Recovery Suite tab. */
  readonly showRecoveryTab: boolean;
  readonly showFixtures: boolean;
  readonly showNutrition: boolean;
  readonly showWorkouts: boolean;
  readonly hasProgressTab: boolean;
  /** Primary route for booking or managing 1:1 appointments/recovery sessions. */
  readonly appointmentsHref: string;
  /** Primary route for viewing session packs and memberships. */
  readonly creditsHref: string;
}

export interface ClientAppCapabilityInput {
  venueType: VenueType;
  schedulingMode: SchedulingMode;
  flags: FeatureFlags;
}

export function resolveClientAppCapabilities(
  input: ClientAppCapabilityInput,
): ClientAppCapabilities {
  const { venueType, schedulingMode, flags } = input;
  const isClub = venueType === "gaa_club";
  const calendarOn = isModuleOn(flags, "calendar");
  const isClinicOnly = venueType === "clinic" && schedulingMode === "appointments";
  const isHybrid = !isClinicOnly && schedulingMode === "hybrid" && calendarOn;
  const canSelfBookAppointments = hasAppointments(schedulingMode) && calendarOn;
  const showClasses = isModuleOn(flags, "timetable") && hasTimetable(schedulingMode);
  const showRecoveryTab = isHybrid;
  const showFixtures = isModuleOn(flags, "gaa");
  const showNutrition = !isClinicOnly && isModuleOn(flags, "nutrition");
  const showWorkouts = !isClinicOnly && isModuleOn(flags, "workout");
  const hasProgressTab = !showFixtures && !showClasses;

  return {
    venueType,
    schedulingMode,
    isClub,
    isClinicOnly,
    isHybrid,
    canSelfBookAppointments,
    showClasses,
    showRecoveryTab,
    showFixtures,
    showNutrition,
    showWorkouts,
    hasProgressTab,
    appointmentsHref: isHybrid ? "/app/recovery" : "/app",
    creditsHref: "/app/membership",
  };
}
