"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { Calendar, Plus, Search, Shield, Users } from "lucide-react";
import { toast } from "sonner";

import { createSquadAction } from "@/app/squads/actions";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Dialog, DialogContent } from "@/components/ui/Dialog";
import { EmptyState } from "@/components/ui/EmptyState";
import { Input, Label } from "@/components/ui/Input";
import { JerseyCrest, Select, StatusPill } from "@/components/gaa/gaaUi";
import { GAA_CODE_LABEL, type GaaCode } from "@/lib/gaa/model";
import type { SquadSummary } from "@/lib/gaa/store";

const DEFAULT_PRIMARY = "#1d4ed8";
const DEFAULT_SECONDARY = "#facc15";

export function SquadsView({ squads }: { squads: SquadSummary[] }) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState("");
  const [code, setCode] = useState<GaaCode>("hurling");
  const [ageGroup, setAgeGroup] = useState("Senior");
  const [season, setSeason] = useState(String(new Date().getFullYear()));
  const [defaultFormat, setDefaultFormat] = useState(15);
  const [primaryColour, setPrimaryColour] = useState(DEFAULT_PRIMARY);
  const [secondaryColour, setSecondaryColour] = useState(DEFAULT_SECONDARY);
  const [pending, startTransition] = useTransition();

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return squads;
    return squads.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        GAA_CODE_LABEL[s.code].toLowerCase().includes(q) ||
        (s.ageGroup ?? "").toLowerCase().includes(q),
    );
  }, [squads, query]);

  function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) {
      toast.error("Enter a squad name first.");
      return;
    }
    startTransition(async () => {
      const res = await createSquadAction({
        name: name.trim(),
        code,
        ageGroup: ageGroup.trim() || null,
        season: season.trim() || null,
        defaultFormat,
        primaryColour,
        secondaryColour,
      });
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      toast.success("Squad created");
      setCreateOpen(false);
      setName("");
      router.push(`/squads/${res.id}`);
      router.refresh();
    });
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      {/* Action toolbar */}
      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <span style={{ fontSize: 13, color: "var(--text-tertiary)" }}>
          {squads.length} active {squads.length === 1 ? "squad" : "squads"}
        </span>
        <div style={{ marginLeft: "auto", display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
          {squads.length > 0 && (
            <div style={{ position: "relative", width: 230 }}>
              <Search
                size={15}
                style={{ position: "absolute", left: 12, top: "50%", transform: "translateY(-50%)", color: "var(--text-tertiary)" }}
              />
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search squads…"
                style={{ paddingLeft: 34, paddingTop: 9, paddingBottom: 9, fontSize: 13.5 }}
              />
            </div>
          )}
          <Button type="button" onClick={() => setCreateOpen(true)}>
            <Plus size={15} />
            New squad
          </Button>
        </div>
      </div>

      {/* Squads grid or Empty state */}
      {filtered.length === 0 ? (
        <EmptyState
          icon={<Shield size={30} strokeWidth={1.4} />}
          title={squads.length === 0 ? "Create your first GAA squad" : "No squads match your search"}
          message={
            squads.length === 0
              ? "Set up panels like Senior Hurling, Junior Football, U21s, or Camogie to organise players, bulk-assign strength & conditioning, and publish 1–15 matchday team sheets."
              : "Try another squad name, code, or grade."
          }
          action={
            squads.length === 0 ? (
              <Button type="button" onClick={() => setCreateOpen(true)}>
                <Plus size={15} />
                New squad
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(320px, 1fr))", gap: 16 }}>
          {filtered.map((s) => (
            <Link key={s.id} href={`/squads/${s.id}`} style={{ textDecoration: "none", color: "inherit" }}>
              <Card
                interactive
                style={{
                  padding: 20,
                  height: "100%",
                  display: "flex",
                  flexDirection: "column",
                  gap: 16,
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 13 }}>
                  <JerseyCrest
                    label={s.defaultFormat}
                    primaryColour={s.primaryColour}
                    secondaryColour={s.secondaryColour}
                    size={44}
                  />
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div
                      style={{
                        fontSize: 16,
                        fontWeight: 600,
                        color: "var(--text-primary)",
                        whiteSpace: "nowrap",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                      }}
                    >
                      {s.name}
                    </div>
                    <div style={{ fontSize: 13, color: "var(--text-secondary)", marginTop: 2 }}>
                      {GAA_CODE_LABEL[s.code]}
                      {s.ageGroup ? ` · ${s.ageGroup}` : ""}
                      {s.season ? ` · ${s.season}` : ""}
                    </div>
                  </div>
                </div>

                <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  <StatusPill tone="neutral">
                    <Users size={12} />
                    {s.memberCount} {s.memberCount === 1 ? "player" : "players"}
                  </StatusPill>
                  <StatusPill tone="success" dot>
                    {s.fitCount} fit
                  </StatusPill>
                  {s.doubtfulCount > 0 && <StatusPill tone="warning">{s.doubtfulCount} doubtful</StatusPill>}
                  {s.injuredCount > 0 && <StatusPill tone="danger">{s.injuredCount} out</StatusPill>}
                </div>

                <div
                  style={{
                    marginTop: "auto",
                    borderTop: "1px solid var(--hairline)",
                    paddingTop: 12,
                    fontSize: 12.5,
                    color: "var(--text-tertiary)",
                    display: "flex",
                    alignItems: "center",
                    gap: 7,
                  }}
                >
                  <Calendar size={13} style={{ flexShrink: 0 }} />
                  {s.nextEvent ? (
                    <span style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                      Next:{" "}
                      <strong style={{ color: "var(--text-primary)", fontWeight: 500 }}>
                        {s.nextEvent.title}
                      </strong>{" "}
                      · {s.nextEvent.date} {s.nextEvent.startTime}
                    </span>
                  ) : (
                    <span>No upcoming fixture scheduled</span>
                  )}
                </div>
              </Card>
            </Link>
          ))}
        </div>
      )}

      {/* Create Squad Modal */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent
          title="New GAA squad"
          description="Set the squad name, code, formation size, and jersey colours used on 1–15 pitch team sheets."
          width={540}
        >
          <form onSubmit={handleCreate} style={{ display: "flex", flexDirection: "column", gap: 16 }}>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
              <div style={{ gridColumn: "1 / -1" }}>
                <Label htmlFor="sq-name">Squad name</Label>
                <Input
                  id="sq-name"
                  placeholder="e.g. Senior Hurling"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                  autoFocus
                />
              </div>
              <div>
                <Label htmlFor="sq-code">Code</Label>
                <Select id="sq-code" value={code} onChange={(e) => setCode(e.target.value as GaaCode)}>
                  {(Object.keys(GAA_CODE_LABEL) as GaaCode[]).map((c) => (
                    <option key={c} value={c}>
                      {GAA_CODE_LABEL[c]}
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <Label htmlFor="sq-grade">Grade / age group</Label>
                <Input
                  id="sq-grade"
                  placeholder="Senior, Junior A, U21…"
                  value={ageGroup}
                  onChange={(e) => setAgeGroup(e.target.value)}
                />
              </div>
              <div>
                <Label htmlFor="sq-format">Default format</Label>
                <Select
                  id="sq-format"
                  value={defaultFormat}
                  onChange={(e) => setDefaultFormat(Number(e.target.value))}
                >
                  <option value={15}>15-a-side (Full GAA)</option>
                  <option value={13}>13-a-side</option>
                  <option value={11}>11-a-side</option>
                  <option value={9}>9-a-side (Juvenile)</option>
                </Select>
              </div>
              <div>
                <Label htmlFor="sq-season">Season</Label>
                <Input id="sq-season" value={season} onChange={(e) => setSeason(e.target.value)} />
              </div>
            </div>

            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 16,
                padding: 14,
                borderRadius: "var(--radius)",
                background: "var(--surface-1)",
                border: "1px solid var(--hairline)",
              }}
            >
              <JerseyCrest label={defaultFormat} primaryColour={primaryColour} secondaryColour={secondaryColour} size={46} />
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, flex: 1 }}>
                <div>
                  <Label htmlFor="sq-primary">Jersey primary</Label>
                  <input
                    id="sq-primary"
                    type="color"
                    value={primaryColour}
                    onChange={(e) => setPrimaryColour(e.target.value)}
                    style={{
                      width: "100%",
                      height: 38,
                      borderRadius: 8,
                      border: "1px solid var(--field-border)",
                      background: "var(--field-bg)",
                      cursor: "pointer",
                      padding: 2,
                    }}
                  />
                </div>
                <div>
                  <Label htmlFor="sq-secondary">Trim colour</Label>
                  <input
                    id="sq-secondary"
                    type="color"
                    value={secondaryColour}
                    onChange={(e) => setSecondaryColour(e.target.value)}
                    style={{
                      width: "100%",
                      height: 38,
                      borderRadius: 8,
                      border: "1px solid var(--field-border)",
                      background: "var(--field-bg)",
                      cursor: "pointer",
                      padding: 2,
                    }}
                  />
                </div>
              </div>
            </div>

            <div style={{ display: "flex", justifyContent: "flex-end", gap: 10, paddingTop: 4 }}>
              <Button type="button" variant="secondary" onClick={() => setCreateOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" loading={pending}>
                Create squad
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
