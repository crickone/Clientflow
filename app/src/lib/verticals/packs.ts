import { getVocab, type VenueType, type Vocab } from "@/lib/vocabulary";

export type VerticalPackId =
  | "recovery_longevity"
  | "strength_gym"
  | "pilates_reformer"
  | "physio_chiro"
  | "medspa_aesthetics"
  | "crossfit_combat"
  | "dental_wellness"
  | "general_clinic";

export interface VerticalPack {
  id: VerticalPackId;
  name: string;
  tagline: string;
  /** Underlying VenueType for 100% compatibility with existing scheduling & UI flows. */
  baseVenueType: VenueType;
  defaultSchedulingMode: "appointments" | "timetable";
  recommendedClientPresetId: string;
  clinicalGuardrailMode: "strict" | "standard";
  vocabOverrides: Partial<Vocab>;
  starterServices: Array<{ name: string; durationMinutes: number; defaultPrice: number }>;
  schemaOrgType: string;
}

export const VERTICAL_PACKS: readonly VerticalPack[] = [
  {
    id: "recovery_longevity",
    name: "Recovery & Longevity Studio",
    tagline: "Hyperbaric oxygen, contrast therapy, infrared sauna, red light and biomarkers.",
    baseVenueType: "clinic",
    defaultSchedulingMode: "appointments",
    recommendedClientPresetId: "warm-clinical",
    clinicalGuardrailMode: "strict",
    vocabOverrides: { service: "Protocol", services: "Protocols", plan: "Pack", plans: "Packs" },
    starterServices: [
      { name: "Hyperbaric Oxygen Session", durationMinutes: 60, defaultPrice: 95 },
      { name: "Contrast Sauna & Cold Plunge", durationMinutes: 45, defaultPrice: 40 },
      { name: "Red Light & PEMF Recovery", durationMinutes: 30, defaultPrice: 45 },
    ],
    schemaOrgType: "HealthAndBeautyBusiness",
  },
  {
    id: "strength_gym",
    name: "Strength & Conditioning Club",
    tagline: "Small-group training, personal coaching, strength programs and body scans.",
    baseVenueType: "gym",
    defaultSchedulingMode: "timetable",
    recommendedClientPresetId: "obsidian-performance",
    clinicalGuardrailMode: "standard",
    vocabOverrides: {},
    starterServices: [
      { name: "Small-Group Strength", durationMinutes: 60, defaultPrice: 25 },
      { name: "Metabolic Conditioning", durationMinutes: 45, defaultPrice: 22 },
      { name: "1:1 Performance Assessment", durationMinutes: 60, defaultPrice: 80 },
    ],
    schemaOrgType: "ExerciseGym",
  },
  {
    id: "pilates_reformer",
    name: "Reformer Pilates & Barre",
    tagline: "Boutique reformer classes, memberships, class packs and waitlists.",
    baseVenueType: "gym",
    defaultSchedulingMode: "timetable",
    recommendedClientPresetId: "editorial-light",
    clinicalGuardrailMode: "standard",
    vocabOverrides: { programmes: "Movement" },
    starterServices: [
      { name: "Signature Reformer", durationMinutes: 50, defaultPrice: 28 },
      { name: "Dynamic Athletic Reformer", durationMinutes: 50, defaultPrice: 30 },
      { name: "Private 1:1 Reformer", durationMinutes: 55, defaultPrice: 75 },
    ],
    schemaOrgType: "SportsActivityLocation",
  },
  {
    id: "physio_chiro",
    name: "Physiotherapy & Chiropractic",
    tagline: "1:1 clinical assessments, rehab plans, numbered insurance receipts and packages.",
    baseVenueType: "clinic",
    defaultSchedulingMode: "appointments",
    recommendedClientPresetId: "warm-clinical",
    clinicalGuardrailMode: "strict",
    vocabOverrides: { member: "Patient", members: "Patients", service: "Treatment", services: "Treatments" },
    starterServices: [
      { name: "Initial Physiotherapy Assessment", durationMinutes: 60, defaultPrice: 85 },
      { name: "Follow-up Treatment", durationMinutes: 45, defaultPrice: 70 },
      { name: "Sports Massage & Dry Needling", durationMinutes: 45, defaultPrice: 70 },
    ],
    schemaOrgType: "MedicalClinic",
  },
  {
    id: "medspa_aesthetics",
    name: "Medspa & Skin Aesthetics",
    tagline: "Consultations, laser/skin packages, deposit links and repeat treatment reminders.",
    baseVenueType: "clinic",
    defaultSchedulingMode: "appointments",
    recommendedClientPresetId: "editorial-light",
    clinicalGuardrailMode: "strict",
    vocabOverrides: { service: "Treatment", services: "Treatments", plan: "Course", plans: "Courses" },
    starterServices: [
      { name: "Skin Consultation & Analysis", durationMinutes: 30, defaultPrice: 50 },
      { name: "Hydra-Renewal Facial", durationMinutes: 60, defaultPrice: 145 },
      { name: "LED Phototherapy", durationMinutes: 30, defaultPrice: 65 },
    ],
    schemaOrgType: "BeautySalon",
  },
  {
    id: "crossfit_combat",
    name: "CrossFit, Hyrox & Martial Arts",
    tagline: "Daily WOD programming, belts/progress, memberships and open-gym capacity.",
    baseVenueType: "gym",
    defaultSchedulingMode: "timetable",
    recommendedClientPresetId: "athletic-carbon",
    clinicalGuardrailMode: "standard",
    vocabOverrides: {},
    starterServices: [
      { name: "Daily Group WOD", durationMinutes: 60, defaultPrice: 20 },
      { name: "Hyrox Engine Session", durationMinutes: 60, defaultPrice: 22 },
      { name: "Foundations On-Ramp", durationMinutes: 60, defaultPrice: 45 },
    ],
    schemaOrgType: "SportsClub",
  },
  {
    id: "dental_wellness",
    name: "Dental & Orthodontic Clinic",
    tagline: "New-patient consultations, hygiene recalls, deposits and clear aligner funnels.",
    baseVenueType: "clinic",
    defaultSchedulingMode: "appointments",
    recommendedClientPresetId: "warm-clinical",
    clinicalGuardrailMode: "strict",
    vocabOverrides: { member: "Patient", members: "Patients", service: "Consultation", services: "Consultations" },
    starterServices: [
      { name: "New Patient Exam & Scan", durationMinutes: 45, defaultPrice: 95 },
      { name: "Hygiene & Airflow Polish", durationMinutes: 45, defaultPrice: 110 },
      { name: "Aligner Assessment", durationMinutes: 30, defaultPrice: 60 },
    ],
    schemaOrgType: "Dentist",
  },
  {
    id: "general_clinic",
    name: "Wellness & Therapy Clinic",
    tagline: "Multi-room 1:1 bookings, gift vouchers, prepaid packs and client care.",
    baseVenueType: "clinic",
    defaultSchedulingMode: "appointments",
    recommendedClientPresetId: "botanical-wellness",
    clinicalGuardrailMode: "strict",
    vocabOverrides: {},
    starterServices: [
      { name: "Initial Consultation", durationMinutes: 60, defaultPrice: 80 },
      { name: "Follow-up Session", durationMinutes: 45, defaultPrice: 65 },
    ],
    schemaOrgType: "LocalBusiness",
  },
] as const;

export function getVerticalPack(id: string | null | undefined): VerticalPack {
  return VERTICAL_PACKS.find((p) => p.id === id) ?? VERTICAL_PACKS[0];
}

/** Resolve merged Vocab for a VerticalPack while preserving full compatibility with `Vocab`. */
export function vocabForVerticalPack(id: string | null | undefined): Vocab {
  const pack = getVerticalPack(id);
  return { ...getVocab(pack.baseVenueType), ...pack.vocabOverrides };
}
