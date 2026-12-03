import "server-only";
import { alertTenantAdmins } from "@/lib/alerts/tenantAlerts";

import fs from "node:fs";
import { and, asc, eq, inArray, lte } from "drizzle-orm";

import { db, schema } from "@/lib/db";
import { getTenantDbById } from "@/lib/db/tenant";
import { getCarousel } from "@/lib/image/carousels";
import { renderFilePath } from "@/lib/image/renderStore";
import { isCarouselSlot } from "@/lib/image/slots";
import { DESIGNED_TEMPLATE_ID } from "@/lib/image/paintSlide";
import { getSocialPublisher, missingConnection, type SocialChannel } from "./publisher";
import { renderTokensConfigured, signRenderToken } from "./renderToken";
import { isStopped } from "@/lib/platform/killSwitch";
import { INTERRUPTED_MESSAGE, isStuckPosting } from "./stuckPosts";

/**
 * Booking a Content Studio design to go out on social at a time.
 *
 * The internal half of scheduling, built before the connection exists so
 * the connection is a drop-in: rows in scheduled_posts, a ticker that looks
 * for due ones, a publisher interface (./publisher) that is null until Meta
 * approves the app. Until then a due post keeps its "scheduled" status with
 * the reason on it -- "Waiting for the Facebook connection" -- and is posted
 * by the very same code the minute a connection is stored.
 */

export type ScheduledPostStatus = "scheduled" | "posting" | "posted" | "failed" | "cancelled";

export const ALL_CHANNELS: SocialChannel[] = ["facebook", "instagram"];

export const NOT_CONNECTED_MESSAGE = "Waiting for a Facebook Page to be connected (Settings > Integrations > Facebook).";
export const PLATFORM_PAUSED_MESSAGE = "Posting is paused across the platform; this will go out when it resumes.";

const MIN_LEAD_MS = 60_000;

export interface ScheduledPostView {
  id: number;
  carouselSetId: number;
  designName: string;
  campaignId: number | null;
  channels: SocialChannel[];
  scheduledFor: number;
  status: ScheduledPostStatus;
  error: string | null;
  postedAt: number | null;
  slideCount: number;
}

export function parseChannels(raw: string | null | undefined): SocialChannel[] {
  try {
    const parsed = JSON.parse(raw ?? "[]");
    if (!Array.isArray(parsed)) return ALL_CHANNELS;
    const out = parsed.filter((c): c is SocialChannel => c === "facebook" || c === "instagram" || c === "google");
    return out.length ? out : ALL_CHANNELS;
  } catch {
    return ALL_CHANNELS;
  }
}

export function normalizeChannels(input: unknown): SocialChannel[] {
  const list = Array.isArray(input) ? input : typeof input === "string" ? input.split(",") : [];
  const out = [...new Set(list.map((c) => String(c).trim().toLowerCase()).filter((c): c is SocialChannel => c === "facebook" || c === "instagram" || c === "google"))];
  return out.length ? out : ALL_CHANNELS;
}

export type ScheduleResult = { ok: true; post: ScheduledPostView } | { ok: false; error: string };

export function schedulePost(input: {
  carouselSetId: number;
  scheduledFor: Date;
  channels?: SocialChannel[];
  campaignId?: number | null;
}): ScheduleResult {
  const carousel = getCarousel(input.carouselSetId);
  if (!carousel) return { ok: false, error: "No design with that id." };
  if (!Number.isFinite(input.scheduledFor.getTime())) return { ok: false, error: "That is not a valid date and time." };
  if (input.scheduledFor.getTime() < Date.now() + MIN_LEAD_MS) return { ok: false, error: "Pick a time in the future." };
  if (carousel.generationStatus === "writing") return { ok: false, error: "This design is still being written. Schedule it once it is ready." };
  if (carousel.slides.length === 0) return { ok: false, error: "This design has no slides yet." };
  // The publisher needs a stored image per slide: a designed slide's render,
  // or the picture the editor saves of a template slide when it is scheduled
  // from Content Studio. Without one, refuse now rather than fail at posting time.
  if (postableRenders(input.carouselSetId).filenames.length === 0) {
    return {
      ok: false,
      error: "This post's slides haven't been saved as pictures yet. Open it in Content Studio and schedule it from there.",
    };
  }

  const row = db
    .insert(schema.scheduledPosts)
    .values({
      carouselSetId: input.carouselSetId,
      campaignId: input.campaignId ?? null,
      channels: JSON.stringify(input.channels?.length ? input.channels : ALL_CHANNELS),
      scheduledFor: input.scheduledFor,
    })
    .returning()
    .get();
  return { ok: true, post: toView(row, carousel.name, carousel.slides.length) };
}

