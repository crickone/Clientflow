"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { ArrowDown, ArrowRight, Check, Lock } from "lucide-react";

export type ActivatePlanId = "platform" | "platform_voice";

export interface ActivatePlanQuote {
  id: ActivatePlanId;
  name: string;
  eyebrow: string;
  featuredCap?: string;
  netFormatted: string;
  grossFormatted: string;
  vatLabel: string;
  highlights: string[];
}

export interface PlanComparisonRow {
  feature: string;
  platform: string;
  platformVoice: string;
}

interface ActivatePlanStageProps {
  tenantName: string;
  isAdmin: boolean;
  previewMode: boolean;
  nextChargeFormatted: string;
  plans: [ActivatePlanQuote, ActivatePlanQuote];
  defaultPlan: ActivatePlanId;
  comparisonRows: PlanComparisonRow[];
  onActivate: (planId: ActivatePlanId) => Promise<void>;
}

/**
 * Macro-inspired obsidian plan selection & activation stage:
 *   1. Full-viewport top fold with crisp headline, two selectable plan cards
 *      (highlighted white-capped recommended card), floating white CTA pill,
 *      and scroll-down arrow cue.
 *   2. Ultra-clean hairline comparison table detailing every included feature
 *      with direct Continue pill buttons at the bottom.
 */
export function ActivatePlanStage({
  tenantName,
  isAdmin,
  previewMode,
  nextChargeFormatted,
  plans,
  defaultPlan,
  comparisonRows,
  onActivate,
}: ActivatePlanStageProps) {
  const [selected, setSelected] = useState<ActivatePlanId>(defaultPlan);
  const [pending, start] = useTransition();

  const activePlan = plans.find((p) => p.id === selected) ?? plans[0];

  function submitPlan(planId: ActivatePlanId) {
    if (previewMode || !isAdmin) return;
    setSelected(planId);
    start(async () => {
      await onActivate(planId);
    });
  }

  return (
    <div className="actm-page">
      <section className="actm-hero">
        {previewMode && (
          <div className="actm-preview-pill">
            Preview mode (no live charge) · <Link href="/dashboard">Back to dashboard</Link>
          </div>
        )}

        <h1 className="actm-title">
          Activate {tenantName}.
        </h1>
        <p className="actm-sub">
          One flat monthly price with unlimited members, zero per-member fees, and cancel anytime.
        </p>

        <div className="actm-cards">
          {plans.map((plan) => {
            const isSelected = selected === plan.id;
            const isFeatured = Boolean(plan.featuredCap);
            return (
              <button
                key={plan.id}
                type="button"
                className={`actm-card${isFeatured ? " is-featured" : ""}${isSelected ? " is-selected" : ""}`}
                onClick={() => setSelected(plan.id)}
              >
                {plan.featuredCap && <div className="actm-card-cap">{plan.featuredCap}</div>}
                <div className="actm-card-body">
                  {!plan.featuredCap && <div className="actm-card-eyebrow">{plan.eyebrow}</div>}
                  <div className="actm-card-head">
                    <span className="actm-card-name">{plan.name}</span>
                    <span className="obw-radio" aria-hidden>
                      {isSelected && <span className="obw-radio-dot" />}
                    </span>
                  </div>
                  <div className="actm-price-row">
                    <span className="actm-price">{plan.netFormatted}</span>
                    <span className="actm-price-unit">/ month</span>
                  </div>
                  <div className="actm-price-vat">
                    {plan.grossFormatted} inc. {plan.vatLabel}
                  </div>
                  <ul className="actm-list">
                    {plan.highlights.map((h) => (
                      <li key={h}>
                        <Check size={13} strokeWidth={2.5} />
                        <span>{h}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </button>
            );
          })}
        </div>

        <div className="actm-cta-wrap">
          {previewMode ? (
            <Link href="/dashboard" className="obw-cta">
              Previewing {activePlan.name} ({activePlan.grossFormatted}) <ArrowRight size={16} />
            </Link>
          ) : isAdmin ? (
            <button
              type="button"
              className="obw-cta"
              onClick={() => submitPlan(selected)}
              disabled={pending}
            >
              {pending
                ? "Opening secure checkout..."
                : `Activate ${activePlan.name} · ${activePlan.grossFormatted}`}
              {!pending && <ArrowRight size={16} />}
            </button>
          ) : (
            <div className="actm-nonadmin">
              Only an account admin can activate billing. Ask your account owner to sign in and complete this step.
            </div>
          )}

          <p className="actm-fine">
            Then {activePlan.grossFormatted} on {nextChargeFormatted}, and the same day each month. Cancel anytime.
          </p>
          <p className="actm-lock">
            <Lock size={12} aria-hidden />
            Card handled securely by Stripe. We store only the last four digits.
          </p>
        </div>

        <a href="#compare-plans" className="actm-scroll" aria-label="Compare what is included">
          <ArrowDown size={16} />
        </a>
      </section>

      <section id="compare-plans" className="actm-compare">
        <div className="actm-compare-inner">
          <div className="actm-compare-eyebrow">Adonis Platform &amp; Voice AI</div>
          <h2 className="actm-compare-title">Choose what works for you.</h2>
          <p className="actm-compare-sub">
            Start with the full Adonis Platform covering bookings, memberships, Direct Debit, branded mobile app, and AI Content Studio. Add Voice AI whenever you want 24/7 AI phone reception and outbound lead calling.
          </p>

          <div className="actm-table-wrap">
            <table className="actm-table">
              <thead>
                <tr>
                  <th>What&rsquo;s included</th>
                  <th>
                    <div className="actm-th-name">{plans[0].name}</div>
                    <div className="actm-th-price">{plans[0].netFormatted}/mo + VAT</div>
                  </th>
                  <th>
                    <div className="actm-th-name">{plans[1].name}</div>
                    <div className="actm-th-price">{plans[1].netFormatted}/mo + VAT</div>
                  </th>
                </tr>
              </thead>
              <tbody>
                {comparisonRows.map((row) => (
                  <tr key={row.feature}>
                    <td className="actm-td-feat">{row.feature}</td>
                    <td>{row.platform}</td>
                    <td>{row.platformVoice}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td />
                  <td>
                    <button
                      type="button"
                      className="actm-pill-btn"
                      onClick={() => submitPlan("platform")}
                      disabled={pending || previewMode || !isAdmin}
                    >
                      Continue with {plans[0].name}
                    </button>
                  </td>
                  <td>
                    <button
                      type="button"
                      className="actm-pill-btn actm-pill-btn--solid"
                      onClick={() => submitPlan("platform_voice")}
                      disabled={pending || previewMode || !isAdmin}
                    >
                      Continue with {plans[1].name}
                    </button>
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      </section>
    </div>
  );
}
