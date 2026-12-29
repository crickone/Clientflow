"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import {
  Activity,
  Calendar,
  CheckCircle2,
  ChevronRight,
  ClipboardCheck,
  MessageSquare,
  Phone,
  Receipt,
  Sparkles,
  Ticket,
} from "lucide-react";

import type { ClinicHomePayload } from "@/lib/clientapp/clinicHome";
import type { GroupName } from "@/lib/booking/treatmentGroups";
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

/**
 * Dedicated Health & Wellness Clinic Home screen:
 * 1. Smart Clinic Top Strip (Receipts, Ask, Check-in, Habits, Scans — zero bottom-tab overlap)
 * 2. Prominent Credits & Open/Unused Packages header card
 * 3. Next booked appointment banner (when scheduled)
 * 4. Category filter + Full-bleed Equipment Photo Card for every therapy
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
  const [selectedGroup, setSelectedGroup] = useState<"All" | GroupName>("All");

  const visibleTherapies = useMemo(() => {
    if (selectedGroup === "All") return clinic.therapies;
    return clinic.therapies.filter((t) => t.group === selectedGroup);
  }, [clinic.therapies, selectedGroup]);

  const { credits, nextAppointment } = clinic;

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

      {/* 4. Equipment & Therapy Cards */}
      {clinic.therapies.length > 0 && (
        <section style={{ display: "grid", gap: 10 }} aria-label="Therapies and equipment">
          <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 8 }}>
            <h2 className="la-display" style={{ margin: 0, fontSize: 20, color: "var(--text-primary)" }}>
              Therapies
            </h2>
            <span className="la-mono" style={{ fontSize: 11, color: "var(--text-tertiary)" }}>
              {visibleTherapies.length} {visibleTherapies.length === 1 ? "option" : "options"}
            </span>
          </div>

          {clinic.groups.length > 1 && (
            <div className="la-strip" role="tablist" aria-label="Filter therapies">
              {(["All", ...clinic.groups] as const).map((grp) => {
                const active = selectedGroup === grp;
                return (
                  <button
                    key={grp}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setSelectedGroup(grp)}
                    className={`la-chip la-press ${active ? "is-accent" : ""}`}
                  >
                    {grp}
                  </button>
                );
              })}
            </div>
          )}

          <div className="la-clinic-cards">
            {visibleTherapies.map((t) => {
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
          </div>
        </section>
      )}
    </div>
  );
}
