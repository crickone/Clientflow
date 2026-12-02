"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { Maximize2, X } from "lucide-react";

import { AdonisMark } from "@/components/ui/AdonisMark";
import { resolvePageContext } from "@/lib/adonis/pageContext";
import type { Vocab } from "@/lib/vocabulary";
import { AdonisChat } from "./chat/AdonisChat";
import { ToolLabelsProvider } from "./chat/ToolLabelsContext";
import type { ToolLabels } from "./chat/toolLabels";

export interface CopilotDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  tenantId: number;
  isAdmin: boolean;
  firstName: string | null;
  businessName: string;
  voiceEnabled: boolean;
  toolLabels: ToolLabels;
  vocab: Vocab;
}

/**
 * Ambient slide-over Adonis Copilot (`Cmd+J`). Built on Radix Dialog so Esc,
 * backdrop click, focus trapping, and stacking with Cmd+K work cleanly.
 * Mounted lazily by AppShell on first open so closed sessions make zero extra
 * API calls or SSE subscriptions.
 */
export function CopilotDrawer({
  open,
  onOpenChange,
  tenantId,
  isAdmin,
  firstName,
  businessName,
  voiceEnabled,
  toolLabels,
  vocab,
}: CopilotDrawerProps) {
  const pathname = usePathname();
  const ctx = resolvePageContext(pathname, vocab);

  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="copilot-overlay" />
        <DialogPrimitive.Content
          className="copilot-sheet"
          aria-describedby={undefined}
        >
          <div className="copilot-head">
            <div className="copilot-head-brand">
              <span className="copilot-mark-wrap">
                <AdonisMark size={16} />
              </span>
              <DialogPrimitive.Title className="copilot-title">
                Adonis
              </DialogPrimitive.Title>
              <span className="copilot-ctx-chip">{ctx.label}</span>
            </div>
            <div className="copilot-head-actions">
              <Link
                href="/adonis"
                className="copilot-icon-btn"
                title="Open full-screen Adonis cockpit"
                aria-label="Open full-screen Adonis cockpit"
                onClick={() => onOpenChange(false)}
              >
                <Maximize2 size={14} strokeWidth={1.9} aria-hidden />
              </Link>
              <DialogPrimitive.Close
                className="copilot-icon-btn"
                aria-label="Close Adonis copilot"
              >
                <X size={16} strokeWidth={1.9} aria-hidden />
              </DialogPrimitive.Close>
            </div>
          </div>

          <div className="copilot-body">
            <ToolLabelsProvider labels={toolLabels}>
              <AdonisChat
                tenantId={tenantId}
                agentKey="orchestrator"
                isAdmin={isAdmin}
                firstName={firstName}
                businessName={businessName}
                suggestions={ctx.suggestions}
                voiceEnabled={voiceEnabled}
                compact
                contextLabel={ctx.label}
              />
            </ToolLabelsProvider>
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
