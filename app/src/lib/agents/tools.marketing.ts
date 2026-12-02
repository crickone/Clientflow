import "server-only";

import { sites } from "@/lib/db/schema";
import { draftBlogPost } from "@/lib/ai/draftBlog";
import { isGenericBlogTitle, parseBlogDraft } from "@/lib/blog/blogModel";
import { getSitePhotos } from "@/lib/cms/sitePhotos";
import { topicWords } from "@/lib/cms/sitePhotosModel";
import { generateCarouselSlides } from "@/lib/ai/generateCarousel";
import {
  createSiteBlogPost,
  getSiteBlogPost,
  listSiteBlogPosts,
  setPublishState,
  updateBlogMeta,
} from "@/lib/cms/blog";
import { updateBlogContent } from "@/lib/blog/posts";
import { tdb, type ToolContext, type ToolResult } from "@/lib/agents/toolKit";
import { defineTool, type ToolDefinition } from "@/lib/agents/toolDefinition";

/**
 * Marketing-agent tools (Marketing Task 1): draft/list/save/publish blog posts
 * + draft carousels. Wraps EXISTING content generators (`draftBlogPost`,
 * `generateCarouselSlides`) and the EXISTING CMS blog persistence
 * (`@/lib/cms/blog`) — no new infrastructure (no social posting, no
 * scheduler, no review-requests). Registered into the central tool registry
 * by `@/lib/assistant/tools` (TOOLS/executeTool/WRITE_TOOLS/
 * summarizeToolAction), exactly like the sales tools in `tools.sales.ts`.
 *
 * `ToolContext`/`ToolResult`/`tdb` come from `@/lib/agents/toolKit` — the
 * single source shared by every tool file, including `@/lib/assistant/tools`
 * itself (which used to be this file's canonical copy, back when each tool
 * file carried its own structurally-identical duplicate to dodge a circular
 * import; see toolKit.ts's header for the full history). Re-exported below
 * so any existing external import of `ToolContext`/`ToolResult` from THIS
 * file keeps working unchanged.
 *
 * Metering: `draftBlogPost` and `generateCarouselSlides` now self-meter — each
 * goes through `meteredCreate` (@/lib/ai/metered), which enforces the tenant's
 * monthly AI cap and records the spend — so both tools below just pass their
 * `{ tenantId, agentKey: "marketing" }` meter context in. The same generators
 * are reached from two OTHER, non-agent call paths (the CMS blog editor's
 * Generate button -> `runBlogGeneration`, and Content Studio's carousel
 * Generate route) which pass their own agentKey ("blog" / "carousel"), so the
 * per-agent spend breakdown stays meaningful. AiCapError surfaces through each
 * tool's own try/catch below as a normal `{ error }` tool result.
 */
export type { ToolContext, ToolResult };

type ResolvedSite = { id: number; name: string; slug: string };
type SiteResolution = ResolvedSite | { error: ToolResult };

/**
 * Blogs are site-scoped (a tenant's CMS may manage more than one site), so
 * every blog tool first needs to know WHICH site it's acting on:
 *   1. an explicit siteId — validated against THIS tenant's own `sites`
 *      table (queried via tdb(ctx)). Each tenant has its own physically
 *      separate SQLite file, so a siteId belonging to a different tenant
 *      simply will not appear among these rows — that's the cross-tenant
 *      guard, structural rather than a filter that could be forgotten.
 *   2. no siteId given, and the tenant has exactly one site — use it (the
 *      common case: most tenants manage a single business site).
 *   3. anything else (zero sites, or more than one with none specified) —
 *      never guess; return an error result listing the tenant's sites so the
 *      agent can ask the operator which one.
 */
