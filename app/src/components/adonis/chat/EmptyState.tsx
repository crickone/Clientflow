"use client";

import "./chat.css";
import Link from "next/link";
import type { ReactNode } from "react";
import { ArrowUpRight } from "lucide-react";

import { AdonisMark } from "@/components/ui/AdonisMark";
import { buildMorningBrief } from "@/lib/adonis/briefModel";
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
  /** For screenshots with fixed data; defaults to the current time. */
  now?: number;
};

/** Opening screen for the /adonis cockpit: canonical mark, composer, and clickable Morning Brief cards. */
export function EmptyState({ firstName, businessName, suggestions, onPick, disabled, composer, today, compact, contextLabel, now }: EmptyStateProps) {
  const briefCards = !compact && today ? buildMorningBrief(today, businessName) : [];
  const hasAttention = Boolean(today && (today.leadsWaiting > 0 || today.draftsToApprove > 0));

  return (
    <div className={compact ? "ax-hero ax-hero--compact" : "ax-hero"}>
      <div className="ax-mark" aria-hidden>
        <AdonisMark size={compact ? 22 : 26} pulse={hasAttention} />
      </div>
      {compact && contextLabel ? <div className="ax-ctx-pill">Context: {contextLabel}</div> : null}
      <h1 className="ax-hello">{compact ? "Ask Adonis" : greetingFor(now ?? Date.now(), firstName)}</h1>
      <p className="ax-sub">
        {compact
          ? `Working from ${contextLabel ? contextLabel.toLowerCase() : "this page"}${businessName ? ` for ${businessName}` : ""}. Nothing runs until you approve.`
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
