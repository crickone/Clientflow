"use client";

import "./chat.css";
import { useState, type ReactNode } from "react";
import { ArrowRight, Check } from "lucide-react";
import { toast } from "sonner";

import { AdonisMark } from "@/components/ui/AdonisMark";
import { buildMorningBrief } from "@/lib/adonis/briefModel";
import {
  isSafeForBatchApprove,
  type ProactiveActionRecord,
} from "@/lib/adonis/proactiveModel";
import type { TodayCounts } from "@/lib/adonis/todayModel";
import { greetingFor } from "./history";

export type EmptyStateProps = {
  firstName: string | null;
  businessName: string;
  suggestions: string[];
  onPick: (text: string) => void;
  disabled: boolean;
  /** The composer, rendered here (front and centre) until the first question is sent. */
  composer: ReactNode;
  today: TodayCounts | null;
  /** Compact drawer variant (hides full-page summary strip, shows route context badge). */
  compact?: boolean;
  contextLabel?: string;
  contextSubtitle?: string | null;
  /** Admin flag for 1-click quick approve on the review strip. */
  isAdmin?: boolean;
  /** Top-priority proactive proposals waiting in the Action Queue. */
  urgentActions?: ProactiveActionRecord[];
  /** Total count of waiting proactive proposals. */
  queueCount?: number;
  /** Switch directly to the Action Queue workspace tab. */
  onOpenQueue?: () => void;
  /** Notify parent after approving an item from the review strip. */
  onQueueChanged?: () => void;
  /** For screenshots with fixed data; defaults to the current time. */
  now?: number;
};

/**
 * Calm, composer-first opening screen for /adonis:
 * Greeting -> Composer -> Compact suggestion pills -> Quiet status strip -> Max 2 items awaiting OK.
 * Zero uppercase eyebrow labels.
 */
export function EmptyState({
  firstName,
  businessName,
  suggestions,
  onPick,
  disabled,
  composer,
  today,
  compact,
  contextLabel,
  contextSubtitle = null,
  isAdmin = false,
  urgentActions = [],
  queueCount = 0,
  onOpenQueue,
  onQueueChanged,
  now,
}: EmptyStateProps) {
  const [approvingId, setApprovingId] = useState<number | null>(null);
  const briefCards = !compact && today ? buildMorningBrief(today, businessName) : [];
  const visibleUrgent = !compact ? urgentActions.slice(0, 2) : [];
  const hasAttention = Boolean(
    queueCount > 0 || (today && (today.leadsWaiting > 0 || today.draftsToApprove > 0)),
  );

  async function quickApprove(item: ProactiveActionRecord) {
    if (!isAdmin || approvingId !== null) return;
    setApprovingId(item.id);
    try {
      const res = await fetch("/api/adonis/actions", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ op: "approve", id: item.id }),
      });
      const json = (await res.json()) as { ok: boolean; error?: string };
      if (!res.ok || !json.ok) {
        toast.error(json.error || "Could not approve action.");
        return;
      }
      toast.success(`Approved: ${item.title}`);
      onQueueChanged?.();
    } catch {
      toast.error("Could not approve action.");
    } finally {
      setApprovingId(null);
    }
  }

  return (
    <div className={compact ? "ax-hero ax-hero--compact" : "ax-hero"}>
      <div className="ax-hero-top">
        <div className="ax-mark" aria-hidden>
          <AdonisMark size={compact ? 20 : 22} pulse={hasAttention} />
        </div>
        {compact && contextLabel ? <div className="ax-ctx-pill">{contextLabel}</div> : null}
        <h1 className="ax-hello">{compact ? "Ask Adonis" : greetingFor(now ?? Date.now(), firstName)}</h1>
        <p className="ax-sub">
          {compact
            ? contextSubtitle
              ? `${contextSubtitle} — Adonis sees this record automatically.`
              : `Working from ${contextLabel ? contextLabel.toLowerCase() : "this page"}${businessName ? ` for ${businessName}` : ""}. Nothing runs until you approve.`
            : businessName
              ? `What would you like to get done for ${businessName}?`
              : "What would you like to get done today?"}
        </p>
      </div>

      {composer}

      {suggestions.length > 0 && (
        <div className="ax-sug">
          {suggestions.slice(0, 4).map((s) => (
            <button key={s} type="button" className="ax-sg" disabled={disabled} onClick={() => onPick(s)}>
              {s}
            </button>
          ))}
        </div>
      )}

      {briefCards.length > 0 && (
        <section className="ax-brief" aria-label="Today's summary">
          <div className="ax-brief-strip">
            {briefCards.map((card) => (
              <button
                key={card.id}
                type="button"
                className="ax-brief-cell"
                data-tone={card.tone}
                disabled={disabled}
                onClick={() => onPick(card.prompt)}
                title={card.subtitle}
              >
                <span className="ax-brief-dot" aria-hidden />
                <span className="ax-brief-cell-main">
                  <span className="ax-brief-cell-val tabular">{card.metric}</span>
                  <span className="ax-brief-cell-label">{card.title.replace(/^\d+\s+/, "")}</span>
                </span>
              </button>
            ))}
          </div>
        </section>
      )}

      {visibleUrgent.length > 0 && (
        <section className="ax-urgent" aria-label="Ready for your review">
          <div className="ax-urgent-head">
            <span className="ax-section-label">Ready for your review</span>
            {onOpenQueue && (
              <button type="button" className="ax-urgent-all" onClick={onOpenQueue}>
                View all ({queueCount})
                <ArrowRight size={12} aria-hidden />
              </button>
            )}
          </div>
          <div className="ax-urgent-list">
            {visibleUrgent.map((item) => {
              const safe = isSafeForBatchApprove(item);
              const busyOne = approvingId === item.id;
              return (
                <div key={item.id} className="ax-urgent-row">
                  <div className="ax-urgent-info">
                    <div className="ax-urgent-title-line">
                      <span className="ax-urgent-title">{item.title}</span>
                      {!safe && <span className="ax-urgent-pill">Needs review</span>}
                    </div>
                    <div className="ax-urgent-sub">{item.rationale}</div>
                  </div>
                  <div className="ax-urgent-actions">
                    {safe && isAdmin ? (
                      <button
                        type="button"
                        className="ax-urgent-btn"
                        disabled={approvingId !== null}
                        onClick={() => void quickApprove(item)}
                      >
                        <Check size={12} aria-hidden />
                        {busyOne ? "Sending..." : "Approve"}
                      </button>
                    ) : (
                      onOpenQueue && (
                        <button type="button" className="ax-urgent-btn" onClick={onOpenQueue}>
                          Review
                        </button>
                      )
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}