export function resolveSite(ctx: ToolContext, siteId?: unknown): SiteResolution {
  const db = tdb(ctx);
  const rows = db
    .select({ id: sites.id, name: sites.name, slug: sites.slug })
    .from(sites)
    .all();

  const wanted = Number(siteId);
  const hasWanted =
    siteId !== undefined && siteId !== null && siteId !== "" && Number.isFinite(wanted) && wanted > 0;

  if (hasWanted) {
    const match = rows.find((s) => s.id === wanted);
    if (match) return match;
    return {
      error: {
        text: JSON.stringify({
          error: `No site with id ${wanted} for this tenant.`,
          availableSites: rows,
        }),
      },
    };
  }

  if (rows.length === 1) return rows[0];

  return {
    error: {
      text: JSON.stringify({
        error:
          rows.length === 0
            ? "This tenant has no sites yet — create one in the CMS first."
            : "This tenant manages multiple sites — specify siteId.",
        availableSites: rows,
      }),
    },
  };
}

// ─── Tool schemas (what the model sees) ──────────────────────────────────────

export const MARKETING_TOOLS: ToolDefinition[] = [
  defineTool({
    name: "list_blog_posts",
    description:
      "List a site's blog posts (id, title, publish state, published date), most recent first. Use to see what's already drafted/published before writing something new, or to find a postId to pass to publish_blog_post.",
    inputSchema: {
      type: "object",
      properties: {
        siteId: { type: "integer", description: "The site's id. Omit if the tenant only manages one site." },
      },
    },
    category: "content",
    stepLabel: "Checking the blog",
    run: (ctx, input) => listBlogPostsTool(ctx, input),
  }),
  defineTool({
    name: "draft_blog_post",
    description:
      "Draft a blog post from a title and topic. Returns ONLY a markdown draft — it does NOT save or publish anything. Show the draft to the operator and get explicit approval before calling save_blog_post.",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", description: "The post's title." },
        topic: { type: "string", description: "What the post should be about / the angle to take." },
        tone: { type: "string", description: "Optional tone notes, e.g. 'warm, reassuring'." },
        targetWords: { type: "integer", description: "Target word count (default 700)." },
      },
      required: ["title", "topic"],
    },
    category: "content",
    stepLabel: "Drafting the blog post",
    run: (ctx, input) => draftBlogPostTool(ctx, input),
  }),
  defineTool({
    name: "save_blog_post",
    description:
      "Save a blog post as a DRAFT on a site — persisted but NOT visible to the public. Use once the operator has approved specific content (e.g. from draft_blog_post, or text they gave you directly). Does NOT publish — call publish_blog_post separately when the operator is ready to go live.",
    inputSchema: {
      type: "object",
      properties: {
        siteId: { type: "integer", description: "The site's id. Omit if the tenant only manages one site." },
        title: { type: "string" },
        content: { type: "string", description: "Full markdown body of the post." },
        excerpt: { type: "string", description: "Optional short summary shown on list/preview cards." },
      },
      required: ["title", "content"],
    },
    category: "content",
    write: { label: "Save blog post draft", summarize: ({ v }) => `Save blog post "${v("title") || "Untitled"}" as a draft` },
    run: (ctx, input) => saveBlogPostTool(ctx, input),
  }),
  defineTool({
    name: "publish_blog_post",
    description:
      "Publish an already-saved draft blog post to the LIVE public site — visible to every visitor immediately. ONLY call this when the operator has explicitly asked to publish/go live; confirm which post first.",
    inputSchema: {
      type: "object",
      properties: {
        siteId: { type: "integer", description: "The site's id. Omit if the tenant only manages one site." },
        postId: { type: "integer", description: "The blog post's id (see list_blog_posts)." },
      },
      required: ["postId"],
    },
    category: "content",
    write: { label: "Publish blog post", summarize: ({ v }) => `Publish blog post ${v("title") ? `"${v("title")}"` : `#${v("postId") || "?"}`} to the live site` },
    run: (ctx, input) => publishBlogPostTool(ctx, input),
  }),
  defineTool({
    name: "draft_carousel",
    description:
      "Draft an Instagram/Facebook carousel (slide headings/bodies + a caption) on a topic, as TEXT in the chat only. It does NOT create, design, post or save anything. To actually make a post in Content Studio (designed, on-brand, downloadable) use create_social_post instead.",
    inputSchema: {
      type: "object",
      properties: {
        topic: { type: "string", description: "What the carousel is about." },
        slideCount: { type: "integer", description: "Number of slides, 2-10 (default 5)." },
        tone: { type: "string", description: "Optional tone notes." },
      },
      required: ["topic"],
    },
    category: "content",
    stepLabel: "Drafting the carousel",
    run: (ctx, input) => draftCarouselTool(ctx, input),
  }),
];

