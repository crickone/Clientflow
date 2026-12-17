"use client";

import { useRouter } from "next/navigation";
import { useCallback, useMemo, useRef, useState, useTransition } from "react";
import { Copy, Download, Eye, EyeOff, GripVertical, Save, Search, Sparkles } from "lucide-react";
import { toast } from "sonner";

import { copyPreviousTeamSheetAction, saveTeamSheetAction } from "@/app/fixtures/actions";
import { formatPitchName, GaaPitchBoard, type PitchBoardSlot } from "@/components/gaa/GaaPitchBoard";
import { Select, StatusPill } from "@/components/gaa/gaaUi";
import { useMagneticPitchDrag, type DragPayload } from "@/components/gaa/useMagneticPitchDrag";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Input, Label, Textarea } from "@/components/ui/Input";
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

  const slotsRef = useRef(slots);
  slotsRef.current = slots;

  const rosterById = useMemo(
    () => new Map(roster.map((r) => [r.clientId, r])),
    [roster],
  );

  const slotMap = useMemo(() => new Map(slots.map((s) => [s.slotNumber, s])), [slots]);
  const assignedClientIds = useMemo(
    () => new Set(slots.map((s) => s.clientId).filter((id): id is number => id != null)),
    [slots],
  );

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

  /** Magnetic drop handler: snaps player into target position & swaps cleanly if occupied. */
  const handleDropOnSlot = useCallback(
    (payload: DragPayload, targetSlot: number): number[] => {
      const current = slotsRef.current;

      // Resolve effective origin slot (either dragged directly from pitch/bench OR an already-placed squad player)
      const effectiveSourceSlot =
        payload.sourceSlot ??
        (payload.clientId != null
          ? current.find((s) => s.clientId === payload.clientId)?.slotNumber ?? null
          : null);

      if (effectiveSourceSlot === targetSlot) return [];

      const targetEntry = current.find(
        (s) => s.slotNumber === targetSlot && (s.clientId != null || Boolean(s.customLabel)),
      );

      if (effectiveSourceSlot != null) {
        const sourceEntry = current.find(
          (s) => s.slotNumber === effectiveSourceSlot && (s.clientId != null || Boolean(s.customLabel)),
        );
        if (!sourceEntry) return [];

        const next = current.filter(
          (s) => s.slotNumber !== effectiveSourceSlot && s.slotNumber !== targetSlot,
        );
        next.push({ ...sourceEntry, slotNumber: targetSlot });
        if (targetEntry) {
          next.push({ ...targetEntry, slotNumber: effectiveSourceSlot });
        }

        setSlots(next);
        setSelectedSlot(targetSlot);
        setDirty(true);

        if (targetEntry) {
          toast.success(`Swapped #${effectiveSourceSlot} and #${targetSlot}`);
          return [targetSlot, effectiveSourceSlot];
        }
        toast.success(`Moved ${formatPitchName(payload.playerName)} to #${targetSlot}`);
        return [targetSlot];
      }

      // Unplaced player dragged from the Squad panel directly onto a magnetic dock
      if (payload.clientId != null) {
        const row = rosterById.get(payload.clientId);
        const next = current.filter(
          (s) => s.clientId !== payload.clientId && s.slotNumber !== targetSlot,
        );
        next.push({
          slotNumber: targetSlot,
          clientId: payload.clientId,
          playerName: row?.fullName ?? payload.playerName,
          customLabel: null,
          roleBadge: null,
          note: null,
          availabilityStatus: row?.availabilityStatus ?? null,
          rsvpStatus: row?.rsvpStatus ?? null,
        });
        setSlots(next);
        setSelectedSlot(targetSlot);
        setDirty(true);
        toast.success(`Placed ${formatPitchName(row?.fullName ?? payload.playerName)} at #${targetSlot}`);
        return [targetSlot];
      }

      return [];
    },
    [rosterById],
  );

  const { activeDrag, snappedSlots, ghostRef, beginPointerDrag, wasJustDragged } =
    useMagneticPitchDrag({ onDropOnSlot: handleDropOnSlot });

  function nextEmptySlot(currentSlots: PitchBoardSlot[], afterSlot: number): number | null {
    const starters = startingSlotNumbers(format);
    const occupied = new Set(
      currentSlots.filter((s) => s.clientId != null || s.customLabel).map((s) => s.slotNumber),
    );
    for (const n of starters) if (n > afterSlot && !occupied.has(n)) return n;
    for (const n of starters) if (!occupied.has(n)) return n;
    const firstSub = firstSubSlotNumber(format);
    for (let n = firstSub; n <= firstSub + 12; n++) if (!occupied.has(n)) return n;
    return null;
  }

  function handleSelectSlot(slotNumber: number) {
    if (wasJustDragged()) return;
    setSelectedSlot(slotNumber);
  }

  function assignPlayerToSlot(row: EventRosterRow) {
    if (wasJustDragged()) return;
    const targetSlot = selectedSlot ?? nextEmptySlot(slots, 0) ?? 1;
    const existing = slots.find((s) => s.clientId === row.clientId);

    // If clicking an already-placed player while another filled slot is selected, swap cleanly
    if (existing && existing.slotNumber !== targetSlot) {
      handleDropOnSlot(
        {
          sourceSlot: existing.slotNumber,
          clientId: row.clientId,
          playerName: row.fullName,
          roleBadge: existing.roleBadge ?? null,
          rsvpStatus: row.rsvpStatus,
          originNumber: existing.slotNumber,
        },
        targetSlot,
      );
      return;
    }

    setSlots((prev) => {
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

    for (const row of sortedRoster) {
      if (row.availabilityStatus === "injured" || row.availabilityStatus === "unavailable" || row.rsvpStatus === "out") continue;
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

    const remainingStarters = startingSlotNumbers(format).filter((n) => !nextSlots.some((s) => s.slotNumber === n));
    let subNum = firstSubSlotNumber(format);
    for (const row of sortedRoster) {
      if (usedClients.has(row.clientId)) continue;
      if (row.availabilityStatus === "injured" || row.availabilityStatus === "unavailable" || row.rsvpStatus === "out") continue;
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
      toast.success(nextStatus === "published" ? "Team sheet published to Player App" : "Draft saved");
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
      window.location.reload();
    });
  }

  const activeSlot = selectedSlot != null ? slotMap.get(selectedSlot) : undefined;
  const filledStartersCount = startingSlotNumbers(format).filter((n) => {
    const s = slotMap.get(n);
    return s && (s.clientId != null || s.customLabel);
  }).length;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      {/* Top Action Toolbar */}
      <Card
        style={{
          padding: "14px 18px",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          flexWrap: "wrap",
          gap: 12,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <Select
            compact
            style={{ width: 150 }}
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
          </Select>

          <Button type="button" variant="secondary" size="sm" onClick={handleCopyPrevious} disabled={pending}>
            <Copy size={13} />
            Copy previous
          </Button>

          <Button type="button" variant="secondary" size="sm" onClick={autoFillByJersey} disabled={pending}>
            <Sparkles size={13} />
            Auto-fill available
          </Button>

          <StatusPill tone={status === "published" ? "success" : "neutral"} dot>
            {status === "published" ? "Published" : "Draft"} · {filledStartersCount}/{format}
          </StatusPill>
          {dirty && <StatusPill tone="warning">Unsaved changes</StatusPill>}
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <a
            href={`/api/gaa/team-sheets/${sheet.id}/image?download=1`}
            className="btn btn--secondary btn--sm"
            style={{ textDecoration: "none" }}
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

          <Button type="button" variant="secondary" size="sm" loading={pending} onClick={() => persist("draft")}>
            <Save size={14} />
            {status === "published" ? "Unpublish" : "Save draft"}
          </Button>

          <Button type="button" variant="primary" size="sm" loading={pending} onClick={() => persist("published")}>
            {status === "published" ? <Eye size={14} /> : <EyeOff size={14} />}
            {status === "published" ? "Update live sheet" : "Publish to players"}
          </Button>
        </div>
      </Card>

      {/* Main Split: Pitch Board + Player Selector */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "minmax(0, 1.55fr) minmax(300px, 1fr)",
          gap: 18,
          alignItems: "start",
        }}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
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
            activeDrag={activeDrag}
            snappedSlots={snappedSlots}
            ghostRef={ghostRef}
            onSlotPointerDown={beginPointerDrag}
          />

          <Card style={{ padding: 18, display: "flex", flexDirection: "column", gap: 8 }}>
            <Label htmlFor="ts-notes">Tactical & matchday notes (shown to players when published)</Label>
            <Textarea
              id="ts-notes"
              rows={3}
              placeholder="e.g. Press opposition short puckouts, wear white shorts, warm-up starts 13:15 sharp."
              value={tacticalNotes}
              onChange={(e) => {
                setTacticalNotes(e.target.value);
                setDirty(true);
              }}
              style={{ minHeight: 84 }}
            />
          </Card>
        </div>

        {/* Right Sidebar: Slot Inspector + Draggable Squad Panel */}
        <div style={{ display: "flex", flexDirection: "column", gap: 14, position: "sticky", top: 20 }}>
          <Card style={{ padding: 18, display: "flex", flexDirection: "column", gap: 12 }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
              <div style={{ fontSize: 14, fontWeight: 600, color: "var(--text-primary)" }}>
                Selected jersey #{selectedSlot ?? "—"}
              </div>
              {activeSlot && (activeSlot.clientId != null || activeSlot.customLabel) && (
                <div style={{ display: "flex", gap: 6 }}>
                  <Button
                    type="button"
                    size="sm"
                    variant={activeSlot.roleBadge === "captain" ? "primary" : "secondary"}
                    onClick={() =>
                      setRoleBadge(activeSlot.slotNumber, activeSlot.roleBadge === "captain" ? null : "captain")
                    }
                  >
                    C
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant={activeSlot.roleBadge === "vice_captain" ? "primary" : "secondary"}
                    onClick={() =>
                      setRoleBadge(
                        activeSlot.slotNumber,
                        activeSlot.roleBadge === "vice_captain" ? null : "vice_captain",
                      )
                    }
                  >
                    VC
                  </Button>
                </div>
              )}
            </div>
            <div style={{ fontSize: 12.5, color: "var(--text-tertiary)", lineHeight: 1.45 }}>
              Drag any player on the pitch, bench, or squad list to snap into a position or swap. Click a jersey to set Captain (C/VC).
            </div>
            <form onSubmit={assignCustomLabel} style={{ display: "flex", gap: 8 }}>
              <Input
                placeholder="Or type guest / trialist name…"
                value={customName}
                onChange={(e) => setCustomName(e.target.value)}
                style={{ padding: "8px 12px", fontSize: 13 }}
              />
              <Button type="submit" variant="secondary" size="sm">
                Place
              </Button>
            </form>
          </Card>

          <Card style={{ padding: 18, display: "flex", flexDirection: "column", gap: 12 }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <div style={{ fontSize: 14, fontWeight: 600, color: "var(--text-primary)" }}>Squad panel</div>
              <span style={{ fontSize: 12, color: "var(--text-tertiary)" }}>
                {assignedClientIds.size}/{roster.length} placed
              </span>
            </div>

            <div style={{ position: "relative" }}>
              <Search
                size={14}
                style={{ position: "absolute", left: 11, top: "50%", transform: "translateY(-50%)", color: "var(--text-tertiary)" }}
              />
              <Input
                style={{ paddingLeft: 32, paddingTop: 8, paddingBottom: 8, fontSize: 13 }}
                placeholder="Filter players or position…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: 6, maxHeight: 480, overflowY: "auto" }}>
              {sortedRoster.length === 0 ? (
                <div style={{ fontSize: 13, color: "var(--text-tertiary)", padding: 16, textAlign: "center" }}>
                  No squad players found. Add players on the Squad page first.
                </div>
              ) : (
                sortedRoster.map((row) => {
                  const placedEntry = slots.find((s) => s.clientId === row.clientId) ?? null;
                  const placedSlot = placedEntry?.slotNumber ?? null;
                  const injured =
                    row.availabilityStatus === "injured" || row.availabilityStatus === "unavailable";
                  const rsvpColor =
                    row.rsvpStatus === "in"
                      ? "var(--success)"
                      : row.rsvpStatus === "doubtful"
                        ? "var(--warning)"
                        : row.rsvpStatus === "out"
                          ? "var(--danger)"
                          : "var(--text-tertiary)";

                  const isBeingDragged = activeDrag?.clientId === row.clientId;

                  return (
                    <button
                      key={row.clientId}
                      type="button"
                      className="gaa-squad-row"
                      onClick={() => assignPlayerToSlot(row)}
                      onPointerDown={(e) => {
                        // On desktop mouse, dragging starts from anywhere on the row;
                        // on touch, only from the drag handle so scrolling the list stays native.
                        if (
                          e.pointerType !== "mouse" &&
                          !(e.target as HTMLElement).closest("[data-gaa-drag-handle]")
                        ) {
                          return;
                        }
                        beginPointerDrag(e, {
                          sourceSlot: placedSlot,
                          clientId: row.clientId,
                          playerName: row.fullName,
                          roleBadge: placedEntry?.roleBadge ?? null,
                          rsvpStatus: row.rsvpStatus,
                          originNumber: placedSlot ?? row.defaultJersey,
                        });
                      }}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 10,
                        padding: "9px 11px",
                        borderRadius: "var(--radius)",
                        border: placedSlot ? "1px solid var(--accent-ring)" : "1px solid var(--hairline)",
                        background: placedSlot ? "var(--accent-soft)" : "var(--surface-2)",
                        textAlign: "left",
                        cursor: "grab",
                        opacity: isBeingDragged ? 0.45 : injured || row.rsvpStatus === "out" ? 0.65 : 1,
                      }}
                    >
                      <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
                        <span
                          data-gaa-drag-handle="1"
                          aria-hidden="true"
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            color: "var(--text-tertiary)",
                            opacity: 0.7,
                            touchAction: "none",
                            flexShrink: 0,
                          }}
                        >
                          <GripVertical size={13} />
                        </span>
                        <div style={{ minWidth: 0 }}>
                          <div
                            style={{
                              fontSize: 13.5,
                              fontWeight: 500,
                              color: "var(--text-primary)",
                              whiteSpace: "nowrap",
                              overflow: "hidden",
                              textOverflow: "ellipsis",
                            }}
                          >
                            {row.fullName}
                          </div>
                          <div style={{ fontSize: 11.5, color: "var(--text-tertiary)", display: "flex", gap: 6, marginTop: 2 }}>
                            {row.primaryPosition && <span>{row.primaryPosition}</span>}
                            {row.defaultJersey && <span>#{row.defaultJersey}</span>}
                            {injured && (
                              <span style={{ color: "var(--danger)", fontWeight: 600 }}>
                                {GAA_AVAILABILITY_LABEL[row.availabilityStatus]}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                      <div style={{ display: "flex", alignItems: "center", gap: 7, flexShrink: 0 }}>
                        <span style={{ fontSize: 11.5, fontWeight: 600, color: rsvpColor }}>
                          {row.rsvpStatus ? GAA_RSVP_LABEL[row.rsvpStatus] : "Pending"}
                        </span>
                        {placedSlot && (
                          <span
                            style={{
                              fontSize: 11.5,
                              fontWeight: 700,
                              padding: "2px 7px",
                              borderRadius: 6,
                              background: "var(--accent)",
                              color: "var(--accent-contrast)",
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
          </Card>
        </div>
      </div>
    </div>
  );
}
