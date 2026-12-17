"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { Calendar, Clock, MapPin, Plus, Shield, Trophy } from "lucide-react";
import { toast } from "sonner";

import { createGaaEventAction } from "@/app/fixtures/actions";
import {
  formatGaaScore,
  gaaMatchOutcome,
  venueMapsHref,
  type GaaEventKind,
  type GaaHomeAway,
} from "@/lib/gaa/model";
import type { GaaEventView, SquadSummary } from "@/lib/gaa/store";

export function FixturesView({
  squads,
  events,
  initialSquadId = null,
}: {
  squads: SquadSummary[];
  events: GaaEventView[];
  initialSquadId?: number | null;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [filterSquad, setFilterSquad] = useState<number | "all">(initialSquadId ?? "all");
  const [filterKind, setFilterKind] = useState<"all" | GaaEventKind>("all");
  const [showCreate, setShowCreate] = useState(false);

  // New event form state
  const [squadId, setSquadId] = useState<number>(initialSquadId ?? squads[0]?.id ?? 0);
  const [kind, setKind] = useState<GaaEventKind>("match");
  const [opponent, setOpponent] = useState("");
  const [title, setTitle] = useState("");
  const [competition, setCompetition] = useState("");
  const [homeAway, setHomeAway] = useState<GaaHomeAway>("home");
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [startTime, setStartTime] = useState("14:00");
  const [meetTime, setMeetTime] = useState("13:00");
  const [venueName, setVenueName] = useState("");
  const [venueEircode, setVenueEircode] = useState("");
  const [venueAddress, setVenueAddress] = useState("");
  const [notes, setNotes] = useState("");

  const today = new Date().toISOString().slice(0, 10);

  const filtered = useMemo(() => {
    return events.filter((ev) => {
      if (filterSquad !== "all" && ev.squadId !== filterSquad) return false;
      if (filterKind !== "all" && ev.kind !== filterKind) return false;
      return true;
    });
  }, [events, filterSquad, filterKind]);

  const upcoming = useMemo(
    () => filtered.filter((e) => e.status === "scheduled" && e.date >= today).sort((a, b) => `${a.date}${a.startTime}`.localeCompare(`${b.date}${b.startTime}`)),
    [filtered, today],
  );
  const past = useMemo(
    () => filtered.filter((e) => !(e.status === "scheduled" && e.date >= today)).sort((a, b) => `${b.date}${b.startTime}`.localeCompare(`${a.date}${a.startTime}`)),
    [filtered, today],
  );

  function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!squadId) {
      toast.error("Create a squad first before scheduling a fixture.");
      return;
    }
    startTransition(async () => {
      const res = await createGaaEventAction({
        squadId,
        kind,
        title: title.trim() || undefined,
        opponent: kind === "match" ? opponent.trim() || null : null,
        competition: competition.trim() || null,
        homeAway,
        date,
        startTime,
        meetTime: meetTime.trim() || null,
        venueName: venueName.trim() || null,
        venueEircode: venueEircode.trim() || null,
        venueAddress: venueAddress.trim() || null,
        notes: notes.trim() || null,
      });
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      toast.success(kind === "match" ? "Match scheduled" : "Pitch training scheduled");
      setShowCreate(false);
      setOpponent("");
      setTitle("");
      setNotes("");
      router.push(`/fixtures/${res.id}`);
      router.refresh();
    });
  }

  function renderEventCard(ev: GaaEventView) {
    const maps = venueMapsHref(ev);
    const ourScore = formatGaaScore(ev.ourGoals, ev.ourPoints);
    const oppScore = formatGaaScore(ev.oppGoals, ev.oppPoints);
    const outcome = gaaMatchOutcome(ev);

    return (
      <div
        key={ev.id}
        className="card"
        style={{
          padding: 16,
          display: "flex",
          flexDirection: "column",
          gap: 10,
        }}
      >
        <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <span
                style={{
                  fontSize: 11.5,
                  fontWeight: 600,
                  padding: "2px 8px",
                  borderRadius: 999,
                  background: ev.kind === "match" ? "rgba(59,130,246,0.14)" : "rgba(34,197,94,0.14)",
                  color: ev.kind === "match" ? "#60a5fa" : "#22c55e",
                }}
              >
                {ev.kind === "match" ? `Match · ${ev.homeAway}` : "Pitch training"}
              </span>
              <span style={{ fontSize: 12.5, color: "var(--muted)", fontWeight: 500 }}>{ev.squadName}</span>
              {ev.competition && <span style={{ fontSize: 12.5, color: "var(--muted)" }}>· {ev.competition}</span>}
            </div>
            <Link
              href={`/fixtures/${ev.id}`}
              style={{ fontSize: 16, fontWeight: 600, color: "var(--ink)", textDecoration: "none" }}
            >
              {ev.title}
            </Link>
            <div style={{ display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap", fontSize: 13, color: "var(--muted)" }}>
              <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                <Calendar size={13} />
                {ev.date}
              </span>
              <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                <Clock size={13} />
                {ev.kind === "match" ? `Throw-in ${ev.startTime}` : ev.startTime}
                {ev.meetTime ? ` (Meet ${ev.meetTime})` : ""}
              </span>
              {ev.venueName && (
                <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                  <MapPin size={13} />
                  {maps ? (
                    <a href={maps} target="_blank" rel="noreferrer" style={{ color: "var(--ink)", textDecoration: "underline" }}>
                      {ev.venueName}
                      {ev.venueEircode ? ` (${ev.venueEircode})` : ""}
                    </a>
                  ) : (
                    <span>{ev.venueName}</span>
                  )}
                </span>
              )}
            </div>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            {ourScore && oppScore && (
              <span
                style={{
                  padding: "4px 10px",
                  borderRadius: 8,
                  fontWeight: 700,
                  fontSize: 13,
                  fontVariantNumeric: "tabular-nums",
                  background:
                    outcome === "win"
                      ? "rgba(34,197,94,0.16)"
                      : outcome === "loss"
                        ? "rgba(239,68,68,0.16)"
                        : "rgba(255,255,255,0.08)",
                  color: outcome === "win" ? "#22c55e" : outcome === "loss" ? "#ef4444" : "var(--ink)",
                }}
              >
                {ourScore} – {oppScore}
              </span>
            )}
            <Link href={`/fixtures/${ev.id}`} className="btn btn-ghost" style={{ fontSize: 12.5, padding: "6px 12px" }}>
              Availability
            </Link>
            {ev.kind === "match" && (
              <Link href={`/fixtures/${ev.id}/team-sheet`} className="btn btn-primary" style={{ fontSize: 12.5, padding: "6px 12px" }}>
                <Shield size={13} />
                {ev.teamSheetStatus === "published" ? "Team sheet (Live)" : "Team sheet"}
              </Link>
            )}
          </div>
        </div>

        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 14,
            borderTop: "1px solid var(--hairline)",
            paddingTop: 8,
            fontSize: 12.5,
          }}
        >
          <span style={{ color: "#22c55e", fontWeight: 500 }}>{ev.rsvpCounts.in} In</span>
          <span style={{ color: "#f59e0b" }}>{ev.rsvpCounts.doubtful} Doubtful</span>
          <span style={{ color: "#ef4444" }}>{ev.rsvpCounts.out} Out</span>
          <span style={{ color: "var(--muted)" }}>{ev.rsvpCounts.pending} awaiting reply</span>
        </div>
      </div>
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      {/* Filter + Add bar */}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 10 }}>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <select
            className="input"
            style={{ width: "auto", minWidth: 160 }}
            value={filterSquad}
            onChange={(e) => setFilterSquad(e.target.value === "all" ? "all" : Number(e.target.value))}
          >
            <option value="all">All squads</option>
            {squads.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
          <select
            className="input"
            style={{ width: "auto" }}
            value={filterKind}
            onChange={(e) => setFilterKind(e.target.value as "all" | GaaEventKind)}
          >
            <option value="all">Matches & training</option>
            <option value="match">Matches only</option>
            <option value="training">Pitch training only</option>
          </select>
        </div>

        <button
          type="button"
          className="btn btn-primary"
          onClick={() => setShowCreate((v) => !v)}
          disabled={squads.length === 0}
        >
          <Plus size={15} />
          New fixture or training
        </button>
      </div>

      {squads.length === 0 && (
        <div className="card" style={{ padding: 28, textAlign: "center" }}>
          <Trophy size={26} style={{ color: "var(--muted)", margin: "0 auto 8px" }} />
          <div style={{ fontSize: 15, fontWeight: 600, color: "var(--ink)", marginBottom: 6 }}>
            Set up a squad first
          </div>
          <p style={{ margin: "0 0 12px", fontSize: 13.5, color: "var(--muted)" }}>
            Create at least one squad (e.g. Senior Hurling or Junior Football) to schedule fixtures and track player RSVPs.
          </p>
          <Link href="/squads" className="btn btn-primary">
            Go to Squads
          </Link>
        </div>
      )}

      {showCreate && squads.length > 0 && (
        <form onSubmit={handleCreate} className="card" style={{ padding: 20, display: "flex", flexDirection: "column", gap: 14 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
            <div style={{ fontSize: 15, fontWeight: 600, color: "var(--ink)" }}>Schedule match or pitch session</div>
            <div style={{ display: "flex", gap: 6 }}>
              <button
                type="button"
                className={kind === "match" ? "btn btn-primary" : "btn btn-ghost"}
                style={{ fontSize: 12.5, padding: "5px 12px" }}
                onClick={() => setKind("match")}
              >
                Match
              </button>
              <button
                type="button"
                className={kind === "training" ? "btn btn-primary" : "btn btn-ghost"}
                style={{ fontSize: 12.5, padding: "5px 12px" }}
                onClick={() => setKind("training")}
              >
                Pitch training
              </button>
            </div>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(175px, 1fr))", gap: 12 }}>
            <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12.5, color: "var(--muted)" }}>
              Squad
              <select className="input" value={squadId} onChange={(e) => setSquadId(Number(e.target.value))}>
                {squads.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>

            {kind === "match" ? (
              <>
                <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12.5, color: "var(--muted)" }}>
                  Opponent
                  <input
                    className="input"
                    placeholder="e.g. Thurles Sarsfields"
                    value={opponent}
                    onChange={(e) => setOpponent(e.target.value)}
                    required
                  />
                </label>
                <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12.5, color: "var(--muted)" }}>
                  Competition
                  <input
                    className="input"
                    placeholder="County Senior League, Championship…"
                    value={competition}
                    onChange={(e) => setCompetition(e.target.value)}
                  />
                </label>
                <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12.5, color: "var(--muted)" }}>
                  Home / Away
                  <select className="input" value={homeAway} onChange={(e) => setHomeAway(e.target.value as GaaHomeAway)}>
                    <option value="home">Home</option>
                    <option value="away">Away</option>
                    <option value="neutral">Neutral</option>
                  </select>
                </label>
              </>
            ) : (
              <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12.5, color: "var(--muted)" }}>
                Session title
                <input
                  className="input"
                  placeholder="e.g. Tuesday Pitch Training"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                />
              </label>
            )}

            <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12.5, color: "var(--muted)" }}>
              Date
              <input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
            </label>
            <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12.5, color: "var(--muted)" }}>
              {kind === "match" ? "Throw-in time" : "Start time"}
              <input className="input" type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} required />
            </label>
            <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12.5, color: "var(--muted)" }}>
              Meet time
              <input className="input" type="time" value={meetTime} onChange={(e) => setMeetTime(e.target.value)} />
            </label>
            <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12.5, color: "var(--muted)" }}>
              Venue / pitch name
              <input
                className="input"
                placeholder="e.g. Semple Stadium / Main Pitch"
                value={venueName}
                onChange={(e) => setVenueName(e.target.value)}
              />
            </label>
            <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12.5, color: "var(--muted)" }}>
              Eircode
              <input
                className="input"
                placeholder="e.g. E41 V6K8"
                value={venueEircode}
                onChange={(e) => setVenueEircode(e.target.value)}
              />
            </label>
            <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12.5, color: "var(--muted)" }}>
              Address (optional)
              <input
                className="input"
                placeholder="Town / County"
                value={venueAddress}
                onChange={(e) => setVenueAddress(e.target.value)}
              />
            </label>
          </div>

          <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12.5, color: "var(--muted)" }}>
            Notes for players (jersey colour, gear, transport, etc.)
            <textarea
              className="input"
              rows={2}
              placeholder="Bring both sets of boots, white shorts…"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </label>

          <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
            <button type="button" className="btn btn-ghost" onClick={() => setShowCreate(false)}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={pending}>
              {pending ? "Saving…" : kind === "match" ? "Create match" : "Create session"}
            </button>
          </div>
        </form>
      )}

      {/* Upcoming */}
      {upcoming.length > 0 && (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <div style={{ fontSize: 14, fontWeight: 600, color: "var(--ink)" }}>Upcoming</div>
          {upcoming.map(renderEventCard)}
        </div>
      )}

      {/* Past / Completed */}
      {past.length > 0 && (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <div style={{ fontSize: 14, fontWeight: 600, color: "var(--muted)" }}>Past & completed</div>
          {past.map(renderEventCard)}
        </div>
      )}

      {squads.length > 0 && upcoming.length === 0 && past.length === 0 && (
        <div className="card" style={{ padding: 32, textAlign: "center", fontSize: 13.5, color: "var(--muted)" }}>
          No fixtures or pitch training sessions match these filters yet.
        </div>
      )}
    </div>
  );
}