// ─── Executors ───────────────────────────────────────────────────────────────
// list_blog_posts is a READ but — like every helper in @/lib/cms/blog — has
// no explicit-db variant; it always queries via the ambient request-scoped
// `db` (@/lib/db). save_blog_post/publish_blog_post are WRITEs that go
// through the same ambient-tenant CMS blog libs, mirroring how the sales
// agent's write tools (sendWhatsappTool et al in tools.sales.ts) use
// ambient-tenant libs. Safe because every call site that invokes executeTool
// for a tenant's tools (/api/assistant/chat, /api/assistant/execute,
// /api/agents/[key]/chat) always wraps the call in runWithTenant(ctx.tenantId,
// ...) first, so the ambient tenant is guaranteed to equal ctx.tenantId.
// Tests must reproduce that wrapping (see tools.marketing.test.ts).
// resolveSite itself queries tdb(ctx) explicitly (not ambient) — the
// cross-tenant guard doesn't rely on the ambient wrapping being correct.

/** READ — list a site's blog posts (title, publish state, published date). */
export function listBlogPostsTool(ctx: ToolContext, input: Record<string, unknown>): ToolResult {
  const site = resolveSite(ctx, input.siteId);
  if ("error" in site) return site.error;

  const rows = listSiteBlogPosts(site.id).slice(0, 30);
  return {
    text: JSON.stringify({
      siteId: site.id,
      siteName: site.name,
      count: rows.length,
      posts: rows.map((p) => ({
        id: p.id,
        title: p.title,
        publishState: p.publishState,
        publishedAt: p.publishedAt ? p.publishedAt.toISOString() : null,
      })),
    }),
  };
}

/** READ — draft a blog post from a title+topic via the real draftBlogPost generator. Performs NO persistence. */
export async function draftBlogPostTool(ctx: ToolContext, input: Record<string, unknown>): Promise<ToolResult> {
  const title = String(input.title || "").trim();
  const topic = String(input.topic || "").trim();
  if (!title) return { text: JSON.stringify({ error: "title is required." }) };
  if (!topic) return { text: JSON.stringify({ error: "topic is required." }) };
  const tone = input.tone != null ? String(input.tone).trim() || null : null;
  const targetWordsArg = Number(input.targetWords);
  const targetWords =
    Number.isFinite(targetWordsArg) && targetWordsArg > 0
      ? Math.min(3000, Math.max(100, Math.round(targetWordsArg)))
      : 700;

  try {
    const draft = await draftBlogPost(
      {
        title,
        inputMode: "prompt",
        prompt: topic,
        tone,
        targetWords,
        therapy: null,
        videoTranscript: null,
        videoProjectName: null,
      },
      { tenantId: ctx.tenantId, agentKey: "marketing" },
    );

    return {
      text: JSON.stringify({
        result:
          "Draft prepared — this has NOT been saved. Share it with the operator and get approval before calling save_blog_post.",
        title: draft.title,
        excerpt: draft.excerpt,
        content: draft.content,
      }),
    };
  } catch (e) {
    return { text: JSON.stringify({ error: e instanceof Error ? e.message : "Failed to draft the blog post." }) };
  }
}

