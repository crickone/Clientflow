"use client";

import { Suspense, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, ArrowRight, Building2, Check, Dumbbell, Layers, Sparkles, Upload } from "lucide-react";
import { toast } from "sonner";

import type { IntegrationTile } from "@/lib/onboarding/connections";
import type { RegionPresetId } from "@/lib/locale/region";
import type { SchedulingMode, VenueType } from "@/lib/settings";
import {
  completeOnboardingAction,
  saveOnboardingVenueAction,
} from "@/app/onboarding/actions";
import { ConnectionsGrid } from "./ConnectionsGrid";

export type OnboardingStep = "venue" | "tools" | "members";

interface OnboardingWizardProps {
  initialStep: OnboardingStep;
  initialBusinessName: string;
  initialVenueType: VenueType;
  initialSchedulingMode: SchedulingMode;
  initialRegionPreset: RegionPresetId;
  tiles: IntegrationTile[];
}

const VENUE_CARDS: Array<{
  id: string;
  title: string;
  subtitle: string;
  venueType: VenueType;
  schedulingMode: SchedulingMode;
  badge?: string;
}> = [
  {
    id: "gym",
    title: "Gym or Studio",
    subtitle: "Group classes, SGPT, coaching, and recurring memberships",
    venueType: "gym",
    schedulingMode: "timetable",
  },
  {
    id: "clinic",
    title: "Wellness or Recovery Clinic",
    subtitle: "1-to-1 treatments, rooms, equipment, and session bundles",
    venueType: "clinic",
    schedulingMode: "appointments",
  },
  {
    id: "hybrid",
    title: "Hybrid Gym + Recovery",
    subtitle: "Both group class timetables and 1-to-1 recovery or therapy rooms in one app",
    venueType: "gym",
    schedulingMode: "hybrid",
    badge: "Hybrid",
  },
  {
    id: "gaa",
    title: "Sports or GAA Club",
    subtitle: "Squads, fixtures, training sessions, and player conditioning",
    venueType: "gaa_club",
    schedulingMode: "timetable",
  },
];

const REGIONS: Array<{ id: RegionPresetId; flag: string; label: string; meta: string }> = [
  { id: "IE", flag: "🇮🇪", label: "Ireland", meta: "EUR (€) · SEPA Direct Debit · 23% VAT" },
  { id: "UK", flag: "🇬🇧", label: "United Kingdom", meta: "GBP (£) · Bacs Direct Debit · 20% VAT" },
  { id: "EU", flag: "🇪🇺", label: "Europe", meta: "EUR (€) · SEPA Direct Debit · 19% VAT" },
  { id: "US_EAST", flag: "🇺🇸", label: "US (East)", meta: "USD ($) · America/New_York" },
  { id: "US_WEST", flag: "🇺🇸", label: "US (West)", meta: "USD ($) · America/Los_Angeles" },
  { id: "AU", flag: "🇦🇺", label: "Australia", meta: "AUD (A$) · 10% GST" },
  { id: "AE", flag: "🇦🇪", label: "UAE", meta: "AED · 5% VAT" },
];

function initialVenueCardId(venueType: VenueType, schedulingMode: SchedulingMode): string {
  if (venueType === "gaa_club") return "gaa";
  if (schedulingMode === "hybrid") return "hybrid";
  if (venueType === "gym" || schedulingMode === "timetable") return "gym";
  return "clinic";
}

