"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { Copy, Download, Eye, EyeOff, Save, Search, Sparkles } from "lucide-react";
import { toast } from "sonner";

import { copyPreviousTeamSheetAction, saveTeamSheetAction } from "@/app/fixtures/actions";
import { GaaPitchBoard, type PitchBoardSlot } from "@/components/gaa/GaaPitchBoard";
import {
  firstSubSlotNumber,
  GAA_AVAILABILITY_LABEL,
  GAA_RSVP_LABEL,
  normaliseGaaFormat,
  startingSlotNumbers,
  type GaaFormat,
  type GaaRoleBadge,
  type GaaTeamSheetStatus,
} from "@/lib/gaa/model";
import type { EventRosterRow, TeamSheetView } from "@/lib/gaa/store";

function rsvpRank(row: EventRosterRow): number {
  if (row.availabilityStatus === "injured" || row.availabilityStatus === "unavailable") return 4;
  if (row.rsvpStatus === "in") return 0;
  if (row.rsvpStatus === null) return 1;
  if (row.rsvpStatus === "doubtful") return 2;
  return 3;
}

export function TeamSheetEditor({
  sheet,
  roster,
}: {
  sheet: TeamSheetView;
  roster: EventRosterRow[];
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const [format, setFormat] = useState<GaaFormat>(normaliseGaaFormat(sheet.format));
  const [status, setStatus] = useState<GaaTeamSheetStatus>(sheet.status);
  const [tacticalNotes, setTacticalNotes] = useState<string>(sheet.tacticalNotes ?? "");
  const [slots, setSlots] = useState<PitchBoardSlot[]>(() =>
    sheet.slots.map((s) => ({
      slotNumber: s.slotNumber,
      clientId: s.clientId,
      playerName: s.playerName,
      customLabel: s.customLabel,
      roleBadge: s.roleBadge,
      note: s.note,
      availabilityStatus: s.availabilityStatus,
      rsvpStatus: s.rsvpStatus,
    })),
  );
  const [selectedSlot, setSelectedSlot] = useState<number | null>(1);
  const [extraSubCount, setExtraSubCount] = useState(0);
  const [search, setSearch] = useState("");
  const [customName, setCustomName] = useState("");
  const [dirty, setDirty] = useState(false);

  const rosterByClient = useMemo(() => new Map(roster.map((r) => [r.clientId, r])), [roster]);
  const assignedClientIds = useMemo(
    () => new Set(slots.map((s) => s.clientId).filter((id): id is number => id != null)),
    [slots],
  );
  const slotMap = useMemo(() => new Map(slots.map((s) => [s.slotNumber, s])), [slots]);

  const sortedRoster = useMemo(() => {
    const q = search.trim().toLowerCase();
    return [...roster]
      .filter((r) => !q || r.fullName.toLowerCase().includes(q) || (r.primaryPosition ?? "").toLowerCase().includes(q))
      .sort((a, b) => rsvpRank(a) - rsvpRank(b) || a.fullName.localeCompare(b.fullName));
  }, [roster, search]);

  const allSlotsForBoard = useMemo(() => {
    const firstSub = firstSubSlotNumber(format);
    const highest = slots.reduce((m, s) => Math.max(m, s.slotNumber), firstSub + 5 + extraSubCount);
    const list = [...slots];
    if (extraSubCount > 0 && !list.some((s) => s.slotNumber === highest)) {
      list.push({ slotNumber: highest, clientId: null, playerName: null });
    }
    return list;
  }, [slots, format, extraSubCount]);

  function nextEmptySlot(currentSlots: PitchBoardSlot[], afterSlot: number): number | null {
    const starters = startingSlotNumbers(format);
    const occupied = new Set(
      currentSlots.filter((s) => s.clientId != null || s.customLabel).map((s) => s.slotNumber),
    );
    for (const n of starters) {
      if (n > afterSlot && !occupied.has(n)) return n;
    }
    for (const n of starters) {
      if (!occupied.has(n)) return n;
    }
    const firstSub = firstSubSlotNumber(format);
    for (let n = firstSub; n <= firstSub + 12; n++) {
      if (!occupied.has(n)) return n;
    }
    return null;
  }

  function handleSelectSlot(slotNumber: number) {
    // If another slot is selected and user clicks a second filled slot, offer instant swap if both filled
    if (selectedSlot !== null && selectedSlot !== slotNumber) {
      const a = slotMap.get(selectedSlot);
      const b = slotMap.get(slotNumber);
      if (a && (a.clientId != null || a.customLabel) && b && (b.clientId != null || b.customLabel)) {
        setSlots((prev) =>
          prev.map((s) => {
            if (s.slotNumber === selectedSlot) return { ...b, slotNumber: selectedSlot };
            if (s.slotNumber === slotNumber) return { ...a, slotNumber };
            return s;
          }),
        );
        setDirty(true);
        setSelectedSlot(slotNumber);
        toast.success(`Swapped #${selectedSlot} and #${slotNumber}`);
        return;
      }
    }
    setSelectedSlot(slotNumber);
  }

  function assignPlayerToSlot(row: EventRosterRow) {
    const targetSlot = selectedSlot ?? nextEmptySlot(slots, 0) ?? 1;
    setSlots((prev) => {
      // Remove player from any existing slot so a player only appears once
      const cleaned = prev.filter((s) => s.clientId !== row.clientId && s.slotNumber !== targetSlot);
      const next: PitchBoardSlot[] = [
        ...cleaned,
        {
          slotNumber: targetSlot,
          clientId: row.clientId,
          playerName: row.fullName,
          customLabel: null,
          roleBadge: null,
          note: null,
          availabilityStatus: row.availabilityStatus,
          rsvpStatus: row.rsvpStatus,
        },
      ];
      const nextOpen = nextEmptySlot(next, targetSlot);
      if (nextOpen !== null) setSelectedSlot(nextOpen);
      return next;
    });
    setDirty(true);
  }

  function assignCustomLabel(e: React.FormEvent) {
    e.preventDefault();
    const label = customName.trim();
    if (!label || selectedSlot == null) return;
    setSlots((prev) => [
      ...prev.filter((s) => s.slotNumber !== selectedSlot),
      {
        slotNumber: selectedSlot,
        clientId: null,
        playerName: label,
        customLabel: label,
        roleBadge: null,
        note: null,
      },
    ]);
    setCustomName("");
    setDirty(true);
  }

  function clearSlot(slotNumber: number) {
    setSlots((prev) => prev.filter((s) => s.slotNumber !== slotNumber));
    setDirty(true);
  }

  function setRoleBadge(slotNumber: number, badge: GaaRoleBadge | null) {
    setSlots((prev) =>
      prev.map((s) => {
        if (s.slotNumber === slotNumber) return { ...s, roleBadge: badge };
        // Keep only one Captain or Vice-Captain on the sheet
        if (badge && s.roleBadge === badge) return { ...s, roleBadge: null };
        return s;
      }),
    );
    setDirty(true);
  }

  function autoFillByJersey() {
    const validStarters = new Set(startingSlotNumbers(format));
    const nextSlots: PitchBoardSlot[] = [];
    const usedClients = new Set<number>();

    // First place fit/in players who have a defaultJersey matching a starter slot
    for (const row of sortedRoster) {
      if (row.availabilityStatus === "injured" || row.availabilityStatus === "unavailable" || row.rsvpStatus === "out") {
        continue;
      }
      if (row.defaultJersey && validStarters.has(row.defaultJersey) && !nextSlots.some((s) => s.slotNumber === row.defaultJersey)) {
        nextSlots.push({
          slotNumber: row.defaultJersey,
          clientId: row.clientId,
          playerName: row.fullName,
          availabilityStatus: row.availabilityStatus,
          rsvpStatus: row.rsvpStatus,
        });
        usedClients.add(row.clientId);
      }
    }

    // Fill remaining starter slots + bench with remaining available players
    const remainingStarters = startingSlotNumbers(format).filter((n) => !nextSlots.some((s) => s.slotNumber === n));
    let subNum = firstSubSlotNumber(format);
    for (const row of sortedRoster) {
      if (usedClients.has(row.clientId)) continue;
      if (row.availabilityStatus === "injured" || row.availabilityStatus === "unavailable" || row.rsvpStatus === "out") {
        continue;
      }
      const nextSlotNum = remainingStarters.shift() ?? subNum++;
      nextSlots.push({
        slotNumber: nextSlotNum,
        clientId: row.clientId,
        playerName: row.fullName,
        availabilityStatus: row.availabilityStatus,
        rsvpStatus: row.rsvpStatus,
      });
      usedClients.add(row.clientId);
    }

    setSlots(nextSlots);
    setDirty(true);
    toast.success(`Placed ${nextSlots.length} available players`);
  }

  function persist(nextStatus: GaaTeamSheetStatus = status) {
    startTransition(async () => {
      const cleanSlots = slots
        .filter((s) => s.clientId != null || s.customLabel)
        .map((s) => ({
          slotNumber: s.slotNumber,
          clientId: s.clientId,
          customLabel: s.customLabel ?? null,
          roleBadge: s.roleBadge ?? null,
          note: s.note ?? null,
        }));
      const res = await saveTeamSheetAction(sheet.id, sheet.eventId, {
        format,
        status: nextStatus,
        tacticalNotes: tacticalNotes.trim() || null,
        slots: cleanSlots,
      });
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      setStatus(nextStatus);
      setDirty(false);
      toast.success(
        nextStatus === "published"
          ? "Team sheet published to players"
          : "Team sheet draft saved",
      );
      router.refresh();
    });
  }

  function handleCopyPrevious() {
    startTransition(async () => {
      const res = await copyPreviousTeamSheetAction(sheet.id, sheet.eventId);
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      toast.success("Copied previous match lineup");
      router.refresh();
      // Hard reload state from refreshed server props
      window.location.reload();
    });
  }

  const activeSlot = selectedSlot != null ? slotMap.get(selectedSlot) : undefined;
  const filledStartersCount = startingSlotNumbers(format).filter((n) => {
    const s = slotMap.get(n);
    return s && (s.clientId != null || s.customLabel);
  }).length;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      {/* Top Toolbar */}
      <div
        className="card"
        style={{
          padding: "12px 16px",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          flexWrap: "wrap",
          gap: 10,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <select
            className="input"
            style={{ width: "auto", height: 34, fontSize: 13 }}
            value={format}
            onChange={(e) => {
              setFormat(normaliseGaaFormat(Number(e.target.value)));
              setDirty(true);
            }}
          >
            <option value={15}>15-a-side (1–15)</option>
            <option value={13}>13-a-side</option>
            <option value={11}>11-a-side</option>
            <option value={9}>9-a-side</option>
          </select>

          <button type="button" className="btn btn-ghost" style={{ fontSize: 12.5, padding: "6px 10px" }} onClick={handleCopyPrevious} disabled={pending}>
            <Copy size={13} />
            Copy previous match
          </button>

          <button type="button" className="btn btn-ghost" style={{ fontSize: 12.5, padding: "6px 10px" }} onClick={autoFillByJersey} disabled={pending}>
            <Sparkles size={13} />
            Auto-fill available
          </button>

          <span style={{ fontSize: 12.5, color: "var(--muted)" }}>
            {filledStartersCount}/{format} starters named
            {dirty ? " · Unsaved changes" : ""}
          </span>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <a
            href={`/api/gaa/team-sheets/${sheet.id}/image?download=1`}
            className="btn btn-ghost"
            style={{ fontSize: 12.5, padding: "6px 12px" }}
            onClick={(e) => {
              if (dirty) {
                e.preventDefault();
                toast.info("Save your changes first so the PNG matches your latest lineup.");
              }
            }}
          >
            <Download size={14} />
            Download PNG
          </a>

          <button
            type="button"
            className="btn btn-ghost"
            style={{ fontSize: 12.5, padding: "6px 12px" }}
            disabled={pending}
            onClick={() => persist("draft")}
          >
            <Save size={14} />
            {status === "published" ? "Unpublish to draft" : "Save draft"}
          </button>

          <button
            type="button"
            className="btn btn-primary"
            style={{ fontSize: 12.5, padding: "6px 14px" }}
            disabled={pending}
            onClick={() => persist("published")}
          >
            {status === "published" ? <Eye size={14} /> : <EyeOff size={14} />}
            {pending ? "Saving…" : status === "published" ? "Update live team sheet" : "Publish to players"}
          </button>
        </div>
      </div>

      {/* Main Split: Pitch Board + Player Selector Sidebar */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "minmax(0, 1.55fr) minmax(290px, 1fr)",
          gap: 18,
          alignItems: "start",
        }}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <GaaPitchBoard
            format={format}
            slots={allSlotsForBoard}
            primaryColour={sheet.primaryColour}
            secondaryColour={sheet.secondaryColour}
            squadName={sheet.squadName}
            editable
            selectedSlot={selectedSlot}
            onSelectSlot={handleSelectSlot}
            onClearSlot={clearSlot}
            onAddSubSlot={() => setExtraSubCount((c) => c + 1)}
          />

          <div className="card" style={{ padding: 14, display: "flex", flexDirection: "column", gap: 6 }}>
            <label style={{ fontSize: 13, fontWeight: 600, color: "var(--ink)" }}>
              Tactical & matchday notes (shown to players when published)
            </label>
            <textarea
              className="input"
              rows={3}
              placeholder="e.g. Press opposition short puckouts, wear white shorts, warm-up starts 13:15 sharp."
              value={tacticalNotes}
              onChange={(e) => {
                setTacticalNotes(e.target.value);
                setDirty(true);
              }}
            />
          </div>
        </div>

        {/* Right Column: Selected Slot Controls + Squad Panel */}
        <div style={{ display: "flex", flexDirection: "column", gap: 14, position: "sticky", top: 20 }}>
          <div className="card" style={{ padding: 14, display: "flex", flexDirection: "column", gap: 10 }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <div style={{ fontSize: 13.5, fontWeight: 600, color: "var(--ink)" }}>
                Selected jersey: #{selectedSlot ?? "—"}
              </div>
              {activeSlot && (activeSlot.clientId != null || activeSlot.customLabel) && (
                <div style={{ display: "flex", gap: 4 }}>
                  <button
                    type="button"
                    className={activeSlot.roleBadge === "captain" ? "btn btn-primary" : "btn btn-ghost"}
                    style={{ fontSize: 11.5, padding: "3px 8px" }}
                    onClick={() =>
                      setRoleBadge(
                        activeSlot.slotNumber,
                        activeSlot.roleBadge === "captain" ? null : "captain",
                      )
                    }
                  >
                    C
                  </button>
                  <button
                    type="button"
                    className={activeSlot.roleBadge === "vice_captain" ? "btn btn-primary" : "btn btn-ghost"}
                    style={{ fontSize: 11.5, padding: "3px 8px" }}
                    onClick={() =>
                      setRoleBadge(
                        activeSlot.slotNumber,
                        activeSlot.roleBadge === "vice_captain" ? null : "vice_captain",
                      )
                    }
                  >
                    VC
                  </button>
                </div>
              )}
            </div>
            <div style={{ fontSize: 12, color: "var(--muted)" }}>
              Tap a player below to place them in #{selectedSlot ?? 1}. Tap two filled jerseys on the pitch to swap them.
            </div>
            <form onSubmit={assignCustomLabel} style={{ display: "flex", gap: 6 }}>
              <input
                className="input"
                style={{ fontSize: 12.5, height: 32 }}
                placeholder="Or type guest / unregistered name…"
                value={customName}
                onChange={(e) => setCustomName(e.target.value)}
              />
              <button type="submit" className="btn btn-ghost" style={{ fontSize: 12, padding: "4px 10px" }}>
                Place
              </button>
            </form>
          </div>

          <div className="card" style={{ padding: 14, display: "flex", flexDirection: "column", gap: 10 }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <div style={{ fontSize: 13.5, fontWeight: 600, color: "var(--ink)" }}>Squad panel</div>
              <span style={{ fontSize: 12, color: "var(--muted)" }}>{roster.length} players</span>
            </div>

            <div style={{ position: "relative" }}>
              <Search size={13} style={{ position: "absolute", left: 10, top: 10, color: "var(--muted)" }} />
              <input
                className="input"
                style={{ paddingLeft: 30, fontSize: 13, height: 34 }}
                placeholder="Filter players or position…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: 6, maxHeight: 460, overflowY: "auto" }}>
              {sortedRoster.length === 0 ? (
                <div style={{ fontSize: 12.5, color: "var(--muted)", padding: 12, textAlign: "center" }}>
                  No squad players found. Add players on the Squad page first.
                </div>
              ) : (
                sortedRoster.map((row) => {
                  const placedSlot = slots.find((s) => s.clientId === row.clientId)?.slotNumber ?? null;
                  const injured =
                    row.availabilityStatus === "injured" || row.availabilityStatus === "unavailable";
                  const rsvpColor =
                    row.rsvpStatus === "in"
                      ? "#22c55e"
                      : row.rsvpStatus === "doubtful"
                        ? "#f59e0b"
                        : row.rsvpStatus === "out"
                          ? "#ef4444"
                          : "var(--muted)";

                  return (
                    <button
                      key={row.clientId}
                      type="button"
                      onClick={() => assignPlayerToSlot(row)}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 8,
                        padding: "8px 10px",
                        borderRadius: 10,
                        border: placedSlot ? "1px solid var(--accent)" : "1px solid var(--border)",
                        background: placedSlot
                          ? "color-mix(in srgb, var(--accent) 10%, var(--surface))"
                          : "var(--surface-2, var(--bg))",
                        textAlign: "left",
                        cursor: "pointer",
                        opacity: injured || row.rsvpStatus === "out" ? 0.68 : 1,
                      }}
                    >
                      <div style={{ minWidth: 0 }}>
                        <div
                          style={{
                            fontSize: 13,
                            fontWeight: 600,
                            color: "var(--ink)",
                            whiteSpace: "nowrap",
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                          }}
                        >
                          {row.fullName}
                        </div>
                        <div style={{ fontSize: 11.5, color: "var(--muted)", display: "flex", gap: 6 }}>
                          {row.primaryPosition && <span>{row.primaryPosition}</span>}
                          {row.defaultJersey && <span>#{row.defaultJersey}</span>}
                          {injured && (
                            <span style={{ color: "#ef4444", fontWeight: 600 }}>
                              {GAA_AVAILABILITY_LABEL[row.availabilityStatus]}
                            </span>
                          )}
                        </div>
                      </div>
                      <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
                        <span style={{ fontSize: 11, fontWeight: 600, color: rsvpColor }}>
                          {row.rsvpStatus ? GAA_RSVP_LABEL[row.rsvpStatus] : "Pending"}
                        </span>
                        {placedSlot && (
                          <span
                            style={{
                              fontSize: 11,
                              fontWeight: 700,
                              padding: "2px 6px",
                              borderRadius: 6,
                              background: "var(--accent)",
                              color: "#fff",
                              fontVariantNumeric: "tabular-nums",
                            }}
                          >
                            #{placedSlot}
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {rosterByClient.size > 0 && assignedClientIds.size > 0 && (
            <div style={{ fontSize: 12, color: "var(--muted)", textAlign: "center" }}>
              {assignedClientIds.size} squad {assignedClientIds.size === 1 ? "player" : "players"} selected on sheet
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
