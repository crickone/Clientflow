"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { Maximize2, X } from "lucide-react";

import { AdonisMark } from "@/components/ui/AdonisMark";
import {
  parseEntityRoute,
  resolvePageContext,
  type ResolvedScreenContext,
} from "@/lib/adonis/pageContext";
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
 * When opened on a record screen (`/clients/:id`, `/leads/:id`,
 * `/appointments/:id`, `/campaigns/:id`, `/marketing/ads/:id`), resolves live
 * tenant-scoped entity context and injects it into Adonis automatically.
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
  const baseCtx = resolvePageContext(pathname, vocab);
  const [entityCtx, setEntityCtx] = useState<ResolvedScreenContext | null>(null);

  useEffect(() => {
    if (!open || !pathname || !parseEntityRoute(pathname)) {
      setEntityCtx(null);
      return;
    }
    let active = true;
    void (async () => {
      try {
        const res = await fetch(
          `/api/adonis/context?path=${encodeURIComponent(pathname)}`,
          { cache: "no-store" },
        );
        if (!res.ok) return;
        const json = (await res.json()) as { ok?: boolean; entity?: ResolvedScreenContext | null };
        if (active && json.ok) setEntityCtx(json.entity ?? null);
      } catch {
        if (active) setEntityCtx(null);
      }
    })();
    return () => {
      active = false;
    };
  }, [open, pathname]);

  const activeLabel = entityCtx?.chipLabel ?? baseCtx.label;
  const activeSuggestions = entityCtx?.suggestions ?? baseCtx.suggestions;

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
              <span className="copilot-ctx-chip" title={entityCtx?.subtitle ?? activeLabel}>
                {activeLabel}
              </span>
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
                suggestions={activeSuggestions}
                voiceEnabled={voiceEnabled}
                compact
                contextLabel={activeLabel}
                contextSubtitle={entityCtx?.subtitle ?? null}
                screenContext={entityCtx?.promptContext ?? null}
              />
            </ToolLabelsProvider>
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
