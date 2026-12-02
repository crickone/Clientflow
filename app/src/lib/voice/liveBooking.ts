import "server-only";

import { eq } from "drizzle-orm";

import { evaluateAutonomy } from "@/lib/adonis/autonomyPolicy";
import { getAutonomyPolicy } from "@/lib/adonis/autonomyStore";
import { bookAppointment } from "@/lib/appointments/book";
import { db } from "@/lib/db";
import { runWithTenant } from "@/lib/db/tenant";
import { therapies } from "@/lib/db/schema";
import { offer } from "@/lib/scheduling/bookingRules";
import { dayPlan } from "@/lib/scheduling/bookingRulesRepo";
import { resolveProviderCall } from "@/lib/voice/calls";
import {
  formatSpokenAvailability,
  selectSpokenSlots,
  type VoiceToolRequest,
} from "./liveBookingModel";

export interface VoiceToolResponse {
  ok: boolean;
  spoken: string;
  data?: Record<string, unknown>;
}

/**
 * Execute a real-time ElevenLabs Conversational AI tool request strictly scoped
 * to the tenant that owns `conversationId`. Never falls back to a default tenant.
 */
export async function handleLiveVoiceTool(req: VoiceToolRequest): Promise<VoiceToolResponse> {
  const resolved = resolveProviderCall(req.conversationId);
  if (!resolved) {
    return {
      ok: false,
      spoken: "I could not locate your business booking calendar right now. Ask the caller for their preferred time and confirm a team member will follow up.",
    };
  }

  return runWithTenant(resolved.tenantId, async () => {
    if (req.action === "check_availability") {
      const plan = dayPlan(req.date);
      const day = offer(plan, {
        therapyIds: req.therapyIds,
        durationMinutes: req.durationMinutes,
      });
      const freeTimes = day.times.filter((t) => t.free).map((t) => t.time);
      return {
        ok: true,
        spoken: formatSpokenAvailability(req.date, freeTimes, day.closed),
        data: {
          date: req.date,
          closed: day.closed,
          freeSlots: selectSpokenSlots(freeTimes, 8),
          totalFree: freeTimes.length,
        },
      };
    }

    // book_appointment: enforce autonomy policy + clinical guardrail before booking live.
    const policy = getAutonomyPolicy();
    const decision = evaluateAutonomy({
      domain: "voice_booking",
      policy,
      confidence: 0.95,
      outboundText: req.notes,
    });
    if (decision.verdict !== "execute_now") {
      return {
        ok: false,
        spoken: "I have noted your preferred slot and our front desk will confirm it shortly by WhatsApp.",
        data: { held: true, verdict: decision.verdict, reason: decision.reason },
      };
    }

    // Sum real treatment prices from tenant DB when therapyIds are provided.
    let totalPriceEur = 0;
    if (req.therapyIds.length > 0) {
      for (const id of req.therapyIds) {
        const row = db
          .select({ priceEur: therapies.defaultPriceEur })
          .from(therapies)
          .where(eq(therapies.id, id))
          .get();
        if (row && typeof row.priceEur === "number") totalPriceEur += row.priceEur;
      }
    }

    const booked = await bookAppointment({
      walkIn: {
        firstName: req.firstName,
        lastName: req.lastName,
        phone: req.phone,
        email: req.email,
      },
      date: req.date,
      startTime: req.startTime,
      durationMinutes: req.durationMinutes,
      therapyIds: req.therapyIds,
      totalPriceEur,
      paymentMethod: "card",
      notes: req.notes ? `[Booked via Adonis Voice] ${req.notes}` : "[Booked via Adonis Voice]",
      status: "confirmed",
      override: false,
      enforceGrid: true,
    });

    if (!booked.ok) {
      return {
        ok: false,
        spoken: `That slot is no longer available (${booked.error}). Offer another open time from check_availability.`,
        data: { error: booked.error },
      };
    }

    return {
      ok: true,
      spoken: `Confirmed! You are booked in for ${req.date} at ${req.startTime}. We will send your confirmation details shortly.`,
      data: {
        appointmentId: booked.id,
        clientId: booked.clientId,
        date: req.date,
        startTime: req.startTime,
      },
    };
  });
}
