"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { Calendar, ChevronDown, ChevronRight, ChevronUp, Clock, Download, MapPin, Shield, Trophy } from "lucide-react";

import { GaaRsvpButtons } from "@/components/clientapp/GaaRsvpButtons";
import { Card, dayLabel } from "@/components/clientapp/ui";
import { GaaPitchBoard } from "@/components/gaa/GaaPitchBoard";
import { LinkButton, StatusPill } from "@/components/gaa/gaaUi";
import {
  firstSubSlotNumber,
  formatGaaScore,
  gaaMatchOutcome,
  venueMapsHref,
  type GaaRoleBadge,
} from "@/lib/gaa/model";
import type {
  ClientGaaEventView,
  ClientPublishedTeamSheetSummary,
  TeamSheetView,
} from "@/lib/gaa/store";

export type FixturesTab = "upcoming" | "sheets" | "results";

function selectionLabel(slotNumber: number, format: number, roleBadge: GaaRoleBadge | null): string {
  const firstSub = firstSubSlotNumber(format);
  const roleSuffix =
    roleBadge === "captain" ? " · Captain" : roleBadge === "vice_captain" ? " · Vice-Captain" : "";
  if (slotNumber >= firstSub) return `Named on bench · #${slotNumber}${roleSuffix}`;
  return `Starting lineup · #${slotNumber}${roleSuffix}`;
}

