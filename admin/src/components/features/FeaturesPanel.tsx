"use client";

import { useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

import { setModuleAction } from "@/app/(console)/gyms/[id]/features/actions";
import { notify } from "@/lib/toast";
import { fmtDate } from "@/lib/format";
import { Card } from "@/components/ui/Card";
import {
  STAT_LABEL_STYLE,
  STAT_TILE_STYLE,
  schedulingModeLabel,
  venueLabel,
  venueVocabSummary,
} from "@/components/business/formatters";
import type { ModuleUsage, ModuleView, TenantFeatures } from "@/lib/types";

/**
 * The Features tab: one switch per module.
 *
 * Switching a module off hides it from the client's sidebar and refuses its
 * routes, while leaving their data intact. Modules held off by a fleet rollout
 * are indicated clearly and link directly to Feature flags.
 */
export function FeaturesPanel({
  tenantId,
  data,
  usage = [],
}: {
  tenantId: number;
  data: TenantFeatures;
  usage?: ModuleUsage[];
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [modules, setModules] = useState<ModuleView[]>(data.modules);

  useEffect(() => setModules(data.modules), [data.modules]);

  function toggle(key: string, on: boolean) {
    const prev = modules;
    setModules((cur) => cur.map((m) => (m.key === key ? { ...m, on, own: on } : m)));
    setBusyKey(key);
    start(async () => {
      const r = await setModuleAction(tenantId, key, on);
      setBusyKey(null);
      if (r.ok) {
        notify.ok(r.note);
        router.refresh();
      } else {
        setModules(prev);
        notify.fail(r.error);
      }
    });
  }

  const onCount = modules.filter((m) => m.on).length;
  const offCount = modules.length - onCount;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <Card style={{ padding: 24 }}>
        <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 12, marginBottom: 4 }}>
          <h2 className="card-title" style={{ margin: 0 }}>
            Modules
          </h2>
          <span style={{ fontSize: 12.5, color: "var(--text-tertiary)" }}>
            {onCount} of {modules.length} enabled
          </span>
        </div>
        <p style={{ margin: "0 0 18px", fontSize: 13, color: "var(--text-secondary)" }}>
          {offCount === 0
            ? "All modules are enabled. Switching a module off hides it from their sidebar and blocks its routes without deleting any data."
            : `${offCount} module${offCount === 1 ? "" : "s"} disabled. Data is preserved — switching a module back on restores access immediately.`}
        </p>

        {modules.length === 0 ? (
          <p style={{ margin: 0, fontSize: 13.5, color: "var(--text-secondary)" }}>No modules configured.</p>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            {modules.map((m) => {
              const heldByRollout = !m.on && Boolean(m.own);
              const u = usage.find((x) => x.key === m.key);
              const isBusy = busyKey === m.key;
              return (
                <div
                  key={m.key}
                  style={{
                    display: "flex",
                    alignItems: "flex-start",
                    gap: 12,
                    padding: "12px 14px",
                    borderRadius: "var(--radius)",
                    background: m.on ? "var(--surface-2)" : "transparent",
                    border: "1px solid var(--hairline)",
                    opacity: m.on ? 1 : 0.72,
                  }}
                >
                  <input
                    id={`mod-${m.key}`}
                    type="checkbox"
                    checked={m.on}
                    disabled={pending || heldByRollout}
                    onChange={(e) => toggle(m.key, e.target.checked)}
                    style={{ marginTop: 2 }}
                  />
                  <label
                    htmlFor={`mod-${m.key}`}
                    style={{ flex: 1, minWidth: 0, cursor: pending || heldByRollout ? "default" : "pointer" }}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                      <span style={{ fontSize: 14, fontWeight: 500, color: "var(--text-primary)" }}>{m.label}</span>
                      <span className={`chip ${m.on ? "active" : heldByRollout ? "past_due" : ""}`}>
                        {heldByRollout ? "Held by fleet rollout" : m.on ? "On" : "Off"}
                      </span>
                      {isBusy && (
                        <span style={{ fontSize: 12, color: "var(--text-secondary)" }}>Saving…</span>
                      )}
                    </div>
                    <div style={{ fontSize: 12.5, color: "var(--text-secondary)", marginTop: 4, lineHeight: 1.45 }}>
                      {m.blurb}
                    </div>
                    <div style={{ fontSize: 12, color: "var(--text-tertiary)", marginTop: 5, display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
                      <span>
                        {u?.lastAt
                          ? `${u.hits.toLocaleString("en-IE")} open${u.hits === 1 ? "" : "s"} this year · last opened ${fmtDate(u.lastAt)}`
                          : "Never opened"}
                      </span>
                      {heldByRollout && (
                        <Link href="/flags" style={{ color: "var(--accent-ink)" }}>
                          Manage on Feature flags
                        </Link>
                      )}
                    </div>
                  </label>
                </div>
              );
            })}
          </div>
        )}
      </Card>

      <Card style={{ padding: 24 }}>
        <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 12, marginBottom: 16 }}>
          <h2 className="card-title" style={{ margin: 0 }}>
            Venue &amp; scheduling
          </h2>
          <Link href={`/gyms/${tenantId}/money`} style={{ fontSize: 13, color: "var(--accent-ink)" }}>
            Change venue type on Money tab
          </Link>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 12 }}>
          <div style={STAT_TILE_STYLE}>
            <div style={STAT_LABEL_STYLE}>Venue type</div>
            <div style={{ fontSize: 15.5, fontWeight: 500, color: "var(--text-primary)" }}>
              {venueLabel(data.venueType)}
            </div>
            <div style={{ fontSize: 12.5, color: "var(--text-secondary)", lineHeight: 1.45 }}>
              Active vocabulary: {venueVocabSummary(data.venueType)}. Switch between Gym, Clinic, or GAA Club on the{" "}
              <Link href={`/gyms/${tenantId}/money`} style={{ color: "var(--accent-ink)" }}>
                Money tab
              </Link>
              .
            </div>
          </div>
          <div style={STAT_TILE_STYLE}>
            <div style={STAT_LABEL_STYLE}>Scheduling mode</div>
            <div style={{ fontSize: 15.5, fontWeight: 500, color: "var(--text-primary)" }}>
              {schedulingModeLabel(data.schedulingMode)}
            </div>
            <div style={{ fontSize: 12.5, color: "var(--text-secondary)", lineHeight: 1.45 }}>
              Controls whether the business uses 1-to-1 appointments or a group timetable. Configured in their own app settings.
            </div>
          </div>
        </div>
      </Card>
    </div>
  );
}
