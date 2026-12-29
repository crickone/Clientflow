// Run: npm test -- src/lib/dashboard/briefData.test.ts
//
// The daily brief's live data picks the venue's own numbers: a gym gets
// members, MRR and classes; a clinic gets today's bookings and earnings,
// chats awaiting a reply, leads waiting, unanswered Google reviews and the
// month's money received. Pure: no model call, no database.
import assert from "node:assert/strict";
import { briefData } from "./briefData";

const attention = [
  { key: "email", label: "unread emails", count: 2 },
  { key: "leads", label: "new leads to follow up", count: 4 },
];
const radar = [{ dateName: "Bank holiday", daysAway: 20, suggestionName: "Autumn Reset", suggestionHook: "Start again" }];

// Gym: as before.
const gym = briefData({
  mode: "timetable",
  business: "Test Gym",
  date: "2026-11-29",
  attention,
  radar,
  gym: {
    activeMembers: 40,
    mrrCents: 123_456,
    classesThisWeek: 12,
    attendanceRatePct: 80,
    newLeadsThisMonth: 5,
    revenueThisMonthEur: 900,
    todayClasses: [{ time: "07:00", name: "Spin", booked: 8, capacity: 12 }],
  },
});
assert.deepEqual(gym, {
  business: "Test Gym",
  date: "2026-11-29",
  activeMembers: 40,
  monthlyRecurringRevenueEur: 1235,
  classesThisWeek: 12,
  attendanceRatePct: 80,
  newLeadsThisMonth: 5,
  revenueThisMonthEur: 900,
  todaysClasses: ["07:00 Spin — 8/12 booked"],
  needsAttention: ["2 unread emails", "4 new leads to follow up"],
  upcomingMarketingOpportunities: ["Bank holiday (in 20 days): Autumn Reset — Start again"],
});

// Clinic: no gym figures at all, its own numbers instead.
const clinic = briefData({
  mode: "appointments",
  business: "Test Clinic",
  date: "2026-11-29",
  attention,
  radar: [],
  clinic: {
    bookingsToday: 6,
    confirmedToday: 4,
    earningsTodayEur: 240,
    chatsAwaitingReply: 3,
    leadsWaiting: 4,
    googleReviewsWithNoReply: 1,
    moneyReceivedThisMonthEur: 5100,
  },
});
assert.deepEqual(clinic, {
  business: "Test Clinic",
  date: "2026-11-29",
  bookingsToday: 6,
  confirmedBookingsToday: 4,
  earningsTodayEur: 240,
  chatsAwaitingReply: 3,
  leadsWaiting: 4,
  googleReviewsWithNoReply: 1,
  moneyReceivedThisMonthEur: 5100,
  // The leads line is already leadsWaiting: not given twice.
  needsAttention: ["2 unread emails"],
});
for (const k of ["activeMembers", "monthlyRecurringRevenueEur", "classesThisWeek", "todaysClasses", "upcomingMarketingOpportunities"]) {
  assert.ok(!(k in clinic), `a clinic brief has no ${k}`);
}

// A clinic whose Google reviews could not be read leaves the figure out.
const noReviews = briefData({
  mode: "appointments",
  business: "Test Clinic",
  date: "2026-11-29",
  attention: [],
  radar: [],
  clinic: {
    bookingsToday: 0,
    confirmedToday: 0,
    earningsTodayEur: 0,
    chatsAwaitingReply: 0,
    leadsWaiting: 0,
    googleReviewsWithNoReply: null,
    moneyReceivedThisMonthEur: 0,
  },
});
assert.ok(!("googleReviewsWithNoReply" in noReviews), "unknown is left out, not sent as 0");

// Hybrid: combines gym classes/MRR with clinic 1:1 recovery bookings.
const hybrid = briefData({
  mode: "hybrid",
  business: "Test Hybrid Venue",
  date: "2026-11-29",
  attention,
  radar,
  gym: {
    activeMembers: 85,
    mrrCents: 920_000,
    classesThisWeek: 24,
    attendanceRatePct: 84,
    newLeadsThisMonth: 12,
    revenueThisMonthEur: 9200,
    todayClasses: [{ time: "07:00", name: "Strength", booked: 8, capacity: 8 }],
  },
  clinic: {
    bookingsToday: 9,
    confirmedToday: 7,
    earningsTodayEur: 540,
    chatsAwaitingReply: 2,
    leadsWaiting: 4,
    googleReviewsWithNoReply: 0,
    moneyReceivedThisMonthEur: 3100,
  },
});
assert.equal(hybrid.activeMembers, 85);
assert.equal(hybrid.bookingsToday, 9);
assert.deepEqual(hybrid.todaysClasses, ["07:00 Strength — 8/8 booked"]);

console.log("briefData: all checks passed.");
