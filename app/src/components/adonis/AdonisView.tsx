"use client";

import Link from "next/link";
import { Settings } from "lucide-react";

import { Tooltip } from "@/components/ui/Tooltip";
import { AdonisChat } from "./chat/AdonisChat";
import { ToolLabelsProvider } from "./chat/ToolLabelsContext";
import type { ToolLabels } from "./chat/toolLabels";

const SUGGESTIONS = [
  "How are my ads doing this week?",
  "Reply to today's leads",
  "Plan next week's posts",
  "Who hasn't booked in 30 days?",
];

/**
 * The /adonis cockpit: full-height live workspace (components/adonis/chat).
 * Model configuration lives under /agents (reached via the admin settings gear)
 * rather than leaking LLM provider choices into everyday staff chat.
 */
export function AdonisView({
  tenantId,
  isAdmin,
  voiceEnabled,
  initialInput,
  firstName,
  businessName,
  toolLabels,
}: {
  tenantId: number;
  isAdmin: boolean;
  /** Server-computed via transcribeConfigured(); the client never reads process.env. */
  voiceEnabled: boolean;
  /** A "Build campaign" seed for the compose box (see app/adonis/page.tsx). */
  initialInput?: string;
  firstName: string | null;
  businessName: string;
  /** Each tool's step label, from the tool definitions (TOOL_STEP_LABELS). */
  toolLabels: ToolLabels;
}) {
  return (
    <div
      className="adonis-shell"
      style={{ display: "flex", flexDirection: "column", padding: "12px clamp(8px, 3vw, 20px) 0", boxSizing: "border-box" }}
    >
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
          headerEnd={
            isAdmin ? (
              <Tooltip label="Agent & model settings">
                <Link href="/agents" aria-label="Agent settings" className="ax-top-btn" style={{ padding: 0, width: 36 }}>
                  <Settings size={17} strokeWidth={1.75} />
                </Link>
              </Tooltip>
            ) : null
          }
        />
      </ToolLabelsProvider>
    </div>
  );
}
