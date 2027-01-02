import { requireUser } from "@/lib/auth";
import { listActivityFeed } from "@/lib/activity/feed";
import { ActivityLogView } from "@/components/activity/ActivityLogView";

export const dynamic = "force-dynamic";

export default async function ActivityLogPage(props: {
  searchParams: Promise<{ category?: string; actor?: string; q?: string; limit?: string }>;
}) {
  await requireUser();
  const sp = await props.searchParams;
  const rawLimit = Number(sp.limit);
  const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(500, Math.round(rawLimit)) : 120;
  const category = sp.category && sp.category !== "all" ? sp.category : "all";
  const actor = sp.actor && sp.actor !== "all" ? sp.actor : "all";
  const q = sp.q?.trim() || "";

  const feed = listActivityFeed({ category, actor, q, limit });

  return (
    <ActivityLogView
      entries={feed.entries}
      counts={feed.counts}
      hasMore={feed.hasMore}
      currentLimit={limit}
      initialCategory={category}
      initialActor={actor}
      initialQuery={q}
    />
  );
}
