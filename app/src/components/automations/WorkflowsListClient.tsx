"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowUpDown, Copy, Plus, Search, Trash2, X, Zap } from "lucide-react";

import { TRIGGER_MAP, type WorkflowStatus } from "@/lib/workflows/model";
import { WORKFLOW_TEMPLATES } from "@/lib/workflows/templates";
import type { WorkflowListItem } from "@/lib/workflows/store";

import "./workflows.css";

type SortKey = "name" | "trigger" | "steps" | "runs" | "lastRun" | "status";

function fmtRelative(ms: number | null): string {
  if (!ms) return "-";
  const diff = Date.now() - ms;
  if (diff < 60_000) return "Just now";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h ago`;
  return new Date(ms).toLocaleDateString("en-IE", { day: "numeric", month: "short" });
}

export function WorkflowsListClient({
  initialWorkflows,
  isAdmin,
}: {
  initialWorkflows: WorkflowListItem[];
  isAdmin: boolean;
}) {
  const router = useRouter();
  const [items, setItems] = useState<WorkflowListItem[]>(initialWorkflows);
  const [statusFilter, setStatusFilter] = useState<"all" | WorkflowStatus>("all");
  const [query, setQuery] = useState("");
  const [sortKey, setSortKey] = useState<SortKey>("status");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const [showNewModal, setShowNewModal] = useState(false);
  const [tplCat, setTplCat] = useState<string>("All");
  const [busyId, setBusyId] = useState<number | null>(null);
  const [creating, setCreating] = useState(false);

  const counts = useMemo(() => {
    let active = 0;
    let paused = 0;
    let draft = 0;
    for (const w of items) {
      if (w.status === "active") active++;
      else if (w.status === "paused") paused++;
      else draft++;
    }
    return { all: items.length, active, paused, draft };
  }, [items]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = items.filter((w) => {
      if (statusFilter !== "all" && w.status !== statusFilter) return false;
      if (!q) return true;
      const trigLabel = TRIGGER_MAP[w.triggerType]?.label.toLowerCase() ?? "";
      return w.name.toLowerCase().includes(q) || trigLabel.includes(q) || w.description.toLowerCase().includes(q);
    });

    const rank: Record<WorkflowStatus, number> = { active: 0, draft: 1, paused: 2 };
    list.sort((a, b) => {
      let cmp = 0;
      switch (sortKey) {
        case "name":
          cmp = a.name.localeCompare(b.name);
          break;
        case "trigger":
          cmp = (TRIGGER_MAP[a.triggerType]?.shortLabel ?? a.triggerType).localeCompare(
            TRIGGER_MAP[b.triggerType]?.shortLabel ?? b.triggerType,
          );
          break;
        case "steps":
          cmp = a.stepCount - b.stepCount;
          break;
        case "runs":
          cmp = a.totalRuns - b.totalRuns;
          break;
        case "lastRun":
          cmp = (a.lastRunAt ?? 0) - (b.lastRunAt ?? 0);
          break;
        case "status":
          cmp = rank[a.status] - rank[b.status] || b.totalRuns - a.totalRuns || a.name.localeCompare(b.name);
          break;
      }
      return sortDir === "asc" ? cmp : -cmp;
    });
    return list;
  }, [items, statusFilter, query, sortKey, sortDir]);

  function toggleSort(key: SortKey) {
    if (sortKey === key) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else {
      setSortKey(key);
      setSortDir(key === "runs" || key === "lastRun" || key === "steps" ? "desc" : "asc");
    }
  }

  async function toggleStatus(w: WorkflowListItem) {
    if (!isAdmin) return;
    const next: WorkflowStatus = w.status === "active" ? "paused" : "active";
    setBusyId(w.id);
    try {
      const res = await fetch(`/api/workflows/${w.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: next }),
      });
      const data = await res.json();
      if (res.ok && data.ok) {
        setItems((prev) => prev.map((x) => (x.id === w.id ? { ...x, status: data.workflow.status } : x)));
      }
    } finally {
      setBusyId(null);
    }
  }

  async function handleDuplicate(w: WorkflowListItem) {
    if (!isAdmin) return;
    setBusyId(w.id);
    try {
      const res = await fetch(`/api/workflows/${w.id}/duplicate`, { method: "POST" });
      const data = await res.json();
      if (res.ok && data.ok) {
        router.push(`/automations/${data.workflow.id}`);
      }
    } finally {
      setBusyId(null);
    }
  }

  async function handleDelete(w: WorkflowListItem) {
    if (!isAdmin) return;
    if (!window.confirm(`Delete "${w.name}"?`)) return;
    setBusyId(w.id);
    try {
      const res = await fetch(`/api/workflows/${w.id}`, { method: "DELETE" });
      if (res.ok) setItems((prev) => prev.filter((x) => x.id !== w.id));
    } finally {
      setBusyId(null);
    }
  }

  async function createNew(templateId?: string) {
    if (!isAdmin || creating) return;
    setCreating(true);
    try {
      const res = await fetch("/api/workflows", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(templateId ? { templateId } : { name: "New automation", triggerType: "lead.created" }),
      });
      const data = await res.json();
      if (res.ok && data.ok) {
        setShowNewModal(false);
        router.push(`/automations/${data.workflow.id}`);
      }
    } finally {
      setCreating(false);
    }
  }

  const templateCategories = ["All", "Leads", "Appointments", "Sales", "Integrations"];
  const visibleTemplates = WORKFLOW_TEMPLATES.filter((t) => tplCat === "All" || t.category === tplCat);

  return (
    <div className="wf-shell">
      <header className="wf-topbar">
        <div className="wf-topbar-left">
          <h1 className="wf-topbar-title">Automations</h1>
          <span className="wf-hint">{counts.active} active</span>
        </div>
        <div className="wf-topbar-right">
          <Link href="/automations/sent" className="wf-btn">
            Sent log
          </Link>
          {isAdmin && (
            <button type="button" className="wf-btn wf-btn-primary" onClick={() => setShowNewModal(true)}>
              <Plus size={14} />
              New automation
            </button>
          )}
        </div>
      </header>

      <div className="wf-list-body">
        <div className="wf-toolbar">
          <div className="wf-pills">
            {(
              [
                ["all", "All", counts.all],
                ["active", "Active", counts.active],
                ["paused", "Paused", counts.paused],
                ["draft", "Draft", counts.draft],
              ] as const
            ).map(([k, label, cnt]) => (
              <button
                key={k}
                type="button"
                className="wf-pill"
                data-active={statusFilter === k}
                onClick={() => setStatusFilter(k)}
              >
                <span>{label}</span>
                <span className="wf-pill-count">{cnt}</span>
              </button>
            ))}
          </div>
          <div className="wf-search-wrap">
            <Search size={14} className="wf-search-icon" />
            <input
              type="text"
              className="wf-search"
              placeholder="Search automations..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
        </div>

        <div className="wf-table-card">
          <table className="wf-table">
            <thead>
              <tr>
                <th>
                  <button type="button" className="wf-th-btn" onClick={() => toggleSort("name")}>
                    Name <ArrowUpDown size={12} />
                  </button>
                </th>
                <th>
                  <button type="button" className="wf-th-btn" onClick={() => toggleSort("trigger")}>
                    Trigger <ArrowUpDown size={12} />
                  </button>
                </th>
                <th>
                  <button type="button" className="wf-th-btn" onClick={() => toggleSort("steps")}>
                    Steps <ArrowUpDown size={12} />
                  </button>
                </th>
                <th>
                  <button type="button" className="wf-th-btn" onClick={() => toggleSort("runs")}>
                    Runs <ArrowUpDown size={12} />
                  </button>
                </th>
                <th>
                  <button type="button" className="wf-th-btn" onClick={() => toggleSort("lastRun")}>
                    Last run <ArrowUpDown size={12} />
                  </button>
                </th>
                <th>
                  <button type="button" className="wf-th-btn" onClick={() => toggleSort("status")}>
                    Status <ArrowUpDown size={12} />
                  </button>
                </th>
                <th style={{ width: 76 }} />
              </tr>
            </thead>
            <tbody>
              {filtered.map((w) => {
                const href = `/automations/${w.slug || w.id}`;
                const trig = TRIGGER_MAP[w.triggerType];
                return (
                  <tr key={w.id}>
                    <td>
                      <Link href={href} className="wf-name-link">
                        <span className="wf-status-dot" data-status={w.status} />
                        <span>{w.name}</span>
                      </Link>
                    </td>
                    <td>
                      <span className="wf-chip">
                        <Zap size={11} />
                        {trig?.shortLabel ?? w.triggerType}
                      </span>
                    </td>
                    <td>
                      {w.stepCount} step{w.stepCount === 1 ? "" : "s"}
                    </td>
                    <td>
                      {w.totalRuns}
                      {w.activeRuns > 0 ? <span className="wf-hint"> ({w.activeRuns} live)</span> : null}
                    </td>
                    <td>{fmtRelative(w.lastRunAt)}</td>
                    <td>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={w.status === "active"}
                        className="wf-switch"
                        data-on={w.status === "active"}
                        disabled={!isAdmin || busyId === w.id}
                        onClick={() => void toggleStatus(w)}
                        title={w.status === "active" ? "Pause automation" : "Activate automation"}
                      >
                        <span className="wf-switch-thumb" />
                      </button>
                    </td>
                    <td>
                      {isAdmin && (
                        <div className="wf-row" style={{ justifyContent: "flex-end", gap: 2 }}>
                          <button
                            type="button"
                            className="wf-icon-btn"
                            title="Duplicate"
                            disabled={busyId === w.id}
                            onClick={() => void handleDuplicate(w)}
                          >
                            <Copy size={14} />
                          </button>
                          <button
                            type="button"
                            className="wf-icon-btn"
                            title="Delete"
                            disabled={busyId === w.id}
                            onClick={() => void handleDelete(w)}
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={7} style={{ textAlign: "center", padding: "32px 16px", color: "var(--text-tertiary)" }}>
                    No automations match your filter.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {showNewModal && (
        <div className="wf-modal-backdrop" onClick={() => setShowNewModal(false)}>
          <div className="wf-modal" style={{ maxWidth: 720 }} onClick={(e) => e.stopPropagation()}>
            <div className="wf-modal-head">
              <h3 className="wf-modal-title">New automation</h3>
              <button type="button" className="wf-icon-btn" onClick={() => setShowNewModal(false)} aria-label="Close">
                <X size={16} />
              </button>
            </div>
            <div className="wf-modal-body">
              <button
                type="button"
                className="wf-pick-card"
                disabled={creating}
                onClick={() => void createNew()}
                style={{ borderColor: "var(--hairline-strong)" }}
              >
                <div className="wf-row" style={{ justifyContent: "space-between" }}>
                  <span className="wf-pick-title">Start from scratch</span>
                  <span className="wf-chip wf-chip-blue">Blank canvas</span>
                </div>
                <span className="wf-pick-desc">
                  Choose any trigger event and build your own step-by-step sequence with delays, If/Else branches, messages, tasks, and webhooks.
                </span>
              </button>

              <div className="wf-toolbar" style={{ marginTop: 4 }}>
                <span className="wf-label">Or start from a template</span>
                <div className="wf-pills">
                  {templateCategories.map((c) => (
                    <button
                      key={c}
                      type="button"
                      className="wf-pill"
                      data-active={tplCat === c}
                      onClick={() => setTplCat(c)}
                    >
                      {c}
                    </button>
                  ))}
                </div>
              </div>

              <div className="wf-grid-2">
                {visibleTemplates.map((tpl) => (
                  <button
                    key={tpl.id}
                    type="button"
                    className="wf-pick-card"
                    disabled={creating}
                    onClick={() => void createNew(tpl.id)}
                  >
                    <div className="wf-row" style={{ justifyContent: "space-between", gap: 6 }}>
                      <span className="wf-pick-title">{tpl.name}</span>
                      <span className="wf-chip">{tpl.category}</span>
                    </div>
                    <span className="wf-pick-desc">{tpl.description}</span>
                    <span className="wf-hint" style={{ marginTop: 4 }}>
                      Trigger: {TRIGGER_MAP[tpl.triggerType]?.shortLabel} · {tpl.steps.length} top-level step{tpl.steps.length === 1 ? "" : "s"}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
