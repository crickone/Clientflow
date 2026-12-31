"use client";

import "./adonisWorkspace.css";
import { useCallback, useEffect, useState } from "react";
import { PanelLeftOpen, Plus } from "lucide-react";

import type { ConversationSummary } from "@/lib/agents/conversationModel";
import type { ProactiveActionRecord } from "@/lib/adonis/proactiveModel";
import type { AdonisSuggestions } from "@/lib/adonis/suggestionsModel";
import type { ThinkingEffort } from "@/lib/ai/modelCatalog";
import { AdonisChat, type AdonisChatCommand } from "./chat/AdonisChat";
import { AdonisSubPanel } from "./AdonisSubPanel";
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

/**
 * The /adonis cockpit modeled after Macro's Agents screen:
 * - Collapsible 240px left Adonis sub-panel flush beside the 54px rail with
 *   "+ New", live grouped Conversations list, and pinned Action Queue /
 *   Routines / Studio Memory / Model & cap footer links.
 * - Ultra-clean centered main canvas with "What should we work on?", rounded
 *   composer box, quiet model/voice bar, and only the suggested ideas below.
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
  const [panelCollapsed, setPanelCollapsed] = useState(false);
  const [mobilePanelOpen, setMobilePanelOpen] = useState(false);
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [activeConvId, setActiveConvId] = useState("");
  const [isEmptyChat, setIsEmptyChat] = useState(true);
  const [chatCmd, setChatCmd] = useState<AdonisChatCommand | null>(null);

  useEffect(() => {
    try {
      setPanelCollapsed(localStorage.getItem("adonis-chat-panel-collapsed") === "1");
    } catch {
      /* ignore */
    }
  }, []);

  const togglePanelCollapsed = useCallback(() => {
    setPanelCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem("adonis-chat-panel-collapsed", next ? "1" : "0");
      } catch {
        /* ignore */
      }
      return next;
    });
  }, []);

  const refreshQueueCount = useCallback(async () => {
    try {
      const res = await fetch("/api/adonis/actions?tab=needs_review&domain=all", { cache: "no-store" });
      if (!res.ok) return;
      const json = (await res.json()) as {
        ok?: boolean;
        counts?: { needsReview: number };
      };
      if (json.ok && json.counts) {
        setQueueCount(json.counts.needsReview);
      }
    } catch {
      /* non-fatal */
    }
  }, []);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    void refreshQueueCount();
  }, [refreshQueueCount]);

  const handleCountsChange = useCallback((needsReview: number, _top: ProactiveActionRecord[]) => {
    setQueueCount(needsReview);
  }, []);

  const handleConversationsSync = useCallback(
    (state: { items: ConversationSummary[]; activeId: string; isEmpty: boolean }) => {
      setConversations(state.items);
      setActiveConvId(state.activeId);
      setIsEmptyChat(state.isEmpty);
    },
    [],
  );

  function selectTab(next: AdonisWorkspaceTab) {
    setTab(next);
    try {
      const url = new URL(window.location.href);
      if (next === "chat") url.searchParams.delete("tab");
      else {
        url.searchParams.set("tab", next);
        url.searchParams.delete("c");
      }
      window.history.replaceState(null, "", url.pathname + url.search);
    } catch {
      /* history unavailable */
    }
  }

  function startNewChat() {
    setTab("chat");
    setChatCmd((prev) => ({ seq: (prev?.seq ?? 0) + 1, kind: "new" }));
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete("tab");
      url.searchParams.delete("c");
      window.history.replaceState(null, "", url.pathname + url.search);
    } catch {
      /* history unavailable */
    }
  }

  function openConversation(convId: string) {
    setTab("chat");
    setChatCmd((prev) => ({ seq: (prev?.seq ?? 0) + 1, kind: "open", id: convId }));
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete("tab");
      url.searchParams.set("c", convId);
      window.history.replaceState(null, "", url.pathname + url.search);
    } catch {
      /* history unavailable */
    }
  }

  function deleteConversation(convId: string) {
    setChatCmd((prev) => ({ seq: (prev?.seq ?? 0) + 1, kind: "delete", id: convId }));
  }

  const activeMobileTitle =
    tab === "queue"
      ? "Action Queue"
      : tab === "routines"
        ? "Routines"
        : tab === "memory"
          ? "Studio Memory"
          : "Adonis";

  return (
    <div className="adonis-shell adonis-macro-shell">
      {(!panelCollapsed || mobilePanelOpen) && (
        <AdonisSubPanel
          tab={tab}
          onSelectTab={selectTab}
          conversations={conversations}
          activeId={activeConvId}
          isEmptyChat={isEmptyChat}
          onNewChat={startNewChat}
          onOpenChat={openConversation}
          onDeleteChat={deleteConversation}
          queueCount={queueCount}
          isAdmin={isAdmin}
          onCollapse={togglePanelCollapsed}
          mobileOpen={mobilePanelOpen}
          onCloseMobile={() => setMobilePanelOpen(false)}
        />
      )}

      <div className="adonis-macro-main">
        {/* Compact mobile bar to toggle Conversations / Queue / Routines / Memory on phones */}
        <div className="adonis-mobile-bar">
          <button
            type="button"
            className="adonis-mobile-bar-btn"
            onClick={() => setMobilePanelOpen(true)}
            aria-label="Open Adonis conversations and views"
          >
            <PanelLeftOpen size={15} strokeWidth={1.8} aria-hidden />
            <span>{activeMobileTitle}</span>
            {queueCount > 0 && <span className="adonis-sub-foot-dot" aria-hidden />}
          </button>
          <button
            type="button"
            className="adonis-mobile-bar-btn"
            onClick={startNewChat}
            aria-label="New conversation"
          >
            <Plus size={15} strokeWidth={2} aria-hidden />
            <span>New</span>
          </button>
        </div>

        {/* Desktop floating restore button when left Adonis panel is collapsed */}
        {panelCollapsed && (
          <button
            type="button"
            className="adonis-sub-restore"
            onClick={togglePanelCollapsed}
            aria-label="Show Adonis panel"
            title="Show Adonis panel"
          >
            <PanelLeftOpen size={15} strokeWidth={1.8} aria-hidden />
            <span>Adonis</span>
          </button>
        )}

        {/* Keep AdonisChat mounted across tab switches so live streams stay uninterrupted */}
        <div
          className="adonis-macro-chat-host"
          style={{ display: tab === "chat" ? "flex" : "none" }}
        >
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
              initialConversationId={initialConversationId}
              macroLayout
              externalCommand={chatCmd}
              onConversationsSync={handleConversationsSync}
              modelChip={
                agentModel ? (
                  <ModelPicker
                    agentKey="orchestrator"
                    initialModel={agentModel}
                    initialEffort={agentEffort}
                    canEdit={isAdmin}
                    openRouterConfigured={openRouterConfigured}
                    minimal
                  />
                ) : undefined
              }
              queueCount={queueCount}
              onOpenQueue={() => selectTab("queue")}
              onQueueChanged={() => void refreshQueueCount()}
            />
          </ToolLabelsProvider>
        </div>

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

        {tab === "memory" && (
          <StudioMemoryPanel isAdmin={isAdmin} businessName={businessName} />
        )}
      </div>
    </div>
  );
}
