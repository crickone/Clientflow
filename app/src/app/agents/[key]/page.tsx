import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";

import { PageHeader } from "@/components/layout/PageHeader";
import { Card } from "@/components/ui/Card";
import { requireAdminPage, getCurrentMembership } from "@/lib/auth";
import { AGENT_CATALOG, getAgent, parseDisabledTools } from "@/lib/agents/registry";
import { listSkills, skillBodiesFor, skillMenuFor, skillTogglesFor } from "@/lib/agents/skills";
import { SAFETY_RAILS } from "@/lib/agents/context";
import { SPECIALISTS } from "@/lib/agents/specialists";
import { getBusinessContext } from "@/lib/ai/businessContext";
import { getMonthlyUsageByAgent, getTenantCapCents } from "@/lib/ai/usage";
import { conciergeToolSlice, groupToolsByCategory } from "@/lib/assistant/tools";
import { getSchedulingMode } from "@/lib/settings";
import { isDriveConnected } from "@/lib/gmail";
import { AgentDetail } from "@/components/agents/AgentDetail";

export const dynamic = "force-dynamic";

export default async function AgentDetailPage(
  props: {
    params: Promise<{ key: string }>;
  }
) {
  const params = await props.params;
  await requireAdminPage();
  // requireAdminPage guarantees an admin membership in the active tenant.
  const tenantId = getCurrentMembership()!.tenant.id;

  const key = params.key;
  const agent = getAgent(tenantId, key);
  if (!agent) notFound();

  const catalogEntry = AGENT_CATALOG.find((a) => a.key === key);
  // Same registry composeAgentSystem (@/lib/agents/context) reads from — see
  // that file's `SPECIALISTS[key]?.basePlaybook ?? "..."` fallback, mirrored
  // exactly below so this page never drifts from what a real chat run sends.
  const spec = SPECIALISTS[key];

  // Vestigial concierge fallback. The Concierge is not a SPECIALISTS entry (see
  // specialistToolSlice.test.ts's pinned `!("concierge" in SPECIALISTS)`
  // assertion), so `spec` is `undefined` for `key === "concierge"`; this block
  // computed its base "playbook" + tool slice at RUNTIME from
  // buildAssistantSystem/conciergeToolSlice (the general assistant's own system
  // + tool slice) instead. The Concierge has since been retired as an agent, so
  // `agents/[key]/page.tsx`'s getAgent/notFound guard 404s for "concierge"
  // before this component renders — the fallback is no longer reached, kept
  // only so the generic layers below never mislead if some runtime agent
  // without a fixed registry entry is surfaced here again.
  const isConcierge = key === "concierge";
  const conciergeToolNames = isConcierge
    ? conciergeToolSlice(getSchedulingMode(), isDriveConnected(tenantId)).map((t) => t.name)
    : [];

  // The 4 raw composition layers, sourced exactly the way composeAgentSystem
  // (@/lib/agents/context) builds them for a real run — but kept SEPARATE
  // (rather than calling composeAgentSystem and getting one flattened
  // string) so the UI can render each as its own labelled, individually
  // read-only card. This intentionally mirrors context.ts's layering without
  // modifying that file.
  //
  // Ambient tenant note (see composeAgentSystem's own doc comment):
  // getBusinessContext() takes no tenantId and instead reads the AMBIENT
  // tenant via the `@/lib/db` request-scoped proxy. In this normal
  // server-page request that ambient tenant IS the admin's active tenant —
  // both `tenantId` above and the ambient one resolve from the same signed-in
  // session/membership — so calling it directly here, with no
  // runWithTenant(), is correct. `getSchedulingMode()` (@/lib/settings) reads
  // that same ambient tenant the same way; `isDriveConnected(tenantId)` takes
  // an explicit tenantId and has no ambient dependency at all.
  const layers = {
    base:
      spec?.basePlaybook ??
      (isConcierge
        ? "You are the Concierge — the general business assistant: inbox/email + WhatsApp, invoices & money, nutrition/workout plans, admin, and anything else outside Sales/Marketing/Operations. You have no single fixed playbook — your system prompt and full toolkit (see Tools, right) are computed fresh for every task from this account's current scheduling mode and Google Drive connection."
        : "You are a helpful business agent."),
    businessContext: getBusinessContext(),
    // The same composition composeAgentSystem does, so this preview cannot
    // drift from what the agent is actually sent.
    skills: [
      skillBodiesFor(tenantId, agent.key)
        .map((sk) => `--- ${sk.name} ---\n${sk.body}`)
        .join("\n\n"),
      // The on-demand ones reach the model as a menu, so the preview shows
      // the menu. Leaving them out entirely would tell an operator the agent
      // knows nothing about them, which is not true — it can fetch them.
      skillMenuFor(tenantId, agent.key).length
        ? "AVAILABLE ON REQUEST (the agent fetches these when a job needs one)\n" +
          skillMenuFor(tenantId, agent.key)
            .map((sk) => `- ${sk.name}: ${sk.description || "(no description)"}`)
            .join("\n")
        : "",
    ]
      .filter(Boolean)
      .join("\n\n"),
    operator: agent.instructions,
    rails: SAFETY_RAILS,
  };

  const toolNames = isConcierge ? conciergeToolNames : spec?.toolNames ?? [];

  const usageCents = getMonthlyUsageByAgent(tenantId)[key] ?? 0;
  const capCents = getTenantCapCents(tenantId);

  // Computed here (server component — process.env is safe to read) and
  // passed down as a plain boolean prop: AgentDetail is "use client" and
  // must never read process.env itself (env vars aren't guaranteed to be
  // inlined for client bundles the way NEXT_PUBLIC_* ones are), and the key
  // itself must never reach the client at all. This is the only thing the
  // picker needs to know to gate the DeepSeek/OpenRouter option.
  const openRouterConfigured = !!process.env.OPENROUTER_API_KEY;

  return (
    <div className="app-page">
      <Link
        href="/agents"
        style={{
          color: "var(--text-tertiary)",
          fontSize: 13,
          marginBottom: 24,
          display: "inline-flex",
          alignItems: "center",
          gap: 6,
          textDecoration: "none",
        }}
      >
        <ArrowLeft size={14} /> Back to Agents
      </Link>
      {/* The agent's own hero, wearing the same hologram as its card on
          /agents (styles in globals.css, under "Agents: the AI staff card") —
          the signal that this page is where the agent lives, rather than one
          more settings screen. Same rule as the card: only for an ACTIVE
          agent, or the shimmer stops meaning anything. */}
      <Card
        className={agent.status === "active" ? "agent-holo" : undefined}
        /* 36 is what AgentDetail puts between its own sections, so the hero
           sits in that rhythm rather than a near-miss of it. */
        style={{ padding: 30, marginBottom: 36 }}
      >
        {agent.status === "active" && (
          <>
            <span className="agent-holo-layer agent-holo-wash" aria-hidden />
            <span className="agent-holo-layer agent-holo-lines" aria-hidden />
            <span className="agent-holo-layer agent-holo-scan" aria-hidden />
            <span className="agent-holo-layer agent-holo-rim" aria-hidden />
          </>
        )}
        <PageHeader eyebrow="AI Staff" title={agent.name} subtitle={catalogEntry?.mandate} flush />
      </Card>
      <AgentDetail
        // Fresh mount (fresh useState seeding — model picker, operator-
        // instructions dirty state) if this ever renders for a DIFFERENT agent
        // key without an intervening unmount, e.g. a future direct agent-to-
        // agent link — without it React would reuse the instance across a
        // client-side nav and carry over the previous agent's local state.
        key={agent.key}
        agent={agent}
        mandate={catalogEntry?.mandate}
        roles={catalogEntry?.roles ?? []}
        layers={layers}
        toolNames={toolNames}
        toolGroups={groupToolsByCategory(toolNames)}
        disabledTools={parseDisabledTools(agent.disabledTools)}
        skills={skillTogglesFor(tenantId, agent.key)}
        skillBodies={Object.fromEntries(listSkills(tenantId).map((s) => [s.id, s.body]))}
        usageCents={usageCents}
        capCents={capCents}
        openRouterConfigured={openRouterConfigured}
      />
    </div>
  );
}
