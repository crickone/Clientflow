"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Calendar, Plus, Shield, Users } from "lucide-react";
import { toast } from "sonner";

import { createSquadAction } from "@/app/squads/actions";
import { GAA_CODE_LABEL, type GaaCode } from "@/lib/gaa/model";
import type { SquadSummary } from "@/lib/gaa/store";

const DEFAULT_PRIMARY = "#1d4ed8";
const DEFAULT_SECONDARY = "#facc15";

export function SquadsView({ squads }: { squads: SquadSummary[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [code, setCode] = useState<GaaCode>("hurling");
  const [ageGroup, setAgeGroup] = useState("Senior");
  const [season, setSeason] = useState(String(new Date().getFullYear()));
  const [defaultFormat, setDefaultFormat] = useState(15);
  const [primaryColour, setPrimaryColour] = useState(DEFAULT_PRIMARY);
  const [secondaryColour, setSecondaryColour] = useState(DEFAULT_SECONDARY);
  const [pending, startTransition] = useTransition();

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
      setOpen(false);
      setName("");
      router.push(`/squads/${res.id}`);
      router.refresh();
    });
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 12 }}>
        <div style={{ fontSize: 13.5, color: "var(--muted)" }}>
          {squads.length === 0
            ? "No squads set up yet."
            : `${squads.length} active ${squads.length === 1 ? "squad" : "squads"}`}
        </div>
        <button type="button" className="btn btn-primary" onClick={() => setOpen((v) => !v)}>
          <Plus size={15} />
          New squad
        </button>
      </div>

      {open && (
        <form
          onSubmit={handleCreate}
          className="card"
          style={{ padding: 20, display: "flex", flexDirection: "column", gap: 14 }}
        >
          <div style={{ fontSize: 15, fontWeight: 600, color: "var(--ink)" }}>Create squad</div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 12 }}>
            <label style={{ display: "flex", flexDirection: "column", gap: 5, fontSize: 12.5, color: "var(--muted)" }}>
              Squad name
              <input
                className="input"
                placeholder="e.g. Senior Hurling"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
              />
            </label>
            <label style={{ display: "flex", flexDirection: "column", gap: 5, fontSize: 12.5, color: "var(--muted)" }}>
              Code
              <select className="input" value={code} onChange={(e) => setCode(e.target.value as GaaCode)}>
                {(Object.keys(GAA_CODE_LABEL) as GaaCode[]).map((c) => (
                  <option key={c} value={c}>
                    {GAA_CODE_LABEL[c]}
                  </option>
                ))}
              </select>
            </label>
            <label style={{ display: "flex", flexDirection: "column", gap: 5, fontSize: 12.5, color: "var(--muted)" }}>
              Grade / age group
              <input
                className="input"
                placeholder="Senior, Junior A, U21..."
                value={ageGroup}
                onChange={(e) => setAgeGroup(e.target.value)}
              />
            </label>
            <label style={{ display: "flex", flexDirection: "column", gap: 5, fontSize: 12.5, color: "var(--muted)" }}>
              Default format
              <select
                className="input"
                value={defaultFormat}
                onChange={(e) => setDefaultFormat(Number(e.target.value))}
              >
                <option value={15}>15-a-side (Full GAA)</option>
                <option value={13}>13-a-side</option>
                <option value={11}>11-a-side</option>
                <option value={9}>9-a-side (Go Games / Juvenile)</option>
              </select>
            </label>
            <label style={{ display: "flex", flexDirection: "column", gap: 5, fontSize: 12.5, color: "var(--muted)" }}>
              Season
              <input className="input" value={season} onChange={(e) => setSeason(e.target.value)} />
            </label>
            <div style={{ display: "flex", gap: 10 }}>
              <label style={{ display: "flex", flexDirection: "column", gap: 5, fontSize: 12.5, color: "var(--muted)", flex: 1 }}>
                Jersey primary
                <input
                  type="color"
                  value={primaryColour}
                  onChange={(e) => setPrimaryColour(e.target.value)}
                  style={{ height: 38, width: "100%", borderRadius: 8, border: "1px solid var(--border)", background: "transparent", cursor: "pointer" }}
                />
              </label>
              <label style={{ display: "flex", flexDirection: "column", gap: 5, fontSize: 12.5, color: "var(--muted)", flex: 1 }}>
                Trim colour
                <input
                  type="color"
                  value={secondaryColour}
                  onChange={(e) => setSecondaryColour(e.target.value)}
                  style={{ height: 38, width: "100%", borderRadius: 8, border: "1px solid var(--border)", background: "transparent", cursor: "pointer" }}
                />
              </label>
            </div>
          </div>
          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
            <button type="button" className="btn btn-ghost" onClick={() => setOpen(false)}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={pending}>
              {pending ? "Creating…" : "Create squad"}
            </button>
          </div>
        </form>
      )}

      {squads.length === 0 ? (
        <div
          className="card"
          style={{
            padding: 36,
            textAlign: "center",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: 10,
          }}
        >
          <Shield size={28} style={{ color: "var(--muted)" }} />
          <div style={{ fontSize: 16, fontWeight: 600, color: "var(--ink)" }}>Create your first GAA squad</div>
          <p style={{ margin: 0, maxWidth: 420, fontSize: 13.5, color: "var(--muted)" }}>
            Set up panels like Senior Hurling, Junior Football, U21s, or Camogie to organise players, assign strength & conditioning blocks in bulk, and publish 1–15 matchday team sheets.
          </p>
          <button type="button" className="btn btn-primary" style={{ marginTop: 6 }} onClick={() => setOpen(true)}>
            <Plus size={15} />
            New squad
          </button>
        </div>
      ) : (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(300px, 1fr))", gap: 16 }}>
          {squads.map((s) => (
            <Link
              key={s.id}
              href={`/squads/${s.id}`}
              className="card"
              style={{
                padding: 18,
                display: "flex",
                flexDirection: "column",
                gap: 14,
                textDecoration: "none",
                color: "inherit",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                <div
                  style={{
                    width: 40,
                    height: 40,
                    borderRadius: 12,
                    background: s.primaryColour || DEFAULT_PRIMARY,
                    border: `2px solid ${s.secondaryColour || DEFAULT_SECONDARY}`,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    color: "#fff",
                    fontWeight: 700,
                    fontSize: 14,
                    flexShrink: 0,
                  }}
                >
                  {s.defaultFormat}
                </div>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ fontSize: 15.5, fontWeight: 600, color: "var(--ink)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                    {s.name}
                  </div>
                  <div style={{ fontSize: 12.5, color: "var(--muted)" }}>
                    {GAA_CODE_LABEL[s.code]}
                    {s.ageGroup ? ` · ${s.ageGroup}` : ""}
                    {s.season ? ` · ${s.season}` : ""}
                  </div>
                </div>
              </div>

              <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap", fontSize: 12.5 }}>
                <span style={{ display: "inline-flex", alignItems: "center", gap: 5, color: "var(--ink)", fontWeight: 500 }}>
                  <Users size={13} />
                  {s.memberCount} {s.memberCount === 1 ? "player" : "players"}
                </span>
                <span style={{ color: "#22c55e" }}>{s.fitCount} fit</span>
                {s.doubtfulCount > 0 && <span style={{ color: "#f59e0b" }}>{s.doubtfulCount} doubtful</span>}
                {s.injuredCount > 0 && <span style={{ color: "#ef4444" }}>{s.injuredCount} injured/out</span>}
              </div>

              <div
                style={{
                  borderTop: "1px solid var(--hairline)",
                  paddingTop: 10,
                  fontSize: 12.5,
                  color: "var(--muted)",
                  display: "flex",
                  alignItems: "center",
                  gap: 6,
                }}
              >
                <Calendar size={13} />
                {s.nextEvent ? (
                  <span style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                    Next: <strong style={{ color: "var(--ink)", fontWeight: 500 }}>{s.nextEvent.title}</strong> · {s.nextEvent.date} {s.nextEvent.startTime}
                  </span>
                ) : (
                  <span>No upcoming fixture scheduled</span>
                )}
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
