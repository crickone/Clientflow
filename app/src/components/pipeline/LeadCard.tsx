"use client";

import { Sparkles, MessageCircle, PhoneCall } from "lucide-react";
import type { LeadWithSla } from "@/lib/leads";
import { Tooltip } from "@/components/ui/Tooltip";
import { slaTone } from "@/lib/pipeline/boardMetrics";
import { waitingMs as waitingFor } from "@/lib/firstContact/model";
import { initialsOf } from "@/lib/utils";
import { band, BAND_LABEL, NEXT_STEPS, type NextStep } from "@/lib/leadScoreModel";

export interface LeadCardProps {
  lead: LeadWithSla;
  now: number;
  onDraft: (id: number) => void;
  onWhatsApp: (id: number) => void;
  /** Opens Log a call / Schedule a call for this lead. */
  onCall?: (id: number) => void;
}

const SLA_HEX = { neutral: "var(--text-tertiary)", amber: "#d29922", red: "#f87171" } as const;

function waitLabel(ms: number): string {
  const m = Math.floor(ms / 60_000);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h`;
  return `${Math.floor(h / 24)}d`;
}

function formatSource(raw: string | null | undefined): string {
  if (!raw) return "";
  return raw.charAt(0).toUpperCase() + raw.slice(1);
}

/**
 * Clean Macro-style board card: two-row cadence with crisp lead name on top,
 * quiet single-line topic/status cue on bottom-left, hover-revealed quick
 * actions and compact circular initials monogram on bottom-right.
 */
export function LeadCard({ lead, now, onDraft, onWhatsApp, onCall }: LeadCardProps) {
  const name = [lead.firstName, lead.lastName].filter(Boolean).join(" ") || "Anonymous";
  const initials = initialsOf(lead.firstName ?? "?", lead.lastName ?? "") || "??";
  const role = lead.stage?.role ?? null;

  // Cards scored before the wording changed stored "asked to book" for an
  // unfinished checkout, which never asked for anything. Relabel on display.
  const hotLabel =
    lead.source === "checkout" && lead.hotReason === "asked to book"
      ? "Didn't finish paying"
      : lead.hotReason === "asked to book"
        ? "Ready to book or pay"
        : lead.hotReason
          ? lead.hotReason.charAt(0).toUpperCase() + lead.hotReason.slice(1)
          : null;

  const waitingMs = waitingFor({ ...lead, createdAtMs: lead.createdAt.getTime() }, now);
  const tone = waitingMs != null ? slaTone(waitingMs) : null;

  const scoreBand = lead.leadScore !== null ? band(lead.leadScore) : undefined;
  const nextLabel =
    lead.leadNextStep && lead.leadNextStep in NEXT_STEPS
      ? NEXT_STEPS[lead.leadNextStep as NextStep].label
      : null;

  // Prefer the single cleanest context label (therapy or campaign, falling back to source).
  const topic =
    (role === "engaged" && hotLabel) ||
    lead.therapyInterest ||
    lead.campaign ||
    formatSource(lead.source) ||
    "Lead";

  const cueTooltip = [
    scoreBand && lead.leadScore !== null ? `${BAND_LABEL[scoreBand]} lead (${lead.leadScore}/100)` : null,
    nextLabel ? `Next: ${nextLabel}` : null,
    lead.email || lead.phone || null,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <div className="leads-card" data-band={scoreBand} title={cueTooltip || undefined}>
      <div className="leads-card-top">
        <span className="leads-card-name">{name}</span>
        {tone && (
          <span
            className="leads-card-wait"
            style={{ color: SLA_HEX[tone] }}
            title={`Waiting ${waitLabel(waitingMs!)} for first reply`}
          >
            {waitLabel(waitingMs!)}
          </span>
        )}
      </div>

      <div className="leads-card-foot">
        <span className="leads-card-cue">
          <span
            className="leads-card-cue-dot"
            style={{
              background:
                role === "engaged" && hotLabel
                  ? "#d29922"
                  : scoreBand
                    ? "var(--band)"
                    : "var(--text-tertiary)",
            }}
          />
          <span className="leads-card-cue-text">{topic}</span>
        </span>

        <span className="leads-card-end">
          <span className="leads-card-actions">
            {onCall && (
              <Tooltip label="Log or schedule a call">
                <button
                  type="button"
                  aria-label="Log or schedule a call"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    onCall(lead.id);
                  }}
                  className="leads-card-act"
                >
                  <PhoneCall size={13} />
                </button>
              </Tooltip>
            )}
            <Tooltip label="AI draft">
              <button
                type="button"
                aria-label="AI draft"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  onDraft(lead.id);
                }}
                className="leads-card-act"
              >
                <Sparkles size={13} />
              </button>
            </Tooltip>
            {lead.phone && (
              <Tooltip label="WhatsApp">
                <button
                  type="button"
                  aria-label="WhatsApp"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    onWhatsApp(lead.id);
                  }}
                  className="leads-card-act"
                >
                  <MessageCircle size={13} />
                </button>
              </Tooltip>
            )}
          </span>
          <span className="leads-card-avatar" aria-hidden>
            {initials}
          </span>
        </span>
      </div>
    </div>
  );
}
