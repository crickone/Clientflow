"use client";

import "./chat.css";
import { useState, type ReactNode } from "react";
import Link from "next/link";
import { AlertTriangle, ArrowRight, ArrowUpRight, Check } from "lucide-react";
import { toast } from "sonner";

import { AdonisMark } from "@/components/ui/AdonisMark";
import { buildMorningBrief } from "@/lib/adonis/briefModel";
import {
  formatEurWhole,
  isSafeForBatchApprove,
  proactiveDomainLabel,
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
  /** The composer, rendered here (big) until the first question is sent. */
  composer: ReactNode;
  today: TodayCounts | null;
  /** Compact drawer variant (hides full-page Morning Brief, shows route context badge). */
  compact?: boolean;
  contextLabel?: string;
  contextSubtitle?: string | null;
  /** Admin flag for 1-click quick approve on the urgent proactive strip. */
  isAdmin?: boolean;
  /** Up to 3 top-priority proactive proposals waiting in the Action Queue. */
  urgentActions?: ProactiveActionRecord[];
  /** Total count of waiting proactive proposals. */
  queueCount?: number;
  /** Switch directly to the Action Queue workspace tab. */
  onOpenQueue?: () => void;
  /** Notify parent after approving an item from the urgent strip. */
  onQueueChanged?: () => void;
  /** For screenshots with fixed data; defaults to the current time. */
  now?: number;
};

/** Opening screen for the /adonis cockpit: canonical mark, composer, Morning Brief, and top urgent proposals. */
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
  const visibleUrgent = !compact ? urgentActions.slice(0, 3) : [];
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
      <div className="ax-mark" aria-hidden>
        <AdonisMark size={compact ? 22 : 26} pulse={hasAttention} />
      </div>
      {compact && contextLabel ? <div className="ax-ctx-pill">Context: {contextLabel}</div> : null}
      <h1 className="ax-hello">{compact ? "Ask Adonis" : greetingFor(now ?? Date.now(), firstName)}</h1>
      <p className="ax-sub">
        {compact
          ? contextSubtitle
            ? `${contextSubtitle} — Adonis sees this record automatically.`
            : `Working from ${contextLabel ? contextLabel.toLowerCase() : "this page"}${businessName ? ` for ${businessName}` : ""}. Nothing runs until you approve.`
          : businessName
            ? `What should we get done for ${businessName}?`
            : "What should we get done today?"}
      </p>

      {briefCards.length > 0 && (
        <section className="ax-brief" aria-label="Morning operations brief">
          <div className="ax-today-k">Morning brief — click a card to act</div>
          <div className="ax-brief-grid">
            {briefCards.map((card) => (
              <div key={card.id} className="ax-brief-card" data-tone={card.tone}>
                <button
                  type="button"
                  className="ax-brief-action"
                  disabled={disabled}
                  onClick={() => onPick(card.prompt)}
                >
                  <div className="ax-brief-top">
                    <span className="ax-brief-eyebrow">{card.eyebrow}</span>
                    <span className="ax-brief-metric tabular">{card.metric}</span>
                  </div>
                  <div className="ax-brief-title">{card.title}</div>
                  <div className="ax-brief-sub">{card.subtitle}</div>
                </button>
                {card.href && card.hrefLabel ? (
                  <Link className="ax-brief-link" href={card.href}>
                    {card.hrefLabel}
                    <ArrowUpRight size={12} strokeWidth={2} aria-hidden />
                  </Link>
                ) : null}
              </div>
            ))}
          </div>
        </section>
      )}

      {visibleUrgent.length > 0 && (
        <section className="ax-urgent" aria-label="Proactive proposals waiting for approval">
          <div className="ax-urgent-head">
            <span className="ax-today-k">Spotted in the background — ready for your OK</span>
            {onOpenQueue && (
              <button type="button" className="ax-urgent-all" onClick={onOpenQueue}>
                Open Action Queue ({queueCount})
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
                    <div className="ax-urgent-meta">
                      <span>{proactiveDomainLabel(item.domain)}</span>
                      {item.expectedValueCents > 0 && (
                        <span className="tabular">Est. {formatEurWhole(item.expectedValueCents)}</span>
                      )}
                      {!safe && (
                        <span className="ax-urgent-held">
                          <AlertTriangle size={11} aria-hidden />
                          Needs review
                        </span>
                      )}
                    </div>
                    <div className="ax-urgent-title">{item.title}</div>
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
    </div>
  );
}
