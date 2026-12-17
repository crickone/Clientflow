import { notFound } from "next/navigation";
import { Calendar, Clock, Download, MapPin, Shield } from "lucide-react";

import { GaaRsvpButtons } from "@/components/clientapp/GaaRsvpButtons";
import { GaaPitchBoard } from "@/components/gaa/GaaPitchBoard";
import { requireClientPage } from "@/lib/clientAuth";
import { venueMapsHref } from "@/lib/gaa/model";
import {
  getClientPublishedTeamSheet,
  getGaaEvent,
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

  // Security: ensure player belongs to this fixture's squad
  const mySquads = listClientSquads(clientId);
  if (!mySquads.some((s) => s.id === ev.squadId)) notFound();

  const myEventRow = listClientGaaEvents(clientId, 100).find((e) => e.id === eventId);
  const sheet = getClientPublishedTeamSheet(clientId, eventId);
  const maps = venueMapsHref(ev);

  const mySlot = sheet?.slots.find((s) => s.clientId === clientId) ?? null;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16, paddingBottom: 28 }}>
      <div>
        <div style={{ fontSize: 12.5, color: "var(--muted)", marginBottom: 4 }}>
          {ev.squadName}
          {ev.competition ? ` · ${ev.competition}` : ""}
        </div>
        <h1 style={{ margin: 0, fontSize: 21, fontWeight: 700, color: "var(--ink)", letterSpacing: "-0.02em" }}>
          {ev.title}
        </h1>
      </div>

      {/* Match / Session Logistics Card */}
      <div
        style={{
          padding: 16,
          borderRadius: 16,
          border: "1px solid var(--border)",
          background: "var(--surface)",
          display: "flex",
          flexDirection: "column",
          gap: 10,
        }}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 7, fontSize: 13.5, color: "var(--muted)" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <Calendar size={14} />
            <span style={{ color: "var(--ink)", fontWeight: 600 }}>{ev.date}</span>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <Clock size={14} />
            <span>
              {ev.kind === "match" ? `Throw-in ${ev.startTime}` : `Starts ${ev.startTime}`}
              {ev.meetTime ? ` · Meet ${ev.meetTime}` : ""}
            </span>
          </div>
          {ev.venueName && (
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <MapPin size={14} />
              <span>
                <strong style={{ color: "var(--ink)" }}>{ev.venueName}</strong>
                {ev.venueAddress ? `, ${ev.venueAddress}` : ""}
                {ev.venueEircode ? ` (${ev.venueEircode})` : ""}
              </span>
            </div>
          )}
        </div>

        {maps && (
          <a
            href={maps}
            target="_blank"
            rel="noreferrer"
            className="btn btn-ghost"
            style={{ justifyContent: "center", fontSize: 13 }}
          >
            <MapPin size={14} />
            Directions in Google Maps
          </a>
        )}

        {ev.notes && (
          <div
            style={{
              padding: 10,
              borderRadius: 10,
              background: "var(--surface-2, var(--bg))",
              fontSize: 13,
              color: "var(--ink)",
            }}
          >
            {ev.notes}
          </div>
        )}

        <div style={{ borderTop: "1px solid var(--hairline)", paddingTop: 10 }}>
          <div style={{ fontSize: 12, color: "var(--muted)", marginBottom: 6 }}>Your availability</div>
          <GaaRsvpButtons
            eventId={ev.id}
            initialStatus={myEventRow?.myRsvp ?? null}
            initialReason={myEventRow?.myReason ?? null}
          />
        </div>
      </div>

      {/* Published 1-15 GAA Team Sheet */}
      {sheet ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 15, fontWeight: 700, color: "var(--ink)" }}>
              <Shield size={15} />
              Matchday team sheet
            </div>
            <a
              href={`/api/gaa/team-sheets/${sheet.id}/image?download=1`}
              className="btn btn-ghost"
              style={{ fontSize: 12, padding: "5px 10px" }}
            >
              <Download size={13} />
              Save image
            </a>
          </div>

          {mySlot && (
            <div
              style={{
                padding: "10px 14px",
                borderRadius: 12,
                background: "rgba(250,204,21,0.14)",
                border: "1px solid rgba(250,204,21,0.35)",
                fontSize: 13,
                color: "var(--ink)",
                fontWeight: 600,
              }}
            >
              You are named at #{mySlot.slotNumber}
              {mySlot.roleBadge === "captain" ? " (Captain)" : mySlot.roleBadge === "vice_captain" ? " (Vice-Captain)" : ""}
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
            <div
              style={{
                padding: 14,
                borderRadius: 14,
                border: "1px solid var(--border)",
                background: "var(--surface)",
              }}
            >
              <div style={{ fontSize: 12.5, fontWeight: 600, color: "var(--ink)", marginBottom: 4 }}>
                Management notes
              </div>
              <p style={{ margin: 0, fontSize: 13, color: "var(--muted)", whiteSpace: "pre-wrap" }}>
                {sheet.tacticalNotes}
              </p>
            </div>
          )}
        </div>
      ) : ev.kind === "match" ? (
        <div
          style={{
            padding: 16,
            borderRadius: 14,
            border: "1px solid var(--border)",
            background: "var(--surface)",
            fontSize: 13,
            color: "var(--muted)",
            textAlign: "center",
          }}
        >
          Team sheet hasn’t been published yet. Check back before matchday.
        </div>
      ) : null}
    </div>
  );
}
