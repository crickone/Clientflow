/**
 * The live data the daily brief (app/api/assistant/brief) hands the model.
 * A gym (timetable mode) gets members, MRR and classes; a clinic
 * (appointments mode) gets its own day: bookings, earnings, chats awaiting a
 * reply, leads waiting, unanswered Google reviews and the month's money
 * received. Pure, so both modes are tested without the app or a model call
 * (briefData.test.ts).
 */

export type BriefAttention = { key: string; label: string; count: number };

export type BriefRadarItem = { dateName: string; daysAway: number; suggestionName: string; suggestionHook: string };

export type GymBriefSource = {
  activeMembers: number;
  mrrCents: number;
  classesThisWeek: number;
  attendanceRatePct: number | null;
  newLeadsThisMonth: number;
  revenueThisMonthEur: number;
  todayClasses: { time: string; name: string; booked: number; capacity: number }[];
};

export type ClinicBriefSource = {
  bookingsToday: number;
  confirmedToday: number;
  /** Completed sessions today (dashboardKpis().todaysEarnings). */
  earningsTodayEur: number;
  chatsAwaitingReply: number;
  leadsWaiting: number;
  /** null when the reviews could not be read: left out of the data. */
  googleReviewsWithNoReply: number | null;
  moneyReceivedThisMonthEur: number;
};

type Common = { business: string; date: string; attention: BriefAttention[]; radar: BriefRadarItem[] };

export type BriefSources =
  | (Common & { mode: "timetable"; gym: GymBriefSource })
  | (Common & { mode: "appointments"; clinic: ClinicBriefSource })
  | (Common & { mode: "hybrid"; gym: GymBriefSource; clinic: ClinicBriefSource });

export function briefData(s: BriefSources): Record<string, unknown> {
  const line = (a: BriefAttention) => `${a.count} ${a.label}`;
  // Only present when the radar returned something, so the prompt's "skip
  // anything 0 or empty" rule never has to reason about an empty block.
  const radar =
    s.radar.length > 0
      ? {
          upcomingMarketingOpportunities: s.radar
            .slice(0, 3)
            .map((r) => `${r.dateName} (in ${r.daysAway} days): ${r.suggestionName} — ${r.suggestionHook}`),
        }
      : {};

  if (s.mode === "hybrid") {
    const g = s.gym;
    const c = s.clinic;
    return {
      business: s.business,
      date: s.date,
      activeMembers: g.activeMembers,
      monthlyRecurringRevenueEur: Math.round(g.mrrCents / 100),
      classesThisWeek: g.classesThisWeek,
      attendanceRatePct: g.attendanceRatePct,
      todaysClasses: g.todayClasses.map((cl) => `${cl.time} ${cl.name} — ${cl.booked}/${cl.capacity} booked`),
      bookingsToday: c.bookingsToday,
      confirmedBookingsToday: c.confirmedToday,
      earningsTodayEur: c.earningsTodayEur,
      chatsAwaitingReply: c.chatsAwaitingReply,
      leadsWaiting: c.leadsWaiting,
      ...(c.googleReviewsWithNoReply == null ? {} : { googleReviewsWithNoReply: c.googleReviewsWithNoReply }),
      revenueThisMonthEur: g.revenueThisMonthEur,
      moneyReceivedThisMonthEur: c.moneyReceivedThisMonthEur,
      needsAttention: s.attention.filter((a) => a.key !== "leads").map(line),
      ...radar,
    };
  }

  if (s.mode === "timetable") {
    const g = s.gym;
    return {
      business: s.business,
      date: s.date,
      activeMembers: g.activeMembers,
      monthlyRecurringRevenueEur: Math.round(g.mrrCents / 100),
      classesThisWeek: g.classesThisWeek,
      attendanceRatePct: g.attendanceRatePct,
      newLeadsThisMonth: g.newLeadsThisMonth,
      revenueThisMonthEur: g.revenueThisMonthEur,
      todaysClasses: g.todayClasses.map((c) => `${c.time} ${c.name} — ${c.booked}/${c.capacity} booked`),
      needsAttention: s.attention.map(line),
      ...radar,
    };
  }

  const c = s.clinic;
  return {
    business: s.business,
    date: s.date,
    bookingsToday: c.bookingsToday,
    confirmedBookingsToday: c.confirmedToday,
    earningsTodayEur: c.earningsTodayEur,
    chatsAwaitingReply: c.chatsAwaitingReply,
    leadsWaiting: c.leadsWaiting,
    ...(c.googleReviewsWithNoReply == null ? {} : { googleReviewsWithNoReply: c.googleReviewsWithNoReply }),
    moneyReceivedThisMonthEur: c.moneyReceivedThisMonthEur,
    // leadsWaiting already carries the strip's leads line.
    needsAttention: s.attention.filter((a) => a.key !== "leads").map(line),
    ...radar,
  };
}
