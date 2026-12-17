"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Calendar, Check, Clock, ExternalLink, MapPin, Shield, Trash2 } from "lucide-react";
import { toast } from "sonner";

import {
  coachSetRsvpAction,
  deleteGaaEventAction,
  setEventAttendanceAction,
  updateGaaEventAction,
} from "@/app/fixtures/actions";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { useConfirm } from "@/components/ui/ConfirmDialog";
import { Input, Label } from "@/components/ui/Input";
import {
  gaaSectionHeadStyle,
  gaaSurfaceStyle,
  LinkButton,
  Select,
  StatusPill,
} from "@/components/gaa/gaaUi";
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
  const confirm = useConfirm();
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
        toast.success("Match details saved");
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

  async function handleDelete() {
    const ok = await confirm({
      title: `Delete ${event.title}?`,
      body: "This removes the fixture, all player RSVPs, and any draft team sheet linked to it.",
      confirmLabel: "Delete fixture",
      destructive: true,
    });
    if (!ok) return;
    startTransition(async () => {
      const res = await deleteGaaEventAction(event.id);
      if (!res.ok) toast.error(res.error);
      else {
        toast.success("Fixture deleted");
        router.push("/fixtures");
        router.refresh();
      }
    });
  }

  const ourFormatted = formatGaaScore(event.ourGoals, event.ourPoints, true);
  const oppFormatted = formatGaaScore(event.oppGoals, event.oppPoints, true);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      {/* Top 2-column grid */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))", gap: 18 }}>
        <Card style={{ padding: 22, display: "flex", flexDirection: "column", gap: 14 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
            <h2 style={{ margin: 0, fontSize: 15, fontWeight: 600, color: "var(--text-primary)" }}>Logistics</h2>
            <StatusPill tone={event.kind === "match" ? "info" : "success"}>
              {event.kind === "match" ? `Match · ${event.homeAway}` : "Pitch training"}
            </StatusPill>
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: 10, fontSize: 13.5, color: "var(--text-secondary)" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 9 }}>
              <Calendar size={14} style={{ color: "var(--text-tertiary)" }} />
              <span style={{ color: "var(--text-primary)", fontWeight: 500 }}>{event.date}</span>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 9 }}>
              <Clock size={14} style={{ color: "var(--text-tertiary)" }} />
              <span>
                {event.kind === "match" ? "Throw-in" : "Start"}{" "}
                <strong style={{ color: "var(--text-primary)", fontWeight: 600 }}>{event.startTime}</strong>
                {event.meetTime ? ` · Meet ${event.meetTime}` : ""}
              </span>
            </div>
            {event.venueName && (
              <div style={{ display: "flex", alignItems: "center", gap: 9 }}>
                <MapPin size={14} style={{ color: "var(--text-tertiary)" }} />
                <span>
                  <strong style={{ color: "var(--text-primary)", fontWeight: 600 }}>{event.venueName}</strong>
                  {event.venueAddress ? `, ${event.venueAddress}` : ""}
                  {event.venueEircode ? ` (${event.venueEircode})` : ""}
                </span>
              </div>
            )}
            {maps && (
              <div style={{ paddingTop: 2 }}>
                <LinkButton href={maps} external variant="secondary" size="sm">
                  <MapPin size={13} />
                  Open in Google Maps
                  <ExternalLink size={11} />
                </LinkButton>
              </div>
            )}
            {event.notes && (
              <div
                style={{
                  marginTop: 2,
                  padding: "11px 13px",
                  borderRadius: "var(--radius)",
                  background: "var(--surface-2)",
                  border: "1px solid var(--hairline)",
                  fontSize: 13,
                  color: "var(--text-primary)",
                }}
              >
                {event.notes}
              </div>
            )}
          </div>

          <div style={{ marginTop: "auto", paddingTop: 12, borderTop: "1px solid var(--hairline)", display: "flex", gap: 8, flexWrap: "wrap" }}>
            {event.kind === "match" && (
              <LinkButton href={`/fixtures/${event.id}/team-sheet`} variant="primary" size="sm">
                <Shield size={14} />
                {event.teamSheetStatus === "published" ? "Edit live team sheet" : "Build 1–15 team sheet"}
              </LinkButton>
            )}
            <Button type="button" variant="destructive" size="sm" onClick={handleDelete} loading={pending}>
              <Trash2 size={14} />
              Delete
            </Button>
          </div>
        </Card>

        {/* Status & GAA Scoreline */}
        <Card style={{ padding: 22 }}>
          <form onSubmit={saveResult} style={{ display: "flex", flexDirection: "column", gap: 14, height: "100%" }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
              <h2 style={{ margin: 0, fontSize: 15, fontWeight: 600, color: "var(--text-primary)" }}>
                {event.kind === "match" ? "Status & GAA scoreline" : "Session status"}
              </h2>
              {ourFormatted && oppFormatted && (
                <StatusPill tone="accent">
                  <span className="tabular" style={{ fontWeight: 600 }}>
                    {ourFormatted} v {oppFormatted}
                  </span>
                </StatusPill>
              )}
            </div>

            <div>
              <Label htmlFor="fx-status">Status</Label>
              <Select id="fx-status" value={status} onChange={(e) => setStatus(e.target.value as GaaEventStatus)}>
                <option value="scheduled">Scheduled</option>
                <option value="completed">Completed</option>
                <option value="postponed">Postponed</option>
                <option value="cancelled">Cancelled</option>
              </Select>
            </div>

            {event.kind === "match" && (
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14 }}>
                <div>
                  <Label>Our score (Goals – Points)</Label>
                  <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                    <Input
                      type="number"
                      min={0}
                      placeholder="G"
                      value={ourGoals}
                      onChange={(e) => setOurGoals(e.target.value)}
                      style={{ textAlign: "center", padding: "10px 8px" }}
                    />
                    <span style={{ color: "var(--text-tertiary)", fontWeight: 600 }}>–</span>
                    <Input
                      type="number"
                      min={0}
                      placeholder="P"
                      value={ourPoints}
                      onChange={(e) => setOurPoints(e.target.value)}
                      style={{ textAlign: "center", padding: "10px 8px" }}
                    />
                  </div>
                </div>
                <div>
                  <Label>{event.opponent || "Opponent"} (G – P)</Label>
                  <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                    <Input
                      type="number"
                      min={0}
                      placeholder="G"
                      value={oppGoals}
                      onChange={(e) => setOppGoals(e.target.value)}
                      style={{ textAlign: "center", padding: "10px 8px" }}
                    />
                    <span style={{ color: "var(--text-tertiary)", fontWeight: 600 }}>–</span>
                    <Input
                      type="number"
                      min={0}
                      placeholder="P"
                      value={oppPoints}
                      onChange={(e) => setOppPoints(e.target.value)}
                      style={{ textAlign: "center", padding: "10px 8px" }}
                    />
                  </div>
                </div>
              </div>
            )}

            <div style={{ marginTop: "auto", paddingTop: 6, display: "flex", justifyContent: "flex-end" }}>
              <Button type="submit" size="sm" loading={pending}>
                Save changes
              </Button>
            </div>
          </form>
        </Card>
      </div>

      {/* Availability & Roll Call */}
      <section style={gaaSurfaceStyle}>
        <div style={gaaSectionHeadStyle}>
          <h2 style={{ margin: 0, fontSize: 15, fontWeight: 600, color: "var(--text-primary)" }}>
            Player availability & roll call
          </h2>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <StatusPill tone="success" dot>{event.rsvpCounts.in} In</StatusPill>
            <StatusPill tone="warning">{event.rsvpCounts.doubtful} Doubtful</StatusPill>
            <StatusPill tone="danger">{event.rsvpCounts.out} Out</StatusPill>
            <StatusPill tone="neutral">{event.rsvpCounts.pending} No reply</StatusPill>
          </div>
        </div>

        {roster.length === 0 ? (
          <div style={{ padding: 28, textAlign: "center", fontSize: 13.5, color: "var(--text-tertiary)" }}>
            No players in {event.squadName} yet.{" "}
            <Link href={`/squads/${event.squadId}`} style={{ color: "var(--accent-ink)" }}>
              Add players to the squad
            </Link>
            .
          </div>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13.5 }}>
              <thead>
                <tr style={{ borderBottom: "1px solid var(--hairline)", textAlign: "left", color: "var(--text-tertiary)", fontSize: 12 }}>
                  <th style={{ padding: "11px 20px", fontWeight: 500 }}>Player</th>
                  <th style={{ padding: "11px 12px", fontWeight: 500 }}>Fitness</th>
                  <th style={{ padding: "11px 12px", fontWeight: 500 }}>Availability (RSVP)</th>
                  <th style={{ padding: "11px 20px", textAlign: "right", fontWeight: 500 }}>Attendance</th>
                </tr>
              </thead>
              <tbody>
                {roster.map((row, idx) => (
                  <tr
                    key={row.clientId}
                    style={{ borderBottom: idx < roster.length - 1 ? "1px solid var(--hairline)" : "none" }}
                  >
                    <td style={{ padding: "12px 20px" }}>
                      <div style={{ fontWeight: 500, color: "var(--text-primary)" }}>{row.fullName}</div>
                      {row.rsvpReason && (
                        <div style={{ fontSize: 12, color: "var(--text-tertiary)", marginTop: 2 }}>
                          Note: {row.rsvpReason}
                        </div>
                      )}
                    </td>
                    <td style={{ padding: "12px 12px" }}>
                      <StatusPill
                        tone={
                          row.availabilityStatus === "fit"
                            ? "success"
                            : row.availabilityStatus === "doubtful"
                              ? "warning"
                              : "danger"
                        }
                      >
                        {GAA_AVAILABILITY_LABEL[row.availabilityStatus]}
                      </StatusPill>
                    </td>
                    <td style={{ padding: "12px 12px" }}>
                      <div style={{ display: "inline-flex", gap: 5 }}>
                        {(["in", "doubtful", "out"] as GaaRsvpStatus[]).map((opt) => {
                          const active = row.rsvpStatus === opt;
                          const color =
                            opt === "in"
                              ? "var(--success)"
                              : opt === "doubtful"
                                ? "var(--warning)"
                                : "var(--danger)";
                          const soft =
                            opt === "in"
                              ? "var(--success-soft)"
                              : opt === "doubtful"
                                ? "var(--warning-soft)"
                                : "var(--danger-soft)";
                          return (
                            <button
                              key={opt}
                              type="button"
                              onClick={() => setRsvp(row.clientId, opt)}
                              disabled={pending}
                              style={{
                                padding: "5px 11px",
                                borderRadius: 8,
                                fontSize: 12.5,
                                fontWeight: active ? 600 : 500,
                                border: active ? `1px solid ${color}` : "1px solid var(--hairline)",
                                background: active ? soft : "var(--surface-2)",
                                color: active ? color : "var(--text-secondary)",
                                cursor: "pointer",
                              }}
                            >
                              {GAA_RSVP_LABEL[opt]}
                            </button>
                          );
                        })}
                      </div>
                    </td>
                    <td style={{ padding: "12px 20px", textAlign: "right" }}>
                      <Button
                        type="button"
                        variant={row.attended ? "primary" : "secondary"}
                        size="sm"
                        onClick={() => toggleAttendance(row)}
                        disabled={pending}
                      >
                        <Check size={13} />
                        {row.attended ? "Present" : "Mark present"}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
