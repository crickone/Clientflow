import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";

import { guard } from "@/lib/api/guard";
import { collectAppointmentBalance } from "@/lib/appointments/lifecycle";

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

    const res = await collectAppointmentBalance({
      appointmentId: id,
      amountEur: parsed.data.amountEur,
      paymentMethod: parsed.data.paymentMethod,
      notes: parsed.data.notes,
    });
    if (!res.ok) {
      return NextResponse.json({ ok: false, error: res.error }, { status: res.status });
    }

    return NextResponse.json({
      ok: true,
      paidEur: res.paidEur,
      balanceDueEur: res.balanceDueEur,
      fullyPaid: res.fullyPaid,
    });
  } catch (err) {
    console.error("[appointments/collect-balance] failed:", err);
    return NextResponse.json({ ok: false, error: "Could not record balance payment." }, { status: 500 });
  }
}
