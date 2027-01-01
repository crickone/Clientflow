import "server-only";

import { db, schema } from "@/lib/db";
import type { BlogPost } from "@/lib/db/schema";
import { desc, eq } from "drizzle-orm";

export type BlogInputMode = "prompt" | "therapy" | "video";

export interface CreateBlogPostInput {
  title: string;
  inputMode: BlogInputMode;
  sourceVideoProjectId: number | null;
  sourceTherapyId: number | null;
  prompt: string | null;
  tone: string | null;
  targetWords: number;
}

export function createBlogPost(input: CreateBlogPostInput) {
  const [row] = db
    .insert(schema.blogPosts)
    .values({
      title: input.title,
      inputMode: input.inputMode,
      sourceVideoProjectId: input.sourceVideoProjectId,
      sourceTherapyId: input.sourceTherapyId,
      prompt: input.prompt,
      tone: input.tone,
      targetWords: input.targetWords,
      status: "generating",
    })
    .returning()
    .all();
  return row;
}

export function getBlogPost(id: number) {
  return (
    db
      .select()
      .from(schema.blogPosts)
      .where(eq(schema.blogPosts.id, id))
      .get() ?? null
  );
}

export function listBlogPosts() {
  return db
    .select()
    .from(schema.blogPosts)
    .orderBy(desc(schema.blogPosts.createdAt))
    .all();
}

export function updateBlogContent(
  id: number,
  patch: {
    title?: string;
    content?: string;
    coverImageUrl?: string | null;
    coverAspect?: string | null;
    coverPosition?: string | null;
    status?: BlogPost["status"];
    error?: string | null;
  },
) {
  db.update(schema.blogPosts)
    .set({ ...patch, updatedAt: new Date() })
    .where(eq(schema.blogPosts.id, id))
    .run();
}

export function deleteBlogPost(id: number) {
  db.delete(schema.blogPosts).where(eq(schema.blogPosts.id, id)).run();
}

export function duplicateBlogPost(id: number) {
  const src = getBlogPost(id);
  if (!src) return null;
  const baseTitle = src.title.replace(/\s*\(copy(?:\s+\d+)?\)\s*$/i, "").trim() || src.title;
  const now = new Date();
  const [row] = db
    .insert(schema.blogPosts)
    .values({
      title: `${baseTitle} (copy)`.slice(0, 200),
      inputMode: src.inputMode,
      sourceVideoProjectId: src.sourceVideoProjectId,
      sourceTherapyId: src.sourceTherapyId,
      prompt: src.prompt,
      tone: src.tone,
      targetWords: src.targetWords,
      content: src.content,
      status: src.status === "generating" ? "ready" : src.status,
      error: null,
      siteId: src.siteId,
      slug: null,
      excerpt: src.excerpt,
      coverImageUrl: src.coverImageUrl,
      coverAspect: src.coverAspect,
      coverPosition: src.coverPosition,
      seoTitle: src.seoTitle,
      seoDescription: src.seoDescription,
      ogImageAssetId: src.ogImageAssetId,
      publishState: "draft",
      publishedAt: null,
      scheduledFor: null,
      createdAt: now,
      updatedAt: now,
    })
    .returning()
    .all();
  return row ?? null;
}
