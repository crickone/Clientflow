"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { Calendar, Dumbbell, Plus, Shield, Trash2, UserPlus } from "lucide-react";
import { toast } from "sonner";

import {
  assignToSquadAction,
  removeSquadMemberAction,
  upsertSquadMemberAction,
} from "@/app/squads/actions";
import { Button } from "@/components/ui/Button";
import { useConfirm } from "@/components/ui/ConfirmDialog";
import { Dialog, DialogContent } from "@/components/ui/Dialog";
import { EmptyState } from "@/components/ui/EmptyState";
import { Input, Label } from "@/components/ui/Input";
import {
  gaaSectionHeadStyle,
  gaaSurfaceStyle,
  JerseyCrest,
  LinkButton,
  Select,
  StatusPill,
} from "@/components/gaa/gaaUi";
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

function statusColor(status: GaaAvailabilityStatus): { bg: string; color: string; border: string } {
  if (status === "fit") return { bg: "var(--success-soft)", color: "var(--success)", border: "rgba(63,185,80,0.3)" };
  if (status === "doubtful") return { bg: "var(--warning-soft)", color: "var(--warning)", border: "rgba(229,180,73,0.3)" };
  return { bg: "var(--danger-soft)", color: "var(--danger)", border: "rgba(248,81,73,0.3)" };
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
  const confirm = useConfirm();
  const [pending, startTransition] = useTransition();

  // Modals
  const [addOpen, setAddOpen] = useState(false);
  const [playerSearch, setPlayerSearch] = useState("");
  const [selectedClientId, setSelectedClientId] = useState<number>(0);
  const [primaryPosition, setPrimaryPosition] = useState("");
  const [positionGroup, setPositionGroup] = useState<GaaPositionGroup | "">("");
  const [defaultJersey, setDefaultJersey] = useState("");

  const [assignOpen, setAssignOpen] = useState(false);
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

  const fitCount = members.filter((m) => m.availabilityStatus === "fit").length;
  const doubtfulCount = members.filter((m) => m.availabilityStatus === "doubtful").length;
  const injuredCount = members.filter(
    (m) => m.availabilityStatus === "injured" || m.availabilityStatus === "unavailable",
  ).length;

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
      setAddOpen(false);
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

  async function handleRemove(m: SquadMemberView) {
    const ok = await confirm({
      title: `Remove ${m.fullName}?`,
      body: `${m.fullName} will be removed from ${squad.name}. Their club player profile stays intact.`,
      confirmLabel: "Remove player",
      destructive: true,
    });
    if (!ok) return;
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
      setAssignOpen(false);
      router.refresh();
    });
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      {/* Squad summary bar */}
      <div
        style={{
          ...gaaSurfaceStyle,
          padding: "16px 20px",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 14,
          flexWrap: "wrap",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap" }}>
          <JerseyCrest
            label={squad.defaultFormat}
            primaryColour={squad.primaryColour}
            secondaryColour={squad.secondaryColour}
            size={42}
          />
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <StatusPill tone="neutral">{members.length} players</StatusPill>
            <StatusPill tone="success" dot>
              {fitCount} fit
            </StatusPill>
            {doubtfulCount > 0 && <StatusPill tone="warning">{doubtfulCount} doubtful</StatusPill>}
            {injuredCount > 0 && <StatusPill tone="danger">{injuredCount} injured / out</StatusPill>}
          </div>
        </div>

        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <Button type="button" variant="secondary" size="sm" onClick={() => setAssignOpen(true)}>
            <Dumbbell size={14} />
            Assign training
          </Button>
          <LinkButton href={`/fixtures?squadId=${squad.id}`} variant="secondary" size="sm">
            <Calendar size={14} />
            Fixtures
          </LinkButton>
          <Button type="button" variant="primary" size="sm" onClick={() => setAddOpen(true)}>
            <UserPlus size={14} />
            Add player
          </Button>
        </div>
      </div>

      {/* Panel Roster */}
      <section style={gaaSurfaceStyle}>
        <div style={gaaSectionHeadStyle}>
          <div>
            <h2 style={{ margin: 0, fontSize: 15, fontWeight: 600, color: "var(--text-primary)" }}>
              Panel roster
            </h2>
            <div style={{ fontSize: 12.5, color: "var(--text-tertiary)", marginTop: 2 }}>
              Fitness & injury status carries straight onto matchday 1–15 team sheets
            </div>
          </div>
        </div>

        {members.length === 0 ? (
          <div style={{ padding: 12 }}>
            <EmptyState
              icon={<UserPlus size={26} strokeWidth={1.5} />}
              title={`No players in ${squad.name} yet`}
              message="Add club players to build your panel, track injuries, and assign strength & conditioning blocks in bulk."
              action={
                <div style={{ display: "flex", gap: 8, justifyContent: "center" }}>
                  <Button type="button" variant="secondary" size="sm" onClick={() => setAddOpen(true)}>
                    <UserPlus size={14} />
                    Add player
                  </Button>
                  <LinkButton href="/clients" variant="secondary" size="sm">
                    Manage club players
                  </LinkButton>
                </div>
              }
            />
          </div>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13.5 }}>
              <thead>
                <tr style={{ borderBottom: "1px solid var(--hairline)", textAlign: "left", color: "var(--text-tertiary)", fontSize: 12 }}>
                  <th style={{ padding: "11px 20px", fontWeight: 500, width: 56 }}>#</th>
                  <th style={{ padding: "11px 12px", fontWeight: 500 }}>Player</th>
                  <th style={{ padding: "11px 12px", fontWeight: 500 }}>Unit</th>
                  <th style={{ padding: "11px 12px", fontWeight: 500 }}>Position</th>
                  <th style={{ padding: "11px 12px", fontWeight: 500 }}>Fitness status</th>
                  <th style={{ padding: "11px 20px", width: 52 }} />
                </tr>
              </thead>
              <tbody>
                {members.map((m, idx) => {
                  const sc = statusColor(m.availabilityStatus);
                  return (
                    <tr
                      key={m.id}
                      style={{
                        borderBottom: idx < members.length - 1 ? "1px solid var(--hairline)" : "none",
                      }}
                    >
                      <td style={{ padding: "12px 20px", color: "var(--text-tertiary)", fontWeight: 600 }}>
                        {m.defaultJersey ?? "—"}
                      </td>
                      <td style={{ padding: "12px 12px" }}>
                        <Link
                          href={`/clients/${m.clientId}`}
                          style={{ fontWeight: 500, color: "var(--text-primary)", textDecoration: "none" }}
                        >
                          {m.fullName}
                        </Link>
                        {m.availabilityNote && (
                          <div style={{ fontSize: 12, color: "var(--text-tertiary)", marginTop: 2 }}>
                            {m.availabilityNote}
                          </div>
                        )}
                      </td>
                      <td style={{ padding: "12px 12px" }}>
                        <Select
                          compact
                          style={{ width: 148 }}
                          value={m.positionGroup ?? ""}
                          onChange={(e) => handleGroupChange(m, e.target.value as GaaPositionGroup | "")}
                        >
                          <option value="">Unset</option>
                          {(Object.keys(GAA_POSITION_GROUP_LABEL) as GaaPositionGroup[]).map((g) => (
                            <option key={g} value={g}>
                              {GAA_POSITION_GROUP_LABEL[g]}
                            </option>
                          ))}
                        </Select>
                      </td>
                      <td style={{ padding: "12px 12px", color: "var(--text-secondary)" }}>
                        {m.primaryPosition ?? "—"}
                      </td>
                      <td style={{ padding: "12px 12px" }}>
                        <Select
                          compact
                          style={{
                            width: 142,
                            background: sc.bg,
                            color: sc.color,
                            borderColor: sc.border,
                            fontWeight: 600,
                          }}
                          value={m.availabilityStatus}
                          onChange={(e) => handleAvailabilityChange(m, e.target.value as GaaAvailabilityStatus)}
                        >
                          {(Object.keys(GAA_AVAILABILITY_LABEL) as GaaAvailabilityStatus[]).map((st) => (
                            <option key={st} value={st}>
                              {GAA_AVAILABILITY_LABEL[st]}
                            </option>
                          ))}
                        </Select>
                      </td>
                      <td style={{ padding: "12px 20px", textAlign: "right" }}>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          title={`Remove ${m.fullName}`}
                          onClick={() => handleRemove(m)}
                          disabled={pending}
                        >
                          <Trash2 size={14} />
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Squad Fixtures */}
      <section style={gaaSurfaceStyle}>
        <div style={gaaSectionHeadStyle}>
          <h2 style={{ margin: 0, fontSize: 15, fontWeight: 600, color: "var(--text-primary)" }}>
            Recent & upcoming fixtures
          </h2>
          <LinkButton href={`/fixtures?squadId=${squad.id}`} variant="secondary" size="sm">
            <Plus size={13} />
            Schedule fixture
          </LinkButton>
        </div>

        {events.length === 0 ? (
          <div style={{ padding: 28, textAlign: "center", fontSize: 13.5, color: "var(--text-tertiary)" }}>
            No matches or pitch sessions scheduled for {squad.name} yet.
          </div>
        ) : (
          <div>
            {events.map((ev, idx) => (
              <div
                key={ev.id}
                style={{
                  padding: "13px 20px",
                  borderBottom: idx < events.length - 1 ? "1px solid var(--hairline)" : "none",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 12,
                  flexWrap: "wrap",
                }}
              >
                <div>
                  <Link
                    href={`/fixtures/${ev.id}`}
                    style={{ fontSize: 14.5, fontWeight: 600, color: "var(--text-primary)", textDecoration: "none" }}
                  >
                    {ev.title}
                  </Link>
                  <div style={{ fontSize: 12.5, color: "var(--text-tertiary)", marginTop: 2 }}>
                    {ev.date} · {ev.startTime}
                    {ev.venueName ? ` · ${ev.venueName}` : ""}
                  </div>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  <span style={{ fontSize: 12.5, color: "var(--success)", fontWeight: 600 }}>{ev.rsvpCounts.in} in</span>
                  <span style={{ fontSize: 12.5, color: "var(--warning)" }}>{ev.rsvpCounts.doubtful} ?</span>
                  <span style={{ fontSize: 12.5, color: "var(--danger)" }}>{ev.rsvpCounts.out} out</span>
                  {ev.kind === "match" && (
                    <LinkButton href={`/fixtures/${ev.id}/team-sheet`} variant="secondary" size="sm">
                      <Shield size={13} />
                      Team sheet
                    </LinkButton>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Add Player Modal */}
      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent title={`Add player to ${squad.name}`} description="Pick an existing club player and set their unit, position, and default jersey number." width={520}>
          <form onSubmit={handleAddPlayer} style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            <div>
              <Label htmlFor="ap-filter">Search club players</Label>
              <Input
                id="ap-filter"
                placeholder="Type a name or phone number…"
                value={playerSearch}
                onChange={(e) => setPlayerSearch(e.target.value)}
                autoFocus
              />
            </div>
            <div>
              <Label htmlFor="ap-player">Player</Label>
              <Select
                id="ap-player"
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
              </Select>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 100px", gap: 10 }}>
              <div>
                <Label htmlFor="ap-unit">Unit</Label>
                <Select
                  id="ap-unit"
                  value={positionGroup}
                  onChange={(e) => setPositionGroup(e.target.value as GaaPositionGroup | "")}
                >
                  <option value="">Not set</option>
                  {(Object.keys(GAA_POSITION_GROUP_LABEL) as GaaPositionGroup[]).map((g) => (
                    <option key={g} value={g}>
                      {GAA_POSITION_GROUP_LABEL[g]}
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <Label htmlFor="ap-pos">Position</Label>
                <Input
                  id="ap-pos"
                  placeholder="CB, MF, FF"
                  value={primaryPosition}
                  onChange={(e) => setPrimaryPosition(e.target.value)}
                />
              </div>
              <div>
                <Label htmlFor="ap-jersey">Jersey #</Label>
                <Input
                  id="ap-jersey"
                  type="number"
                  min={1}
                  max={40}
                  placeholder="1–30"
                  value={defaultJersey}
                  onChange={(e) => setDefaultJersey(e.target.value)}
                />
              </div>
            </div>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 10, paddingTop: 4 }}>
              <Button type="button" variant="secondary" onClick={() => setAddOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" loading={pending}>
                Add to panel
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Bulk Assign Training Modal */}
      <Dialog open={assignOpen} onOpenChange={setAssignOpen}>
        <DialogContent
          title={`Assign training to ${squad.name}`}
          description="Push a workout/conditioning program, standalone circuit, or nutrition plan to the whole panel or one unit."
          width={500}
        >
          <form onSubmit={handleBulkAssign} style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            <div>
              <Label htmlFor="ba-kind">What to assign</Label>
              <Select
                id="ba-kind"
                value={assignKind}
                onChange={(e) => handleKindChange(e.target.value as "workout_program" | "circuit" | "nutrition_plan")}
              >
                <option value="workout_program">Workout / Conditioning Program</option>
                <option value="circuit">Standalone Circuit</option>
                <option value="nutrition_plan">Nutrition Plan</option>
              </Select>
            </div>
            <div>
              <Label htmlFor="ba-item">Select item</Label>
              <Select
                id="ba-item"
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
              </Select>
            </div>
            <div>
              <Label htmlFor="ba-target">Target players</Label>
              <Select
                id="ba-target"
                value={assignGroup}
                onChange={(e) => setAssignGroup(e.target.value as GaaPositionGroup | "")}
              >
                <option value="">Whole squad ({members.length} players)</option>
                {(Object.keys(GAA_POSITION_GROUP_LABEL) as GaaPositionGroup[]).map((g) => (
                  <option key={g} value={g}>
                    {GAA_POSITION_GROUP_LABEL[g]} only
                  </option>
                ))}
              </Select>
            </div>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 10, paddingTop: 4 }}>
              <Button type="button" variant="secondary" onClick={() => setAssignOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" loading={pending} disabled={assignOptions.length === 0}>
                Assign to squad
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
