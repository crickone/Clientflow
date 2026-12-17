"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { Calendar, Dumbbell, Plus, Trash2, UserPlus } from "lucide-react";
import { toast } from "sonner";

import {
  assignToSquadAction,
  removeSquadMemberAction,
  upsertSquadMemberAction,
} from "@/app/squads/actions";
import type { GaaSquad } from "@/lib/db/schema";
import {
  GAA_AVAILABILITY_LABEL,
  GAA_POSITION_GROUP_LABEL,
  type GaaAvailabilityStatus,
  type GaaPositionGroup,
} from "@/lib/gaa/model";
import type { GaaEventView, SquadMemberView } from "@/lib/gaa/store";

interface OptionItem {
  id: number;
  title: string;
}

interface ClientOption {
  id: number;
  name: string;
  phone: string;
}

function statusPillStyle(status: GaaAvailabilityStatus): React.CSSProperties {
  if (status === "fit") return { background: "rgba(34,197,94,0.14)", color: "#22c55e" };
  if (status === "doubtful") return { background: "rgba(245,158,11,0.14)", color: "#f59e0b" };
  return { background: "rgba(239,68,68,0.14)", color: "#ef4444" };
}

export function SquadDetailView({
  squad,
  members,
  events,
  allClients,
  workoutPrograms,
  circuits,
  nutritionPlans,
}: {
  squad: GaaSquad;
  members: SquadMemberView[];
  events: GaaEventView[];
  allClients: ClientOption[];
  workoutPrograms: OptionItem[];
  circuits: OptionItem[];
  nutritionPlans: OptionItem[];
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  // Add player state
  const [showAddPlayer, setShowAddPlayer] = useState(false);
  const [playerSearch, setPlayerSearch] = useState("");
  const [selectedClientId, setSelectedClientId] = useState<number>(0);
  const [primaryPosition, setPrimaryPosition] = useState("");
  const [positionGroup, setPositionGroup] = useState<GaaPositionGroup | "">("");
  const [defaultJersey, setDefaultJersey] = useState("");

  // Bulk assign state
  const [showBulkAssign, setShowBulkAssign] = useState(false);
  const [assignKind, setAssignKind] = useState<"workout_program" | "circuit" | "nutrition_plan">("workout_program");
  const [assignTargetId, setAssignTargetId] = useState<number>(workoutPrograms[0]?.id ?? 0);
  const [assignGroup, setAssignGroup] = useState<GaaPositionGroup | "">("");

  const memberIds = useMemo(() => new Set(members.map((m) => m.clientId)), [members]);
  const availableClients = useMemo(() => {
    const q = playerSearch.trim().toLowerCase();
    return allClients
      .filter((c) => !memberIds.has(c.id))
      .filter((c) => !q || c.name.toLowerCase().includes(q) || c.phone.includes(q))
      .slice(0, 60);
  }, [allClients, memberIds, playerSearch]);

  const assignOptions =
    assignKind === "workout_program"
      ? workoutPrograms
      : assignKind === "circuit"
        ? circuits
        : nutritionPlans;

  function handleKindChange(next: "workout_program" | "circuit" | "nutrition_plan") {
    setAssignKind(next);
    const list = next === "workout_program" ? workoutPrograms : next === "circuit" ? circuits : nutritionPlans;
    setAssignTargetId(list[0]?.id ?? 0);
  }

  function handleAddPlayer(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedClientId) {
      toast.error("Select a player to add.");
      return;
    }
    startTransition(async () => {
      const res = await upsertSquadMemberAction({
        squadId: squad.id,
        clientId: selectedClientId,
        primaryPosition: primaryPosition.trim() || null,
        positionGroup: positionGroup || null,
        defaultJersey: defaultJersey ? Number(defaultJersey) : null,
      });
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      toast.success("Player added to squad");
      setSelectedClientId(0);
      setPrimaryPosition("");
      setDefaultJersey("");
      setShowAddPlayer(false);
      router.refresh();
    });
  }

  function handleAvailabilityChange(m: SquadMemberView, nextStatus: GaaAvailabilityStatus) {
    startTransition(async () => {
      const res = await upsertSquadMemberAction({
        squadId: squad.id,
        clientId: m.clientId,
        availabilityStatus: nextStatus,
      });
      if (!res.ok) toast.error(res.error);
      else router.refresh();
    });
  }

  function handleGroupChange(m: SquadMemberView, nextGroup: GaaPositionGroup | "") {
    startTransition(async () => {
      const res = await upsertSquadMemberAction({
        squadId: squad.id,
        clientId: m.clientId,
        positionGroup: nextGroup || null,
      });
      if (!res.ok) toast.error(res.error);
      else router.refresh();
    });
  }

  function handleRemove(m: SquadMemberView) {
    startTransition(async () => {
      const res = await removeSquadMemberAction(squad.id, m.clientId);
      if (!res.ok) toast.error(res.error);
      else {
        toast.success(`${m.fullName} removed from squad`);
        router.refresh();
      }
    });
  }

  function handleBulkAssign(e: React.FormEvent) {
    e.preventDefault();
    if (!assignTargetId) {
      toast.error("Choose a program, circuit, or nutrition plan.");
      return;
    }
    startTransition(async () => {
      const res = await assignToSquadAction({
        squadId: squad.id,
        kind: assignKind,
        targetId: assignTargetId,
        positionGroup: assignGroup || null,
      });
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      toast.success(
        `Assigned to ${res.assignedCount} ${res.assignedCount === 1 ? "player" : "players"}${res.alreadyAssignedCount > 0 ? ` (${res.alreadyAssignedCount} already had it)` : ""}`,
      );
      setShowBulkAssign(false);
      router.refresh();
    });
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      {/* Action bar */}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center", justifyContent: "space-between" }}>
        <div style={{ display: "flex", gap: 12, fontSize: 13, color: "var(--muted)" }}>
          <span>
            <strong style={{ color: "var(--ink)" }}>{members.length}</strong> players
          </span>
          <span style={{ color: "#22c55e" }}>
            {members.filter((m) => m.availabilityStatus === "fit").length} fit
          </span>
          <span style={{ color: "#ef4444" }}>
            {members.filter((m) => m.availabilityStatus === "injured" || m.availabilityStatus === "unavailable").length} injured/out
          </span>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button type="button" className="btn btn-ghost" onClick={() => setShowBulkAssign((v) => !v)}>
            <Dumbbell size={15} />
            Assign training to squad
          </button>
          <Link href={`/fixtures?squadId=${squad.id}`} className="btn btn-ghost">
            <Calendar size={15} />
            Squad fixtures
          </Link>
          <button type="button" className="btn btn-primary" onClick={() => setShowAddPlayer((v) => !v)}>
            <UserPlus size={15} />
            Add player
          </button>
        </div>
      </div>

      {/* Add player panel */}
      {showAddPlayer && (
        <form onSubmit={handleAddPlayer} className="card" style={{ padding: 18, display: "flex", flexDirection: "column", gap: 12 }}>
          <div style={{ fontSize: 14.5, fontWeight: 600, color: "var(--ink)" }}>Add player to {squad.name}</div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: 10 }}>
            <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12.5, color: "var(--muted)" }}>
              Filter club players
              <input
                className="input"
                placeholder="Search name or phone..."
                value={playerSearch}
                onChange={(e) => setPlayerSearch(e.target.value)}
              />
            </label>
            <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12.5, color: "var(--muted)" }}>
              Player
              <select
                className="input"
                value={selectedClientId}
                onChange={(e) => setSelectedClientId(Number(e.target.value))}
                required
              >
                <option value={0}>Select a player…</option>
                {availableClients.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} {c.phone ? `(${c.phone})` : ""}
                  </option>
                ))}
              </select>
            </label>
            <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12.5, color: "var(--muted)" }}>
              Unit / group
              <select
                className="input"
                value={positionGroup}
                onChange={(e) => setPositionGroup(e.target.value as GaaPositionGroup | "")}
              >
                <option value="">Not set</option>
                {(Object.keys(GAA_POSITION_GROUP_LABEL) as GaaPositionGroup[]).map((g) => (
                  <option key={g} value={g}>
                    {GAA_POSITION_GROUP_LABEL[g]}
                  </option>
                ))}
              </select>
            </label>
            <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12.5, color: "var(--muted)" }}>
              Primary position
              <input
                className="input"
                placeholder="e.g. CB, MF, FF"
                value={primaryPosition}
                onChange={(e) => setPrimaryPosition(e.target.value)}
              />
            </label>
            <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12.5, color: "var(--muted)" }}>
              Default jersey #
              <input
                className="input"
                type="number"
                min={1}
                max={40}
                placeholder="1–30"
                value={defaultJersey}
                onChange={(e) => setDefaultJersey(e.target.value)}
              />
            </label>
          </div>
          <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
            <button type="button" className="btn btn-ghost" onClick={() => setShowAddPlayer(false)}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={pending}>
              {pending ? "Adding…" : "Add to panel"}
            </button>
          </div>
        </form>
      )}

      {/* Bulk coaching assignment panel */}
      {showBulkAssign && (
        <form onSubmit={handleBulkAssign} className="card" style={{ padding: 18, display: "flex", flexDirection: "column", gap: 12 }}>
          <div style={{ fontSize: 14.5, fontWeight: 600, color: "var(--ink)" }}>
            Bulk assign training or nutrition to {squad.name}
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))", gap: 10 }}>
            <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12.5, color: "var(--muted)" }}>
              What to assign
              <select
                className="input"
                value={assignKind}
                onChange={(e) => handleKindChange(e.target.value as "workout_program" | "circuit" | "nutrition_plan")}
              >
                <option value="workout_program">Workout / Conditioning Program</option>
                <option value="circuit">Standalone Circuit</option>
                <option value="nutrition_plan">Nutrition Plan</option>
              </select>
            </label>
            <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12.5, color: "var(--muted)" }}>
              Item
              <select
                className="input"
                value={assignTargetId}
                onChange={(e) => setAssignTargetId(Number(e.target.value))}
              >
                {assignOptions.length === 0 ? (
                  <option value={0}>None created yet</option>
                ) : (
                  assignOptions.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.title}
                    </option>
                  ))
                )}
              </select>
            </label>
            <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12.5, color: "var(--muted)" }}>
              Target players
              <select
                className="input"
                value={assignGroup}
                onChange={(e) => setAssignGroup(e.target.value as GaaPositionGroup | "")}
              >
                <option value="">Whole squad ({members.length} players)</option>
                {(Object.keys(GAA_POSITION_GROUP_LABEL) as GaaPositionGroup[]).map((g) => (
                  <option key={g} value={g}>
                    {GAA_POSITION_GROUP_LABEL[g]} only
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
            <button type="button" className="btn btn-ghost" onClick={() => setShowBulkAssign(false)}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={pending || assignOptions.length === 0}>
              {pending ? "Assigning…" : "Assign now"}
            </button>
          </div>
        </form>
      )}

      {/* Panel Roster */}
      <div className="card" style={{ overflow: "hidden" }}>
        <div
          style={{
            padding: "14px 18px",
            borderBottom: "1px solid var(--hairline)",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
          }}
        >
          <div style={{ fontSize: 14.5, fontWeight: 600, color: "var(--ink)" }}>Panel roster</div>
          <span style={{ fontSize: 12.5, color: "var(--muted)" }}>Injury & availability syncs straight to match team sheets</span>
        </div>
        {members.length === 0 ? (
          <div style={{ padding: 28, textAlign: "center", fontSize: 13.5, color: "var(--muted)" }}>
            No players in this squad yet. Click <strong>Add player</strong> above or add players in{" "}
            <Link href="/clients" style={{ color: "var(--accent)" }}>
              Players
            </Link>
            .
          </div>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13.5 }}>
              <thead>
                <tr style={{ borderBottom: "1px solid var(--hairline)", textAlign: "left", color: "var(--muted)", fontSize: 12 }}>
                  <th style={{ padding: "10px 16px" }}>#</th>
                  <th style={{ padding: "10px 12px" }}>Player</th>
                  <th style={{ padding: "10px 12px" }}>Unit</th>
                  <th style={{ padding: "10px 12px" }}>Position</th>
                  <th style={{ padding: "10px 12px" }}>Status</th>
                  <th style={{ padding: "10px 16px", textAlign: "right" }} />
                </tr>
              </thead>
              <tbody>
                {members.map((m) => (
                  <tr key={m.id} style={{ borderBottom: "1px solid var(--hairline)" }}>
                    <td style={{ padding: "10px 16px", fontVariantNumeric: "tabular-nums", color: "var(--muted)", width: 48 }}>
                      {m.defaultJersey ?? "—"}
                    </td>
                    <td style={{ padding: "10px 12px" }}>
                      <Link href={`/clients/${m.clientId}`} style={{ fontWeight: 500, color: "var(--ink)", textDecoration: "none" }}>
                        {m.fullName}
                      </Link>
                      {m.availabilityNote && (
                        <div style={{ fontSize: 12, color: "var(--muted)" }}>{m.availabilityNote}</div>
                      )}
                    </td>
                    <td style={{ padding: "10px 12px" }}>
                      <select
                        className="input"
                        style={{ padding: "4px 8px", fontSize: 12.5, height: 30, minWidth: 120 }}
                        value={m.positionGroup ?? ""}
                        onChange={(e) => handleGroupChange(m, e.target.value as GaaPositionGroup | "")}
                      >
                        <option value="">Unset</option>
                        {(Object.keys(GAA_POSITION_GROUP_LABEL) as GaaPositionGroup[]).map((g) => (
                          <option key={g} value={g}>
                            {GAA_POSITION_GROUP_LABEL[g]}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td style={{ padding: "10px 12px", color: "var(--muted)" }}>{m.primaryPosition ?? "—"}</td>
                    <td style={{ padding: "10px 12px" }}>
                      <select
                        className="input"
                        style={{
                          padding: "4px 8px",
                          fontSize: 12.5,
                          height: 30,
                          border: "none",
                          fontWeight: 600,
                          ...statusPillStyle(m.availabilityStatus),
                        }}
                        value={m.availabilityStatus}
                        onChange={(e) => handleAvailabilityChange(m, e.target.value as GaaAvailabilityStatus)}
                      >
                        {(Object.keys(GAA_AVAILABILITY_LABEL) as GaaAvailabilityStatus[]).map((st) => (
                          <option key={st} value={st} style={{ background: "var(--surface)", color: "var(--ink)" }}>
                            {GAA_AVAILABILITY_LABEL[st]}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td style={{ padding: "10px 16px", textAlign: "right" }}>
                      <button
                        type="button"
                        className="btn btn-ghost"
                        style={{ padding: "4px 8px", color: "var(--muted)" }}
                        title="Remove from squad"
                        onClick={() => handleRemove(m)}
                        disabled={pending}
                      >
                        <Trash2 size={14} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Squad Fixtures & Training Sessions */}
      <div className="card" style={{ overflow: "hidden" }}>
        <div
          style={{
            padding: "14px 18px",
            borderBottom: "1px solid var(--hairline)",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
          }}
        >
          <div style={{ fontSize: 14.5, fontWeight: 600, color: "var(--ink)" }}>Recent & upcoming fixtures</div>
          <Link href={`/fixtures?squadId=${squad.id}`} className="btn btn-ghost" style={{ fontSize: 12.5, padding: "4px 10px" }}>
            <Plus size={13} />
            Schedule fixture
          </Link>
        </div>
        {events.length === 0 ? (
          <div style={{ padding: 24, textAlign: "center", fontSize: 13.5, color: "var(--muted)" }}>
            No matches or pitch training sessions scheduled for {squad.name} yet.
          </div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column" }}>
            {events.map((ev) => (
              <Link
                key={ev.id}
                href={`/fixtures/${ev.id}`}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 12,
                  padding: "12px 18px",
                  borderBottom: "1px solid var(--hairline)",
                  textDecoration: "none",
                  color: "inherit",
                }}
              >
                <div>
                  <div style={{ fontSize: 14, fontWeight: 600, color: "var(--ink)" }}>{ev.title}</div>
                  <div style={{ fontSize: 12.5, color: "var(--muted)" }}>
                    {ev.date} · {ev.startTime}
                    {ev.venueName ? ` · ${ev.venueName}` : ""}
                  </div>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 12.5 }}>
                  <span style={{ color: "#22c55e" }}>{ev.rsvpCounts.in} in</span>
                  <span style={{ color: "#f59e0b" }}>{ev.rsvpCounts.doubtful} ?</span>
                  <span style={{ color: "#ef4444" }}>{ev.rsvpCounts.out} out</span>
                </div>
              </Link>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
