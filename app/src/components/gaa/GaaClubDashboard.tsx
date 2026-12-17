import Link from "next/link";
import { and, count, eq } from "drizzle-orm";
import { Calendar, Clock, CreditCard, Dumbbell, MapPin, Plus, Shield, Trophy, Users } from "lucide-react";

import { PageHeader } from "@/components/layout/PageHeader";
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
  const totalInjured = squads.reduce((sum, s) => sum + s.injuredCount, 0);

  const dateLine = new Date().toLocaleDateString("en-IE", {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: "Europe/Dublin",
  });

  return (
    <div className="app-page" style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <PageHeader
        title={clubName || "Club overview"}
        subtitle={dateLine}
        actions={
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <Link href="/squads" className="btn btn-ghost">
              <Shield size={15} />
              Squads
            </Link>
            <Link href="/fixtures" className="btn btn-primary">
              <Plus size={15} />
              Schedule fixture
            </Link>
          </div>
        }
      />

      {/* KPI Strip */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))", gap: 14 }}>
        <Link href="/squads" className="card" style={{ padding: 16, textDecoration: "none", color: "inherit" }}>
          <div style={{ fontSize: 12.5, color: "var(--muted)", marginBottom: 6 }}>Active squads</div>
          <div style={{ fontSize: 26, fontWeight: 700, color: "var(--ink)", fontVariantNumeric: "tabular-nums" }}>
            {squads.length}
          </div>
          <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 4 }}>
            {totalFit} fit{totalInjured > 0 ? ` · ${totalInjured} injured/out` : ""}
          </div>
        </Link>

        <Link href="/clients" className="card" style={{ padding: 16, textDecoration: "none", color: "inherit" }}>
          <div style={{ fontSize: 12.5, color: "var(--muted)", marginBottom: 6 }}>Club players</div>
          <div style={{ fontSize: 26, fontWeight: 700, color: "var(--ink)", fontVariantNumeric: "tabular-nums" }}>
            {totalPlayers}
          </div>
          <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 4 }}>Roster & player app accounts</div>
        </Link>

        <Link href="/fixtures" className="card" style={{ padding: 16, textDecoration: "none", color: "inherit" }}>
          <div style={{ fontSize: 12.5, color: "var(--muted)", marginBottom: 6 }}>Upcoming fixtures</div>
          <div style={{ fontSize: 26, fontWeight: 700, color: "var(--ink)", fontVariantNumeric: "tabular-nums" }}>
            {upcoming.length}
          </div>
          <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 4 }}>
            {upcoming[0] ? `Next: ${upcoming[0].date} ${upcoming[0].startTime}` : "None scheduled yet"}
          </div>
        </Link>

        <Link href="/memberships" className="card" style={{ padding: 16, textDecoration: "none", color: "inherit" }}>
          <div style={{ fontSize: 12.5, color: "var(--muted)", marginBottom: 6 }}>Club memberships</div>
          <div style={{ fontSize: 26, fontWeight: 700, color: "var(--ink)", fontVariantNumeric: "tabular-nums" }}>
            {activeMemberships}
          </div>
          <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 4 }}>Active paid memberships</div>
        </Link>
      </div>

      {/* Main 2-column grid: Upcoming fixtures & Squads */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))", gap: 18, alignItems: "start" }}>
        {/* Upcoming Fixtures & Pitch Training */}
        <div className="card" style={{ overflow: "hidden" }}>
          <div
            style={{
              padding: "14px 18px",
              borderBottom: "1px solid var(--hairline)",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
            }}
          >
            <div style={{ fontSize: 14.5, fontWeight: 600, color: "var(--ink)", display: "inline-flex", alignItems: "center", gap: 8 }}>
              <Trophy size={15} />
              Upcoming matches & pitch training
            </div>
            <Link href="/fixtures" style={{ fontSize: 12.5, color: "var(--accent)", textDecoration: "none" }}>
              View all →
            </Link>
          </div>

          {upcoming.length === 0 ? (
            <div style={{ padding: 28, textAlign: "center", fontSize: 13.5, color: "var(--muted)" }}>
              No upcoming matches or pitch sessions yet.{" "}
              <Link href="/fixtures" style={{ color: "var(--accent)" }}>
                Schedule your first fixture
              </Link>
              .
            </div>
          ) : (
            <div>
              {upcoming.map((ev) => (
                <div
                  key={ev.id}
                  style={{
                    padding: "12px 18px",
                    borderBottom: "1px solid var(--hairline)",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 12,
                    flexWrap: "wrap",
                  }}
                >
                  <div style={{ minWidth: 0 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: "var(--muted)", marginBottom: 2 }}>
                      <span
                        style={{
                          padding: "1px 7px",
                          borderRadius: 999,
                          fontWeight: 600,
                          background: ev.kind === "match" ? "rgba(59,130,246,0.14)" : "rgba(34,197,94,0.14)",
                          color: ev.kind === "match" ? "#60a5fa" : "#22c55e",
                        }}
                      >
                        {ev.kind === "match" ? "Match" : "Training"}
                      </span>
                      <span>{ev.squadName}</span>
                    </div>
                    <Link
                      href={`/fixtures/${ev.id}`}
                      style={{ fontSize: 14.5, fontWeight: 600, color: "var(--ink)", textDecoration: "none" }}
                    >
                      {ev.title}
                    </Link>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 10, fontSize: 12, color: "var(--muted)", marginTop: 3 }}>
                      <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                        <Calendar size={12} />
                        {ev.date}
                      </span>
                      <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                        <Clock size={12} />
                        {ev.startTime}
                      </span>
                      {ev.venueName && (
                        <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                          <MapPin size={12} />
                          {ev.venueName}
                        </span>
                      )}
                    </div>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <span style={{ fontSize: 12, color: "#22c55e", fontWeight: 600 }}>{ev.rsvpCounts.in} in</span>
                    <span style={{ fontSize: 12, color: "#ef4444" }}>{ev.rsvpCounts.out} out</span>
                    {ev.kind === "match" && (
                      <Link
                        href={`/fixtures/${ev.id}/team-sheet`}
                        className="btn btn-ghost"
                        style={{ fontSize: 12, padding: "4px 10px" }}
                      >
                        Team sheet
                      </Link>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Squads Overview */}
        <div className="card" style={{ overflow: "hidden" }}>
          <div
            style={{
              padding: "14px 18px",
              borderBottom: "1px solid var(--hairline)",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
            }}
          >
            <div style={{ fontSize: 14.5, fontWeight: 600, color: "var(--ink)", display: "inline-flex", alignItems: "center", gap: 8 }}>
              <Shield size={15} />
              Squads & panels
            </div>
            <Link href="/squads" style={{ fontSize: 12.5, color: "var(--accent)", textDecoration: "none" }}>
              Manage →
            </Link>
          </div>

          {squads.length === 0 ? (
            <div style={{ padding: 28, textAlign: "center", fontSize: 13.5, color: "var(--muted)" }}>
              No squads created yet.{" "}
              <Link href="/squads" style={{ color: "var(--accent)" }}>
                Create your first squad
              </Link>
              .
            </div>
          ) : (
            <div>
              {squads.map((s) => (
                <Link
                  key={s.id}
                  href={`/squads/${s.id}`}
                  style={{
                    padding: "12px 18px",
                    borderBottom: "1px solid var(--hairline)",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 12,
                    textDecoration: "none",
                    color: "inherit",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
                    <span
                      style={{
                        width: 32,
                        height: 32,
                        borderRadius: 9,
                        background: s.primaryColour || "#1d4ed8",
                        border: `2px solid ${s.secondaryColour || "#facc15"}`,
                        color: "#fff",
                        fontSize: 12,
                        fontWeight: 700,
                        display: "inline-flex",
                        alignItems: "center",
                        justifyContent: "center",
                        flexShrink: 0,
                      }}
                    >
                      {s.defaultFormat}
                    </span>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: 14, fontWeight: 600, color: "var(--ink)" }}>{s.name}</div>
                      <div style={{ fontSize: 12, color: "var(--muted)" }}>
                        {GAA_CODE_LABEL[s.code]}
                        {s.ageGroup ? ` · ${s.ageGroup}` : ""}
                      </div>
                    </div>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 12.5, flexShrink: 0 }}>
                    <span style={{ color: "var(--ink)", fontWeight: 500 }}>{s.memberCount} players</span>
                    {s.injuredCount > 0 && <span style={{ color: "#ef4444" }}>{s.injuredCount} injured</span>}
                  </div>
                </Link>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Quick shortcuts */}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
        <Link href="/workout" className="btn btn-ghost">
          <Dumbbell size={14} />
          Workouts, cardio & circuits
        </Link>
        <Link href="/clients" className="btn btn-ghost">
          <Users size={14} />
          Players & app invites
        </Link>
        <Link href="/memberships" className="btn btn-ghost">
          <CreditCard size={14} />
          Club memberships
        </Link>
      </div>
    </div>
  );
}
