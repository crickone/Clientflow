// Run: npm test -- src/lib/clientapp/selfBooking.test.ts
//
// End-to-end SQLite seam tests for Client self-booking & credits:
//   1. Held upcoming bookings and expired packs enforced identically across
//      `clientCreditStanding` and `loadClinicHomeData`.
//   2. Multi-pack fallback: passing an expired or fully-held Pack A automatically
//      falls back to the earliest-expiring usable Pack B on `date` (no false 409).
//   3. Explicit credit booking with no usable pack on `date` fails cleanly with 409
//      (never silently downgrading to unpaid).
//   4. Ownership / wrong-therapy `packageId` rejected with 400.
//   5. Capability enforcement: pure timetable gym or disabled `calendar` module
//      returns 404 on both slot lookup and booking; hybrid gym succeeds.
//   6. Tenant locale currency (£) and timezone checks respected inside `runWithTenant`.
import assert from "node:assert/strict";
import fs from "node:fs";
import Module from "node:module";
import { createRequire } from "node:module";
import path from "node:path";

type Loader = (request: string, ...rest: unknown[]) => unknown;
const mod = Module as unknown as { _load: Loader };
const realLoad = mod._load;
mod._load = function (this: unknown, request: string, ...rest: unknown[]) {
  if (request === "react") return { cache: (fn: unknown) => fn };
  if (request === "next/navigation") return { redirect: () => { throw new Error("redirect stub called"); } };
  if (request === "next/cache") return { revalidatePath: () => {} };
  if (request === "next/headers") {
    return { headers: () => { throw new Error("no request"); }, cookies: () => { throw new Error("no request"); } };
  }
  return realLoad.call(this, request, ...rest);
};

const requireLocal = createRequire(import.meta.url);

