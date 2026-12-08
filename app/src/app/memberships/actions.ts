"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { requireAdmin, requireUser } from "@/lib/auth";
import {
  assignMembership,
  createMembership,
  deleteMembership,
  getPurchasedMembership,
  setClientMembershipStatus,
  updateMembership,
  type MembershipInput,
  type MembershipStatusUpdateOpts,
  type PurchasedDetail,
} from "@/lib/memberships";
import type { MembershipStatus } from "@/lib/statusDates";

const ISODATE = /^\d{4}-\d{2}-\d{2}$/;

const optionalIsoDate = z
  .union([z.string().regex(ISODATE), z.literal(""), z.null()])
  .optional()
  .transform((v) => (v ? v : null));

const membershipSchema = z.object({
  name: z.string().trim().min(1, "Name is required.").max(120),
  category: z.string().trim().max(80).optional().nullable(),
  description: z.string().trim().max(2000).optional().nullable(),
  priceCents: z.coerce.number().int().min(0).max(10_000_00),
  billingInterval: z.enum(["day", "week", "month", "year"]),
  billingCount: z.coerce.number().int().min(1).max(365),
  unlimitedSessions: z.coerce.boolean(),
  sessionsQuantity: z.coerce.number().int().min(1).max(1000),
  syncUsageInterval: z.coerce.boolean().optional().default(true),
  usageInterval: z.enum(["day", "week", "month", "year"]).optional().nullable(),
  usageCount: z.coerce.number().int().min(1).max(365).optional().nullable(),
  proRateDay: z.coerce.number().int().min(1).max(28).optional().nullable(),
  presaleEnds: optionalIsoDate,
  visibility: z.enum(["public", "all", "private"]),
  joiningFeeCents: z.coerce.number().int().min(0).max(10_000_00),
  openAccess: z.coerce.boolean(),
  priorityBooking: z.coerce.boolean(),
  priorityBookingCount: z.coerce.number().int().min(1).max(365).optional().default(1),
  priorityBookingUnit: z.enum(["minute", "hour", "day", "week"]).optional().default("day"),
  linkedClientsLimit: z.coerce.number().int().min(0).max(10).optional().default(0),
  forSale: z.coerce.boolean(),
});

export type MembershipResult = { ok: true } | { ok: false; error: string };

const idSchema = z.coerce.number().int().positive();

function revalidate() {
  revalidatePath("/memberships");
}

export async function createMembershipAction(raw: unknown): Promise<MembershipResult> {
  await requireUser();
  const parsed = membershipSchema.safeParse(raw);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid input." };
  }
  createMembership(parsed.data as MembershipInput);
  revalidate();
  return { ok: true };
}

export async function updateMembershipAction(id: number, raw: unknown): Promise<MembershipResult> {
  await requireUser();
  const mid = idSchema.safeParse(id);
  const parsed = membershipSchema.safeParse(raw);
  if (!mid.success || !parsed.success) {
    return { ok: false, error: parsed.success ? "Invalid id." : parsed.error.issues[0]?.message ?? "Invalid input." };
  }
  updateMembership(mid.data, parsed.data as MembershipInput);
  revalidate();
  return { ok: true };
}

export async function deleteMembershipAction(id: number) {
  await requireAdmin();
  const mid = idSchema.safeParse(id);
  if (!mid.success) return;
  deleteMembership(mid.data);
  revalidate();
}

export async function assignMembershipAction(
  membershipId: number,
  clientId: number,
  startDate: string,
): Promise<MembershipResult> {
  await requireUser();
  const mid = idSchema.safeParse(membershipId);
  const cid = idSchema.safeParse(clientId);
  const date = z.string().regex(ISODATE).safeParse(startDate);
  if (!mid.success || !cid.success || !date.success) {
    return { ok: false, error: "Invalid input." };
  }
  const res = assignMembership({ membershipId: mid.data, clientId: cid.data, startDate: date.data });
  revalidate();
  return res;
}

export async function getPurchasedDetailAction(id: number): Promise<PurchasedDetail | null> {
  await requireUser();
  const cmid = idSchema.safeParse(id);
  if (!cmid.success) return null;
  return getPurchasedMembership(cmid.data);
}

const statusOptsSchema = z
  .object({
    endDate: optionalIsoDate,
    nextBillingDate: optionalIsoDate,
    notes: z.string().trim().max(2000).optional().nullable(),
  })
  .optional();

export async function setClientMembershipStatusAction(
  id: number,
  status: MembershipStatus,
  opts?: MembershipStatusUpdateOpts,
) {
  await requireUser();
  const cmid = idSchema.safeParse(id);
  const st = z.enum(["active", "frozen", "ending", "expired", "cancelled"]).safeParse(status);
  const parsedOpts = statusOptsSchema.safeParse(opts);
  if (!cmid.success || !st.success || !parsedOpts.success) return;
  const cleanOpts: MembershipStatusUpdateOpts | undefined =
    opts && parsedOpts.data
      ? {
          ...("endDate" in opts ? { endDate: parsedOpts.data.endDate ?? null } : {}),
          ...("nextBillingDate" in opts ? { nextBillingDate: parsedOpts.data.nextBillingDate ?? null } : {}),
          ...("notes" in opts ? { notes: parsedOpts.data.notes || null } : {}),
        }
      : undefined;
  setClientMembershipStatus(cmid.data, st.data, cleanOpts);
  revalidate();
}