export function cancelScheduledPost(id: number): { ok: true } | { ok: false; error: string } {
  const row = db.select().from(schema.scheduledPosts).where(eq(schema.scheduledPosts.id, id)).get();
  if (!row) return { ok: false, error: "No scheduled post with that id." };
  if (row.status !== "scheduled") return { ok: false, error: `This post is "${row.status}" and cannot be cancelled.` };
  db.update(schema.scheduledPosts).set({ status: "cancelled" }).where(eq(schema.scheduledPosts.id, id)).run();
  return { ok: true };
}

export function rescheduleScheduledPost(
  id: number,
  scheduledFor: Date,
  channels?: SocialChannel[],
): ScheduleResult {
  const row = db.select().from(schema.scheduledPosts).where(eq(schema.scheduledPosts.id, id)).get();
  if (!row) return { ok: false, error: "No scheduled post with that id." };
  if (row.status !== "scheduled") return { ok: false, error: `This post is "${row.status}" and cannot be rescheduled.` };
  if (!Number.isFinite(scheduledFor.getTime())) return { ok: false, error: "That is not a valid date and time." };
  if (scheduledFor.getTime() < Date.now() + MIN_LEAD_MS) return { ok: false, error: "Pick a time in the future." };
  const nextChannels = channels?.length ? JSON.stringify(channels) : row.channels;
  db.update(schema.scheduledPosts)
    .set({ scheduledFor, channels: nextChannels, error: null })
    .where(eq(schema.scheduledPosts.id, id))
    .run();
  const updated = db.select().from(schema.scheduledPosts).where(eq(schema.scheduledPosts.id, id)).get()!;
  const carousel = getCarousel(updated.carouselSetId);
  return { ok: true, post: toView(updated, carousel?.name ?? `Design #${updated.carouselSetId}`, carousel?.slides.length ?? 0) };
}

export function listScheduledPosts(opts: { includeDone?: boolean } = {}): ScheduledPostView[] {
  const rows = db
    .select()
    .from(schema.scheduledPosts)
    .where(opts.includeDone ? undefined : inArray(schema.scheduledPosts.status, ["scheduled", "posting"]))
    .orderBy(asc(schema.scheduledPosts.scheduledFor))
    .all();
  if (rows.length === 0) return [];
  const sets = db
    .select({ id: schema.carouselSets.id, name: schema.carouselSets.name })
    .from(schema.carouselSets)
    .where(inArray(schema.carouselSets.id, [...new Set(rows.map((r) => r.carouselSetId))]))
    .all();
  const nameById = new Map(sets.map((s) => [s.id, s.name]));
  const counts = new Map<number, number>();
  for (const s of db
    .select({ setId: schema.carouselSlides.carouselSetId })
    .from(schema.carouselSlides)
    .where(inArray(schema.carouselSlides.carouselSetId, [...nameById.keys()]))
    .all()) {
    counts.set(s.setId, (counts.get(s.setId) ?? 0) + 1);
  }
  return rows.map((r) => toView(r, nameById.get(r.carouselSetId) ?? `Design #${r.carouselSetId}`, counts.get(r.carouselSetId) ?? 0));
}

function toView(row: schema.ScheduledPost, designName: string, slideCount: number): ScheduledPostView {
  return {
    id: row.id,
    carouselSetId: row.carouselSetId,
    designName,
    campaignId: row.campaignId,
    channels: parseChannels(row.channels),
    scheduledFor: row.scheduledFor.getTime(),
    status: row.status,
    error: row.error,
    postedAt: row.postedAt ? row.postedAt.getTime() : null,
    slideCount,
  };
}

/**
 * The slides that would be posted, in order: the carousel slot if there is
 * one. A designed slide posts its server render; a template slide posts the
 * snapshot the editor saved of it. A slide with neither on disk is skipped.
 */
