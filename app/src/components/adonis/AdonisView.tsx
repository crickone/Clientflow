"use client";

import "./adonisWorkspace.css";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { BookOpenText, Inbox, MessageSquare, Repeat2, Settings } from "lucide-react";

import { Tooltip } from "@/components/ui/Tooltip";
import type { ProactiveActionRecord } from "@/lib/adonis/proactiveModel";
import type { AdonisSuggestions } from "@/lib/adonis/suggestionsModel";
import type { ThinkingEffort } from "@/lib/ai/modelCatalog";
import { AdonisChat } from "./chat/AdonisChat";
import { ModelPicker } from "./ModelPicker";
import { ToolLabelsProvider } from "./chat/ToolLabelsContext";
import type { ToolLabels } from "./chat/toolLabels";
import { ActionQueuePanel } from "./ActionQueuePanel";
import { RoutinesPanel } from "./RoutinesPanel";
import { StudioMemoryPanel } from "./StudioMemoryPanel";

export type AdonisWorkspaceTab = "chat" | "queue" | "routines" | "memory";

const SUGGESTIONS = [
  "How are my ads doing this week?",
  "Reply to today's leads",
  "Plan next week's posts",
  "Who hasn't booked in 30 days?",
];

const WORKSPACE_TABS: ReadonlyArray<{
  id: AdonisWorkspaceTab;
  label: string;
  icon: typeof MessageSquare;
}> = [
  { id: "chat", label: "Chat", icon: MessageSquare },
  { id: "queue", label: "Action Queue", icon: Inbox },
  { id: "routines", label: "Routines", icon: Repeat2 },
  { id: "memory", label: "Studio Memory", icon: BookOpenText },
];

/**
 * The /adonis cockpit: full-height live workspace with four clean hairline
 * views — Chat, Action Queue (24/7 Proactive Operator + Verified ROI),
 * Routines (Graduated Autonomy), and Studio Memory.
 */
