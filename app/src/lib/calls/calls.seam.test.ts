// Run: npm test -- src/lib/calls/calls.seam.test.ts
//
// Seam tests for Video calls:
//   - createCall syncs Diary row in the tenant's Tenant locale time zone
//     (not hardcoded Europe/Dublin) and dispatches initial invites with .ics;
//   - inviteToCall adds recipients, updates the linked Diary description, and sends invites;
//   - updateCall rescheduling updates Diary and sends rescheduled invites;
//   - updateCall unscheduling (scheduledFor = null) removes the linked Diary row
//     and clears calendarEventId;
//   - processCallRecording stores audio and populates transcript, summary, and actionItems
//     through injectable CallAdapters;
//   - deleteCall deletes room, stored audio, and linked Diary event.
import assert from "node:assert/strict";
import fs from "node:fs";
import Module from "node:module";
import { createRequire } from "node:module";
import path from "node:path";
import type { CallEmailRequest } from "./ports";

type Loader = (request: string, ...rest: unknown[]) => unknown;
const mod = Module as unknown as { _load: Loader };
const realLoad = mod._load;
mod._load = function (this: unknown, request: string, ...rest: unknown[]) {
  if (request === "react") return { cache: (fn: unknown) => fn };
  if (request === "next/navigation") return { redirect: () => { throw new Error("redirect stub"); } };
  if (request === "next/cache") return { revalidatePath: () => {} };
  return realLoad.call(this, request, ...rest);
};

const requireLocal = createRequire(import.meta.url);