export function postableRenders(carouselId: number): { filenames: string[]; caption: string } {
  const carousel = getCarousel(carouselId);
  if (!carousel) return { filenames: [], caption: "" };
  const inCarousel = carousel.slides.filter((s) => isCarouselSlot(s.slotKey));
  const slides = (inCarousel.length ? inCarousel : carousel.slides).slice().sort((a, b) => a.slideOrder - b.slideOrder);
  const filenames = slides
    .map((s) => (s.templateId === DESIGNED_TEMPLATE_ID ? s.renderFilename : s.snapshotFilename))
    .filter((f): f is string => !!f && fs.existsSync(renderFilePath(f)));
  return { filenames, caption: slides[0]?.caption ?? "" };
}

const PER_TICK = 5;

/**
 * Posts left in "posting" for over 15 minutes (the process restarted while
 * they went out) are failed with "Interrupted, try again", so the Schedule
 * page shows them and they can be booked again. Run by the ticker before it
 * dispatches. Returns how many it failed.
 */
export function failStuckPosts(tenantId: number, now: number = Date.now()): number {
  const tdb = getTenantDbById(tenantId);
  const posting = tdb.select().from(schema.scheduledPosts).where(eq(schema.scheduledPosts.status, "posting")).all();
  let failed = 0;
  for (const row of posting) {
    if (!isStuckPosting(row, now)) continue;
    failed += tdb
      .update(schema.scheduledPosts)
      .set({ status: "failed", error: INTERRUPTED_MESSAGE })
      .where(and(eq(schema.scheduledPosts.id, row.id), eq(schema.scheduledPosts.status, "posting")))
      .run().changes;
  }
  return failed;
}

/**
 * Post every due row for one tenant. Runs inside runWithTenant(tenantId).
 * Without a publisher nothing is attempted and the reason is written on the
 * row (once, not every minute) so the Schedule page can say so.
 */
export async function dispatchDueScheduledPosts(tenantId: number, baseUrl: string, now: number = Date.now()): Promise<number> {
  const tdb = getTenantDbById(tenantId);
  const due = tdb
    .select()
    .from(schema.scheduledPosts)
    .where(and(eq(schema.scheduledPosts.status, "scheduled"), lte(schema.scheduledPosts.scheduledFor, new Date(now))))
    .orderBy(asc(schema.scheduledPosts.scheduledFor))
    .limit(PER_TICK)
    .all();
  if (due.length === 0) return 0;

  // Stopped fleet-wide from the console: due posts WAIT rather than fail,
  // exactly as they do when there is no connection yet, so nothing is lost
  // and they go out when posting is turned back on.
  if (isStopped("posting")) {
    for (const row of due) {
      if (row.error !== PLATFORM_PAUSED_MESSAGE) {
        tdb.update(schema.scheduledPosts)
          .set({ error: PLATFORM_PAUSED_MESSAGE, lastAttemptAt: new Date(now) })
          .where(eq(schema.scheduledPosts.id, row.id))
          .run();
      }
    }
    return 0;
  }

  const publisher = getSocialPublisher(tenantId);
  if (!publisher) {
    for (const row of due) {
      if (row.error !== NOT_CONNECTED_MESSAGE) {
        tdb.update(schema.scheduledPosts)
          .set({ error: NOT_CONNECTED_MESSAGE, lastAttemptAt: new Date(now) })
          .where(eq(schema.scheduledPosts.id, row.id))
          .run();
      }
    }
    return 0;
  }

  let posted = 0;
  for (const row of due) {
    // A post for a channel that is not connected yet waits, labelled, rather
    // than failing; it goes out once the connection exists.
    const missing = missingConnection(tenantId, parseChannels(row.channels));
    if (missing) {
      if (row.error !== missing) {
        tdb.update(schema.scheduledPosts).set({ error: missing, lastAttemptAt: new Date(now) }).where(eq(schema.scheduledPosts.id, row.id)).run();
      }
      continue;
    }
    if ((await publishRow(tdb, row, tenantId, baseUrl, publisher, now, { notify: true })).ok) posted++;
  }
  return posted;
}

type Publisher = NonNullable<ReturnType<typeof getSocialPublisher>>;
type TenantDb = ReturnType<typeof getTenantDbById>;

/**
 * Post one scheduled_posts row through the publisher and record the outcome on
 * it. Shared by the minute ticker and publish-now, so a post sent from the chat
 * takes exactly the path a scheduled one does and lands in the same history.
 */
