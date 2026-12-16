import { NextResponse, type NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";

import { guard } from "@/lib/api/guard";
import { db, schema } from "@/lib/db";
import { recordMoney } from "@/lib/money/record";

export const dynamic = "force-dynamic";

const collectSchema = z.object({
  amountEur: z.coerce.number().positive(),
  paymentMethod: z.enum(["card", "cash", "bank_transfer"]),
  notes: z.string().trim().max(300).optional(),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const __auth = await guard("user");
  if (__auth) return __auth;

  try {
    const { id: rawId } = await context.params;
    const id = Number(rawId);
    if (!Number.isInteger(id) || id <= 0) {
      return NextResponse.json({ ok: false, error: "Invalid appointment ID." }, { status: 400 });
    }

    const body = await req.json().catch(() => ({}));
    const parsed = collectSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { ok: false, error: "Enter a valid balance amount and payment method." },
        { status: 400 },
      );
    }

    const appt = db
      .select()
      .from(schema.appointments)
      .where(eq(schema.appointments.id, id))
      .get();
    if (!appt) {
      return NextResponse.json({ ok: false, error: "Appointment not found." }, { status: 404 });
    }
    if (appt.status === "cancelled") {
      return NextResponse.json(
        { ok: false, error: "Cannot collect balance on a cancelled appointment." },
        { status: 400 },
      );
    }

    const existingPayments = db
      .select({ amountEur: schema.payments.amountEur })
      .from(schema.payments)
      .where(eq(schema.payments.appointmentId, id))
      .all();
    const alreadyPaid = Math.round(
      existingPayments.reduce((sum, p) => sum + (Number(p.amountEur) || 0), 0) * 100,
    ) / 100;

    const amountEur = Math.round(parsed.data.amountEur * 100) / 100;
    const newPaidEur = Math.round((alreadyPaid + amountEur) * 100) / 100;
    const balanceDueEur = Math.max(0, Math.round((appt.totalPriceEur - newPaidEur) * 100) / 100);
    const fullyPaid = balanceDueEur <= 0.005;

    const note =
      parsed.data.notes?.trim() ||
      (fullyPaid
        ? "Balance settled in full"
        : `Partial payment — €${balanceDueEur.toFixed(2)} remaining`);

    await recordMoney({
      kind: "booking",
      clientId: appt.clientId,
      appointmentId: id,
      payment: {
        amountEur,
        method: parsed.data.paymentMethod,
        packageId: null,
        notes: note,
      },
    });

    if (fullyPaid) {
      db.update(schema.appointments)
        .set({ updatedAt: new Date() })
        .where(eq(schema.appointments.id, id))
        .run();
    }

    return NextResponse.json({
      ok: true,
      paidEur: newPaidEur,
      balanceDueEur,
      fullyPaid,
    });
  } catch (err) {
    console.error("[appointments/collect-balance] failed:", err);
    return NextResponse.json({ ok: false, error: "Could not record balance payment." }, { status: 500 });
  }
}