(async () => {
  const { controlSqlite } = requireLocal("../db/control") as typeof import("../db/control");
  const { getTenantDbById, runWithTenant } = requireLocal("../db/tenant") as typeof import("../db/tenant");
  const { db, schema } = requireLocal("../db") as typeof import("../db");
  const { parseFeatureFlags } = requireLocal("../features") as typeof import("../features");
  const baseFlags = parseFeatureFlags({});
  const { REGION_PRESETS } = requireLocal("../locale/region") as typeof import("../locale/region");
  const { saveTenantRegionToDb } = requireLocal("../locale/regionStore") as typeof import("../locale/regionStore");
  const { localNow } = requireLocal("../scheduling/selfBookSlots") as typeof import("../scheduling/selfBookSlots");
  const { setFeatureFlags, setSchedulingMode, setVenueType, setKey } = requireLocal("../settings") as typeof import("../settings");
  const { loadClinicHomeData } = requireLocal("./clinicHome") as typeof import("./clinicHome");
  const {
    bookMemberAppointment,
    clientCreditStanding,
    getMemberSelfBookSlots,
  } = requireLocal("./selfBooking") as typeof import("./selfBooking");

  const slug = "self-booking-seam-test";
  const dir = path.join(process.cwd(), "data", "tenants", slug);
  fs.rmSync(dir, { recursive: true, force: true });
  controlSqlite.prepare("DELETE FROM tenants WHERE slug = ?").run(slug);
  const { id: tid } = controlSqlite
    .prepare("INSERT INTO tenants (slug, name, db_file, is_active) VALUES (?, ?, ?, 1) RETURNING id")
    .get(slug, "London Recovery Studio", `tenants/${slug}/${slug}.db`) as { id: number };
  const tdb = getTenantDbById(tid);

  const cleanup = () => {
    controlSqlite.prepare("DELETE FROM tenants WHERE id = ?").run(tid);
    fs.rmSync(dir, { recursive: true, force: true });
  };

  try {
    // Seed UK hybrid venue with daily 08:00-20:00 hours and 2 therapies
    saveTenantRegionToDb(tdb, REGION_PRESETS.UK);

    const addDays = (iso: string, days: number) => {
      const [y, m, d] = iso.split("-").map(Number);
      return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
    };
    const todayUk = localNow("Europe/London").dateIso;
    const targetDate = addDays(todayUk, 7);
    const laterDate = addDays(todayUk, 20);
    const yesterdayUk = addDays(todayUk, -1);

    let aliceId = 0;
    let bobId = 0;
    let hbotId = 0;
    let saunaId = 0;
    let expiredPackId = 0;
    let shortPackId = 0;
    let longPackId = 0;
    let saunaPackId = 0;

    await runWithTenant(tid, async () => {
      setVenueType("clinic");
      setSchedulingMode("appointments");
      setFeatureFlags({ ...baseFlags, calendar: true });
      setKey(
        "opening_hours",
        [0, 1, 2, 3, 4, 5, 6].map((dow) => ({ dow, open: "08:00", close: "20:00", closed: false })),
      );

      const hbot = db
        .insert(schema.therapies)
        .values({
          name: "HBOT",
          colourHex: "#58a6ff",
          defaultDurationMinutes: 60,
          defaultPriceEur: 95,
          isActive: true,
        } as never)
        .returning()
        .get();
      const sauna = db
        .insert(schema.therapies)
        .values({
          name: "Infrared Sauna",
          colourHex: "#f0883e",
          defaultDurationMinutes: 30,
          defaultPriceEur: 45,
          isActive: true,
        } as never)
        .returning()
        .get();
      hbotId = hbot.id;
      saunaId = sauna.id;

      // Ensure each therapy has a booking resource (concurrency 1)
      for (const th of [hbot, sauna]) {
        const res = db
          .insert(schema.resources)
          .values({ name: th.name, capacity: 1 } as never)
          .returning()
          .get();
        db.insert(schema.therapyResources)
          .values({ therapyId: th.id, resourceId: res.id } as never)
          .run();
      }

      const alice = db
        .insert(schema.clients)
        .values({ firstName: "Alice", lastName: "Cole", phone: "+447700900111", email: "alice@example.co.uk" } as never)
        .returning()
        .get();
      const bob = db
        .insert(schema.clients)
        .values({ firstName: "Bob", lastName: "Reid", phone: "+447700900222", email: "bob@example.co.uk" } as never)
        .returning()
        .get();
      aliceId = alice.id;
      bobId = bob.id;

      // Alice's packs for HBOT:
      // 1) Expired yesterday (must be ignored by bookable totals and booking)
      expiredPackId = db
        .insert(schema.packages)
        .values({
          clientId: aliceId,
          therapyId: hbotId,
          packageName: "Old Expired HBOT",
          totalSessions: 5,
          sessionsUsed: 1,
          pricePaidEur: 400,
          purchaseDate: addDays(todayUk, -120),
          expiryDate: yesterdayUk,
          isActive: true,
        } as never)
        .returning()
        .get().id;

      // 2) Short pack (1 session left, expires in 10 days -> usable on targetDate (+7), EXPIRED on laterDate (+20))
      shortPackId = db
        .insert(schema.packages)
        .values({
          clientId: aliceId,
          therapyId: hbotId,
          packageName: "HBOT Short Pack",
          totalSessions: 1,
          sessionsUsed: 0,
          pricePaidEur: 90,
          purchaseDate: todayUk,
          expiryDate: addDays(todayUk, 10),
          isActive: true,
        } as never)
        .returning()
        .get().id;

      // 3) Long pack (2 sessions left, expires in 60 days -> usable on both targetDate and laterDate)
      longPackId = db
        .insert(schema.packages)
        .values({
          clientId: aliceId,
          therapyId: hbotId,
          packageName: "HBOT Long Pack",
          totalSessions: 2,
          sessionsUsed: 0,
          pricePaidEur: 180,
          purchaseDate: todayUk,
          expiryDate: addDays(todayUk, 60),
          isActive: true,
        } as never)
        .returning()
        .get().id;

      // 4) Sauna pack (belongs to Alice, wrong therapy for HBOT)
      saunaPackId = db
        .insert(schema.packages)
        .values({
          clientId: aliceId,
          therapyId: saunaId,
          packageName: "Sauna Pack",
          totalSessions: 3,
          sessionsUsed: 0,
          pricePaidEur: 120,
          purchaseDate: todayUk,
          expiryDate: addDays(todayUk, 60),
          isActive: true,
        } as never)
        .returning()
        .get().id;

      // 1. Standing excludes expired pack and exposes exact bookable count (1 short + 2 long + 3 sauna = 6)
      const standing1 = clientCreditStanding(aliceId, todayUk);
      assert.equal(standing1.bookableBundles.length, 3, "expired pack excluded from bookableBundles");
      assert.equal(standing1.coachPackages.length, 3, "expired pack excluded from coachPackages");
      const home1 = loadClinicHomeData(tid, aliceId);
      assert.equal(home1.credits.totalCreditsLeft, 6);
      const hbotCard1 = home1.therapies.find((t) => t.name === "HBOT")!;
      assert.equal(hbotCard1.priceLabel, "£95", "Clinic Home formats prices in UK £");
      assert.equal(hbotCard1.creditsLeft, 3, "1 short + 2 long = 3 HBOT credits");
      assert.equal(hbotCard1.options[0]!.matchingPackageId, shortPackId, "earliest-expiring usable HBOT pack selected first");
    });

    // 2. Booking on laterDate (+20) while submitting shortPackId (expires +10) MUST fall back to longPackId instead of 409!
    const fellBackExpired = await bookMemberAppointment({
      tenantId: tid,
      clientId: aliceId,
      therapyId: hbotId,
      date: laterDate,
      startTime: "10:00",
      useCredit: true,
      packageId: shortPackId,
    });
    assert.equal(fellBackExpired.ok, true, "falls back from pack expired on target date to valid Long Pack");
    if (fellBackExpired.ok) {
      assert.equal(fellBackExpired.paidWithCredit, true);
      assert.equal(fellBackExpired.packageId, longPackId);
    }

    // 3. Standing & Clinic Home immediately reflect the 1 held booking on Long Pack (2 -> 1 left)!
    await runWithTenant(tid, async () => {
      const standing2 = clientCreditStanding(aliceId, todayUk);
      const longBundle = standing2.bundles.find((b) => b.id === longPackId)!;
      assert.equal(longBundle.booked, 1, "upcoming booking holds 1 session");
      assert.equal(longBundle.available, 1, "Long Pack drops from 2 to 1 available immediately");
      const home2 = loadClinicHomeData(tid, aliceId);
      assert.equal(home2.therapies.find((t) => t.name === "HBOT")!.creditsLeft, 2, "1 short + 1 remaining long = 2");
    });

    // 4. Book Short Pack on targetDate (+7), then book again submitting shortPackId (now fully held) -> falls back to Long Pack's last session!
    const bookShort = await bookMemberAppointment({
      tenantId: tid,
      clientId: aliceId,
      therapyId: hbotId,
      date: targetDate,
      startTime: "10:00",
      useCredit: true,
      packageId: shortPackId,
    });
    assert.equal(bookShort.ok, true);
    if (bookShort.ok) assert.equal(bookShort.packageId, shortPackId);

    const fellBackHeld = await bookMemberAppointment({
      tenantId: tid,
      clientId: aliceId,
      therapyId: hbotId,
      date: targetDate,
      startTime: "12:00",
      useCredit: true,
      packageId: shortPackId,
    });
    assert.equal(fellBackHeld.ok, true, "falls back from fully-held Short Pack to Long Pack's remaining session");
    if (fellBackHeld.ok) assert.equal(fellBackHeld.packageId, longPackId);

    // 5. All 3 HBOT credits are now held: requesting credit booking MUST fail cleanly with 409 (never silently book unpaid!)
    const exhausted = await bookMemberAppointment({
      tenantId: tid,
      clientId: aliceId,
      therapyId: hbotId,
      date: targetDate,
      startTime: "14:00",
      useCredit: true,
      packageId: expiredPackId,
    });
    assert.equal(exhausted.ok, false);
    if (!exhausted.ok) assert.equal(exhausted.status, 409);

    // 6. Wrong therapy pack or another client's pack returns 400
    const wrongTherapy = await bookMemberAppointment({
      tenantId: tid,
      clientId: aliceId,
      therapyId: hbotId,
      date: targetDate,
      startTime: "14:00",
      useCredit: true,
      packageId: saunaPackId,
    });
    assert.equal(wrongTherapy.ok, false);
    if (!wrongTherapy.ok) assert.equal(wrongTherapy.status, 400);

    const wrongClient = await bookMemberAppointment({
      tenantId: tid,
      clientId: bobId,
      therapyId: hbotId,
      date: targetDate,
      startTime: "14:00",
      useCredit: true,
      packageId: longPackId,
    });
    assert.equal(wrongClient.ok, false);
    if (!wrongClient.ok) assert.equal(wrongClient.status, 400);

    // 7. Capability enforcement: pure gym (timetable) blocks both slots and booking with 404
    await runWithTenant(tid, () => {
      setVenueType("gym");
      setSchedulingMode("timetable");
    });
    const gymSlots = getMemberSelfBookSlots({ tenantId: tid, date: targetDate, therapyId: hbotId });
    assert.equal(gymSlots.ok, false);
    if (!gymSlots.ok) assert.equal(gymSlots.status, 404);

    const gymBook = await bookMemberAppointment({
      tenantId: tid,
      clientId: bobId,
      therapyId: hbotId,
      date: targetDate,
      startTime: "14:00",
      useCredit: false,
    });
    assert.equal(gymBook.ok, false);
    if (!gymBook.ok) assert.equal(gymBook.status, 404);

    // 8. Hybrid gym with calendar on allows slots & pay-at-clinic booking; calendar off blocks with 404
    await runWithTenant(tid, () => {
      setSchedulingMode("hybrid");
      setFeatureFlags({ ...baseFlags, calendar: false, timetable: true });
    });
    const noCalSlots = getMemberSelfBookSlots({ tenantId: tid, date: targetDate, therapyId: hbotId });
    assert.equal(noCalSlots.ok, false);
    if (!noCalSlots.ok) assert.equal(noCalSlots.status, 404);

    await runWithTenant(tid, () => {
      setFeatureFlags({ ...baseFlags, calendar: true, timetable: true });
    });
    const hybridSlots = getMemberSelfBookSlots({ tenantId: tid, date: targetDate, therapyId: hbotId });
    assert.equal(hybridSlots.ok, true, "hybrid gym with calendar on gets live 1:1 slots");
    if (hybridSlots.ok) {
      assert.equal(hybridSlots.slots.includes("10:00"), false, "10:00 already booked by Alice is excluded");
      assert.equal(hybridSlots.slots.includes("14:00"), true, "14:00 is free");
    }

    const hybridBook = await bookMemberAppointment({
      tenantId: tid,
      clientId: bobId,
      therapyId: hbotId,
      date: targetDate,
      startTime: "14:00",
      useCredit: false,
    });
    assert.equal(hybridBook.ok, true, "hybrid gym member can self-book unpaid recovery slot");
    if (hybridBook.ok) assert.equal(hybridBook.paidWithCredit, false);

    // 9. Timezone check: Sydney vs Los Angeles yield distinct local dates at 2026-07-01T14:30:00Z
    const instant = Date.parse("2026-07-01T14:30:00Z");
    assert.equal(localNow("Australia/Sydney", instant).dateIso, "2026-07-02");
    assert.equal(localNow("America/Los_Angeles", instant).dateIso, "2026-07-01");

    console.log("selfBooking.test.ts: all seam assertions passed.");
  } finally {
    cleanup();
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
