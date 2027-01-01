"use server";

import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { z } from "zod";

import { db } from "@/lib/db";
import { blockOuts } from "@/lib/db/schema";
import { requireUser } from "@/lib/auth";
import { serializeBlockTherapyIds } from "@/lib/scheduling/blockOutsModel";

const HM = /^\d{2}:\d{2}$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

const daysOfWeekSchema = z
  .array(z.coerce.number().int().min(0).max(6))
  .min(1, "Pick at least one day.");

const therapyIdsSchema = z
  .array(z.coerce.number().int().positive())
  .optional()
  .default([]);

const recurringSchema = z
  .object({
    type: z.literal("recurring"),
    daysOfWeek: daysOfWeekSchema,
    startTime: z.string().regex(HM, "Start time must be HH:MM."),
    endTime: z.string().regex(HM, "End time must be HH:MM."),
    reason: z.string().trim().min(1, "Enter a reason.").max(120),
    therapyIds: therapyIdsSchema,
  })
  .refine((v) => v.startTime < v.endTime, { message: "End time must be after start time." });

const oneOffSchema = z
  .object({
    type: z.literal("one_off"),
    date: z.string().regex(ISO_DATE, "Pick a valid start date."),
    endDate: z.string().regex(ISO_DATE, "Pick a valid end date.").optional().or(z.literal("")),
    startTime: z.string().regex(HM, "Start time must be HH:MM."),
    endTime: z.string().regex(HM, "End time must be HH:MM."),
    reason: z.string().trim().min(1, "Enter a reason.").max(120),
    therapyIds: therapyIdsSchema,
  })
  .refine((v) => v.startTime < v.endTime, { message: "End time must be after start time." })
  .refine((v) => !v.endDate || v.endDate >= v.date, { message: "End date must be on or after start date." });

function readTherapyIds(formData: FormData): string[] {
  return formData
    .getAll("therapyIds")
    .map((v) => String(v).trim())
    .filter(Boolean);
}

function parseRecurring(formData: FormData) {
  const rawDays = formData.getAll("daysOfWeek").map((v) => String(v));
  const res = recurringSchema.safeParse({
    type: "recurring",
    daysOfWeek: rawDays,
    startTime: formData.get("startTime"),
    endTime: formData.get("endTime"),
    reason: formData.get("reason"),
    therapyIds: readTherapyIds(formData),
  });
  if (!res.success) {
    throw new Error(res.error.issues[0]?.message ?? "Invalid block-out details.");
  }
  return res.data;
}

function parseOneOff(formData: FormData) {
  const res = oneOffSchema.safeParse({
    type: "one_off",
    date: formData.get("date"),
    endDate: formData.get("endDate") ?? "",
    startTime: formData.get("startTime"),
    endTime: formData.get("endTime"),
    reason: formData.get("reason"),
    therapyIds: readTherapyIds(formData),
  });
  if (!res.success) {
    throw new Error(res.error.issues[0]?.message ?? "Invalid block-out details.");
  }
  return res.data;
}

function revalidateBlocks() {
  revalidatePath("/settings/blocks");
  revalidatePath("/appointments");
  revalidatePath("/appointments/new");
}

export async function createBlockAction(formData: FormData) {
  await requireUser();
  const type = String(formData.get("type") ?? "one_off");
  if (type === "recurring") {
    const v = parseRecurring(formData);
    db.insert(blockOuts)
      .values({
        type: "recurring",
        dayOfWeek: null,
        daysOfWeek: v.daysOfWeek.join(","),
        therapyIds: serializeBlockTherapyIds(v.therapyIds),
        startTime: v.startTime,
        endTime: v.endTime,
        reason: v.reason,
      })
      .run();
  } else {
    const v = parseOneOff(formData);
    db.insert(blockOuts)
      .values({
        type: "one_off",
        date: v.date,
        endDate: v.endDate || v.date,
        therapyIds: serializeBlockTherapyIds(v.therapyIds),
        startTime: v.startTime,
        endTime: v.endTime,
        reason: v.reason,
      })
      .run();
  }
  revalidateBlocks();
}

export async function updateBlockAction(id: number, formData: FormData) {
  await requireUser();
  if (!Number.isInteger(id) || id <= 0) throw new Error("Invalid block-out id.");
  const type = String(formData.get("type") ?? "one_off");
  if (type === "recurring") {
    const v = parseRecurring(formData);
    db.update(blockOuts)
      .set({
        type: "recurring",
        date: null,
        endDate: null,
        dayOfWeek: null,
        daysOfWeek: v.daysOfWeek.join(","),
        therapyIds: serializeBlockTherapyIds(v.therapyIds),
        startTime: v.startTime,
        endTime: v.endTime,
        reason: v.reason,
      })
      .where(eq(blockOuts.id, id))
      .run();
  } else {
    const v = parseOneOff(formData);
    db.update(blockOuts)
      .set({
        type: "one_off",
        date: v.date,
        endDate: v.endDate || v.date,
        dayOfWeek: null,
        daysOfWeek: null,
        therapyIds: serializeBlockTherapyIds(v.therapyIds),
        startTime: v.startTime,
        endTime: v.endTime,
        reason: v.reason,
      })
      .where(eq(blockOuts.id, id))
      .run();
  }
  revalidateBlocks();
}

export async function deleteBlockAction(id: number) {
  await requireUser();
  if (!Number.isInteger(id) || id <= 0) throw new Error("Invalid block-out id.");
  db.delete(blockOuts).where(eq(blockOuts.id, id)).run();
  revalidateBlocks();
}
