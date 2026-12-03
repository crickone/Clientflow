"use client";

/**
 * Navigation for `/training/*` now lives in `app/training/layout.tsx` via the
 * shared `WorkspaceTabs` bar so Training uses the same chrome as Campaigns,
 * Nutrition, Workouts, and Forms. Kept as a no-op export so existing training
 * pages don't render a duplicate inline tab strip.
 */
export function TrainingNav() {
  return null;
}
