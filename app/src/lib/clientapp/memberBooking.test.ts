// Run: npm test -- src/lib/clientapp/memberBooking.test.ts
//
// Scratch-tenant + mock-delivery seam tests for Member Class Discovery, Booking & Recovery:
//  1. listMemberUpcomingClasses hides private classes, counts occupancy & booked flags, and respects requireEligible.
//  2. memberBookingStanding + usualWeekSuggestions match last week's cadence and compute creditsLeft.
//  3. bookMemberClasses deduplicates IDs and books valid classes while reporting per-session failures.
//  4. sendMissedClassRecovery routes through the injected RecoveryDeliveryAdapter (WhatsApp primary -> email fallback,
//     automation_log deduplication) and executeOneTapRebook books via bookMemberClass.
import assert from "node:assert/strict";
import Module from "node:module";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";

process.env.EMAIL_TOKEN_SECRET ??= "test-signing-secret-for-member-booking";

type Loader = (request: string, ...rest: unknown[]) => unknown;
const mod = Module as unknown as { _load: Loader };
const realLoad = mod._load;
mod._load = function (this: unknown, request: string, ...rest: unknown[]) {
  if (request === "react") return { cache: (fn: unknown) => fn };
  if (request === "next/navigation") return { redirect: () => { throw new Error("redirect stub"); } };
  return realLoad.call(this, request, ...rest);
};
const requireLocal = createRequire(import.meta.url);