export function AdonisView({
  tenantId,
  isAdmin,
  voiceEnabled,
  initialInput,
  initialTab = "chat",
  initialFocusId = null,
  initialConversationId = null,
  firstName,
  businessName,
  suggestions,
  toolLabels,
  agentModel,
  agentEffort = "medium",
  openRouterConfigured = false,
}: {
  tenantId: number;
  isAdmin: boolean;
  /** Server-computed via transcribeConfigured(); the client never reads process.env. */
  voiceEnabled: boolean;
  /** A "Build campaign" or check-in seed for the compose box (see app/adonis/page.tsx). */
  initialInput?: string;
  initialTab?: AdonisWorkspaceTab;
  /** Optional Action Queue card ID deep-linked from a mobile push alert. */
  initialFocusId?: number | null;
  /** Optional conversation ID deep-linked from a custom routine run or notification. */
  initialConversationId?: string | null;
  firstName: string | null;
  businessName: string;
  /** Business-tailored quick suggestions + categorised More ideas menu. */
  suggestions?: AdonisSuggestions;
  /** Each tool's step label, from the tool definitions (TOOL_STEP_LABELS). */
  toolLabels: ToolLabels;
  /** Active Adonis model id for the composer chip. */
  agentModel?: string;
  /** Active Anthropic thinking effort level for the composer chip. */
  agentEffort?: ThinkingEffort;
  /** Whether OpenRouter models are unlocked. */
  openRouterConfigured?: boolean;
}) {
  const [tab, setTab] = useState<AdonisWorkspaceTab>(initialTab);
  const [queueCount, setQueueCount] = useState(0);
  const [urgentActions, setUrgentActions] = useState<ProactiveActionRecord[]>([]);
  const [targetConvId, setTargetConvId] = useState<string | null>(initialConversationId);

  const refreshQueuePreview = useCallback(async () => {
    try {
      const res = await fetch("/api/adonis/actions?tab=needs_review&domain=all", { cache: "no-store" });
      if (!res.ok) return;
      const json = (await res.json()) as {
        ok?: boolean;
        counts?: { needsReview: number };
        actions?: ProactiveActionRecord[];
      };
      if (json.ok && json.counts) {
        setQueueCount(json.counts.needsReview);
        setUrgentActions((json.actions ?? []).slice(0, 3));
      }
    } catch {
      /* non-fatal */
    }
  }, []);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    void refreshQueuePreview();
  }, [refreshQueuePreview]);

  const handleCountsChange = useCallback((needsReview: number, top: ProactiveActionRecord[]) => {
    setQueueCount(needsReview);
    if (top.length > 0 || needsReview === 0) setUrgentActions(top);
  }, []);

  function selectTab(next: AdonisWorkspaceTab) {
    setTab(next);
    try {
      const url = new URL(window.location.href);
      if (next === "chat") url.searchParams.delete("tab");
      else url.searchParams.set("tab", next);
      window.history.replaceState(null, "", url.pathname + url.search);
    } catch {
      /* history unavailable */
    }
  }

  function openConversation(convId: string) {
    setTargetConvId(convId);
    setTab("chat");
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete("tab");
      url.searchParams.set("c", convId);
      window.history.replaceState(null, "", url.pathname + url.search);
    } catch {
      /* history unavailable */
    }
  }

  return (
    <div
      className="adonis-shell"
      style={{ display: "flex", flexDirection: "column", padding: "12px clamp(8px, 3vw, 20px) 0", boxSizing: "border-box" }}
    >
      <div className="adonis-ws-bar">
        <div className="adonis-ws-tabs" role="tablist" aria-label="Adonis workspace views">
          {WORKSPACE_TABS.map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={active}
                className="adonis-ws-tab"
                onClick={() => selectTab(item.id)}
              >
                <Icon size={14} strokeWidth={1.75} aria-hidden />
                {item.label}
                {item.id === "queue" && queueCount > 0 && (
                  <span className="adonis-ws-badge tabular">{queueCount}</span>
                )}
              </button>
            );
          })}
        </div>

        <div className="adonis-ws-meta">
          {isAdmin && (
            <Tooltip label="Model & monthly AI spend cap">
              <Link href="/agents" aria-label="Agent settings" className="adonis-ws-link">
                <Settings size={14} strokeWidth={1.75} aria-hidden />
                Model &amp; cap
              </Link>
            </Tooltip>
          )}
        </div>
      </div>

      {tab === "chat" && (
        <ToolLabelsProvider labels={toolLabels}>
          <AdonisChat
            tenantId={tenantId}
            agentKey="orchestrator"
            isAdmin={isAdmin}
            firstName={firstName}
            businessName={businessName}
            suggestions={suggestions?.quick ?? SUGGESTIONS}
            suggestionGroups={suggestions?.groups ?? []}
            voiceEnabled={voiceEnabled}
            initialInput={initialInput}
            initialConversationId={targetConvId}
            modelChip={
              agentModel ? (
                <ModelPicker
                  agentKey="orchestrator"
                  initialModel={agentModel}
                  initialEffort={agentEffort}
                  canEdit={isAdmin}
                  openRouterConfigured={openRouterConfigured}
                />
              ) : undefined
            }
            urgentActions={urgentActions}
            queueCount={queueCount}
            onOpenQueue={() => selectTab("queue")}
            onQueueChanged={() => void refreshQueuePreview()}
          />
        </ToolLabelsProvider>
      )}

      {tab === "queue" && (
        <ActionQueuePanel
          isAdmin={isAdmin}
          focusActionId={initialFocusId}
          onCountsChange={handleCountsChange}
        />
      )}

      {tab === "routines" && (
        <RoutinesPanel isAdmin={isAdmin} onOpenConversation={openConversation} />
      )}

      {tab === "memory" && <StudioMemoryPanel isAdmin={isAdmin} businessName={businessName} />}
    </div>
  );
}
