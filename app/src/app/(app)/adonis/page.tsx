import { getCurrentTenant } from "@/lib/db/tenant";
import { getCurrentMembership } from "@/lib/auth";
import { getBusinessProfile } from "@/lib/businessProfile";
import { getAgent } from "@/lib/agents/registry";
import { MODELS, normalizeThinkingEffort } from "@/lib/ai/client";
import { getAdonisSuggestionsForTenant } from "@/lib/adonis/suggestions";
import { AdonisView, type AdonisWorkspaceTab } from "@/components/adonis/AdonisView";
import { TOOL_STEP_LABELS } from "@/lib/assistant/tools";
import { transcribeConfigured } from "@/lib/ai/voiceTranscribe";
import { campaignSeedStarterMessage } from "@/components/marketing/buildCampaignSeed";

// Mirrors dashboard/page.tsx: no page-level auth guard call — a signed-out
// visitor is redirected to /login by `middleware.ts` at the edge before
// React runs, the root layout (`src/app/layout.tsx`) redirects any signed-
// in-but-unresolved session to /select-account for non-bare paths, and
// `getCurrentTenant()` fails closed (see the 2026-08-12 multitenancy
// hardening) if either invariant is ever bypassed. Staff-visible, NOT
// admin-only — the Orchestrator ("Adonis") chat is staff-facing today, same
// as its embed on the dashboard. `isAdmin` only gates the settings gear,
// whose target (/agents) is itself requireAdminPage()-gated, so we don't
// render a control that would silently bounce a non-admin.
export const dynamic = "force-dynamic";

const NEW_CAMPAIGN_STARTER =
  "Build a campaign for [what it's for, e.g. Black Friday massage], running from [start date] to [end date]. The offer is [what's included and the price].";

function parseWorkspaceTab(v?: string): AdonisWorkspaceTab {
  if (v === "queue") return "queue";
  if (v === "routines") return "routines";
  if (v === "memory") return "memory";
  return "chat";
}

export default async function AdonisPage(
  props: {
    searchParams: Promise<{
      seedName?: string;
      season?: string;
      startsOn?: string;
      endsOn?: string;
      angle?: string;
      new?: string;
      tab?: string;
      focus?: string;
      c?: string;
      prompt?: string;
    }>;
  }
) {
  const searchParams = await props.searchParams;
  const tenantId = getCurrentTenant().id;
  const membership = getCurrentMembership();
  const isAdmin = membership?.role === "admin";
  // The opening screen greets by first name and names the business.
  const firstName = membership?.user.name?.trim().split(/\s+/)[0] || null;
  const businessName = getBusinessProfile().businessName || membership?.tenant.name || "";
  const suggestions = getAdonisSuggestionsForTenant(tenantId);
  // Voice T2: computed here (server component — process.env is safe to
  // read) and passed down as a plain boolean — AdonisView/AdonisChat are
  // client components and must never read process.env themselves.
  const voiceEnabled = transcribeConfigured();
  const orchestrator = getAgent(tenantId, "orchestrator");
  const agentModel = orchestrator?.model ?? MODELS.sonnet;
  const agentEffort = normalizeThinkingEffort(orchestrator?.thinkingEffort);
  const openRouterConfigured = Boolean(process.env.OPENROUTER_API_KEY);
  const initialTab = parseWorkspaceTab(searchParams.tab);
  const parsedFocus = searchParams.focus ? Number(searchParams.focus) : NaN;
  const initialFocusId = Number.isInteger(parsedFocus) && parsedFocus > 0 ? parsedFocus : null;
  const initialConversationId =
    typeof searchParams.c === "string" && searchParams.c.trim()
      ? searchParams.c.trim().slice(0, 80)
      : null;
  const directPrompt =
    typeof searchParams.prompt === "string" && searchParams.prompt.trim()
      ? searchParams.prompt.trim().slice(0, 1200)
      : undefined;
  // Campaign Engine "Build campaign" seed, direct check-in prompt, or bare visit.
  const initialInput =
    searchParams.new === "campaign"
      ? NEW_CAMPAIGN_STARTER
      : (directPrompt ?? campaignSeedStarterMessage(searchParams) ?? undefined);
  return (
    <AdonisView
      key={initialInput ?? "adonis"}
      tenantId={tenantId}
      isAdmin={isAdmin}
      voiceEnabled={voiceEnabled}
      initialInput={initialInput}
      initialTab={initialInput || initialConversationId ? "chat" : initialTab}
      initialFocusId={initialFocusId}
      initialConversationId={initialConversationId}
      firstName={firstName}
      businessName={businessName}
      suggestions={suggestions}
      toolLabels={TOOL_STEP_LABELS}
      agentModel={agentModel}
      agentEffort={agentEffort}
      openRouterConfigured={openRouterConfigured}
    />
  );
}
