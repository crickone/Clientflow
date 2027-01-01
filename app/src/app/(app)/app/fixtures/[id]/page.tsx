import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Calendar, Clock, Download, MapPin, Shield } from "lucide-react";

import { GaaRsvpButtons } from "@/components/clientapp/GaaRsvpButtons";
import { Card, dayLabel } from "@/components/clientapp/ui";
import { GaaPitchBoard } from "@/components/gaa/GaaPitchBoard";
import { LinkButton, StatusPill } from "@/components/gaa/gaaUi";
import { requireClientPage } from "@/lib/clientAuth";
import {
  firstSubSlotNumber,
  formatGaaScore,
  gaaMatchOutcome,
  venueMapsHref,
} from "@/lib/gaa/model";
import {
  getClientPublishedTeamSheet,
  getGaaEvent,
  getSquad,
  listClientGaaEvents,
  listClientSquads,
} from "@/lib/gaa/store";

export const dynamic = "force-dynamic";

export default async function PlayerFixtureDetailPage(props: { params: Promise<{ id: string }> }) {
  const { clientId } = requireClientPage();
  const { id } = await props.params;
  const eventId = Number(id);
  if (!Number.isInteger(eventId) || eventId <= 0) notFound();

  const ev = getGaaEvent(eventId);
  if (!ev) notFound();

  const squad = getSquad(ev.squadId);
  if (!squad || squad.isArchived) notFound();

  const mySquads = listClientSquads(clientId);
  const isMySquad = mySquads.some((s) => s.id === ev.squadId);

  const myEventRow = listClientGaaEvents(clientId, {
    limit: 120,
    includeAllClub: true,
    includeCompleted: true,
  }).find((e) => e.id === eventId);
  const sheet = getClientPublishedTeamSheet(clientId, eventId);
  const maps = venueMapsHref(ev);

  const mySlot = sheet?.slots.find((s) => s.clientId === clientId) ?? null;
  const homeLabel =
    ev.homeAway === "home" ? "Home" : ev.homeAway === "away" ? "Away" : "Neutral";
  const ourScore = formatGaaScore(ev.ourGoals, ev.ourPoints, true);
  const oppScore = formatGaaScore(ev.oppGoals, ev.oppPoints, true);
  const outcome = gaaMatchOutcome({
    ourGoals: ev.ourGoals,
    ourPoints: ev.ourPoints,
    oppGoals: ev.oppGoals,
    oppPoints: ev.oppPoints,
  });

  const firstSub = sheet ? firstSubSlotNumber(sheet.format) : 16;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16, paddingBottom: 28 }}>
      <div>
        <Link
          href="/app/fixtures"
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 5,
            fontSize: 13,
            color: "var(--text-secondary)",
            textDecoration: "none",
            marginBottom: 10,
          }}
        >
          <ArrowLeft size={14} />
          Fixtures &amp; team sheets
        </Link>

        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", marginBottom: 6 }}>
          <StatusPill tone={ev.kind === "match" ? "accent" : "success"} dot>
            {ev.kind === "match" ? `Match · ${homeLabel}` : "Pitch training"}
          </StatusPill>
          {ev.status === "postponed" && <StatusPill tone="warning">Postponed</StatusPill>}
          {outcome && (
            <StatusPill tone={outcome === "win" ? "success" : outcome === "loss" ? "danger" : "neutral"}>
              {outcome === "win" ? "Win" : outcome === "loss" ? "Loss" : "Draw"}
            </StatusPill>
          )}
          <span style={{ fontSize: 12.5, color: "var(--text-tertiary)" }}>
            {ev.squadName}
            {ev.competition ? ` · ${ev.competition}` : ""}
          </span>
        </div>

        <h1
          style={{
            margin: 0,
            fontSize: 21,
            fontWeight: 700,
            color: "var(--text-primary)",
            letterSpacing: "-0.02em",
          }}
        >
          {ev.title}
        </h1>
      </div>

      {/* Recorded GAA Scoreline (completed matches) */}
      {ourScore && oppScore && (
        <Card
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
            padding: "14px 16px",
          }}
        >
          <span style={{ fontSize: 12.5, fontWeight: 600, color: "var(--text-secondary)" }}>
            Full-time score
          </span>
          <span
            style={{
              fontSize: 16,
              fontWeight: 700,
              color: "var(--text-primary)",
              fontVariantNumeric: "tabular-nums",
            }}
          >
            {ourScore} – {oppScore}
          </span>
        </Card>
      )}

      {/* Match / Session Logistics Card */}
      <Card style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: 8,
            fontSize: 13.5,
            color: "var(--text-secondary)",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <Calendar size={14} style={{ color: "var(--text-tertiary)", flexShrink: 0 }} />
            <span style={{ color: "var(--text-primary)", fontWeight: 600 }}>{dayLabel(ev.date)}</span>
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
              <span>
                <strong style={{ color: "var(--text-primary)", fontWeight: 600 }}>{ev.venueName}</strong>
                {ev.venueAddress ? `, ${ev.venueAddress}` : ""}
                {ev.venueEircode ? ` (${ev.venueEircode})` : ""}
              </span>
            </div>
          )}
        </div>

        {maps && (
          <LinkButton
            href={maps}
            external
            variant="secondary"
            size="sm"
            style={{ width: "100%", justifyContent: "center" }}
          >
            <MapPin size={14} />
            Directions in Google Maps
          </LinkButton>
        )}

        {ev.notes && (
          <div
            style={{
              padding: "10px 12px",
              borderRadius: "var(--radius)",
              background: "var(--surface-2)",
              border: "1px solid var(--hairline)",
              fontSize: 13,
              color: "var(--text-primary)",
              lineHeight: 1.5,
              whiteSpace: "pre-wrap",
            }}
          >
            {ev.notes}
          </div>
        )}

        {ev.status === "scheduled" && (
          <div style={{ borderTop: "1px solid var(--hairline)", paddingTop: 12 }}>
            {isMySquad ? (
              <>
                <div style={{ fontSize: 12, color: "var(--text-tertiary)", marginBottom: 7 }}>
                  Your availability
                </div>
                <GaaRsvpButtons
                  eventId={ev.id}
                  initialStatus={myEventRow?.myRsvp ?? null}
                  initialReason={myEventRow?.myReason ?? null}
                />
              </>
            ) : (
              <div style={{ fontSize: 12.5, color: "var(--text-tertiary)", lineHeight: 1.45 }}>
                Viewing {ev.squadName} as a club member. Ask management to add you to this squad to
                confirm availability.
              </div>
            )}
          </div>
        )}
      </Card>

      {/* Published 1-15 GAA Team Sheet */}
      {sheet ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 7,
                fontSize: 15,
                fontWeight: 600,
                color: "var(--text-primary)",
              }}
            >
              <Shield size={15} style={{ color: "var(--accent-ink)" }} />
              Matchday team sheet
            </div>
            <a
              href={`/api/gaa/team-sheets/${sheet.id}/image?download=1`}
              className="btn btn--secondary btn--sm"
              style={{ textDecoration: "none" }}
            >
              <Download size={13} />
              Save image
            </a>
          </div>

          {mySlot && (
            <div
              style={{
                padding: "11px 14px",
                borderRadius: "var(--radius)",
                background: "var(--warning-soft)",
                border: "1px solid rgba(229, 180, 73, 0.35)",
                fontSize: 13.5,
                color: "var(--text-primary)",
                fontWeight: 600,
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 8,
              }}
            >
              <span>
                {mySlot.slotNumber >= firstSub
                  ? `You are named on the bench at #${mySlot.slotNumber}`
                  : `You are named at #${mySlot.slotNumber}`}
                {mySlot.roleBadge === "captain"
                  ? " · Captain"
                  : mySlot.roleBadge === "vice_captain"
                    ? " · Vice-Captain"
                    : ""}
              </span>
              <StatusPill tone="warning">Selected</StatusPill>
            </div>
          )}

          <GaaPitchBoard
            format={sheet.format}
            slots={sheet.slots}
            primaryColour={sheet.primaryColour}
            secondaryColour={sheet.secondaryColour}
            squadName={sheet.squadName}
            highlightClientId={clientId}
            compact
          />

          {sheet.tacticalNotes && (
            <Card style={{ padding: 14 }}>
              <div style={{ fontSize: 13, fontWeight: 600, color: "var(--text-primary)", marginBottom: 4 }}>
                Management notes
              </div>
              <p
                style={{
                  margin: 0,
                  fontSize: 13,
                  color: "var(--text-secondary)",
                  whiteSpace: "pre-wrap",
                  lineHeight: 1.5,
                }}
              >
                {sheet.tacticalNotes}
              </p>
            </Card>
          )}
        </div>
      ) : ev.kind === "match" ? (
        <Card
          style={{
            padding: 18,
            fontSize: 13,
            color: "var(--text-secondary)",
            textAlign: "center",
          }}
        >
          Team sheet hasn’t been published yet. Check back before matchday.
        </Card>
      ) : null}
    </div>
  );
}
