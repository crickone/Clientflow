import Link from "next/link";
import { and, count, eq } from "drizzle-orm";
import {
  ArrowUpRight,
  Calendar,
  Clock,
  CreditCard,
  Dumbbell,
  MapPin,
  Plus,
  Salad,
  Shield,
  Smartphone,
  Trophy,
  Users,
} from "lucide-react";

import { PageHeader } from "@/components/layout/PageHeader";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import {
  gaaSectionHeadStyle,
  gaaSurfaceStyle,
  JerseyCrest,
  LinkButton,
  StatusPill,
} from "@/components/gaa/gaaUi";
import { db } from "@/lib/db";
import { clientMemberships, clients } from "@/lib/db/schema";
import { GAA_CODE_LABEL } from "@/lib/gaa/model";
import { listGaaEvents, listSquads } from "@/lib/gaa/store";

export function GaaClubDashboard({ clubName }: { clubName: string }) {
  const squads = listSquads();
  const today = new Date().toISOString().slice(0, 10);
  const allEvents = listGaaEvents({ limit: 40 });
  const upcoming = allEvents
    .filter((e) => e.status === "scheduled" && e.date >= today)
    .sort((a, b) => `${a.date}${a.startTime}`.localeCompare(`${b.date}${b.startTime}`))
    .slice(0, 6);

  const totalPlayers = db.select({ n: count() }).from(clients).get()?.n ?? 0;
  const activeMemberships =
    db
      .select({ n: count() })
      .from(clientMemberships)
      .where(and(eq(clientMemberships.status, "active")))
      .get()?.n ?? 0;

  const totalFit = squads.reduce((sum, s) => sum + s.fitCount, 0);
  const totalDoubtful = squads.reduce((sum, s) => sum + s.doubtfulCount, 0);
  const totalInjured = squads.reduce((sum, s) => sum + s.injuredCount, 0);

  const dateLine = new Date().toLocaleDateString("en-IE", {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: "Europe/Dublin",
  });

  const kpis = [
    {
      href: "/squads",
      label: "Active squads",
      value: squads.length,
      detail:
        squads.length === 0
          ? "Set up your first panel"
          : `${totalFit} fit${totalDoubtful > 0 ? ` · ${totalDoubtful} doubtful` : ""}${totalInjured > 0 ? ` · ${totalInjured} out` : ""}`,
      icon: Shield,
    },
    {
      href: "/clients",
      label: "Club players",
      value: totalPlayers,
      detail: "Roster & Player App accounts",
      icon: Users,
    },
    {
      href: "/fixtures",
      label: "Upcoming fixtures",
      value: upcoming.length,
      detail: upcoming[0] ? `Next: ${upcoming[0].date} · ${upcoming[0].startTime}` : "No fixtures scheduled",
      icon: Trophy,
    },
    {
      href: "/memberships",
      label: "Club memberships",
      value: activeMemberships,
      detail: "Active Stripe memberships",
      icon: CreditCard,
    },
  ];

  return (
    <div className="app-page" style={{ display: "flex", flexDirection: "column", gap: 22 }}>
      <PageHeader
        title={clubName || "Club overview"}
        subtitle={dateLine}
        actions={
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <LinkButton href="/squads" variant="secondary" size="md">
              <Shield size={15} />
              Squads
            </LinkButton>
            <LinkButton href="/fixtures" variant="primary" size="md">
              <Plus size={15} />
              Schedule fixture
            </LinkButton>
          </div>
        }
      />

      {/* KPI Strip */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))", gap: 14 }}>
        {kpis.map((k) => {
          const Icon = k.icon;
          return (
            <Link key={k.label} href={k.href} style={{ textDecoration: "none", color: "inherit" }}>
              <Card interactive style={{ padding: "18px 20px", height: "100%", display: "flex", flexDirection: "column", gap: 12 }}>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                  <span style={{ fontSize: 13, fontWeight: 500, color: "var(--text-secondary)" }}>{k.label}</span>
                  <span
                    style={{
                      width: 30,
                      height: 30,
                      borderRadius: 8,
                      background: "var(--surface-2)",
                      border: "1px solid var(--hairline)",
                      color: "var(--text-secondary)",
                      display: "inline-flex",
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <Icon size={14} />
                  </span>
                </div>
                <div
                  className="tabular"
                  style={{ fontSize: 30, fontWeight: 600, letterSpacing: "-0.03em", color: "var(--text-primary)", lineHeight: 1 }}
                >
                  {k.value}
                </div>
                <div style={{ fontSize: 12.5, color: "var(--text-tertiary)", marginTop: "auto" }}>{k.detail}</div>
              </Card>
            </Link>
          );
        })}
      </div>

      {/* Main 2-column grid */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(360px, 1fr))", gap: 18, alignItems: "start" }}>
        {/* Upcoming Fixtures */}
        <section style={gaaSurfaceStyle}>
          <div style={gaaSectionHeadStyle}>
            <div style={{ display: "flex", alignItems: "center", gap: 9 }}>
              <Trophy size={16} style={{ color: "var(--accent-ink)" }} />
              <h2 style={{ margin: 0, fontSize: 15, fontWeight: 600, color: "var(--text-primary)" }}>
                Upcoming matches & pitch training
              </h2>
            </div>
            <Link
              href="/fixtures"
              style={{ fontSize: 13, fontWeight: 500, color: "var(--accent-ink)", textDecoration: "none", display: "inline-flex", alignItems: "center", gap: 4 }}
            >
              All fixtures
              <ArrowUpRight size={14} />
            </Link>
          </div>

          {upcoming.length === 0 ? (
            <div style={{ padding: 12 }}>
              <EmptyState
                icon={<Trophy size={26} strokeWidth={1.5} />}
                title="No fixtures scheduled"
                message="Add your upcoming matches and pitch training sessions so players can RSVP in the Player App."
                action={
                  <LinkButton href="/fixtures" variant="primary" size="sm">
                    <Plus size={14} />
                    Schedule fixture
                  </LinkButton>
                }
              />
            </div>
          ) : (
            <div>
              {upcoming.map((ev, idx) => (
                <div
                  key={ev.id}
                  style={{
                    padding: "14px 20px",
                    borderBottom: idx < upcoming.length - 1 ? "1px solid var(--hairline)" : "none",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 14,
                    flexWrap: "wrap",
                  }}
                >
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 5, flexWrap: "wrap" }}>
                      <StatusPill tone={ev.kind === "match" ? "info" : "success"}>
                        {ev.kind === "match" ? `Match · ${ev.homeAway}` : "Pitch training"}
                      </StatusPill>
                      <span style={{ fontSize: 12.5, color: "var(--text-secondary)", fontWeight: 500 }}>
                        {ev.squadName}
                      </span>
                    </div>
                    <Link
                      href={`/fixtures/${ev.id}`}
                      style={{ fontSize: 15, fontWeight: 600, color: "var(--text-primary)", textDecoration: "none", display: "block" }}
                    >
                      {ev.title}
                    </Link>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 12, fontSize: 12.5, color: "var(--text-tertiary)", marginTop: 4 }}>
                      <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                        <Calendar size={12.5} />
                        {ev.date}
                      </span>
                      <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                        <Clock size={12.5} />
                        {ev.startTime}
                        {ev.meetTime ? ` (meet ${ev.meetTime})` : ""}
                      </span>
                      {ev.venueName && (
                        <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                          <MapPin size={12.5} />
                          {ev.venueName}
                        </span>
                      )}
                    </div>
                  </div>

                  <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                    <div style={{ display: "flex", gap: 8, fontSize: 12.5, fontVariantNumeric: "tabular-nums" }}>
                      <span style={{ color: "var(--success)", fontWeight: 600 }}>{ev.rsvpCounts.in} in</span>
                      <span style={{ color: "var(--danger)" }}>{ev.rsvpCounts.out} out</span>
                    </div>
                    {ev.kind === "match" && (
                      <LinkButton href={`/fixtures/${ev.id}/team-sheet`} variant="secondary" size="sm">
                        <Shield size={13} />
                        Team sheet
                      </LinkButton>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Squads */}
        <section style={gaaSurfaceStyle}>
          <div style={gaaSectionHeadStyle}>
            <div style={{ display: "flex", alignItems: "center", gap: 9 }}>
              <Shield size={16} style={{ color: "var(--accent-ink)" }} />
              <h2 style={{ margin: 0, fontSize: 15, fontWeight: 600, color: "var(--text-primary)" }}>
                Squads & panels
              </h2>
            </div>
            <Link
              href="/squads"
              style={{ fontSize: 13, fontWeight: 500, color: "var(--accent-ink)", textDecoration: "none", display: "inline-flex", alignItems: "center", gap: 4 }}
            >
              Manage squads
              <ArrowUpRight size={14} />
            </Link>
          </div>

          {squads.length === 0 ? (
            <div style={{ padding: 12 }}>
              <EmptyState
                icon={<Shield size={26} strokeWidth={1.5} />}
                title="No squads set up yet"
                message="Create panels like Senior Hurling, Junior Football, or U21s to manage players and bulk-assign training."
                action={
                  <LinkButton href="/squads" variant="primary" size="sm">
                    <Plus size={14} />
                    Create squad
                  </LinkButton>
                }
              />
            </div>
          ) : (
            <div>
              {squads.map((s, idx) => (
                <Link
                  key={s.id}
                  href={`/squads/${s.id}`}
                  style={{
                    padding: "14px 20px",
                    borderBottom: idx < squads.length - 1 ? "1px solid var(--hairline)" : "none",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 12,
                    textDecoration: "none",
                    color: "inherit",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 12, minWidth: 0 }}>
                    <JerseyCrest
                      label={s.defaultFormat}
                      primaryColour={s.primaryColour}
                      secondaryColour={s.secondaryColour}
                      size={38}
                    />
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: 14.5, fontWeight: 600, color: "var(--text-primary)" }}>{s.name}</div>
                      <div style={{ fontSize: 12.5, color: "var(--text-tertiary)", marginTop: 2 }}>
                        {GAA_CODE_LABEL[s.code]}
                        {s.ageGroup ? ` · ${s.ageGroup}` : ""}
                        {s.season ? ` · ${s.season}` : ""}
                      </div>
                    </div>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, flexShrink: 0 }}>
                    <StatusPill tone="neutral">{s.memberCount} players</StatusPill>
                    {s.injuredCount > 0 && <StatusPill tone="danger">{s.injuredCount} out</StatusPill>}
                  </div>
                </Link>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Quick Club Shortcuts */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 12 }}>
        {[
          { href: "/workout", label: "Workouts, cardio & circuits", sub: "Build pitch & gym blocks", icon: Dumbbell },
          { href: "/nutrition", label: "Nutrition plans", sub: "Matchday & recovery fuel", icon: Salad },
          { href: "/my-app", label: "Player app & branding", sub: "Club crest, theme & invites", icon: Smartphone },
          { href: "/memberships", label: "Club memberships", sub: "Annual fees via Stripe", icon: CreditCard },
        ].map((item) => {
          const Icon = item.icon;
          return (
            <Link key={item.href} href={item.href} style={{ textDecoration: "none", color: "inherit" }}>
              <Card interactive style={{ padding: "14px 16px", display: "flex", alignItems: "center", gap: 12 }}>
                <span
                  style={{
                    width: 34,
                    height: 34,
                    borderRadius: 9,
                    background: "var(--accent-soft)",
                    color: "var(--accent-ink)",
                    display: "inline-flex",
                    alignItems: "center",
                    justifyContent: "center",
                    flexShrink: 0,
                  }}
                >
                  <Icon size={16} />
                </span>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 13.5, fontWeight: 600, color: "var(--text-primary)" }}>{item.label}</div>
                  <div style={{ fontSize: 12, color: "var(--text-tertiary)" }}>{item.sub}</div>
                </div>
              </Card>
            </Link>
          );
        })}
      </div>
    </div>
  );
}
