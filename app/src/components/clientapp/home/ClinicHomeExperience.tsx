"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  Activity,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ClipboardCheck,
  MessageSquare,
  Phone,
  Receipt,
  Sparkles,
  Ticket,
  X,
} from "lucide-react";

import type { ClinicHomePayload } from "@/lib/clientapp/clinicHome";
import type { ClinicMassageBundleCard } from "@/lib/clientapp/clinicHomeModel";
import { dayLabel } from "@/components/clientapp/ui";

export interface ClinicQuickLink {
  key: string;
  href: string;
  label: string;
  count?: string;
  accent?: boolean;
  dot?: boolean;
  icon: "receipts" | "assistant" | "checkin" | "habits" | "scans";
}

function StripIcon({ icon }: { icon: ClinicQuickLink["icon"] }) {
  const p = { size: 13.5, strokeWidth: 1.75 };
  switch (icon) {
    case "receipts":
      return <Receipt {...p} />;
    case "assistant":
      return <MessageSquare {...p} />;
    case "checkin":
      return <ClipboardCheck {...p} />;
    case "habits":
      return <CheckCircle2 {...p} />;
    case "scans":
      return <Activity {...p} />;
  }
}

function MassagePickerSheet({
  open,
  onClose,
  bundle,
}: {
  open: boolean;
  onClose: () => void;
  bundle: ClinicMassageBundleCard;
}) {
  const [selectedId, setSelectedId] = useState<number>(() => bundle.options[0]?.id ?? 0);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open || bundle.options.length === 0) return null;

  const selected = bundle.options.find((o) => o.id === selectedId) ?? bundle.options[0]!;
  const isExternal = selected.ctaKind === "book" || selected.ctaKind === "call";

  return (
    <div
      className="la-sheet-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`Choose ${bundle.title.toLowerCase()}`}
      onClick={onClose}
    >
      <div className="la-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="la-sheet-head">
          <div style={{ minWidth: 0 }}>
            <div
              className="la-mono"
              style={{
                fontSize: 10.5,
                letterSpacing: "0.08em",
                textTransform: "uppercase",
                color: "var(--text-tertiary)",
              }}
            >
              {bundle.treatmentCount} treatments available
            </div>
            <h2 className="la-display" style={{ margin: "2px 0 0", fontSize: 21, color: "var(--text-primary)" }}>
              {bundle.title}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="la-press"
            style={{
              width: 34,
              height: 34,
              borderRadius: 8,
              border: "1px solid var(--hairline)",
              background: "var(--surface-1)",
              color: "var(--text-primary)",
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              cursor: "pointer",
            }}
          >
            <X size={17} strokeWidth={1.75} />
          </button>
        </div>

        <div className="la-sheet-body">
          {/* Massage dropdown selector */}
          <div style={{ display: "grid", gap: 6 }}>
            <label
              htmlFor="clinic-massage-select"
              className="la-mono"
              style={{
                fontSize: 10.5,
                fontWeight: 600,
                textTransform: "uppercase",
                letterSpacing: "0.07em",
                color: "var(--text-tertiary)",
              }}
            >
              Select treatment
            </label>
            <div style={{ position: "relative" }}>
              <select
                id="clinic-massage-select"
                value={selected.id}
                onChange={(e) => setSelectedId(Number(e.target.value))}
                style={{
                  width: "100%",
                  height: 44,
                  padding: "0 38px 0 13px",
                  borderRadius: "var(--radius-lg)",
                  border: "1px solid var(--hairline-strong)",
                  background: "var(--surface-1)",
                  color: "var(--text-primary)",
                  fontFamily: "inherit",
                  fontSize: 14,
                  fontWeight: 600,
                  appearance: "none",
                  WebkitAppearance: "none",
                  cursor: "pointer",
                }}
              >
                {bundle.options.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.name} · {opt.priceLabel}
                    {opt.creditsLeft > 0 ? ` (${opt.creditsLeft} left)` : ""}
                  </option>
                ))}
              </select>
              <ChevronDown
                size={16}
                strokeWidth={1.8}
                aria-hidden
                style={{
                  position: "absolute",
                  right: 12,
                  top: "50%",
                  transform: "translateY(-50%)",
                  color: "var(--text-secondary)",
                  pointerEvents: "none",
                }}
              />
            </div>
          </div>

          {/* Selected massage visual preview card */}
          <div className="la-therapy-card" style={{ minHeight: 176 }}>
            {selected.photoSrc && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={selected.photoSrc} alt={selected.baseName} className="la-therapy-photo" />
            )}
            <div className="la-therapy-scrim" aria-hidden />
            <div className="la-therapy-top">
              <span className="la-hero-badge">
                {selected.group} · {selected.durationLabel}
              </span>
              {selected.creditsLeft > 0 ? (
                <span className="la-hero-badge la-hero-badge--accent">
                  <Sparkles size={11} strokeWidth={2} />
                  {selected.hasUnusedCreditPack
                    ? `Unused · ${selected.creditsLeft} left`
                    : `${selected.creditsLeft} ${selected.creditsLeft === 1 ? "credit" : "credits"} left`}
                </span>
              ) : (
                <span className="la-hero-badge">{selected.priceLabel}</span>
              )}
            </div>
            <div className="la-therapy-bottom" style={{ marginTop: 22 }}>
              <div style={{ minWidth: 0, flex: 1 }}>
                <div className="la-display la-therapy-title">{selected.baseName}</div>
                <p className="la-therapy-desc">
                  {selected.description ?? `${selected.durationLabel} · ${selected.priceLabel}`}
                </p>
              </div>
            </div>
          </div>

          {/* Primary booking action for the selected massage */}
          {isExternal ? (
            <a
              href={selected.ctaHref}
              target={selected.ctaKind === "book" ? "_blank" : undefined}
              rel={selected.ctaKind === "book" ? "noopener noreferrer" : undefined}
              className="la-therapy-cta la-press"
              style={{ width: "100%", height: 44, fontSize: 13.5 }}
            >
              {selected.ctaKind === "call" && <Phone size={15} strokeWidth={2} />}
              <span>
                {selected.ctaLabel} · {selected.priceLabel}
              </span>
            </a>
          ) : (
            <Link
              href={selected.ctaHref}
              onClick={onClose}
              className="la-therapy-cta la-press"
              style={{ width: "100%", height: 44, fontSize: 13.5 }}
            >
              <span>
                {selected.ctaLabel} · {selected.priceLabel}
              </span>
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * Dedicated Health & Wellness Clinic Home screen:
 * 1. Smart Clinic Top Strip (Receipts, Ask, Check-in, Habits, Scans)
 * 2. Prominent Credits & Open/Unused Packages header card
 * 3. Next booked appointment banner (when scheduled)
 * 4. Individual Equipment Photo Cards (HBOT, Infrared, PEMF) + ONE unified Massage & Therapies card with dropdown selector
 */
export function ClinicHomeExperience({
  greetingText,
  dateLine,
  quickLinks,
  clinic,
}: {
  greetingText: string;
  dateLine: string;
  quickLinks: ClinicQuickLink[];
  clinic: ClinicHomePayload;
}) {
  const [massageOpen, setMassageOpen] = useState(false);

  const { credits, nextAppointment, therapies, massageBundle } = clinic;
  const totalCardCount = therapies.length + (massageBundle ? 1 : 0);

  return (
    <div style={{ display: "grid", gap: 14 }}>
      {/* 1. Smart Clinic Functional Strip */}
      {quickLinks.length > 0 && (
        <div className="la-strip" role="toolbar" aria-label="Quick actions">
          {quickLinks.map((q) => (
            <Link
              key={q.key}
              href={q.href}
              className={`la-chip la-press ${q.accent ? "is-accent" : ""}`}
            >
              {q.dot && <span className="la-chip-dot" aria-hidden />}
              <StripIcon icon={q.icon} />
              <span>{q.label}</span>
              {q.count && <span className="la-chip-count">{q.count}</span>}
            </Link>
          ))}
        </div>
      )}

      {/* 2. Top Credits & Open / Unused Packages Card */}
      <section className="la-clinic-credits" aria-label="Your credits and packages">
        <div className="la-clinic-credits-top">
          <div style={{ minWidth: 0 }}>
            <div className="la-mono la-clinic-date">{dateLine}</div>
            <h1 className="la-display la-clinic-greet">{greetingText}</h1>
          </div>
          <Link href="/app/membership" className="la-clinic-manage la-press">
            <span>Credits</span>
            <ChevronRight size={14} strokeWidth={1.8} />
          </Link>
        </div>

        <div className="la-clinic-balance">
          <div className="la-clinic-balance-main">
            <span className="la-mono la-clinic-balance-num">
              {credits.hasUnlimited ? "∞" : credits.totalCreditsLeft}
            </span>
            <div style={{ display: "grid", gap: 1 }}>
              <span className="la-clinic-balance-lbl">
                {credits.hasUnlimited
                  ? "Unlimited sessions active"
                  : credits.totalCreditsLeft === 1
                    ? "Session credit available"
                    : "Session credits available"}
              </span>
              <span className="la-clinic-balance-sub">
                {credits.openCount === 0
                  ? "No open packages right now"
                  : credits.unusedCount > 0
                    ? `${credits.openCount} open ${credits.openCount === 1 ? "package" : "packages"} · ${credits.unusedCount} unused`
                    : `${credits.openCount} open ${credits.openCount === 1 ? "package" : "packages"} ready to book`}
              </span>
            </div>
          </div>
        </div>

        {credits.packages.length > 0 && (
          <div className="la-clinic-packs">
            {credits.packages.map((pkg) => {
              const pct =
                pkg.unlimited || pkg.total <= 0
                  ? 100
                  : Math.round((pkg.remaining / pkg.total) * 100);
              return (
                <Link key={pkg.id} href="/app/membership" className="la-clinic-pack la-press">
                  <div className="la-clinic-pack-head">
                    <div style={{ display: "flex", alignItems: "center", gap: 7, minWidth: 0 }}>
                      <Ticket size={14} strokeWidth={1.75} style={{ color: "var(--accent-ink)", flexShrink: 0 }} />
                      <span className="la-clinic-pack-name">{pkg.name}</span>
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
                      {pkg.isUnused && (
                        <span className="la-mono la-clinic-tag la-clinic-tag--unused">Unused</span>
                      )}
                      <span className="la-mono la-clinic-tag">
                        {pkg.unlimited ? "Unlimited" : `${pkg.remaining}/${pkg.total} left`}
                      </span>
                    </div>
                  </div>
                  {!pkg.unlimited && (
                    <div className="la-clinic-pack-bar" aria-hidden>
                      <span style={{ width: `${Math.max(4, pct)}%` }} />
                    </div>
                  )}
                  <div className="la-clinic-pack-meta">
                    <span>
                      {pkg.isUnused
                        ? "Not started yet"
                        : pkg.unlimited
                          ? "Active pass"
                          : `${pkg.used} of ${pkg.total} used`}
                    </span>
                    {pkg.expiryDate && (
                      <span>
                        Valid until {dayLabel(pkg.expiryDate, { day: "numeric", month: "short", year: "numeric" })}
                      </span>
                    )}
                  </div>
                </Link>
              );
            })}
          </div>
        )}
      </section>

      {/* 3. Next Booked Clinic Appointment */}
      {nextAppointment && (
        <Link href="/app/concierge" className="la-goal-strip la-press">
          <span
            style={{
              width: 36,
              height: 36,
              borderRadius: 8,
              background: "var(--accent-soft)",
              border: "1px solid var(--accent-ring)",
              color: "var(--accent-ink)",
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              flexShrink: 0,
            }}
          >
            <Calendar size={16} strokeWidth={1.75} />
          </span>
          <div className="la-goal-copy">
            <div className="la-mono" style={{ fontSize: 10, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.07em", color: "var(--accent-ink)" }}>
              Next visit · {nextAppointment.status}
            </div>
            <div className="la-goal-title">
              {nextAppointment.therapyNames.length > 0 ? nextAppointment.therapyNames.join(" + ") : "Clinic appointment"}
            </div>
            <div className="la-goal-sub la-mono">
              {dayLabel(nextAppointment.date, { weekday: "short", day: "numeric", month: "short" })} · {nextAppointment.startTime}
              {clinic.upcomingCount > 1 ? ` · ${clinic.upcomingCount} upcoming` : ""}
            </div>
          </div>
          <ChevronRight size={16} strokeWidth={1.6} style={{ color: "var(--text-tertiary)", flexShrink: 0 }} />
        </Link>
      )}

      {/* 4. Equipment Cards + Single Massage & Therapies Card */}
      {totalCardCount > 0 && (
        <section style={{ display: "grid", gap: 10 }} aria-label="Therapies and equipment">
          <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 8 }}>
            <h2 className="la-display" style={{ margin: 0, fontSize: 20, color: "var(--text-primary)" }}>
              Therapies
            </h2>
            <span className="la-mono" style={{ fontSize: 11, color: "var(--text-tertiary)" }}>
              {totalCardCount} {totalCardCount === 1 ? "room" : "rooms & therapies"}
            </span>
          </div>

          <div className="la-clinic-cards">
            {therapies.map((t) => {
              const isExternal = t.ctaKind === "book" || t.ctaKind === "call";
              return (
                <article key={t.key} className="la-therapy-card">
                  {t.photoSrc && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={t.photoSrc} alt={t.name} className="la-therapy-photo" loading="lazy" />
                  )}
                  <div className="la-therapy-scrim" aria-hidden />

                  <div className="la-therapy-top">
                    <span className="la-hero-badge">
                      {t.group} · {t.durationLabel}
                    </span>
                    {t.creditsLeft > 0 ? (
                      <span className="la-hero-badge la-hero-badge--accent">
                        <Sparkles size={11} strokeWidth={2} />
                        {t.hasUnusedCreditPack
                          ? `Unused · ${t.creditsLeft} left`
                          : `${t.creditsLeft} ${t.creditsLeft === 1 ? "credit" : "credits"} left`}
                      </span>
                    ) : (
                      <span className="la-hero-badge">{t.priceLabel}</span>
                    )}
                  </div>

                  <div className="la-therapy-bottom">
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <h3 className="la-display la-therapy-title">{t.name}</h3>
                      {t.description ? (
                        <p className="la-therapy-desc">{t.description}</p>
                      ) : (
                        <p className="la-therapy-desc">
                          {t.durationLabel} · {t.priceLabel}
                        </p>
                      )}
                    </div>

                    {isExternal ? (
                      <a
                        href={t.ctaHref}
                        target={t.ctaKind === "book" ? "_blank" : undefined}
                        rel={t.ctaKind === "book" ? "noopener noreferrer" : undefined}
                        className="la-therapy-cta la-press"
                      >
                        {t.ctaKind === "call" && <Phone size={13} strokeWidth={2} />}
                        <span>{t.ctaLabel}</span>
                      </a>
                    ) : (
                      <Link href={t.ctaHref} className="la-therapy-cta la-press">
                        <span>{t.ctaLabel}</span>
                      </Link>
                    )}
                  </div>
                </article>
              );
            })}

            {massageBundle && (
              <button
                type="button"
                onClick={() => setMassageOpen(true)}
                className="la-therapy-card la-press"
                style={{ width: "100%", textAlign: "left", cursor: "pointer", fontFamily: "inherit" }}
              >
                {massageBundle.photoSrc && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={massageBundle.photoSrc} alt={massageBundle.title} className="la-therapy-photo" loading="lazy" />
                )}
                <div className="la-therapy-scrim" aria-hidden />

                <div className="la-therapy-top">
                  <span className="la-hero-badge">
                    {massageBundle.treatmentCount} Treatments
                  </span>
                  {massageBundle.creditsLeft > 0 ? (
                    <span className="la-hero-badge la-hero-badge--accent">
                      <Sparkles size={11} strokeWidth={2} />
                      {massageBundle.hasUnusedCreditPack
                        ? `Unused · ${massageBundle.creditsLeft} left`
                        : `${massageBundle.creditsLeft} ${massageBundle.creditsLeft === 1 ? "credit" : "credits"} left`}
                    </span>
                  ) : (
                    <span className="la-hero-badge">{massageBundle.priceLabel}</span>
                  )}
                </div>

                <div className="la-therapy-bottom">
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <h3 className="la-display la-therapy-title">{massageBundle.title}</h3>
                    <p className="la-therapy-desc">{massageBundle.subtitle}</p>
                  </div>
                  <span className="la-therapy-cta">
                    <span>Choose</span>
                    <ChevronRight size={14} strokeWidth={2} />
                  </span>
                </div>
              </button>
            )}
          </div>
        </section>
      )}

      {massageBundle && (
        <MassagePickerSheet
          open={massageOpen}
          onClose={() => setMassageOpen(false)}
          bundle={massageBundle}
        />
      )}
    </div>
  );
}