export function PlayerFixturesView({
  clientId,
  events,
  publishedSheets,
  standaloneSheets,
  mySquadNames,
  clubSquadCount,
  todayDate,
  initialTab,
}: {
  clientId: number;
  events: ClientGaaEventView[];
  publishedSheets: ClientPublishedTeamSheetSummary[];
  standaloneSheets: TeamSheetView[];
  mySquadNames: string[];
  clubSquadCount: number;
  todayDate: string;
  initialTab?: FixturesTab;
}) {
  const hasMySquad = mySquadNames.length > 0;
  const showScopeToggle = hasMySquad && clubSquadCount > 1;
  const [scope, setScope] = useState<"mine" | "club">(hasMySquad ? "mine" : "club");
  const [expandedStandaloneId, setExpandedStandaloneId] = useState<number | null>(null);

  const standaloneById = useMemo(
    () => new Map(standaloneSheets.map((s) => [s.id, s])),
    [standaloneSheets],
  );

  const scopedEvents = useMemo(
    () => (scope === "mine" && hasMySquad ? events.filter((e) => e.isMySquad) : events),
    [events, scope, hasMySquad],
  );

  const scopedSheets = useMemo(
    () => (scope === "mine" && hasMySquad ? publishedSheets.filter((s) => s.isMySquad) : publishedSheets),
    [publishedSheets, scope, hasMySquad],
  );

  const upcomingEvents = useMemo(
    () =>
      scopedEvents
        .filter((e) => (e.status === "scheduled" || e.status === "postponed") && e.date >= todayDate)
        .sort((a, b) => a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime)),
    [scopedEvents, todayDate],
  );

  const pastEvents = useMemo(
    () =>
      scopedEvents
        .filter((e) => e.status === "completed" || e.date < todayDate)
        .sort((a, b) => b.date.localeCompare(a.date) || b.startTime.localeCompare(a.startTime)),
    [scopedEvents, todayDate],
  );

  const resolvedDefaultTab: FixturesTab = useMemo(() => {
    if (initialTab) return initialTab;
    if (upcomingEvents.length > 0) return "upcoming";
    if (scopedSheets.length > 0) return "sheets";
    if (pastEvents.length > 0) return "results";
    return "upcoming";
  }, [initialTab, upcomingEvents.length, scopedSheets.length, pastEvents.length]);

  const [tab, setTab] = useState<FixturesTab>(resolvedDefaultTab);

  const tabs: Array<{ id: FixturesTab; label: string; count: number }> = [
    { id: "upcoming", label: "Upcoming", count: upcomingEvents.length },
    { id: "sheets", label: "Team sheets", count: scopedSheets.length },
    { id: "results", label: "Results", count: pastEvents.length },
  ];

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16, paddingBottom: 24 }}>
      <div>
        <h1
          style={{
            margin: 0,
            fontSize: 22,
            fontWeight: 700,
            color: "var(--text-primary)",
            letterSpacing: "-0.02em",
          }}
        >
          Fixtures &amp; team sheets
        </h1>
        <p style={{ margin: "4px 0 0", fontSize: 13.5, color: "var(--text-secondary)" }}>
          {hasMySquad
            ? mySquadNames.join(" · ")
            : "All club fixtures, pitch training, and published matchday lineups."}
        </p>
      </div>

      {/* Multi-squad scope pill (only when player is on a squad in a multi-squad club) */}
      {showScopeToggle && (
        <div style={{ display: "inline-flex", gap: 6, alignSelf: "flex-start" }}>
          {(
            [
              { id: "mine", label: "My squad" },
              { id: "club", label: "All club" },
            ] as const
          ).map((opt) => {
            const active = scope === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => setScope(opt.id)}
                style={{
                  padding: "5px 12px",
                  borderRadius: 999,
                  border: active ? "1px solid var(--accent-ring)" : "1px solid var(--hairline)",
                  background: active ? "var(--accent-soft)" : "var(--surface-1)",
                  color: active ? "var(--accent-ink)" : "var(--text-secondary)",
                  fontSize: 12.5,
                  fontWeight: active ? 600 : 500,
                  cursor: "pointer",
                  fontFamily: "inherit",
                }}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      )}

      {/* Primary Segmented Bar: Upcoming | Team sheets | Results */}
      <div
        role="tablist"
        aria-label="Fixtures view"
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
          gap: 4,
          padding: 4,
          borderRadius: "var(--radius-lg)",
          background: "var(--surface-1)",
          border: "1px solid var(--hairline)",
        }}
      >
        {tabs.map((item) => {
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setTab(item.id)}
              style={{
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                gap: 6,
                padding: "8px 6px",
                borderRadius: "var(--radius)",
                border: active ? "1px solid var(--hairline-strong)" : "1px solid transparent",
                background: active ? "var(--surface-2)" : "transparent",
                color: active ? "var(--text-primary)" : "var(--text-secondary)",
                fontSize: 13,
                fontWeight: active ? 600 : 500,
                cursor: "pointer",
                fontFamily: "inherit",
                whiteSpace: "nowrap",
                transition: "background 0.14s ease, color 0.14s ease",
              }}
            >
              <span>{item.label}</span>
              {item.count > 0 && (
                <span
                  style={{
                    fontSize: 11,
                    fontWeight: 600,
                    padding: "1px 6px",
                    borderRadius: 999,
                    background: active ? "var(--accent-soft)" : "var(--surface-2)",
                    color: active ? "var(--accent-ink)" : "var(--text-tertiary)",
                    fontVariantNumeric: "tabular-nums",
                  }}
                >
                  {item.count}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* ── UPCOMING FIXTURES & TRAINING ── */}
      {tab === "upcoming" && (
        upcomingEvents.length === 0 ? (
          <EmptyCard
            icon={<Trophy size={20} />}
            title="No upcoming fixtures scheduled"
            body={
              scopedSheets.length > 0
                ? "Check the Team sheets or Results tabs for published lineups and recent matches."
                : "When management schedules a match or pitch session, it will appear here with throw-in times, venue directions, and availability."
            }
          />
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            {upcomingEvents.map((ev) => (
              <FixtureCard key={ev.id} ev={ev} showRsvp={ev.isMySquad && ev.status === "scheduled"} />
            ))}
          </div>
        )
      )}

      {/* ── PUBLISHED TEAM SHEETS ── */}
      {tab === "sheets" && (
        scopedSheets.length === 0 ? (
          <EmptyCard
            icon={<Shield size={20} />}
            title="No published team sheets yet"
            body="Once management publishes a matchday lineup, the 1–15 pitch layout and substitutes bench will appear here."
          />
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            {scopedSheets.map((sheet) => {
              const standalone = sheet.eventId == null ? standaloneById.get(sheet.id) ?? null : null;
              const isExpanded = expandedStandaloneId === sheet.id;
              return (
                <Card key={sheet.id} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                    <span
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 7,
                        fontSize: 12.5,
                        fontWeight: 600,
                        color: "var(--text-primary)",
                      }}
                    >
                      <span
                        aria-hidden
                        style={{
                          width: 9,
                          height: 9,
                          borderRadius: 999,
                          background: sheet.primaryColour || "var(--accent)",
                          border: `1.5px solid ${sheet.secondaryColour || "rgba(255,255,255,0.28)"}`,
                          flexShrink: 0,
                        }}
                      />
                      {sheet.squadName}
                    </span>
                    <StatusPill tone="success" dot>
                      {sheet.format}-a-side
                    </StatusPill>
                  </div>

                  <div>
                    <div
                      style={{
                        fontSize: 16.5,
                        fontWeight: 600,
                        color: "var(--text-primary)",
                        letterSpacing: "-0.015em",
                      }}
                    >
                      {sheet.eventTitle ?? sheet.title}
                    </div>
                    {sheet.eventTitle && sheet.title && sheet.title !== sheet.eventTitle && (
                      <div style={{ fontSize: 12.5, color: "var(--text-secondary)", marginTop: 2 }}>
                        {sheet.title}
                      </div>
                    )}
                  </div>

                  <div
                    style={{
                      display: "flex",
                      flexWrap: "wrap",
                      gap: "6px 14px",
                      fontSize: 12.5,
                      color: "var(--text-secondary)",
                    }}
                  >
                    {sheet.eventDate && (
                      <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                        <Calendar size={13} style={{ color: "var(--text-tertiary)" }} />
                        {dayLabel(sheet.eventDate)}
                        {sheet.eventStartTime ? ` · ${sheet.eventStartTime}` : ""}
                      </span>
                    )}
                    {sheet.eventVenueName && (
                      <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                        <MapPin size={13} style={{ color: "var(--text-tertiary)" }} />
                        {sheet.eventVenueName}
                      </span>
                    )}
                    <span style={{ color: "var(--text-tertiary)" }}>
                      {sheet.starterCount} starters{sheet.subCount > 0 ? ` · ${sheet.subCount} subs` : ""}
                    </span>
                  </div>

                  {sheet.mySelectedSlot != null && (
                    <div
                      style={{
                        padding: "9px 12px",
                        borderRadius: "var(--radius)",
                        background: "var(--warning-soft)",
                        border: "1px solid rgba(229, 180, 73, 0.35)",
                        fontSize: 13,
                        fontWeight: 600,
                        color: "var(--text-primary)",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 8,
                      }}
                    >
                      <span>{selectionLabel(sheet.mySelectedSlot, sheet.format, sheet.myRoleBadge)}</span>
                      <StatusPill tone="warning">Selected</StatusPill>
                    </div>
                  )}

                  <div style={{ display: "grid", gridTemplateColumns: "1fr auto", gap: 8 }}>
                    {sheet.eventId != null ? (
                      <LinkButton
                        href={`/app/fixtures/${sheet.eventId}`}
                        variant="primary"
                        size="sm"
                        style={{ width: "100%", justifyContent: "center" }}
                      >
                        <Shield size={14} />
                        View 1–{sheet.format} lineup
                      </LinkButton>
                    ) : (
                      <button
                        type="button"
                        className="btn btn--primary btn--sm"
                        style={{ width: "100%", justifyContent: "center" }}
                        onClick={() => setExpandedStandaloneId(isExpanded ? null : sheet.id)}
                      >
                        <Shield size={14} />
                        {isExpanded ? "Hide lineup" : `View 1–${sheet.format} lineup`}
                        {isExpanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                      </button>
                    )}
                    <a
                      href={`/api/gaa/team-sheets/${sheet.id}/image?download=1`}
                      className="btn btn--secondary btn--sm"
                      style={{ textDecoration: "none" }}
                      title="Download PNG team sheet"
                    >
                      <Download size={13} />
                      Image
                    </a>
                  </div>

                  {standalone && isExpanded && (
                    <div style={{ paddingTop: 4 }}>
                      <GaaPitchBoard
                        format={standalone.format}
                        slots={standalone.slots}
                        primaryColour={standalone.primaryColour}
                        secondaryColour={standalone.secondaryColour}
                        squadName={standalone.squadName}
                        highlightClientId={clientId}
                        compact
                      />
                    </div>
                  )}
                </Card>
              );
            })}
          </div>
        )
      )}

      {/* ── PAST FIXTURES & RESULTS ── */}
      {tab === "results" && (
        pastEvents.length === 0 ? (
          <EmptyCard
            icon={<Calendar size={20} />}
            title="No past fixtures yet"
            body="Completed matches, final scores, and previous matchday team sheets will show up here."
          />
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            {pastEvents.map((ev) => (
              <FixtureCard key={ev.id} ev={ev} showRsvp={false} />
            ))}
          </div>
        )
      )}
    </div>
  );
}

