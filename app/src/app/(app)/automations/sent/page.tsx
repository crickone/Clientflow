import { requireUser } from "@/lib/auth";
import { listSent } from "@/lib/automations";
import { listWorkflows } from "@/lib/workflows/store";
import { SentMessagesView } from "@/components/automations/SentMessagesView";

export const dynamic = "force-dynamic";

export default async function SentMessagesPage(props: {
  searchParams: Promise<{ channel?: string; status?: string; q?: string; limit?: string }>;
}) {
  await requireUser();
  const sp = await props.searchParams;
  const rawLimit = Number(sp.limit);
  const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(1000, Math.round(rawLimit)) : 200;
  const channel = sp.channel && sp.channel !== "all" ? sp.channel : undefined;
  const status = sp.status && sp.status !== "all" ? sp.status : undefined;
  const q = sp.q?.trim() || undefined;

  const fetched = listSent({ limit: limit + 1, channel, status, q });
  const hasMore = fetched.length > limit;
  const sent = hasMore ? fetched.slice(0, limit) : fetched;

  const workflows = listWorkflows();
  const workflowLinks: Record<string, { href: string; name: string }> = {};
  for (const w of workflows) {
    const entry = { href: `/automations/${w.slug || w.id}`, name: w.name };
    if (w.legacyTriggerKey) workflowLinks[w.legacyTriggerKey] = entry;
    if (w.slug) workflowLinks[w.slug] = entry;
    workflowLinks[`workflow:${w.id}`] = entry;
    workflowLinks[`id:${w.id}`] = entry;
    workflowLinks[`name:${w.name.toLowerCase()}`] = entry;
  }

  return (
    <SentMessagesView
      sent={sent}
      workflowLinks={workflowLinks}
      hasMore={hasMore}
      currentLimit={limit}
      initialChannel={channel ?? "all"}
      initialStatus={status ?? "all"}
      initialQuery={q ?? ""}
    />
  );
}
