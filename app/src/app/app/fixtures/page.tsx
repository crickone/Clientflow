import Link from "next/link";
import { Calendar, ChevronRight, Clock, MapPin, Shield, Trophy } from "lucide-react";

import { GaaRsvpButtons } from "@/components/clientapp/GaaRsvpButtons";
import { Card, dayLabel } from "@/components/clientapp/ui";
import { LinkButton, StatusPill } from "@/components/gaa/gaaUi";
import { requireClientPage } from "@/lib/clientAuth";
import { venueMapsHref } from "@/lib/gaa/model";
import { listClientGaaEvents, listClientSquads } from "@/lib/gaa/store";

export const dynamic = "force-dynamic";

export default async function PlayerFixturesPage() {
  const { clientId } = requireClientPage();
  const squads = listClientSquads(clientId);
  const events = listClientGaaEvents(clientId, 40);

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
          Fixtures & training
        </h1>
        <p style={{ margin: "4px 0 0", fontSize: 13.5, color: "var(--text-secondary)" }}>
          {squads.length > 0
            ? `Squads: ${squads.map((s) => s.name).join(" · ")}`
            : "Matches, pitch training, availability, and published team sheets."}
        </p>
      </div>

      {events.length === 0 ? (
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
            <Trophy size={20} />
          </span>
          <div style={{ fontSize: 15, fontWeight: 600, color: "var(--text-primary)" }}>
            No upcoming fixtures yet
          </div>
          <p style={{ margin: 0, fontSize: 13, color: "var(--text-secondary)", maxWidth: 280, lineHeight: 1.5 }}>
            When management schedules a match or pitch session for your squad, it will appear here so you can confirm availability in one tap.
          </p>
        </Card>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          {events.map((ev) => {
            const maps = venueMapsHref(ev);
            const homeLabel =
              ev.homeAway === "home" ? "Home" : ev.homeAway === "away" ? "Away" : "Neutral";
            return (
              <Card
                key={ev.id}
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: 12,
                }}
              >
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                  <StatusPill tone={ev.kind === "match" ? "accent" : "success"} dot>
                    {ev.kind === "match" ? `Match · ${homeLabel}` : "Pitch training"}
                  </StatusPill>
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
                    <span style={{ color: "var(--text-primary)", fontWeight: 500 }}>
                      {dayLabel(ev.date)}
                    </span>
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

                <div style={{ borderTop: "1px solid var(--hairline)", paddingTop: 12 }}>
                  <div style={{ fontSize: 12, color: "var(--text-tertiary)", marginBottom: 7 }}>
                    Your availability
                  </div>
                  <GaaRsvpButtons eventId={ev.id} initialStatus={ev.myRsvp} initialReason={ev.myReason} />
                </div>

                <LinkButton
                  href={`/app/fixtures/${ev.id}`}
                  variant={ev.publishedTeamSheetId ? "primary" : "secondary"}
                  size="sm"
                  style={{ width: "100%", justifyContent: "center" }}
                >
                  {ev.publishedTeamSheetId ? (
                    <>
                      <Shield size={14} />
                      View 1–15 team sheet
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
          })}
        </div>
      )}
    </div>
  );
}
