"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Calendar, Check, Clock, MapPin, Shield, Trash2 } from "lucide-react";
import { toast } from "sonner";

import {
  coachSetRsvpAction,
  deleteGaaEventAction,
  setEventAttendanceAction,
  updateGaaEventAction,
} from "@/app/fixtures/actions";
import {
  formatGaaScore,
  GAA_AVAILABILITY_LABEL,
  GAA_RSVP_LABEL,
  venueMapsHref,
  type GaaEventStatus,
  type GaaRsvpStatus,
} from "@/lib/gaa/model";
import type { EventRosterRow, GaaEventView } from "@/lib/gaa/store";

export function FixtureDetailView({
  event,
  roster,
}: {
  event: GaaEventView;
  roster: EventRosterRow[];
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const [status, setStatus] = useState<GaaEventStatus>(event.status);
  const [ourGoals, setOurGoals] = useState<string>(event.ourGoals != null ? String(event.ourGoals) : "");
  const [ourPoints, setOurPoints] = useState<string>(event.ourPoints != null ? String(event.ourPoints) : "");
  const [oppGoals, setOppGoals] = useState<string>(event.oppGoals != null ? String(event.oppGoals) : "");
  const [oppPoints, setOppPoints] = useState<string>(event.oppPoints != null ? String(event.oppPoints) : "");

  const maps = venueMapsHref(event);

  function saveResult(e: React.FormEvent) {
    e.preventDefault();
    startTransition(async () => {
      const res = await updateGaaEventAction(event.id, {
        status,
        ourGoals: ourGoals === "" ? null : Number(ourGoals),
        ourPoints: ourPoints === "" ? null : Number(ourPoints),
        oppGoals: oppGoals === "" ? null : Number(oppGoals),
        oppPoints: oppPoints === "" ? null : Number(oppPoints),
      });
      if (!res.ok) toast.error(res.error);
      else {
        toast.success("Match details updated");
        router.refresh();
      }
    });
  }

  function setRsvp(clientId: number, rsvp: GaaRsvpStatus) {
    startTransition(async () => {
      const res = await coachSetRsvpAction({ eventId: event.id, clientId, status: rsvp });
      if (!res.ok) toast.error(res.error);
      else router.refresh();
    });
  }

  function toggleAttendance(row: EventRosterRow) {
    startTransition(async () => {
      const res = await setEventAttendanceAction({
        eventId: event.id,
        clientId: row.clientId,
        attended: !row.attended,
      });
      if (!res.ok) toast.error(res.error);
      else router.refresh();
    });
  }

  function handleDelete() {
    if (!confirm("Delete this fixture and its RSVPs?")) return;
    startTransition(async () => {
      const res = await deleteGaaEventAction(event.id);
      if (!res.ok) toast.error(res.error);
      else {
        toast.success("Deleted");
        router.push("/fixtures");
        router.refresh();
      }
    });
  }

  const ourFormatted = formatGaaScore(event.ourGoals, event.ourPoints, true);
  const oppFormatted = formatGaaScore(event.oppGoals, event.oppPoints, true);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      {/* Top Info + Match Result Grid */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))", gap: 16 }}>
        <div className="card" style={{ padding: 18, display: "flex", flexDirection: "column", gap: 10 }}>
          <div style={{ fontSize: 14.5, fontWeight: 600, color: "var(--ink)" }}>Logistics</div>
          <div style={{ display: "flex", flexDirection: "column", gap: 8, fontSize: 13.5, color: "var(--muted)" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <Calendar size={14} />
              <span style={{ color: "var(--ink)" }}>{event.date}</span>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <Clock size={14} />
              <span>
                {event.kind === "match" ? "Throw-in" : "Start"}: <strong style={{ color: "var(--ink)" }}>{event.startTime}</strong>
                {event.meetTime ? ` · Meet ${event.meetTime}` : ""}
              </span>
            </div>
            {event.venueName && (
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <MapPin size={14} />
                <span>
                  <strong style={{ color: "var(--ink)" }}>{event.venueName}</strong>
                  {event.venueAddress ? `, ${event.venueAddress}` : ""}
                  {event.venueEircode ? ` (${event.venueEircode})` : ""}
                </span>
              </div>
            )}
            {maps && (
              <a
                href={maps}
                target="_blank"
                rel="noreferrer"
                className="btn btn-ghost"
                style={{ alignSelf: "flex-start", fontSize: 12.5, padding: "5px 10px" }}
              >
                <MapPin size={13} />
                Open in Google Maps
              </a>
            )}
            {event.notes && (
              <div
                style={{
                  marginTop: 4,
                  padding: 10,
                  borderRadius: 10,
                  background: "var(--surface-2, var(--bg))",
                  fontSize: 13,
                  color: "var(--ink)",
                }}
              >
                {event.notes}
              </div>
            )}
          </div>
          <div style={{ marginTop: "auto", paddingTop: 10, display: "flex", gap: 8, flexWrap: "wrap" }}>
            {event.kind === "match" && (
              <Link href={`/fixtures/${event.id}/team-sheet`} className="btn btn-primary" style={{ fontSize: 13 }}>
                <Shield size={14} />
                {event.teamSheetStatus === "published" ? "Edit live team sheet" : "Build 1–15 team sheet"}
              </Link>
            )}
            <button type="button" className="btn btn-ghost" style={{ fontSize: 13, color: "#ef4444" }} onClick={handleDelete} disabled={pending}>
              <Trash2 size={14} />
              Delete
            </button>
          </div>
        </div>

        {/* Status & GAA Goals-Points Scoreline */}
        <form onSubmit={saveResult} className="card" style={{ padding: 18, display: "flex", flexDirection: "column", gap: 12 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <div style={{ fontSize: 14.5, fontWeight: 600, color: "var(--ink)" }}>
              {event.kind === "match" ? "Status & GAA scoreline" : "Session status"}
            </div>
            {ourFormatted && oppFormatted && (
              <span style={{ fontSize: 13, fontWeight: 700, color: "var(--ink)", fontVariantNumeric: "tabular-nums" }}>
                {ourFormatted} v {oppFormatted}
              </span>
            )}
          </div>

          <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12.5, color: "var(--muted)" }}>
            Status
            <select className="input" value={status} onChange={(e) => setStatus(e.target.value as GaaEventStatus)}>
              <option value="scheduled">Scheduled</option>
              <option value="completed">Completed</option>
              <option value="postponed">Postponed</option>
              <option value="cancelled">Cancelled</option>
            </select>
          </label>

          {event.kind === "match" && (
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                <div style={{ fontSize: 12.5, fontWeight: 600, color: "var(--ink)" }}>Our score (G – P)</div>
                <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                  <input
                    className="input"
                    type="number"
                    min={0}
                    placeholder="G"
                    value={ourGoals}
                    onChange={(e) => setOurGoals(e.target.value)}
                  />
                  <span>–</span>
                  <input
                    className="input"
                    type="number"
                    min={0}
                    placeholder="P"
                    value={ourPoints}
                    onChange={(e) => setOurPoints(e.target.value)}
                  />
                </div>
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                <div style={{ fontSize: 12.5, fontWeight: 600, color: "var(--ink)" }}>
                  {event.opponent || "Opponent"} (G – P)
                </div>
                <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                  <input
                    className="input"
                    type="number"
                    min={0}
                    placeholder="G"
                    value={oppGoals}
                    onChange={(e) => setOppGoals(e.target.value)}
                  />
                  <span>–</span>
                  <input
                    className="input"
                    type="number"
                    min={0}
                    placeholder="P"
                    value={oppPoints}
                    onChange={(e) => setOppPoints(e.target.value)}
                  />
                </div>
              </div>
            </div>
          )}

          <div style={{ marginTop: "auto", display: "flex", justifyContent: "flex-end" }}>
            <button type="submit" className="btn btn-primary" disabled={pending}>
              {pending ? "Saving…" : "Save changes"}
            </button>
          </div>
        </form>
      </div>

      {/* Squad Availability & Roll Call */}
      <div className="card" style={{ overflow: "hidden" }}>
        <div
          style={{
            padding: "14px 18px",
            borderBottom: "1px solid var(--hairline)",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            flexWrap: "wrap",
            gap: 10,
          }}
        >
          <div style={{ fontSize: 14.5, fontWeight: 600, color: "var(--ink)" }}>Player availability & roll call</div>
          <div style={{ display: "flex", gap: 12, fontSize: 12.5 }}>
            <span style={{ color: "#22c55e", fontWeight: 600 }}>{event.rsvpCounts.in} In</span>
            <span style={{ color: "#f59e0b", fontWeight: 600 }}>{event.rsvpCounts.doubtful} Doubtful</span>
            <span style={{ color: "#ef4444", fontWeight: 600 }}>{event.rsvpCounts.out} Out</span>
            <span style={{ color: "var(--muted)" }}>{event.rsvpCounts.pending} No reply</span>
          </div>
        </div>

        {roster.length === 0 ? (
          <div style={{ padding: 28, textAlign: "center", fontSize: 13.5, color: "var(--muted)" }}>
            No players in {event.squadName} yet.{" "}
            <Link href={`/squads/${event.squadId}`} style={{ color: "var(--accent)" }}>
              Add players to the squad
            </Link>
            .
          </div>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13.5 }}>
              <thead>
                <tr style={{ borderBottom: "1px solid var(--hairline)", textAlign: "left", color: "var(--muted)", fontSize: 12 }}>
                  <th style={{ padding: "10px 16px" }}>Player</th>
                  <th style={{ padding: "10px 12px" }}>Squad status</th>
                  <th style={{ padding: "10px 12px" }}>RSVP</th>
                  <th style={{ padding: "10px 16px", textAlign: "right" }}>Attended</th>
                </tr>
              </thead>
              <tbody>
                {roster.map((row) => (
                  <tr key={row.clientId} style={{ borderBottom: "1px solid var(--hairline)" }}>
                    <td style={{ padding: "10px 16px" }}>
                      <div style={{ fontWeight: 500, color: "var(--ink)" }}>{row.fullName}</div>
                      {row.rsvpReason && (
                        <div style={{ fontSize: 12, color: "var(--muted)" }}>Note: {row.rsvpReason}</div>
                      )}
                    </td>
                    <td style={{ padding: "10px 12px", fontSize: 12.5 }}>
                      <span
                        style={{
                          padding: "2px 8px",
                          borderRadius: 999,
                          background:
                            row.availabilityStatus === "fit"
                              ? "rgba(34,197,94,0.12)"
                              : row.availabilityStatus === "doubtful"
                                ? "rgba(245,158,11,0.12)"
                                : "rgba(239,68,68,0.12)",
                          color:
                            row.availabilityStatus === "fit"
                              ? "#22c55e"
                              : row.availabilityStatus === "doubtful"
                                ? "#f59e0b"
                                : "#ef4444",
                        }}
                      >
                        {GAA_AVAILABILITY_LABEL[row.availabilityStatus]}
                      </span>
                    </td>
                    <td style={{ padding: "10px 12px" }}>
                      <div style={{ display: "inline-flex", gap: 4 }}>
                        {(["in", "doubtful", "out"] as GaaRsvpStatus[]).map((opt) => {
                          const active = row.rsvpStatus === opt;
                          const color = opt === "in" ? "#22c55e" : opt === "doubtful" ? "#f59e0b" : "#ef4444";
                          return (
                            <button
                              key={opt}
                              type="button"
                              onClick={() => setRsvp(row.clientId, opt)}
                              disabled={pending}
                              style={{
                                padding: "4px 10px",
                                borderRadius: 8,
                                fontSize: 12,
                                fontWeight: active ? 600 : 500,
                                border: active ? `1px solid ${color}` : "1px solid var(--border)",
                                background: active ? `color-mix(in srgb, ${color} 18%, transparent)` : "transparent",
                                color: active ? color : "var(--muted)",
                                cursor: "pointer",
                              }}
                            >
                              {GAA_RSVP_LABEL[opt]}
                            </button>
                          );
                        })}
                      </div>
                    </td>
                    <td style={{ padding: "10px 16px", textAlign: "right" }}>
                      <button
                        type="button"
                        onClick={() => toggleAttendance(row)}
                        disabled={pending}
                        className={row.attended ? "btn btn-primary" : "btn btn-ghost"}
                        style={{ padding: "4px 10px", fontSize: 12 }}
                      >
                        <Check size={13} />
                        {row.attended ? "Present" : "Mark"}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
