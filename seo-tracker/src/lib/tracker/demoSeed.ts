import type Database from "better-sqlite3";
import { createDemoProvider } from "@/lib/serp/demo";
import { runBusinessCheck } from "./runner";
import {
  addCompetitor,
  addKeywordsBulk,
  createBusiness,
  listBusinesses,
} from "./store";

export async function seedDemoWorkspace(
  db: Database.Database,
  now: Date = new Date(),
): Promise<{ createdBusinesses: number; checkRunsCreated: number }> {
  const existing = listBusinesses(db);
  if (existing.length > 0) {
    return { createdBusinesses: 0, checkRunsCreated: 0 };
  }

  const optimalHealth = createBusiness(db, {
    name: "Optimal Health at Inspire",
    domain: "optimalhealthatinspire.ie",
    gbpName: "Optimal Health at Inspire",
    defaultLocation: "Clonmel, County Tipperary, Ireland",
    countryCode: "IE",
    languageCode: "en",
    scheduleCadence: "daily",
    scheduleHour: 7,
    notes: "Live recovery clinic in Clonmel — HBOT, infrared, PEMF, massage.",
  });

  addCompetitor(db, optimalHealth.id, {
    name: "Suir Valley Wellness Centre",
    domain: "suir-wellness-centre.ie",
  });
  addCompetitor(db, optimalHealth.id, {
    name: "Tipperary Physio & Recovery",
    domain: "tipperary-physio-recovery.ie",
  });

  addKeywordsBulk(db, optimalHealth.id, {
    terms: [
      "hyperbaric oxygen therapy clonmel",
      "infrared light therapy clonmel",
      "pemf therapy tipperary",
      "sports massage clonmel",
      "recovery clinic clonmel",
      "cryotherapy and recovery tipperary",
    ],
    tags: ["core-services", "clonmel"],
  });

  const harbourGym = createBusiness(db, {
    name: "Harbour Strength & Fitness",
    domain: "harbourstrengthcork.ie",
    gbpName: "Harbour Strength & Fitness Cork",
    defaultLocation: "Cork, Ireland",
    countryCode: "IE",
    languageCode: "en",
    scheduleCadence: "weekly",
    scheduleDayOfWeek: 1,
    scheduleHour: 6,
    notes: "Prospect audit — boutique strength gym in Cork city.",
  });

  addCompetitor(db, harbourGym.id, {
    name: "Munster Performance Studio",
    domain: "munster-performance-studio.ie",
  });
  addCompetitor(db, harbourGym.id, {
    name: "Peak Fitness Club",
    domain: "peak-fitness-club.ie",
  });

  addKeywordsBulk(db, harbourGym.id, {
    terms: [
      "strength gym cork",
      "personal trainer cork city",
      "small group training cork",
      "hyrox training cork",
      "gym near cork docklands",
    ],
    tags: ["prospect", "cork"],
  });

  // Backfill 8 historical checkpoints across the last 14 days so trend charts and deltas populate immediately
  const dayOffsets = [14, 12, 10, 8, 6, 4, 2, 0];
  let checkRunsCreated = 0;

  for (const biz of [optimalHealth, harbourGym]) {
    for (const daysAgo of dayOffsets) {
      const checkDate = new Date(now.getTime() - daysAgo * 86_400_000);
      const demo = createDemoProvider({ nowFn: () => checkDate });
      await runBusinessCheck(db, biz.id, {
        trigger: "scheduled",
        providerOverride: demo,
        now: checkDate,
        delayFn: async () => {},
      });
      checkRunsCreated++;
    }
  }

  return { createdBusinesses: 2, checkRunsCreated };
}
