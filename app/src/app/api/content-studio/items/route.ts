import { NextResponse, type NextRequest } from "next/server";

import { guard } from "@/lib/api/guard";
import { getCurrentMembership } from "@/lib/auth";
import { deleteAdCreative, getAdCreative, renameAdCreative } from "@/lib/ads/creatives";
import { deleteBlogPost, duplicateBlogPost, getBlogPost, updateBlogContent } from "@/lib/blog/posts";
import { getContentItem, type ContentKind } from "@/lib/content-studio/recentWork";
import { deleteCarousel, duplicateCarousel, getCarousel, updateCarousel } from "@/lib/image/carousels";
import { deleteProjectRecord, getProject, isProjectBusy, updateProjectFields } from "@/lib/video/projects";

export const dynamic = "force-dynamic";

const VALID_KINDS = new Set<ContentKind>(["video", "image", "blog", "ad"]);

function isValidKind(raw: unknown): raw is ContentKind {
  return typeof raw === "string" && VALID_KINDS.has(raw as ContentKind);
}

function deleteOne(kind: ContentKind, id: number): { deleted: boolean; busy?: boolean; notFound?: boolean } {
  if (kind === "video") {
    const project = getProject(id);
    if (!project) return { deleted: false, notFound: true };
    if (isProjectBusy(project.status)) return { deleted: false, busy: true };
    deleteProjectRecord(id);
    return { deleted: true };
  }
  if (kind === "image") {
    if (!getCarousel(id)) return { deleted: false, notFound: true };
    deleteCarousel(id);
    return { deleted: true };
  }
  if (kind === "blog") {
    if (!getBlogPost(id)) return { deleted: false, notFound: true };
    deleteBlogPost(id);
    return { deleted: true };
  }
  if (kind === "ad") {
    if (!getAdCreative(id)) return { deleted: false, notFound: true };
    deleteAdCreative(id);
    return { deleted: true };
  }
  return { deleted: false, notFound: true };
}

export async function POST(req: NextRequest) {
  const denied = await guard("user");
  if (denied) return denied;

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) ?? {};
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON body." }, { status: 400 });
  }

  const action = body.action;
  const isAdmin = getCurrentMembership()?.role === "admin";

  if (action === "rename") {
    const kind = body.kind;
    const id = Number(body.id);
    const title = typeof body.title === "string" ? body.title.trim().slice(0, 200) : "";
    if (!isValidKind(kind) || !Number.isInteger(id) || id <= 0 || !title) {
      return NextResponse.json({ ok: false, error: "Invalid rename payload." }, { status: 400 });
    }
    if (kind === "video") {
      if (!getProject(id)) return NextResponse.json({ ok: false, error: "Video not found." }, { status: 404 });
      updateProjectFields(id, { name: title });
    } else if (kind === "image") {
      if (!getCarousel(id)) return NextResponse.json({ ok: false, error: "Carousel not found." }, { status: 404 });
      updateCarousel(id, { name: title });
    } else if (kind === "blog") {
      if (!getBlogPost(id)) return NextResponse.json({ ok: false, error: "Blog post not found." }, { status: 404 });
      updateBlogContent(id, { title });
    } else if (kind === "ad") {
      if (!getAdCreative(id)) return NextResponse.json({ ok: false, error: "Ad creative not found." }, { status: 404 });
      renameAdCreative(id, title);
    }
    return NextResponse.json({ ok: true, title });
  }

  if (action === "duplicate") {
    const kind = body.kind;
    const id = Number(body.id);
    if (!isValidKind(kind) || !Number.isInteger(id) || id <= 0) {
      return NextResponse.json({ ok: false, error: "Invalid duplicate payload." }, { status: 400 });
    }
    if (kind === "image") {
      const created = duplicateCarousel(id);
      if (!created) return NextResponse.json({ ok: false, error: "Carousel not found." }, { status: 404 });
      const item = getContentItem("image", created.id, { isAdmin });
      return NextResponse.json({ ok: true, item }, { status: 201 });
    }
    if (kind === "blog") {
      const created = duplicateBlogPost(id);
      if (!created) return NextResponse.json({ ok: false, error: "Blog post not found." }, { status: 404 });
      const item = getContentItem("blog", created.id, { isAdmin });
      return NextResponse.json({ ok: true, item }, { status: 201 });
    }
    return NextResponse.json(
      { ok: false, error: "Duplicating this content type is not supported yet." },
      { status: 400 },
    );
  }

  if (action === "delete") {
    const kind = body.kind;
    const id = Number(body.id);
    if (!isValidKind(kind) || !Number.isInteger(id) || id <= 0) {
      return NextResponse.json({ ok: false, error: "Invalid delete payload." }, { status: 400 });
    }
    const res = deleteOne(kind, id);
    if (res.busy) {
      return NextResponse.json(
        { ok: false, error: "Wait until this video finishes processing before deleting." },
        { status: 409 },
      );
    }
    if (res.notFound) {
      return NextResponse.json({ ok: false, error: "Item not found." }, { status: 404 });
    }
    return NextResponse.json({ ok: true });
  }

  if (action === "bulk-delete") {
    const rawItems = Array.isArray(body.items) ? body.items.slice(0, 100) : [];
    const deleted: Array<{ kind: ContentKind; id: number }> = [];
    const skipped: Array<{ kind: ContentKind; id: number; reason: string }> = [];

    for (const entry of rawItems) {
      if (!entry || typeof entry !== "object") continue;
      const e = entry as { kind?: unknown; id?: unknown };
      const id = Number(e.id);
      if (!isValidKind(e.kind) || !Number.isInteger(id) || id <= 0) continue;
      const res = deleteOne(e.kind, id);
      if (res.deleted) deleted.push({ kind: e.kind, id });
      else if (res.busy) skipped.push({ kind: e.kind, id, reason: "processing" });
    }

    return NextResponse.json({ ok: true, deleted, skipped });
  }

  return NextResponse.json({ ok: false, error: "Unsupported action." }, { status: 400 });
}
