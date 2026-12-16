import { guard } from "@/lib/api/guard";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";

import { getSessionUser } from "@/lib/auth";
import { bookAppointment } from "@/lib/appointments/book";

export const dynamic = "force-dynamic";

const bookSchema = z.object({
  // Either an existing client ID, or walk-in name fields below.
  clientId: z.coerce.number().int().positive().optional(),
  walkInFirstName: z.string().optional(),
  walkInLastName: z.string().optional(),
  walkInEmail: z.string().email().optional().or(z.literal("")),
  walkInPhone: z.string().optional(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  startTime: z.string().regex(/^\d{2}:\d{2}$/),
  durationMinutes: z.coerce.number().int().positive(),
  totalPriceEur: z.coerce.number().nonnegative(),
  paymentMethod: z.enum(["cash", "card", "package", "voucher", "bank_transfer", "deposit"]),
});

export async function POST(req: NextRequest) {
  const __auth = await guard("user");
  if (__auth) return __auth;
  try {
    const fd = await req.formData();
    const therapyIds = fd
      .getAll("therapyIds")
      .map((v) => Number(v))
      .filter((n) => Number.isFinite(n) && n > 0);

    if (therapyIds.length === 0) {
      return NextResponse.json({ ok: false, error: "Select at least one therapy." }, { status: 400 });
    }

    const parsed = bookSchema.parse({
      clientId: fd.get("clientId") || undefined,
      walkInFirstName: fd.get("walkInFirstName") || undefined,
      walkInLastName: fd.get("walkInLastName") || undefined,
      walkInEmail: fd.get("walkInEmail") || undefined,
      walkInPhone: fd.get("walkInPhone") || undefined,
      date: fd.get("date"),
      startTime: fd.get("startTime"),
      durationMinutes: fd.get("durationMinutes"),
      totalPriceEur: fd.get("totalPriceEur"),
      paymentMethod: fd.get("paymentMethod"),
    });

    const notes = (fd.get("notes") as string) || null;
    const status = ((fd.get("status") as string) || "scheduled") as
      | "scheduled"
      | "confirmed"
      | "completed"
      | "cancelled"
      | "no_show";
    const packageIdRaw = fd.get("packageId");
    const packageId = packageIdRaw ? Number(packageIdRaw) : null;
    const voucherCode = (fd.get("voucherCode") as string) || "";

    // "Sign up for a new package" at booking.
    const packageMode = ((fd.get("packageMode") as string) || "existing") === "new" ? "new" : "existing";
    const newPackage = {
      templateId: Number(fd.get("newPackageTemplateId")) || 0,
      name: ((fd.get("newPackageName") as string) || "").trim(),
      sessions: Number(fd.get("newPackageSessions")) || 0,
      priceEur: Number(fd.get("newPackagePriceEur")) || 0,
      expiry: (fd.get("newPackageExpiry") as string) || "",
      paymentMethod: ((fd.get("newPackagePaymentMethod") as string) || "card") as "cash" | "card" | "bank_transfer",
    };

    // A voucher redemption records which staff member took it.
    const staff = parsed.paymentMethod === "voucher" && voucherCode.trim() ? await getSessionUser() : null;

    // The booking itself (slot check, package, walk-in, payment, pipeline)
    // is lib/appointments/book.ts, shared with Adonis's create_appointment.
    const booked = await bookAppointment({
      clientId: parsed.clientId ?? null,
      walkIn: {
        firstName: parsed.walkInFirstName,
        lastName: parsed.walkInLastName,
        email: parsed.walkInEmail,
        phone: parsed.walkInPhone,
      },
      date: parsed.date,
      startTime: parsed.startTime,
      durationMinutes: parsed.durationMinutes,
      therapyIds,
      totalPriceEur: parsed.totalPriceEur,
      paymentMethod: parsed.paymentMethod,
      packageId,
      packageMode,
      newPackage,
      voucherCode,
      secondaryPaymentMethod: (fd.get("secondaryPaymentMethod") as string) || null,
      depositAmountEur: fd.get("depositAmountEur") ? Number(fd.get("depositAmountEur")) : null,
      depositMethod: ((fd.get("depositMethod") as string) || "card") as "cash" | "card" | "bank_transfer",
      notes,
      status,
      userId: staff?.id ?? null,
      // "Book anyway" past a full daily limit or the closing rule.
      override: fd.get("override") === "1",
    });
    if (!booked.ok) {
      return NextResponse.json(
        { ok: false, error: booked.error, ...(booked.canOverride ? { canOverride: true } : {}) },
        { status: booked.status },
      );
    }
    return NextResponse.json({ ok: true, id: booked.id });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Booking failed.";
    return NextResponse.json({ ok: false, error: message }, { status: 400 });
  }
}
