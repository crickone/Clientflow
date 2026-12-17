"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { Calendar, Clock, ExternalLink, MapPin, Plus, Shield, Trophy } from "lucide-react";
import { toast } from "sonner";

import { createGaaEventAction } from "@/app/fixtures/actions";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Dialog, DialogContent } from "@/components/ui/Dialog";
import { EmptyState } from "@/components/ui/EmptyState";
import { Input, Label, Textarea } from "@/components/ui/Input";
import { LinkButton, Select, StatusPill } from "@/components/gaa/gaaUi";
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
  const [createOpen, setCreateOpen] = useState(false);

  // Create form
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

  const filtered = useMemo(
    () =>
      events.filter((ev) => {
        if (filterSquad !== "all" && ev.squadId !== filterSquad) return false;
        if (filterKind !== "all" && ev.kind !== filterKind) return false;
        return true;
      }),
    [events, filterSquad, filterKind],
  );

  const upcoming = useMemo(
    () =>
      filtered
        .filter((e) => e.status === "scheduled" && e.date >= today)
        .sort((a, b) => `${a.date}${a.startTime}`.localeCompare(`${b.date}${b.startTime}`)),
    [filtered, today],
  );

  const past = useMemo(
    () =>
      filtered
        .filter((e) => !(e.status === "scheduled" && e.date >= today))
        .sort((a, b) => `${b.date}${b.startTime}`.localeCompare(`${a.date}${a.startTime}`)),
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
      setCreateOpen(false);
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
      <Card key={ev.id} style={{ padding: "18px 20px", display: "flex", flexDirection: "column", gap: 14 }}>
        <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 14, flexWrap: "wrap" }}>
          <div style={{ display: "flex", flexDirection: "column", gap: 6, minWidth: 0, flex: 1 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <StatusPill tone={ev.kind === "match" ? "info" : "success"}>
                {ev.kind === "match" ? `Match · ${ev.homeAway}` : "Pitch training"}
              </StatusPill>
              <span style={{ fontSize: 13, color: "var(--text-secondary)", fontWeight: 500 }}>{ev.squadName}</span>
              {ev.competition && (
                <span style={{ fontSize: 13, color: "var(--text-tertiary)" }}>· {ev.competition}</span>
              )}
              {ev.teamSheetStatus === "published" && <StatusPill tone="success" dot>Team sheet live</StatusPill>}
            </div>

            <Link
              href={`/fixtures/${ev.id}`}
              style={{ fontSize: 17, fontWeight: 600, color: "var(--text-primary)", textDecoration: "none" }}
            >
              {ev.title}
            </Link>

            <div style={{ display: "flex", alignItems: "center", gap: 16, flexWrap: "wrap", fontSize: 13, color: "var(--text-secondary)" }}>
              <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                <Calendar size={13.5} style={{ color: "var(--text-tertiary)" }} />
                {ev.date}
              </span>
              <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                <Clock size={13.5} style={{ color: "var(--text-tertiary)" }} />
                {ev.kind === "match" ? `Throw-in ${ev.startTime}` : ev.startTime}
                {ev.meetTime ? ` · Meet ${ev.meetTime}` : ""}
              </span>
              {ev.venueName && (
                <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                  <MapPin size={13.5} style={{ color: "var(--text-tertiary)" }} />
                  {maps ? (
                    <a
                      href={maps}
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{ color: "var(--accent-ink)", textDecoration: "none", display: "inline-flex", alignItems: "center", gap: 4 }}
                    >
                      {ev.venueName}
                      {ev.venueEircode ? ` (${ev.venueEircode})` : ""}
                      <ExternalLink size={11} />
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
              <StatusPill tone={outcome === "win" ? "success" : outcome === "loss" ? "danger" : "neutral"}>
                <span className="tabular" style={{ fontWeight: 700 }}>
                  {ourScore} – {oppScore}
                </span>
              </StatusPill>
            )}
            <LinkButton href={`/fixtures/${ev.id}`} variant="secondary" size="sm">
              Availability
            </LinkButton>
            {ev.kind === "match" && (
              <LinkButton href={`/fixtures/${ev.id}/team-sheet`} variant="primary" size="sm">
                <Shield size={13} />
                Team sheet
              </LinkButton>
            )}
          </div>
        </div>

        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 16,
            borderTop: "1px solid var(--hairline)",
            paddingTop: 10,
            fontSize: 12.5,
            fontVariantNumeric: "tabular-nums",
            flexWrap: "wrap",
          }}
        >
          <span style={{ color: "var(--success)", fontWeight: 600 }}>{ev.rsvpCounts.in} in</span>
          <span style={{ color: "var(--warning)" }}>{ev.rsvpCounts.doubtful} doubtful</span>
          <span style={{ color: "var(--danger)" }}>{ev.rsvpCounts.out} out</span>
          <span style={{ color: "var(--text-tertiary)" }}>{ev.rsvpCounts.pending} awaiting reply</span>
        </div>
      </Card>
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      {/* Filter & Action Toolbar */}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 12 }}>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <Select
            compact
            style={{ width: 190 }}
            value={filterSquad}
            onChange={(e) => setFilterSquad(e.target.value === "all" ? "all" : Number(e.target.value))}
          >
            <option value="all">All squads</option>
            {squads.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </Select>

          <div
            style={{
              display: "inline-flex",
              padding: 3,
              borderRadius: "var(--radius)",
              background: "var(--surface-1)",
              border: "1px solid var(--hairline)",
              gap: 2,
            }}
          >
            {(
              [
                { value: "all", label: "All" },
                { value: "match", label: "Matches" },
                { value: "training", label: "Pitch training" },
              ] as const
            ).map((opt) => {
              const active = filterKind === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setFilterKind(opt.value)}
                  style={{
                    padding: "6px 12px",
                    borderRadius: 7,
                    border: "none",
                    fontSize: 13,
                    fontWeight: active ? 600 : 500,
                    background: active ? "var(--surface-3)" : "transparent",
                    color: active ? "var(--text-primary)" : "var(--text-secondary)",
                    cursor: "pointer",
                  }}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        <Button type="button" onClick={() => setCreateOpen(true)} disabled={squads.length === 0}>
          <Plus size={15} />
          New fixture or training
        </Button>
      </div>

      {squads.length === 0 ? (
        <EmptyState
          icon={<Trophy size={30} strokeWidth={1.4} />}
          title="Set up a squad first"
          message="Create at least one squad (e.g. Senior Hurling or Junior Football) to schedule matches, track player RSVPs, and publish 1–15 team sheets."
          action={
            <LinkButton href="/squads" variant="primary" size="md">
              <Shield size={15} />
              Go to Squads
            </LinkButton>
          }
        />
      ) : upcoming.length === 0 && past.length === 0 ? (
        <EmptyState
          icon={<Calendar size={30} strokeWidth={1.4} />}
          title="No fixtures or pitch sessions yet"
          message="Schedule a match or training session with venue, Eircode, meet time, and throw-in time."
          action={
            <Button type="button" onClick={() => setCreateOpen(true)}>
              <Plus size={15} />
              New fixture or training
            </Button>
          }
        />
      ) : (
        <>
          {upcoming.length > 0 && (
            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <div style={{ fontSize: 13.5, fontWeight: 600, color: "var(--text-primary)" }}>
                Upcoming ({upcoming.length})
              </div>
              {upcoming.map(renderEventCard)}
            </div>
          )}

          {past.length > 0 && (
            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <div style={{ fontSize: 13.5, fontWeight: 600, color: "var(--text-secondary)" }}>
                Past & completed ({past.length})
              </div>
              {past.map(renderEventCard)}
            </div>
          )}
        </>
      )}

      {/* Schedule Modal */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent
          title={kind === "match" ? "Schedule match" : "Schedule pitch training"}
          description="Players on the squad see this immediately in the Player App and can confirm availability in one tap."
          width={600}
        >
          <form onSubmit={handleCreate} style={{ display: "flex", flexDirection: "column", gap: 16 }}>
            {/* Segmented Match / Training Switch */}
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "1fr 1fr",
                padding: 4,
                borderRadius: "var(--radius)",
                background: "var(--surface-1)",
                border: "1px solid var(--hairline)",
                gap: 4,
              }}
            >
              {(["match", "training"] as const).map((k) => {
                const active = kind === k;
                return (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setKind(k)}
                    style={{
                      padding: "8px 12px",
                      borderRadius: 7,
                      border: "none",
                      fontSize: 13.5,
                      fontWeight: 600,
                      background: active ? "var(--accent-soft)" : "transparent",
                      color: active ? "var(--accent-ink)" : "var(--text-secondary)",
                      cursor: "pointer",
                    }}
                  >
                    {k === "match" ? "Match" : "Pitch training"}
                  </button>
                );
              })}
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
              <div>
                <Label htmlFor="ev-squad">Squad</Label>
                <Select id="ev-squad" value={squadId} onChange={(e) => setSquadId(Number(e.target.value))}>
                  {squads.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </Select>
              </div>

              {kind === "match" ? (
                <>
                  <div>
                    <Label htmlFor="ev-opp">Opponent</Label>
                    <Input
                      id="ev-opp"
                      placeholder="e.g. Thurles Sarsfields"
                      value={opponent}
                      onChange={(e) => setOpponent(e.target.value)}
                      required
                    />
                  </div>
                  <div>
                    <Label htmlFor="ev-comp">Competition</Label>
                    <Input
                      id="ev-comp"
                      placeholder="County Senior League, Championship…"
                      value={competition}
                      onChange={(e) => setCompetition(e.target.value)}
                    />
                  </div>
                  <div>
                    <Label htmlFor="ev-ha">Home / Away</Label>
                    <Select id="ev-ha" value={homeAway} onChange={(e) => setHomeAway(e.target.value as GaaHomeAway)}>
                      <option value="home">Home</option>
                      <option value="away">Away</option>
                      <option value="neutral">Neutral</option>
                    </Select>
                  </div>
                </>
              ) : (
                <div>
                  <Label htmlFor="ev-title">Session title</Label>
                  <Input
                    id="ev-title"
                    placeholder="e.g. Tuesday Pitch Training"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                  />
                </div>
              )}

              <div>
                <Label htmlFor="ev-date">Date</Label>
                <Input id="ev-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                <div>
                  <Label htmlFor="ev-start">{kind === "match" ? "Throw-in" : "Start"}</Label>
                  <Input
                    id="ev-start"
                    type="time"
                    value={startTime}
                    onChange={(e) => setStartTime(e.target.value)}
                    required
                  />
                </div>
                <div>
                  <Label htmlFor="ev-meet">Meet time</Label>
                  <Input id="ev-meet" type="time" value={meetTime} onChange={(e) => setMeetTime(e.target.value)} />
                </div>
              </div>

              <div>
                <Label htmlFor="ev-venue">Venue / pitch name</Label>
                <Input
                  id="ev-venue"
                  placeholder="e.g. Semple Stadium / Main Pitch"
                  value={venueName}
                  onChange={(e) => setVenueName(e.target.value)}
                />
              </div>
              <div>
                <Label htmlFor="ev-eircode">Eircode</Label>
                <Input
                  id="ev-eircode"
                  placeholder="e.g. E41 V6K8"
                  value={venueEircode}
                  onChange={(e) => setVenueEircode(e.target.value)}
                />
              </div>
              <div style={{ gridColumn: "1 / -1" }}>
                <Label htmlFor="ev-addr">Address (optional)</Label>
                <Input
                  id="ev-addr"
                  placeholder="Town / County"
                  value={venueAddress}
                  onChange={(e) => setVenueAddress(e.target.value)}
                />
              </div>
              <div style={{ gridColumn: "1 / -1" }}>
                <Label htmlFor="ev-notes">Notes for players (gear, shorts, transport)</Label>
                <Textarea
                  id="ev-notes"
                  rows={2}
                  placeholder="Bring moulded & screw-in boots, white shorts…"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  style={{ minHeight: 72 }}
                />
              </div>
            </div>

            <div style={{ display: "flex", justifyContent: "flex-end", gap: 10, paddingTop: 4 }}>
              <Button type="button" variant="secondary" onClick={() => setCreateOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" loading={pending}>
                {kind === "match" ? "Create match" : "Create session"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