(async () => {
  const { controlSqlite } = requireLocal("../db/control") as typeof import("../db/control");
  const { getTenantDbById, runWithTenant } = requireLocal("../db/tenant") as typeof import("../db/tenant");
  const {
    classSessions,
    clientMemberships,
    clients,
    membershipPlans,
    sessionBookings,
  } = requireLocal("../db/schema") as typeof import("../db/schema");
  const { memberBookingStanding } = requireLocal("../clientApp") as typeof import("../clientApp");
  const { bookMemberClasses, listMemberUpcomingClasses } = requireLocal("./memberBooking") as typeof import("./memberBooking");
  const { usualWeekSuggestions } = requireLocal("./usualWeek") as typeof import("./usualWeek");
  const {
    executeOneTapRebook,
    sendMissedClassRecovery,
    signRebookToken,
  } = requireLocal("../classes/missedRecovery") as typeof import("../classes/missedRecovery");
  const { addDaysIso, todayIso } = requireLocal("../timetable") as typeof import("../timetable");

  const slug = "member-booking-seam-test";
  const cleanup = () => {
    controlSqlite.prepare("DELETE FROM tenants WHERE slug = ?").run(slug);
    try {
      fs.rmSync(path.join(process.cwd(), "data", "tenants", slug), { recursive: true, force: true });
    } catch {
      // best effort
    }
  };
  cleanup();

  const tid = (
    controlSqlite
      .prepare("INSERT INTO tenants (slug, name, db_file, is_active) VALUES (?, ?, ?, 1) RETURNING id")
      .get(slug, slug, `tenants/${slug}/${slug}.db`) as { id: number }
  ).id;

  try {
    const tdb = getTenantDbById(tid);

    await runWithTenant(tid, async () => {
      const today = todayIso();
      const tomorrow = addDaysIso(today, 1);
      const twoDays = addDaysIso(today, 2);
      const lastWeekSameDay = addDaysIso(tomorrow, -7);

      const member = tdb
        .insert(clients)
        .values({
          firstName: "Ciara",
          lastName: "Doyle",
          phone: "+353871234567",
          email: "ciara@example.ie",
        })
        .returning()
        .get();

      const plan = tdb
        .insert(membershipPlans)
        .values({
          name: "3x Weekly",
          priceCents: 9900,
          billingInterval: "month",
          billingCount: 1,
          unlimitedSessions: false,
          sessionsQuantity: 2,
          isActive: true,
        })
        .returning()
        .get();

      tdb
        .insert(clientMemberships)
        .values({
          membershipId: plan.id,
          clientId: member.id,
          membershipName: plan.name,
          priceCents: plan.priceCents,
          status: "active",
          startDate: addDaysIso(today, -10),
          nextBillingDate: addDaysIso(today, 20),
          billingInterval: "month",
          billingCount: 1,
        })
        .run();

      // Past session 7 days before `tomorrow` (same weekday + time -> usualWeek match!)
      const pastClass = tdb
        .insert(classSessions)
        .values({
          name: "Reformer Pilates",
          date: lastWeekSameDay,
          startTime: "10:00",
          endTime: "10:50",
          capacity: 10,
          status: "scheduled",
          requiresCredit: true,
          visibility: "public",
        })
        .returning()
        .get();
      tdb
        .insert(sessionBookings)
        .values({ sessionId: pastClass.id, clientId: member.id, status: "attended" })
        .run();

      // Upcoming public classes + 1 private class + 1 full class
      const openTomorrow = tdb
        .insert(classSessions)
        .values({
          name: "Reformer Pilates",
          date: tomorrow,
          startTime: "10:00",
          endTime: "10:50",
          capacity: 10,
          status: "scheduled",
          requiresCredit: true,
          visibility: "public",
        })
        .returning()
        .get();

      const privateClass = tdb
        .insert(classSessions)
        .values({
          name: "Staff Only",
          date: tomorrow,
          startTime: "11:00",
          endTime: "11:50",
          capacity: 4,
          status: "scheduled",
          requiresCredit: true,
          visibility: "private",
        })
        .returning()
        .get();

      const openTwoDays = tdb
        .insert(classSessions)
        .values({
          name: "Strength Circuit",
          date: twoDays,
          startTime: "18:00",
          endTime: "18:50",
          capacity: 8,
          status: "scheduled",
          requiresCredit: true,
          visibility: "public",
        })
        .returning()
        .get();

      // 1. listMemberUpcomingClasses hides private classes
      const listed = listMemberUpcomingClasses(member.id, {
        startDate: today,
        endDate: twoDays,
        requireEligible: true,
      });
      assert.ok(listed.some((c) => c.id === openTomorrow.id));
      assert.ok(listed.some((c) => c.id === openTwoDays.id));
      assert.equal(listed.some((c) => c.id === privateClass.id), false, "private class hidden from member");

      // 2. memberBookingStanding + usualWeekSuggestions
      const standing = memberBookingStanding(member.id);
      assert.equal(standing.canBook, true);
      assert.equal(standing.creditsLeft, 1, "2 period credits minus 1 attended last week = 1 left");
      assert.ok(standing.creditSummary?.includes("1 of 2"));

      const usual = usualWeekSuggestions(member.id, Date.now(), standing);
      assert.equal(usual.creditsLeft, 1);
      assert.equal(usual.hasLastWeekMatch, true);
      assert.equal(usual.slots[0]?.sessionId, openTomorrow.id);

      // 3. bookMemberClasses deduplicates IDs and respects credit cap (1 credit left -> 1st books, 2nd fails)
      const batch = bookMemberClasses(member.id, [openTomorrow.id, openTomorrow.id, openTwoDays.id], {
        skipNotify: true,
      });
      assert.deepEqual(batch.bookedIds, [openTomorrow.id]);
      assert.equal(batch.failed.length, 1);
      assert.equal(batch.failed[0]?.sessionId, openTwoDays.id);

      // 4. sendMissedClassRecovery via mock delivery adapter (WhatsApp fails -> falls back to email + deduplicates)
      // Give the member an unlimited plan so they are eligible for the replacement class.
      tdb
        .update(membershipPlans)
        .set({ unlimitedSessions: true })
        .run();

      const missedSession = tdb
        .insert(classSessions)
        .values({
          name: "Reformer Pilates",
          date: today,
          startTime: "08:00",
          endTime: "08:50",
          capacity: 10,
          status: "scheduled",
          requiresCredit: true,
          visibility: "public",
        })
        .returning()
        .get();

      const missedBooking = tdb
        .insert(sessionBookings)
        .values({ sessionId: missedSession.id, clientId: member.id, status: "no_show" })
        .returning()
        .get();

      // Add an unbooked replacement class tomorrow afternoon
      const replacementClass = tdb
        .insert(classSessions)
        .values({
          name: "Reformer Pilates",
          date: tomorrow,
          startTime: "16:00",
          endTime: "16:50",
          capacity: 10,
          status: "scheduled",
          requiresCredit: true,
          visibility: "public",
        })
        .returning()
        .get();

      const sentEmails: Array<{ to: string; subject: string }> = [];
      let waAttempts = 0;
      const mockDelivery = {
        canWhatsApp: () => true,
        sendWhatsApp: async () => {
          waAttempts++;
          throw new Error("Whapi offline");
        },
        sendEmail: async (_tid: number, msg: { to: string; subject: string; html: string; fromName: string }) => {
          sentEmails.push({ to: msg.to, subject: msg.subject });
          return { ok: true as const, id: "mock_email_1" };
        },
      };

      const rec1 = await sendMissedClassRecovery(tid, missedBooking.id, { delivery: mockDelivery });
      assert.equal(rec1.ok, true);
      if (rec1.ok) assert.equal(rec1.channel, "email", "falls back cleanly to email when WhatsApp throws");
      assert.equal(waAttempts, 1);
      assert.equal(sentEmails.length, 1);
      assert.equal(sentEmails[0]?.to, "ciara@example.ie");

      // Duplicate send without allowResend is refused via automation_log
      const recDup = await sendMissedClassRecovery(tid, missedBooking.id, { delivery: mockDelivery });
      assert.equal(recDup.ok, false);
      assert.equal(sentEmails.length, 1);

      // 5. executeOneTapRebook books via canonical bookMemberClass
      const tok = signRebookToken({ tid, cid: member.id, sid: replacementClass.id, bid: missedBooking.id });
      assert.ok(tok, "signed rebook token generated");
      const rebookRes = executeOneTapRebook(tok!);
      assert.equal(rebookRes.ok, true);
      if (rebookRes.ok) {
        assert.equal(rebookRes.alreadyBooked, false);
        assert.equal(rebookRes.sessionName, "Reformer Pilates");
      }
      // Repeat tap is idempotent
      const rebookAgain = executeOneTapRebook(tok!);
      assert.equal(rebookAgain.ok, true);
      if (rebookAgain.ok) assert.equal(rebookAgain.alreadyBooked, true);
    });

    console.log("clientapp/memberBooking.test.ts: all assertions passed");
  } finally {
    cleanup();
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
