"use client";

import "./adonisWorkspace.css";
import { useEffect, useState } from "react";
import Link from "next/link";
import { BookOpenText, MessageSquare, Repeat2, Settings } from "lucide-react";

import { Tooltip } from "@/components/ui/Tooltip";
import { AdonisChat } from "./chat/AdonisChat";
import { ToolLabelsProvider } from "./chat/ToolLabelsContext";
import type { ToolLabels } from "./chat/toolLabels";
import { RoutinesPanel } from "./RoutinesPanel";
import { StudioMemoryPanel } from "./StudioMemoryPanel";

export type AdonisWorkspaceTab = "chat" | "routines" | "memory";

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
  { id: "routines", label: "Routines", icon: Repeat2 },
  { id: "memory", label: "Studio Memory", icon: BookOpenText },
];

/**
 * The /adonis cockpit: full-height live workspace with three clean hairline
 * views — Chat, Routines (Graduated Autonomy), and Studio Memory (plain
 * Markdown). Model & spend-cap config stay under /agents for admins.
 */
export function AdonisView({
  tenantId,
  isAdmin,
  voiceEnabled,
  initialInput,
  initialTab = "chat",
  firstName,
  businessName,
  toolLabels,
}: {
  tenantId: number;
  isAdmin: boolean;
  /** Server-computed via transcribeConfigured(); the client never reads process.env. */
  voiceEnabled: boolean;
  /** A "Build campaign" or check-in seed for the compose box (see app/adonis/page.tsx). */
  initialInput?: string;
  initialTab?: AdonisWorkspaceTab;
  firstName: string | null;
  businessName: string;
  /** Each tool's step label, from the tool definitions (TOOL_STEP_LABELS). */
  toolLabels: ToolLabels;
}) {
  const [tab, setTab] = useState<AdonisWorkspaceTab>(initialTab);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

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
            suggestions={SUGGESTIONS}
            voiceEnabled={voiceEnabled}
            initialInput={initialInput}
          />
        </ToolLabelsProvider>
      )}

      {tab === "routines" && <RoutinesPanel isAdmin={isAdmin} />}

      {tab === "memory" && <StudioMemoryPanel isAdmin={isAdmin} businessName={businessName} />}
    </div>
  );
}