export function OnboardingWizard({
  initialStep,
  initialBusinessName,
  initialVenueType,
  initialSchedulingMode,
  initialRegionPreset,
  tiles,
}: OnboardingWizardProps) {
  const router = useRouter();
  const [step, setStep] = useState<OnboardingStep>(initialStep);
  const [businessName, setBusinessName] = useState(initialBusinessName);
  const [venueCardId, setVenueCardId] = useState(() =>
    initialVenueCardId(initialVenueType, initialSchedulingMode),
  );
  const [regionPreset, setRegionPreset] = useState<RegionPresetId>(initialRegionPreset);
  const [importChoice, setImportChoice] = useState<"import" | "fresh">("fresh");
  const [pending, start] = useTransition();

  const connectedCount = tiles.filter((t) => t.connected).length;
  const stepIndex = step === "venue" ? 0 : step === "tools" ? 1 : 2;

  function goBack() {
    if (step === "members") {
      setStep("tools");
      router.replace("/onboarding?step=tools", { scroll: false });
      return;
    }
    if (step === "tools") {
      setStep("venue");
      router.replace("/onboarding?step=venue", { scroll: false });
      return;
    }
    router.push("/dashboard");
  }

  function skipSetup() {
    start(async () => {
      await completeOnboardingAction();
      router.push("/dashboard?welcome=1");
      router.refresh();
    });
  }

  function handleVenueContinue() {
    const selected = VENUE_CARDS.find((c) => c.id === venueCardId) ?? VENUE_CARDS[0]!;
    start(async () => {
      const res = await saveOnboardingVenueAction({
        businessName,
        venueType: selected.venueType,
        schedulingMode: selected.schedulingMode,
        regionPresetId: regionPreset,
      });
      if (!res.ok) {
        toast.error("Could not save workspace details.");
        return;
      }
      setStep("tools");
      router.replace("/onboarding?step=tools", { scroll: false });
    });
  }

  function handleToolsContinue() {
    setStep("members");
    router.replace("/onboarding?step=members", { scroll: false });
  }

  function handleFinish() {
    start(async () => {
      await completeOnboardingAction();
      if (importChoice === "import") {
        router.push("/clients/import");
      } else {
        router.push("/dashboard?welcome=1");
      }
      router.refresh();
    });
  }

  return (
    <div className="obw-stage">
      <header className="obw-topbar">
        <button
          type="button"
          className="obw-back"
          onClick={goBack}
          aria-label={step === "venue" ? "Back to Adonis" : "Previous step"}
        >
          <ArrowLeft size={18} />
        </button>

        <nav className="obw-progress" aria-label="Onboarding steps">
          {(["venue", "tools", "members"] as const).map((s, idx) => (
            <button
              key={s}
              type="button"
              className={`obw-dot${idx === stepIndex ? " is-active" : ""}${idx < stepIndex ? " is-done" : ""}`}
              onClick={() => {
                setStep(s);
                router.replace(`/onboarding?step=${s}`, { scroll: false });
              }}
              aria-label={`Step ${idx + 1}`}
              aria-current={idx === stepIndex ? "step" : undefined}
            />
          ))}
        </nav>

        <button type="button" className="obw-skip" onClick={skipSetup} disabled={pending}>
          Skip for now
        </button>
      </header>

      <main className="obw-main">
        {step === "venue" && (
          <section className="obw-section obw-section--venue">
            <h1 className="obw-title">Set up your workspace.</h1>
            <p className="obw-subtitle">
              We tailor bookings, terminology, currency, and Direct Debit schemes around how your business operates.
            </p>

            <div className="obw-field">
              <label htmlFor="obw-business-name" className="obw-label">
                Business name
              </label>
              <input
                id="obw-business-name"
                type="text"
                value={businessName}
                onChange={(e) => setBusinessName(e.target.value)}
                placeholder="e.g. Inspire Health & Fitness"
                className="obw-input"
              />
            </div>

            <div className="obw-field">
              <span className="obw-label">Business model</span>
              <div className="obw-cards-2">
                {VENUE_CARDS.map((card) => {
                  const selected = venueCardId === card.id;
                  const Icon =
                    card.id === "gym"
                      ? Dumbbell
                      : card.id === "hybrid"
                        ? Layers
                        : card.id === "clinic"
                          ? Sparkles
                          : Building2;
                  return (
                    <button
                      key={card.id}
                      type="button"
                      className={`obw-choice${selected ? " is-selected" : ""}`}
                      onClick={() => setVenueCardId(card.id)}
                    >
                      <div className="obw-choice-head">
                        <span className="obw-choice-icon">
                          <Icon size={16} />
                        </span>
                        <span className="obw-radio" aria-hidden>
                          {selected && <span className="obw-radio-dot" />}
                        </span>
                      </div>
                      <div className="obw-choice-title">{card.title}</div>
                      <div className="obw-choice-sub">{card.subtitle}</div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="obw-field">
              <span className="obw-label">Country, currency &amp; VAT</span>
              <div className="obw-regions">
                {REGIONS.map((r) => {
                  const selected = regionPreset === r.id;
                  return (
                    <button
                      key={r.id}
                      type="button"
                      className={`obw-region${selected ? " is-selected" : ""}`}
                      onClick={() => setRegionPreset(r.id)}
                    >
                      <span className="obw-region-flag" aria-hidden>
                        {r.flag}
                      </span>
                      <span className="obw-region-text">
                        <span className="obw-region-name">{r.label}</span>
                        <span className="obw-region-meta">{r.meta}</span>
                      </span>
                      {selected && (
                        <span className="obw-region-check" aria-hidden>
                          <Check size={13} strokeWidth={3} />
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          </section>
        )}

        {step === "tools" && (
          <section className="obw-section obw-section--tools">
            <h1 className="obw-title">Connect your tools.</h1>
            <p className="obw-subtitle">
              {connectedCount > 0
                ? `${connectedCount} ${connectedCount === 1 ? "integration" : "integrations"} connected. Add more below or continue anytime.`
                : "Click any tool to connect in one step. You can add or change integrations anytime in Settings."}
            </p>
            <Suspense fallback={null}>
              <ConnectionsGrid tiles={tiles} variant="stage" showSearch />
            </Suspense>
          </section>
        )}

        {step === "members" && (
          <section className="obw-section obw-section--members">
            <h1 className="obw-title">Bring in your members.</h1>
            <p className="obw-subtitle">
              Switching from LegitFit, TeamUp, Glofox, or Mindbody? Import your client list in seconds, or jump straight into your workspace.
            </p>

            <div className="obw-cards-2 obw-cards-2--tall">
              <button
                type="button"
                className={`obw-choice obw-choice--plan${importChoice === "fresh" ? " is-selected" : ""}`}
                onClick={() => setImportChoice("fresh")}
              >
                <div className="obw-choice-head">
                  <span className="obw-choice-eyebrow">Fastest start</span>
                  <span className="obw-radio" aria-hidden>
                    {importChoice === "fresh" && <span className="obw-radio-dot" />}
                  </span>
                </div>
                <div className="obw-choice-big">Go straight to Adonis</div>
                <div className="obw-choice-sub">
                  Open your dashboard right away. Add members manually, share booking links, or import a CSV later.
                </div>
                <ul className="obw-ticks">
                  <li>
                    <Check size={13} /> Workspace ready immediately
                  </li>
                  <li>
                    <Check size={13} /> Import anytime from Members
                  </li>
                </ul>
              </button>

              <button
                type="button"
                className={`obw-choice obw-choice--plan obw-choice--featured${importChoice === "import" ? " is-selected" : ""}`}
                onClick={() => setImportChoice("import")}
              >
                <div className="obw-choice-cap">Zero-downtime migration</div>
                <div className="obw-choice-inner">
                  <div className="obw-choice-head">
                    <span className="obw-choice-eyebrow">
                      <Upload size={13} /> CSV Importer
                    </span>
                    <span className="obw-radio" aria-hidden>
                      {importChoice === "import" && <span className="obw-radio-dot" />}
                    </span>
                  </div>
                  <div className="obw-choice-big">Import existing members</div>
                  <div className="obw-choice-sub">
                    Upload your export from LegitFit, TeamUp, Glofox, or Mindbody with automatic column matching.
                  </div>
                  <ul className="obw-ticks">
                    <li>
                      <Check size={13} /> Preserves renewal dates and plans
                    </li>
                    <li>
                      <Check size={13} /> Ready for 1-click Stripe or Direct Debit invites
                    </li>
                  </ul>
                </div>
              </button>
            </div>
          </section>
        )}
      </main>

      <div className="obw-footer">
        {step === "venue" && (
          <button
            type="button"
            className="obw-cta"
            onClick={handleVenueContinue}
            disabled={pending}
          >
            {pending ? "Saving..." : "Continue"} <ArrowRight size={16} />
          </button>
        )}
        {step === "tools" && (
          <button
            type="button"
            className="obw-cta"
            onClick={handleToolsContinue}
            disabled={pending}
          >
            Continue <ArrowRight size={16} />
          </button>
        )}
        {step === "members" && (
          <button
            type="button"
            className="obw-cta"
            onClick={handleFinish}
            disabled={pending}
          >
            {pending
              ? "Opening..."
              : importChoice === "import"
                ? "Open CSV Importer"
                : "Launch Adonis"}{" "}
            <ArrowRight size={16} />
          </button>
        )}
      </div>
    </div>
  );
}
