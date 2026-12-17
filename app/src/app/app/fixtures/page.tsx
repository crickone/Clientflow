import Link from "next/link";
import { Calendar, Clock, MapPin, Shield, Trophy } from "lucide-react";

import { GaaRsvpButtons } from "@/components/clientapp/GaaRsvpButtons";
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
        <h1 style={{ margin: 0, fontSize: 22, fontWeight: 700, color: "var(--ink)", letterSpacing: "-0.02em" }}>
          Fixtures & training
        </h1>
        <p style={{ margin: "4px 0 0", fontSize: 13.5, color: "var(--muted)" }}>
          {squads.length > 0
            ? `Your squads: ${squads.map((s) => s.name).join(" · ")}`
            : "Matches, pitch training, availability, and published team sheets."}
        </p>
      </div>

      {events.length === 0 ? (
        <div
          style={{
            padding: 28,
            borderRadius: 16,
            border: "1px solid var(--border)",
            background: "var(--surface)",
            textAlign: "center",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: 8,
          }}
        >
          <Trophy size={26} style={{ color: "var(--muted)" }} />
          <div style={{ fontSize: 15, fontWeight: 600, color: "var(--ink)" }}>No upcoming fixtures yet</div>
          <p style={{ margin: 0, fontSize: 13, color: "var(--muted)", maxWidth: 280 }}>
            When management schedules a match or pitch session for your squad, it will appear here so you can confirm availability in one tap.
          </p>
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          {events.map((ev) => {
            const maps = venueMapsHref(ev);
            return (
              <div
                key={ev.id}
                style={{
                  padding: 16,
                  borderRadius: 16,
                  border: "1px solid var(--border)",
                  background: "var(--surface)",
                  display: "flex",
                  flexDirection: "column",
                  gap: 12,
                }}
              >
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                  <span
                    style={{
                      fontSize: 11.5,
                      fontWeight: 600,
                      padding: "2px 9px",
                      borderRadius: 999,
                      background: ev.kind === "match" ? "rgba(59,130,246,0.16)" : "rgba(34,197,94,0.16)",
                      color: ev.kind === "match" ? "#60a5fa" : "#22c55e",
                    }}
                  >
                    {ev.kind === "match" ? `Match · ${ev.homeAway}` : "Pitch training"}
                  </span>
                  <span style={{ fontSize: 12, color: "var(--muted)", fontWeight: 500 }}>{ev.squadName}</span>
                </div>

                <div>
                  <Link
                    href={`/app/fixtures/${ev.id}`}
                    style={{ fontSize: 16.5, fontWeight: 700, color: "var(--ink)", textDecoration: "none" }}
                  >
                    {ev.title}
                  </Link>
                  {ev.competition && (
                    <div style={{ fontSize: 12.5, color: "var(--muted)", marginTop: 2 }}>{ev.competition}</div>
                  )}
                </div>

                <div style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 13, color: "var(--muted)" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
                    <Calendar size={14} />
                    <span style={{ color: "var(--ink)", fontWeight: 500 }}>{ev.date}</span>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
                    <Clock size={14} />
                    <span>
                      {ev.kind === "match" ? `Throw-in ${ev.startTime}` : `Starts ${ev.startTime}`}
                      {ev.meetTime ? ` · Meet ${ev.meetTime}` : ""}
                    </span>
                  </div>
                  {ev.venueName && (
                    <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
                      <MapPin size={14} />
                      {maps ? (
                        <a href={maps} target="_blank" rel="noreferrer" style={{ color: "var(--accent)", textDecoration: "underline" }}>
                          {ev.venueName}
                          {ev.venueEircode ? ` (${ev.venueEircode})` : ""}
                        </a>
                      ) : (
                        <span>{ev.venueName}</span>
                      )}
                    </div>
                  )}
                </div>

                <div style={{ borderTop: "1px solid var(--hairline)", paddingTop: 10 }}>
                  <div style={{ fontSize: 12, color: "var(--muted)", marginBottom: 6 }}>Your availability</div>
                  <GaaRsvpButtons eventId={ev.id} initialStatus={ev.myRsvp} initialReason={ev.myReason} />
                </div>

                <div style={{ display: "flex", gap: 8 }}>
                  <Link
                    href={`/app/fixtures/${ev.id}`}
                    className={ev.publishedTeamSheetId ? "btn btn-primary" : "btn btn-ghost"}
                    style={{ width: "100%", justifyContent: "center", fontSize: 13 }}
                  >
                    {ev.publishedTeamSheetId ? (
                      <>
                        <Shield size={14} />
                        View 1–15 team sheet
                      </>
                    ) : (
                      "Fixture details"
                    )}
                  </Link>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
