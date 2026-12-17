"use server";

import { revalidatePath } from "next/cache";

import { api, ApiError } from "@/lib/api";
import type { PlanKey } from "@/lib/plans";
import { bust } from "@/lib/revalidate";

export interface ProvisionedAdmin {
  email: string;
  /** Present only for a brand-new identity — copy this to hand it over. */
  tempPassword?: string;
  /** True when this email already had a login — no password was touched. */
  existing: boolean;
  /** True for the first admin — the tenant's primary owner. */
  owner: boolean;
}

export interface ProvisionedPlanSummary {
  planKey: PlanKey;
  planName: string;
  monthlyPriceCents: number;
  aiAllowanceCents: number;
  billingExempt: boolean;
}

export type ProvisionState =
  | { ok: false; error?: string }
  | {
      ok: true;
      tenantId: number;
      name: string;
      slug: string;
      venueType: "gym" | "clinic" | "gaa_club";
      admins: ProvisionedAdmin[];
      addMe: boolean;
      plan?: ProvisionedPlanSummary;
    };

interface ProvisionResponse {
  ok: true;
  tenantId: number;
  admins: ProvisionedAdmin[];
  plan?: ProvisionedPlanSummary;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SLUG_RE = /^[a-z0-9-]+$/;
const VALID_PLANS = new Set<string>(["gaa_club", "coach", "book", "studio", "marketing", "growth", "custom"]);

export async function provisionGym(_prev: ProvisionState, formData: FormData): Promise<ProvisionState> {
  const name = String(formData.get("name") ?? "").trim();
  const slug = String(formData.get("slug") ?? "").trim().toLowerCase();
  const venueType = String(formData.get("venueType") ?? "gym");
  const planKey = String(formData.get("planKey") ?? (venueType === "gaa_club" ? "gaa_club" : "growth"));
  const rawPrice = String(formData.get("monthlyPriceEur") ?? "").trim();
  const rawAi = String(formData.get("aiAllowanceEur") ?? "").trim();
  const billingExempt = formData.get("billingExempt") === "on";
  const addMe = formData.get("addMe") === "on";

  if (!name) return { ok: false, error: "Business name is required." };
  if (!slug) return { ok: false, error: "Slug is required." };
  if (slug.length < 2 || slug.length > 40 || !SLUG_RE.test(slug)) {
    return { ok: false, error: "Slug must be 2–40 lowercase letters, numbers, or hyphens." };
  }
  if (venueType !== "gym" && venueType !== "clinic" && venueType !== "gaa_club") {
    return { ok: false, error: "Invalid venue type." };
  }
  if (!VALID_PLANS.has(planKey)) {
    return { ok: false, error: "Invalid plan selection." };
  }

  let monthlyPriceCents: number | undefined;
  if (rawPrice !== "") {
    const eur = Number(rawPrice);
    if (!Number.isFinite(eur) || eur < 0 || eur > 10_000) {
      return { ok: false, error: "Monthly price must be between €0 and €10,000." };
    }
    monthlyPriceCents = Math.round(eur * 100);
  }

  let aiAllowanceCents: number | undefined;
  if (rawAi !== "") {
    const eur = Number(rawAi);
    if (!Number.isFinite(eur) || eur < 1 || eur > 1_000) {
      return { ok: false, error: "Included AI credits must be between €1 and €1,000." };
    }
    aiAllowanceCents = Math.round(eur * 100);
  }

  const rawEmails = formData.getAll("adminEmail").map((v) => String(v).trim());
  const rawNames = formData.getAll("adminName").map((v) => String(v).trim());

  const seen = new Set<string>();
  const admins: Array<{ email: string; name?: string }> = [];
  for (let i = 0; i < rawEmails.length; i++) {
    const email = rawEmails[i];
    if (!email) continue;
    if (!EMAIL_RE.test(email)) return { ok: false, error: `"${email}" isn't a valid email address.` };
    const key = email.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const adminName = rawNames[i];
    admins.push(adminName ? { email, name: adminName } : { email });
  }
  if (admins.length === 0) return { ok: false, error: "At least one admin email is required." };

  try {
    const res = await api<ProvisionResponse>("/tenants", {
      method: "POST",
      body: {
        name,
        slug,
        venueType,
        planKey,
        ...(monthlyPriceCents !== undefined ? { monthlyPriceCents } : {}),
        ...(aiAllowanceCents !== undefined ? { aiAllowanceCents } : {}),
        billingExempt,
        admins,
        addMe,
      },
    });
    bust(res.tenantId);
    revalidatePath("/gyms");
    revalidatePath("/");
    return { ok: true, tenantId: res.tenantId, name, slug, venueType, admins: res.admins, addMe, plan: res.plan };
  } catch (err) {
    return { ok: false, error: err instanceof ApiError ? err.message : "Failed to provision business." };
  }
}
