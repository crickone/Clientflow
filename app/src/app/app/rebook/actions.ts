"use server";

import { revalidatePath } from "next/cache";

import { executeOneTapRebook, type OneTapRebookResult } from "@/lib/classes/missedRecovery";

/** Self-authorizing 1-tap missed-class rebook action: HMAC token is the authority. */
export async function confirmOneTapRebookAction(token: string): Promise<OneTapRebookResult> {
  const res = executeOneTapRebook(String(token ?? "").trim());
  if (res.ok) {
    revalidatePath("/app");
    revalidatePath("/app/timetable");
    revalidatePath("/app/membership");
  }
  return res;
}