function FixtureCard({ ev, showRsvp }: { ev: ClientGaaEventView; showRsvp: boolean }) {
  const maps = venueMapsHref(ev);
  const homeLabel = ev.homeAway === "home" ? "Home" : ev.homeAway === "away" ? "Away" : "Neutral";
  const ourScore = formatGaaScore(ev.ourGoals, ev.ourPoints);
  const oppScore = formatGaaScore(ev.oppGoals, ev.oppPoints);
  const outcome = gaaMatchOutcome({
    ourGoals: ev.ourGoals,
    ourPoints: ev.ourPoints,
    oppGoals: ev.oppGoals,
    oppPoints: ev.oppPoints,
  });

  return (
    <Card style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
          <StatusPill tone={ev.kind === "match" ? "accent" : "success"} dot>
            {ev.kind === "match" ? `Match · ${homeLabel}` : "Pitch training"}
          </StatusPill>
          {ev.status === "postponed" && <StatusPill tone="warning">Postponed</StatusPill>}
          {outcome && (
            <StatusPill tone={outcome === "win" ? "success" : outcome === "loss" ? "danger" : "neutral"}>
              {outcome === "win" ? "Win" : outcome === "loss" ? "Loss" : "Draw"}
            </StatusPill>
          )}
        </div>
        <span style={{ fontSize: 12.5, color: "var(--text-tertiary)", fontWeight: 500 }}>
          {ev.squadName}
        </span>
      </div>

      <div>
        <Link
          href={`/app/fixtures/${ev.id}`}
          style={{
            fontSize: 16.5,
            fontWeight: 600,
            color: "var(--text-primary)",
            textDecoration: "none",
            letterSpacing: "-0.015em",
            display: "block",
          }}
        >
          {ev.title}
        </Link>
        {ev.competition && (
          <div style={{ fontSize: 12.5, color: "var(--text-secondary)", marginTop: 2 }}>
            {ev.competition}
          </div>
        )}
      </div>

      {ourScore && oppScore && (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            padding: "9px 12px",
            borderRadius: "var(--radius)",
            background: "var(--surface-2)",
            border: "1px solid var(--hairline)",
            fontSize: 13.5,
            fontWeight: 600,
            color: "var(--text-primary)",
            fontVariantNumeric: "tabular-nums",
          }}
        >
          <span style={{ color: "var(--text-secondary)", fontWeight: 500 }}>Full-time</span>
          <span>
            {ourScore} – {oppScore}
          </span>
        </div>
      )}

      <div
        style={{
          display: "flex",
          flexDirection: "column",
          gap: 6,
          fontSize: 13,
          color: "var(--text-secondary)",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <Calendar size={14} style={{ color: "var(--text-tertiary)", flexShrink: 0 }} />
          <span style={{ color: "var(--text-primary)", fontWeight: 500 }}>{dayLabel(ev.date)}</span>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <Clock size={14} style={{ color: "var(--text-tertiary)", flexShrink: 0 }} />
          <span>
            {ev.kind === "match" ? `Throw-in ${ev.startTime}` : `Starts ${ev.startTime}`}
            {ev.meetTime ? ` · Meet ${ev.meetTime}` : ""}
          </span>
        </div>
        {ev.venueName && (
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <MapPin size={14} style={{ color: "var(--text-tertiary)", flexShrink: 0 }} />
            {maps ? (
              <a
                href={maps}
                target="_blank"
                rel="noreferrer"
                style={{ color: "var(--accent-ink)", textDecoration: "none" }}
              >
                {ev.venueName}
                {ev.venueEircode ? ` (${ev.venueEircode})` : ""}
              </a>
            ) : (
              <span>{ev.venueName}</span>
            )}
          </div>
        )}
      </div>

      {ev.mySelectedSlot != null && ev.publishedTeamSheetFormat && (
        <div
          style={{
            padding: "8px 11px",
            borderRadius: "var(--radius)",
            background: "var(--warning-soft)",
            border: "1px solid rgba(229, 180, 73, 0.35)",
            fontSize: 12.5,
            fontWeight: 600,
            color: "var(--text-primary)",
          }}
        >
          {selectionLabel(ev.mySelectedSlot, ev.publishedTeamSheetFormat, ev.myRoleBadge)}
        </div>
      )}

      {showRsvp && (
        <div style={{ borderTop: "1px solid var(--hairline)", paddingTop: 12 }}>
          <div style={{ fontSize: 12, color: "var(--text-tertiary)", marginBottom: 7 }}>
            Your availability
          </div>
          <GaaRsvpButtons eventId={ev.id} initialStatus={ev.myRsvp} initialReason={ev.myReason} />
        </div>
      )}

      <LinkButton
        href={`/app/fixtures/${ev.id}`}
        variant={ev.publishedTeamSheetId ? "primary" : "secondary"}
        size="sm"
        style={{ width: "100%", justifyContent: "center" }}
      >
        {ev.publishedTeamSheetId ? (
          <>
            <Shield size={14} />
            View 1–{ev.publishedTeamSheetFormat ?? 15} team sheet
          </>
        ) : (
          <>
            Fixture details
            <ChevronRight size={14} />
          </>
        )}
      </LinkButton>
    </Card>
  );
}

function EmptyCard({ icon, title, body }: { icon: React.ReactNode; title: string; body: string }) {
  return (
    <Card
      style={{
        padding: "32px 20px",
        textAlign: "center",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        gap: 8,
      }}
    >
      <span
        style={{
          width: 44,
          height: 44,
          borderRadius: 12,
          background: "var(--surface-2)",
          border: "1px solid var(--hairline)",
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
          color: "var(--text-tertiary)",
          marginBottom: 4,
        }}
      >
        {icon}
      </span>
      <div style={{ fontSize: 15, fontWeight: 600, color: "var(--text-primary)" }}>{title}</div>
      <p style={{ margin: 0, fontSize: 13, color: "var(--text-secondary)", maxWidth: 290, lineHeight: 1.5 }}>
        {body}
      </p>
    </Card>
  );
}