(async () => {
  const { controlSqlite } = requireLocal("../db/control") as typeof import("../db/control");
  const { getTenantDbById, runWithTenant } = requireLocal("../db/tenant") as typeof import("../db/tenant");
  const schema = requireLocal("../db/schema") as typeof import("../db/schema");
  const { eq } = requireLocal("drizzle-orm") as typeof import("drizzle-orm");
  const { saveTenantRegionToDb } = requireLocal("../locale/regionStore") as typeof import("../locale/regionStore");
  const {
    createCall,
    deleteCall,
    getCallForTenant,
    inviteToCall,
    processCallRecording,
    updateCall,
    withCallAdapters,
  } = requireLocal("./index") as typeof import("./index");

  const slug = "calls-seam-test";
  controlSqlite.prepare("DELETE FROM tenants WHERE slug = ?").run(slug);
  const tid = (
    controlSqlite
      .prepare("INSERT INTO tenants (slug, name, db_file, is_active) VALUES (?, ?, ?, 1) RETURNING id")
      .get(slug, "Calls Seam Clinic", `tenants/${slug}/${slug}.db`) as { id: number }
  ).id;

  let passed = 0;
  const check = (name: string, cond: boolean) => {
    assert.ok(cond, name);
    passed++;
  };

  try {
    const tdb = getTenantDbById(tid);
    // Configure tenant in America/New_York (UTC-5 in January) to prove zero hardcoded Europe/Dublin!
    saveTenantRegionToDb(tdb, { countryCode: "US", currency: "USD", timeZone: "America/New_York" });

    const sentEmails: CallEmailRequest[] = [];
    const storedAudio = new Map<string, Buffer>();
    const deletedAudio: string[] = [];

    await runWithTenant(tid, async () => {
      await withCallAdapters(
        {
          sendEmail: async (_tenantId, mail) => {
            sentEmails.push(mail);
            return { ok: true };
          },
          writeAudio: (tenantId, fileName, bytes) => {
            storedAudio.set(`${tenantId}/${fileName}`, bytes);
          },
          deleteAudio: (tenantId, fileName) => {
            const key = `${tenantId}/${fileName}`;
            storedAudio.delete(key);
            deletedAudio.push(key);
          },
          transcribe: async () => ({
            ok: true,
            text: "We agreed to launch the January strength challenge next Monday and email all members.",
          }),
          summarize: async () => ({
            summary: "Team finalized the January strength challenge launch for Monday.",
            actionItems: ["Email all active members", "Publish landing page"],
          }),
          now: () => Date.UTC(2027, 0, 10, 16, 0, 0),
        },
        async () => {
          // 15:00 UTC on 2027-01-10 = 10:00 America/New_York (EST, UTC-5)
          const scheduledFor = Date.UTC(2027, 0, 10, 15, 0, 0);

          const created = await createCall({
            tenantId: tid,
            tenantName: "Calls Seam Clinic",
            hostName: "Chris",
            hostEmail: "chris@example.com",
            title: "Q1 Planning",
            description: "Review January campaign",
            scheduledFor,
            durationMin: 45,
            invitedEmails: ["alex@example.com"],
            sendInvites: true,
            joinBase: { baseUrl: "https://app.example.com" },
          });

          check("createCall returns scheduled room and joinUrl", created.call.status === "scheduled" && created.joinUrl === `https://app.example.com/meet/${created.call.code}`);
          check("createCall links a Diary calendar_events row", created.call.calendarEventId != null);
          check("createCall dispatches invite email with .ics attachment", created.invitesSent === 1 && sentEmails.length === 1 && Boolean(sentEmails[0]?.attachments?.length));
          check("invite email formats slot in tenant timezone America/New_York", sentEmails[0]!.text.includes("10:00 - 10:45") && sentEmails[0]!.text.includes("America/New_York"));

          const calRow1 = tdb
            .select()
            .from(schema.calendarEvents)
            .where(eq(schema.calendarEvents.id, created.call.calendarEventId!))
            .get();
          check("Diary calendar_events row stores America/New_York local start/end times", calRow1?.date === "2027-01-10" && calRow1?.startTime === "10:00" && calRow1?.endTime === "10:45");

          // 2. inviteToCall refreshes Diary description with newly invited guest
          const invited = await inviteToCall({
            tenantId: tid,
            code: created.call.code,
            senderName: "Chris",
            senderEmail: "chris@example.com",
            emails: ["sam@example.com", "invalid-email"],
            joinBase: { baseUrl: "https://app.example.com" },
          });
          check("inviteToCall filters invalid emails and sends to valid recipient", invited.ok === true && invited.sent === 1);
          const calRow2 = tdb
            .select()
            .from(schema.calendarEvents)
            .where(eq(schema.calendarEvents.id, created.call.calendarEventId!))
            .get();
          check("inviteToCall updates linked Diary event description with new invitee", Boolean(calRow2?.description?.includes("sam@example.com") && calRow2?.description?.includes("alex@example.com")));

          // 3. updateCall rescheduling updates Diary time and sends rescheduled email
          const rescheduledFor = Date.UTC(2027, 0, 10, 17, 0, 0); // 12:00 EST
          const rescheduled = await updateCall({
            tenantId: tid,
            code: created.call.code,
            actorName: "Chris",
            actorEmail: "chris@example.com",
            scheduledFor: rescheduledFor,
            durationMin: 30,
            resendInvites: true,
            joinBase: { baseUrl: "https://app.example.com" },
          });
          check("reschedule sends Updated time emails to both invitees", rescheduled?.invitesSent === 2 && sentEmails[sentEmails.length - 1]!.subject.startsWith("Updated time:"));
          const calRow3 = tdb
            .select()
            .from(schema.calendarEvents)
            .where(eq(schema.calendarEvents.id, created.call.calendarEventId!))
            .get();
          check("reschedule updates Diary start/end times in tenant timezone", calRow3?.startTime === "12:00" && calRow3?.endTime === "12:30");

          // 4. Unscheduling (scheduledFor = null) removes Diary row and clears calendarEventId
          const unscheduled = await updateCall({
            tenantId: tid,
            code: created.call.code,
            actorName: "Chris",
            actorEmail: "chris@example.com",
            scheduledFor: null,
            joinBase: { baseUrl: "https://app.example.com" },
          });
          check("unscheduling clears calendarEventId on call", unscheduled?.call.scheduledFor === null && unscheduled?.call.calendarEventId === null);
          const calRowAfterUnschedule = tdb
            .select()
            .from(schema.calendarEvents)
            .where(eq(schema.calendarEvents.id, created.call.calendarEventId!))
            .get();
          check("unscheduling deletes the linked Diary calendar_events row", calRowAfterUnschedule === undefined);

          // 5. Re-schedule, record audio, transcribe/summarize, then deleteCall removes both audio & Diary row
          const reschedAgain = await updateCall({
            tenantId: tid,
            code: created.call.code,
            actorName: "Chris",
            actorEmail: "chris@example.com",
            scheduledFor: rescheduledFor,
            durationMin: 30,
            joinBase: { baseUrl: "https://app.example.com" },
          });
          const newCalId = reschedAgain?.call.calendarEventId ?? null;
          check("re-scheduling recreates Diary link cleanly", newCalId != null);

          const recRes = await processCallRecording({
            tenantId: tid,
            code: created.call.code,
            audioBytes: Buffer.alloc(2048, 1),
            mimeType: "audio/webm",
            durationSec: 185,
            participants: ["Chris", "Alex"],
          });
          check("processCallRecording marks call ended and persists transcript + summary + actionItems", recRes.ok === true && recRes.call.status === "ended" && recRes.call.hasAudio === true && recRes.call.actionItems.length === 2 && Boolean(recRes.call.summary?.includes("January")));
          check("recording audio persisted via adapter", storedAudio.has(`${tid}/${created.call.code}.webm`));

          const deleted = deleteCall(tid, created.call.code);
          check("deleteCall removes room, deletes stored audio via adapter, and deletes Diary row", deleted === true && getCallForTenant(tid, created.call.code) === null && deletedAudio.includes(`${tid}/${created.call.code}.webm`));
          const calRowAfterDelete = tdb
            .select()
            .from(schema.calendarEvents)
            .where(eq(schema.calendarEvents.id, newCalId!))
            .get();
          check("deleteCall cleans up linked Diary calendar_events row", calRowAfterDelete === undefined);
        },
      );
    });

    console.log(`calls.seam.test.ts: ${passed} checks passed.`);
  } finally {
    controlSqlite.prepare("DELETE FROM video_call_rooms WHERE tenant_id = ?").run(tid);
    controlSqlite.prepare("DELETE FROM tenants WHERE id = ?").run(tid);
    try {
      fs.rmSync(path.join(process.cwd(), "data", "tenants", slug), { recursive: true, force: true });
    } catch {
      // best effort
    }
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
