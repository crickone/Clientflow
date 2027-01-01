import type { CarouselSlide, VideoProject } from "@/lib/db/schema";
import { db, schema } from "@/lib/db";
import { getProject, listProjects } from "@/lib/video/projects";
import { getCarousel, listCarousels, type CarouselSummary } from "@/lib/image/carousels";
import { getBlogPost, listBlogPosts } from "@/lib/blog/posts";
import { titleFrom } from "./title";
import { getAdCreative, listAdCreatives, type AdCreativeView } from "@/lib/ads/creatives";
import { renderFileUrl } from "@/lib/image/renderStore.client";

/**
 * The Content Studio home shows every video, carousel, blog and ad in ONE grid,
 * newest first, each with a real thumbnail. This module is the single source
 * that merges the per-type lists into a uniform shape the home grid can
 * render without knowing the per-type quirks. Server-only (ambient tenant db).
 */

export type ContentKind = "video" | "image" | "blog" | "ad";
export type ContentTone = "neutral" | "info" | "success" | "warning" | "danger";
export type ContentStatusBucket =
  | "draft"
  | "ready"
  | "scheduled"
  | "published"
  | "working"
  | "failed";

export interface ContentStatus {
  label: string;
  tone: ContentTone;
  bucket: ContentStatusBucket;
}

export interface ContentItem {
  kind: ContentKind;
  id: number;
  /** Card title: the stored name reduced to one line (see lib/content-studio/title.ts). */
  title: string;
  /** Link to the item's editor. */
  href: string;
  updatedAt: Date;
  status: ContentStatus;
  /** One-line secondary meta, e.g. "5 slides · 1:1" or "6 min read". */
  meta: string;
  aspectRatio?: string;
  // ── preview payloads (exactly one is set, keyed by `kind`) ──
  /** image: the first slide, rendered through the shared canvas paint path. */
  firstSlide?: CarouselSlide | null;
  /** image: total slide count, so the thumbnail draws the same chrome (indicator/tagline) as slide 1 of N. */
  slideCount?: number;
  /** blog: cover image URL, if any. */
  coverImageUrl?: string | null;
  /** video: same-origin URL of the rendered output (posters the card), else null. */
  videoPosterUrl?: string | null;
  /** ad: the first version's feed image, already rendered. */
  imageUrl?: string | null;
}

const VIDEO_STATUS: Record<VideoProject["status"], ContentStatus> = {
  queued: { label: "Queued", tone: "info", bucket: "working" },
  transcribing: { label: "Transcribing", tone: "info", bucket: "working" },
  transcribed: { label: "Ready to edit", tone: "neutral", bucket: "draft" },
  planning: { label: "Planning cuts", tone: "info", bucket: "working" },
  rendering: { label: "Rendering", tone: "info", bucket: "working" },
  rendered: { label: "Rendered", tone: "success", bucket: "ready" },
  failed: { label: "Failed", tone: "danger", bucket: "failed" },
};

function videoToItem(p: VideoProject): ContentItem {
  const rendered = p.status === "rendered" && !!p.outputFilename;
  return {
    kind: "video",
    id: p.id,
    title: titleFrom(p.name),
    href: `/content-studio/videos/${p.id}`,
    updatedAt: p.updatedAt,
    status: VIDEO_STATUS[p.status] ?? { label: p.status, tone: "neutral", bucket: "draft" },
    meta: `${p.aspectRatio} · ${p.targetSeconds}s`,
    aspectRatio: p.aspectRatio,
    videoPosterUrl: rendered ? `/api/content-studio/projects/${p.id}/output` : null,
  };
}

type CarouselScheduleState = "posted" | "scheduled" | "failed";

function loadCarouselScheduleStates(): Map<number, CarouselScheduleState> {
  const map = new Map<number, CarouselScheduleState>();
  const rank: Record<CarouselScheduleState, number> = { posted: 3, scheduled: 2, failed: 1 };
  try {
    const rows = db
      .select({
        carouselSetId: schema.scheduledPosts.carouselSetId,
        status: schema.scheduledPosts.status,
      })
      .from(schema.scheduledPosts)
      .all();
    for (const r of rows) {
      let state: CarouselScheduleState | null = null;
      if (r.status === "posted") state = "posted";
      else if (r.status === "scheduled" || r.status === "posting") state = "scheduled";
      else if (r.status === "failed") state = "failed";
      if (!state) continue;
      const cur = map.get(r.carouselSetId);
      if (!cur || rank[state] > rank[cur]) {
        map.set(r.carouselSetId, state);
      }
    }
  } catch {
    /* scheduled_posts unavailable in minimal test fixtures */
  }
  return map;
}

function carouselToItem(
  c: CarouselSummary,
  scheduleState?: CarouselScheduleState,
): ContentItem {
  const s = c.firstSlide;
  let status: ContentStatus;
  if (c.generationStatus === "writing" || s?.imageStatus === "generating") {
    status = { label: "Generating", tone: "info", bucket: "working" };
  } else if (c.generationStatus === "failed" || s?.imageStatus === "failed") {
    status = { label: "Failed", tone: "danger", bucket: "failed" };
  } else if (scheduleState === "posted") {
    status = { label: "Published", tone: "success", bucket: "published" };
  } else if (scheduleState === "scheduled") {
    status = { label: "Scheduled", tone: "info", bucket: "scheduled" };
  } else if (scheduleState === "failed") {
    status = { label: "Publish failed", tone: "danger", bucket: "failed" };
  } else {
    status = { label: "Draft", tone: "neutral", bucket: "draft" };
  }
  return {
    kind: "image",
    id: c.id,
    title: titleFrom(c.name),
    href: `/content-studio/images/${c.id}`,
    updatedAt: c.updatedAt,
    status,
    meta: `${c.slideCount} slide${c.slideCount === 1 ? "" : "s"}${s ? ` · ${s.aspectRatio}` : ""}`,
    aspectRatio: s?.aspectRatio,
    firstSlide: s,
    slideCount: c.slideCount,
  };
}

