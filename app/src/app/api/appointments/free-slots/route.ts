import { NextResponse, type NextRequest } from "next/server";

import { guard } from "@/lib/api/guard";
import { offer } from "@/lib/scheduling/bookingRules";
import { dayPlan } from "@/lib/scheduling/bookingRulesRepo";
import { minToHm } from "@/lib/scheduling/clock";
import { mondayOf } from "@/lib/scheduling/rotaModel";
import { weekUnfilled } from "@/lib/scheduling/rotaRepo";

export const dynamic = "force-dynamic";

/** The longest session the screen asks about: a whole day. */
const MAX_DURATION = 24 * 60;

/**
 * GET /api/appointments/free-slots?date=YYYY-MM-DD&duration=N&therapyIds=1,2
 *
 * The start times the booking screen offers for one day, each marked free or
 * taken: the Booking rules' `offer` (@/lib/scheduling/bookingRules), the SAME
 * rules POST /api/appointments checks, so a time shown as free is a time the
 * booking goes through at.
 * A time refused only by a soft rule (its turnaround runs into a block-out
 * or past closing, or a daily limit is full) is taken with `canOverride`:
 * staff can pick it and press "Book anyway".
 * The starts follow the first treatment's own start pattern when it has one,
 * else every 15 minutes. A time off that pattern can still be typed in by hand.
 * Staff only.
 */
export async function GET(req: NextRequest) {
  const denied = await guard("user");
  if (denied) return denied;

  const sp = req.nextUrl.searchParams;
  const date = sp.get("date") ?? "";
  const duration = Number(sp.get("duration") ?? "");
  const therapyIds = (sp.get("therapyIds") ?? "")
    .split(",")
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isInteger(n) && n > 0);
  const excludeRaw = Number(sp.get("excludeAppointmentId") ?? "");
  const excludeAppointmentId =
    Number.isInteger(excludeRaw) && excludeRaw > 0 ? excludeRaw : undefined;

  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return NextResponse.json({ ok: false, error: "Give the date as YYYY-MM-DD." }, { status: 400 });
  }
  if (!Number.isInteger(duration) || duration <= 0 || duration > MAX_DURATION) {
    return NextResponse.json({ ok: false, error: "Give the length in whole minutes." }, { status: 400 });
  }

  const plan = dayPlan(date);
  const day = offer(plan, { therapyIds, durationMinutes: duration, excludeAppointmentId });
  const slots = day.times.map((t) => {
    if (t.free) return { time: t.time, free: true };
    // A soft refusal (turnaround into a block-out or past closing, or a full
    // daily limit): staff can still pick it and book anyway.
    return t.canOverride
      ? { time: t.time, free: false, reason: t.reason, canOverride: true, code: t.code }
      : { time: t.time, free: false, reason: t.reason };
  });

  return NextResponse.json({
    ok: true,
    date,
    closed: day.closed,
    // The hours the times were offered in (the plan's), so no time falls outside them.
    open: plan.hours ? minToHm(plan.hours.openMin) : "00:00",
    close: plan.hours ? minToHm(plan.hours.closeMin) : "00:00",
    stepMinutes: day.stepMinutes,
    slots,
    // The booking screen shows a reminder when this week's rota is empty.
    rota: { unfilled: weekUnfilled(date), week: mondayOf(date) },
  });
}
