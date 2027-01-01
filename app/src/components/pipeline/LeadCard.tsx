"use client";

import { Sparkles, MessageCircle, PhoneCall } from "lucide-react";
import type { LeadWithSla } from "@/lib/leads";
import { Tooltip } from "@/components/ui/Tooltip";
import { slaTone, isStale } from "@/lib/pipeline/boardMetrics";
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
 * Macro-style minimal board card: crisp name, one quiet metadata line,
 * subtle status/next-step cue on bottom left, hover-revealed quick actions
 * and a compact circular monogram on bottom right.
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

  const msInStage = now - lead.updatedAt.getTime();
  const stale = isStale(msInStage, role);
  const staleDays = Math.floor(msInStage / 86_400_000);

  const scoreBand = lead.leadScore !== null ? band(lead.leadScore) : undefined;
  const nextLabel =
    lead.leadNextStep && lead.leadNextStep in NEXT_STEPS
      ? NEXT_STEPS[lead.leadNextStep as NextStep].label
      : null;

  const metaParts = [lead.therapyInterest || lead.campaign, lead.email || lead.phone].filter(Boolean);
  const metaLine = metaParts.join(" · ");

  const scoreTitle =
    scoreBand && lead.leadScore !== null
      ? `${BAND_LABEL[scoreBand]} lead · score ${lead.leadScore}/100${nextLabel ? ` · ${nextLabel}` : ""}`
      : undefined;

  return (
    <div className="leads-card" data-band={scoreBand}>
      <div className="leads-card-top">
        <span className="leads-card-name">{name}</span>
        {tone ? (
          <span
            className="leads-card-wait"
            style={{ color: SLA_HEX[tone] }}
            title={`Waiting ${waitLabel(waitingMs!)} for first reply`}
          >
            {waitLabel(waitingMs!)}
          </span>
        ) : stale ? (
          <span
            className="leads-card-stale"
            title={`${staleDays}d in ${lead.stage?.name ?? "this stage"}`}
          />
        ) : null}
      </div>

      {metaLine && <div className="leads-card-meta">{metaLine}</div>}

      <div className="leads-card-foot">
        <span className="leads-card-cue" title={scoreTitle}>
          {role === "engaged" && hotLabel ? (
            <>
              <span className="leads-card-cue-dot" style={{ background: "#d29922" }} />
              <span>{hotLabel}</span>
            </>
          ) : nextLabel ? (
            <>
              <span className="leads-card-cue-dot" style={{ background: scoreBand ? "var(--band)" : "var(--text-tertiary)" }} />
              <span>{nextLabel}</span>
            </>
          ) : (
            <span>{formatSource(lead.source) || "Lead"}</span>
          )}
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