type BlogRow = ReturnType<typeof listBlogPosts>[number];

function blogToItem(
  b: BlogRow,
  siteSlugById: Map<number, string>,
  isAdmin: boolean,
): ContentItem {
  const status: ContentStatus =
    b.status === "generating"
      ? { label: "Generating", tone: "info", bucket: "working" }
      : b.status === "failed"
        ? { label: "Failed", tone: "danger", bucket: "failed" }
        : b.publishState === "published"
          ? { label: "Published", tone: "success", bucket: "published" }
          : b.publishState === "scheduled"
            ? { label: "Scheduled", tone: "info", bucket: "scheduled" }
            : { label: "Draft", tone: "neutral", bucket: "draft" };
  const words = b.content ? b.content.trim().split(/\s+/).filter(Boolean).length : 0;
  const readMin = words ? Math.max(1, Math.round(words / 200)) : 0;
  const siteSlug = b.siteId != null ? siteSlugById.get(b.siteId) ?? null : null;
  const href = isAdmin && siteSlug ? `/cms/${siteSlug}/blog/${b.id}` : `/content-studio/blogs/${b.id}`;
  return {
    kind: "blog",
    id: b.id,
    title: titleFrom(b.title),
    href,
    updatedAt: b.updatedAt,
    status,
    meta: readMin ? `${readMin} min read` : "Draft",
    coverImageUrl: b.coverImageUrl ?? null,
  };
}

function adToItem(a: AdCreativeView): ContentItem {
  const feed = a.versions[0]?.images["4:5"]?.renderFilename ?? null;
  const hasOutput = a.kind === "video" ? Boolean(a.videoUrls["9:16"]) : Boolean(feed);
  const status: ContentStatus =
    a.status === "writing"
      ? { label: "Making", tone: "info", bucket: "working" }
      : a.status === "failed"
        ? { label: "Failed", tone: "danger", bucket: "failed" }
        : hasOutput
          ? { label: "Ready", tone: "success", bucket: "ready" }
          : { label: "Draft", tone: "neutral", bucket: "draft" };

  if (a.kind === "video") {
    return {
      kind: "ad",
      id: a.id,
      title: titleFrom(a.name),
      href: `/content-studio/ads/${a.id}`,
      updatedAt: new Date(a.updatedAt),
      status,
      meta: "Video ad · 9:16",
      aspectRatio: "9:16",
      videoPosterUrl: a.videoUrls["9:16"] ?? null,
    };
  }
  return {
    kind: "ad",
    id: a.id,
    title: titleFrom(a.name),
    href: `/content-studio/ads/${a.id}`,
    updatedAt: new Date(a.updatedAt),
    status,
    meta: `Image ad · ${a.versions.length || 3} versions`,
    aspectRatio: "4:5",
    imageUrl: feed ? renderFileUrl(feed) : null,
  };
}

function loadSiteSlugs(): Map<number, string> {
  const siteSlugById = new Map<number, string>();
  try {
    for (const s of db.select({ id: schema.sites.id, slug: schema.sites.slug }).from(schema.sites).all()) {
      siteSlugById.set(s.id, s.slug);
    }
  } catch {
    /* sites table unavailable in minimal test fixtures */
  }
  return siteSlugById;
}

/** Load a single ContentItem view by kind + id (used after quick-duplicate). */
export function getContentItem(
  kind: ContentKind,
  id: number,
  opts?: { isAdmin?: boolean },
): ContentItem | null {
  const isAdmin = opts?.isAdmin ?? false;
  if (kind === "video") {
    const p = getProject(id);
    return p ? videoToItem(p) : null;
  }
  if (kind === "image") {
    const c = getCarousel(id);
    if (!c) return null;
    const summary: CarouselSummary = {
      ...c,
      slideCount: c.slides.length,
      firstSlide: c.slides[0] ?? null,
    };
    return carouselToItem(summary, loadCarouselScheduleStates().get(c.id));
  }
  if (kind === "blog") {
    const b = getBlogPost(id);
    return b ? blogToItem(b, loadSiteSlugs(), isAdmin) : null;
  }
  if (kind === "ad") {
    const a = getAdCreative(id);
    return a ? adToItem(a) : null;
  }
  return null;
}

/** Every piece of content across the tools, newest-updated first. */
export function listRecentWork(opts?: { isAdmin?: boolean }): ContentItem[] {
  const isAdmin = opts?.isAdmin ?? false;
  const ads = listAdCreatives();
  const siteSlugById = loadSiteSlugs();
  const scheduleStates = loadCarouselScheduleStates();
  // A video ad's clip lives in a video project; it shows as the ad, not twice.
  const adProjects = new Set(ads.map((a) => a.videoProjectId).filter((id): id is number => id != null));
  const items: ContentItem[] = [
    ...listProjects().filter((p) => !adProjects.has(p.id)).map(videoToItem),
    ...listCarousels().map((c) => carouselToItem(c, scheduleStates.get(c.id))),
    ...listBlogPosts().map((b) => blogToItem(b, siteSlugById, isAdmin)),
    ...ads.map(adToItem),
  ];
  return items.sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
}

/** Per-kind counts for the filter tabs (All is the total). */
export function countByKind(items: ContentItem[]): Record<ContentKind, number> {
  return {
    video: items.filter((i) => i.kind === "video").length,
    image: items.filter((i) => i.kind === "image").length,
    blog: items.filter((i) => i.kind === "blog").length,
    ad: items.filter((i) => i.kind === "ad").length,
  };
}