/** WRITE — persist a blog post as a draft (status "ready", publishState "draft"). Never publishes. */
export function saveBlogPostTool(ctx: ToolContext, input: Record<string, unknown>): ToolResult {
  const title = String(input.title || "").trim();
  const content = String(input.content || "").trim();
  if (!title) return { text: JSON.stringify({ error: "title is required." }) };
  if (!content) return { text: JSON.stringify({ error: "content is required." }) };
  const excerpt = input.excerpt != null ? String(input.excerpt).trim() : "";

  const site = resolveSite(ctx, input.siteId);
  if ("error" in site) return site.error;

  const parsed = parseBlogDraft(content, title);
  const finalTitle = !isGenericBlogTitle(title) ? title : parsed.title;
  const finalBody = parsed.body || content;
  const finalExcerpt = excerpt || parsed.excerpt;
  const wordCount = finalBody.split(/\s+/).filter(Boolean).length;
  const coverImageUrl =
    getSitePhotos(tdb(ctx), site.id, topicWords(finalTitle, finalExcerpt, finalBody.slice(0, 500)), 1)[0] ?? null;

  const post = createSiteBlogPost({
    siteId: site.id,
    title: finalTitle,
    inputMode: "prompt",
    prompt: null,
    tone: null,
    targetWords: wordCount || 700,
    sourceTherapyId: null,
    sourceVideoProjectId: null,
  });

  // createSiteBlogPost always defaults status:"generating" — it's designed
  // for the async-generation flow (see @/lib/blog/generator.ts's
  // runBlogGeneration, which writes content+"ready" once the AI call
  // returns). We already HAVE the content here (drafted via draft_blog_post,
  // or supplied directly by the operator), so flip it to "ready" immediately
  // rather than leaving the post stuck mid-generation forever.
  updateBlogContent(post.id, {
    title: finalTitle,
    content: finalBody,
    coverImageUrl,
    coverAspect: coverImageUrl ? "16/9" : null,
    status: "ready",
  });
  updateBlogMeta(site.id, post.id, {
    excerpt: finalExcerpt || null,
    seoTitle: finalTitle,
    seoDescription: finalExcerpt || null,
  });

  return {
    text: JSON.stringify({
      result: `Saved "${finalTitle}" as a draft on ${site.name}. It is NOT published — use publish_blog_post when the operator is ready to go live.`,
      postId: post.id,
      siteId: site.id,
      status: "ready",
      publishState: "draft",
    }),
  };
}

/** WRITE — publish an existing saved draft to the LIVE public site. Approve-gated: pushes live immediately. */
export function publishBlogPostTool(ctx: ToolContext, input: Record<string, unknown>): ToolResult {
  const postId = Number(input.postId);
  if (!postId) return { text: JSON.stringify({ error: "postId is required." }) };

  const site = resolveSite(ctx, input.siteId);
  if ("error" in site) return site.error;

  const post = getSiteBlogPost(site.id, postId);
  if (!post) return { text: JSON.stringify({ error: `No blog post with id ${postId} on ${site.name}.` }) };

  setPublishState(site.id, postId, "published");
  return {
    text: JSON.stringify({
      result: `Published "${post.title}" to the live site (${site.name}).`,
      postId,
      siteId: site.id,
      publishState: "published",
    }),
  };
}

/** READ — draft carousel slides + caption via the real generateCarouselSlides generator. Performs NO persistence. */
export async function draftCarouselTool(ctx: ToolContext, input: Record<string, unknown>): Promise<ToolResult> {
  const topic = String(input.topic || "").trim();
  if (!topic) return { text: JSON.stringify({ error: "topic is required." }) };
  const tone = input.tone != null ? String(input.tone).trim() || null : null;
  const slideCountArg = Number(input.slideCount);
  const slideCount =
    Number.isFinite(slideCountArg) && slideCountArg > 0
      ? Math.min(10, Math.max(2, Math.round(slideCountArg)))
      : 5;

  try {
    const draft = await generateCarouselSlides(
      { topic, slideCount, tone },
      { tenantId: ctx.tenantId, agentKey: "marketing" },
    );

    return {
      text: JSON.stringify({
        result: "Carousel drafted — this has NOT been saved or posted. Refine or export it in Content Studio.",
        caption: draft.caption,
        slides: draft.slides,
      }),
    };
  } catch (e) {
    return { text: JSON.stringify({ error: e instanceof Error ? e.message : "Failed to draft the carousel." }) };
  }
}
