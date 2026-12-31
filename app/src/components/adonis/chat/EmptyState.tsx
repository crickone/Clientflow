"use client";

import "./chat.css";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowRight, Check, ChevronDown, Search } from "lucide-react";
import { toast } from "sonner";

import { AdonisMark } from "@/components/ui/AdonisMark";
import { buildMorningBrief } from "@/lib/adonis/briefModel";
import {
  isSafeForBatchApprove,
  type ProactiveActionRecord,
} from "@/lib/adonis/proactiveModel";
import type { AdonisSuggestionGroup } from "@/lib/adonis/suggestionsModel";
import type { TodayCounts } from "@/lib/adonis/todayModel";
import { greetingFor } from "./history";

export type EmptyStateProps = {
  firstName: string | null;
  businessName: string;
  suggestions: string[];
  /** Categorised business-tailored prompt groups shown in the "More ideas" dropdown. */
  suggestionGroups?: AdonisSuggestionGroup[];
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
  /** Macro minimal Agents layout: centered title + composer + ONLY suggested ideas. */
  macro?: boolean;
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
  suggestionGroups = [],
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
  macro = false,
  now,
}: EmptyStateProps) {
  const [approvingId, setApprovingId] = useState<number | null>(null);
  const [moreOpen, setMoreOpen] = useState(false);
  const [activeGroup, setActiveGroup] = useState<string>("all");
  const [query, setQuery] = useState("");
  const menuRef = useRef<HTMLDivElement | null>(null);
  const briefCards = !compact && !macro && today ? buildMorningBrief(today, businessName) : [];
  const visibleUrgent = !compact && !macro ? urgentActions.slice(0, 2) : [];
  const hasAttention = Boolean(
    queueCount > 0 || (today && (today.leadsWaiting > 0 || today.draftsToApprove > 0)),
  );

  useEffect(() => {
    if (!moreOpen) return;
    const onDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMoreOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMoreOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [moreOpen]);

  const trimmedQuery = query.trim().toLowerCase();
  const filteredGroups = suggestionGroups
    .filter((g) => activeGroup === "all" || g.id === activeGroup)
    .map((g) => ({
      ...g,
      items: trimmedQuery
        ? g.items.filter(
            (item) =>
              item.label.toLowerCase().includes(trimmedQuery) ||
              item.prompt.toLowerCase().includes(trimmedQuery),
          )
        : g.items,
    }))
    .filter((g) => g.items.length > 0);

  function pickIdea(prompt: string) {
    setMoreOpen(false);
    setQuery("");
    onPick(prompt);
  }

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
    <div
      className={
        compact
          ? "ax-hero ax-hero--compact"
          : macro
            ? "ax-hero ax-hero--macro"
            : "ax-hero"
      }
    >
      {macro && !compact ? (
        <div className="ax-macro-heading">
          <span className="ax-macro-mark" aria-hidden>
            <AdonisMark size={26} />
          </span>
          <h1 className="ax-macro-title">What should we work on?</h1>
        </div>
      ) : (
        <div className="ax-hero-top">
          <div className="ax-mark" aria-hidden>
            <AdonisMark size={compact ? 20 : 22} pulse={hasAttention} />
          </div>
          {compact && contextLabel ? <div className="ax-ctx-pill">{contextLabel}</div> : null}
          <h1 className="ax-hello">{compact ? "Ask Adonis" : greetingFor(now ?? Date.now(), firstName)}</h1>
          <p className="ax-sub">
            {compact
              ? contextSubtitle
                ? `${contextSubtitle}. Adonis sees this record automatically.`
                : `Working from ${contextLabel ? contextLabel.toLowerCase() : "this page"}${businessName ? ` for ${businessName}` : ""}. Nothing runs until you approve.`
              : businessName
                ? `What would you like to get done for ${businessName}?`
                : "What would you like to get done today?"}
          </p>
        </div>
      )}

      {composer}

      {(suggestions.length > 0 || suggestionGroups.length > 0) && (
        <div className={macro && !compact ? "ax-sug-wrap ax-sug-wrap--macro" : "ax-sug-wrap"} ref={menuRef}>
          <div className="ax-sug">
            {suggestions.slice(0, 4).map((s) => (
              <button key={s} type="button" className="ax-sg" disabled={disabled} onClick={() => onPick(s)}>
                {s}
              </button>
            ))}
            {suggestionGroups.length > 0 && (
              <button
                type="button"
                className="ax-sg ax-sg--more"
                data-open={moreOpen ? "true" : undefined}
                disabled={disabled}
                aria-expanded={moreOpen}
                aria-haspopup="menu"
                onClick={() => setMoreOpen((v) => !v)}
              >
                <span>More ideas</span>
                <ChevronDown size={13} strokeWidth={2} className="ax-sg-chev" aria-hidden />
              </button>
            )}
          </div>

          {moreOpen && suggestionGroups.length > 0 && (
            <div className="ax-ideas-pop" role="menu" aria-label="More things you can ask Adonis">
              <div className="ax-ideas-top">
                <div className="ax-ideas-search">
                  <Search size={13} aria-hidden />
                  <input
                    type="text"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder={`Search ideas for ${businessName || "your business"}...`}
                    aria-label="Filter ideas"
                    autoFocus
                  />
                </div>
                <div className="ax-ideas-tabs" role="tablist" aria-label="Idea categories">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeGroup === "all"}
                    className="ax-ideas-tab"
                    data-active={activeGroup === "all" ? "true" : undefined}
                    onClick={() => setActiveGroup("all")}
                  >
                    All
                  </button>
                  {suggestionGroups.map((g) => (
                    <button
                      key={g.id}
                      type="button"
                      role="tab"
                      aria-selected={activeGroup === g.id}
                      className="ax-ideas-tab"
                      data-active={activeGroup === g.id ? "true" : undefined}
                      onClick={() => setActiveGroup(g.id)}
                    >
                      {g.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="ax-ideas-body">
                {filteredGroups.length === 0 ? (
                  <div className="ax-ideas-empty">No matching ideas — type anything in the box above.</div>
                ) : (
                  filteredGroups.map((g) => (
                    <div key={g.id} className="ax-ideas-group">
                      {activeGroup === "all" && <div className="ax-ideas-group-title">{g.label}</div>}
                      <div className="ax-ideas-items">
                        {g.items.map((item) => (
                          <button
                            key={item.label}
                            type="button"
                            role="menuitem"
                            className="ax-idea-item"
                            onClick={() => pickIdea(item.prompt)}
                          >
                            <span>{item.label}</span>
                            <ArrowRight size={12} className="ax-idea-arr" aria-hidden />
                          </button>
                        ))}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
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