async function publishRow(
  tdb: TenantDb,
  row: schema.ScheduledPost,
  tenantId: number,
  baseUrl: string,
  publisher: Publisher,
  now: number,
  opts: { notify?: boolean } = {},
): Promise<{ ok: true } | { ok: false; error: string }> {
  tdb.update(schema.scheduledPosts)
    .set({ status: "posting", lastAttemptAt: new Date(now), error: null })
    .where(eq(schema.scheduledPosts.id, row.id))
    .run();

  const fail = (error: string) => {
    tdb.update(schema.scheduledPosts).set({ status: "failed", error }).where(eq(schema.scheduledPosts.id, row.id)).run();
    // A post the ticker sent fails with nobody watching: tell the admins,
    // once per post. (Publish-now shows its error to the person who pressed it.)
    if (opts.notify) {
      const when = new Date(row.scheduledFor).toLocaleString("en-IE", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Dublin" });
      void alertTenantAdmins(
        tenantId,
        `post-failed:${row.id}`,
        {
          subject: "A scheduled post did not go out",
          lines: [`The post scheduled for ${when} did not go out.`, `The reason: ${error}`, "Fix the cause, then schedule it again from the Schedule page."],
          action: { label: "Open the schedule", path: "/marketing/schedule" },
        },
        365 * 24 * 60 * 60 * 1000,
      );
    }
    return { ok: false as const, error };
  };

  const { filenames, caption } = postableRenders(row.carouselSetId);
  if (filenames.length === 0) return fail("This design has no rendered slides to post (open it in Content Studio and generate it).");
  if (!renderTokensConfigured()) return fail("Posting is not configured on the server (SOCIAL_TOKEN_SECRET or EMAIL_TOKEN_SECRET missing).");
  const imageUrls = filenames.map((f) => `${baseUrl}/api/social/render/${encodeURIComponent(signRenderToken({ tenantId, filename: f })!)}`);

  let result;
  try {
    result = await publisher.publish({ channels: parseChannels(row.channels), caption, imageUrls });
  } catch (err) {
    result = { ok: false as const, error: err instanceof Error ? err.message : "Posting failed." };
  }
  if (!result.ok) return fail(result.error);

  tdb.update(schema.scheduledPosts)
    .set({ status: "posted", postedAt: new Date(), externalRefs: JSON.stringify(result.refs), error: result.warning ?? null })
    .where(eq(schema.scheduledPosts.id, row.id))
    .run();
  return { ok: true };
}

/**
 * Publish a finished design to Facebook and/or Instagram NOW, for the ambient
 * tenant (runs inside runWithTenant). Recorded as a scheduled_posts row due
 * this minute, so it shows in the Schedule history with its outcome like any
 * other post. Refuses up front, with the reason, whatever the ticker would
 * only discover later: no design, still writing, nothing rendered, posting
 * stopped, no connected Page.
 */
export async function publishPostNow(input: {
  tenantId: number;
  carouselSetId: number;
  channels?: SocialChannel[];
  campaignId?: number | null;
  baseUrl: string;
}): Promise<ScheduleResult> {
  const carousel = getCarousel(input.carouselSetId);
  if (!carousel) return { ok: false, error: "No design with that id." };
  if (carousel.generationStatus === "writing") return { ok: false, error: "This design is still being written. Publish it once it is ready." };
  if (postableRenders(input.carouselSetId).filenames.length === 0) {
    return { ok: false, error: "This post's slides haven't been saved as pictures yet. Open it in Content Studio and post it from there." };
  }
  if (isStopped("posting")) return { ok: false, error: PLATFORM_PAUSED_MESSAGE };
  const missing = missingConnection(input.tenantId, input.channels?.length ? input.channels : ALL_CHANNELS);
  if (missing) return { ok: false, error: missing };
  const publisher = getSocialPublisher(input.tenantId);
  if (!publisher) return { ok: false, error: NOT_CONNECTED_MESSAGE };

  const tdb = getTenantDbById(input.tenantId);
  const now = Date.now();
  const row = tdb
    .insert(schema.scheduledPosts)
    .values({
      carouselSetId: input.carouselSetId,
      campaignId: input.campaignId ?? null,
      channels: JSON.stringify(input.channels?.length ? input.channels : ALL_CHANNELS),
      scheduledFor: new Date(now),
    })
    .returning()
    .get();
  const out = await publishRow(tdb, row, input.tenantId, input.baseUrl, publisher, now);
  const after = tdb.select().from(schema.scheduledPosts).where(eq(schema.scheduledPosts.id, row.id)).get() ?? row;
  const view = toView(after, carousel.name, carousel.slides.length);
  return out.ok ? { ok: true, post: view } : { ok: false, error: out.error };
}
