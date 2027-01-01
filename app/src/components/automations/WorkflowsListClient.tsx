"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowUpDown,
  Check,
  Copy,
  Folder,
  FolderOpen,
  Inbox,
  Layers,
  Pencil,
  Plus,
  Search,
  Trash2,
  X,
  Zap,
} from "lucide-react";

import { TRIGGER_MAP, type WorkflowFolder, type WorkflowStatus } from "@/lib/workflows/model";
import { WORKFLOW_TEMPLATES } from "@/lib/workflows/templates";
import type { WorkflowListItem } from "@/lib/workflows/store";

import "./workflows.css";

type SortKey = "name" | "folder" | "trigger" | "steps" | "runs" | "lastRun" | "status";
type FolderSelection = "all" | "unfiled" | number;

const FOLDER_COLORS = ["#3b82f6", "#22c55e", "#a855f7", "#f59e0b", "#ec4899", "#64748b"];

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
  initialFolders,
  isAdmin,
}: {
  initialWorkflows: WorkflowListItem[];
  initialFolders: WorkflowFolder[];
  isAdmin: boolean;
}) {
  const router = useRouter();
  const [items, setItems] = useState<WorkflowListItem[]>(initialWorkflows);
  const [folders, setFolders] = useState<WorkflowFolder[]>(initialFolders);
  const [selectedFolder, setSelectedFolder] = useState<FolderSelection>("all");
  const [statusFilter, setStatusFilter] = useState<"all" | WorkflowStatus>("all");
  const [query, setQuery] = useState("");
  const [sortKey, setSortKey] = useState<SortKey>("status");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const [showNewModal, setShowNewModal] = useState(false);
  const [tplCat, setTplCat] = useState<string>("All");
  const [busyId, setBusyId] = useState<number | null>(null);
  const [creating, setCreating] = useState(false);

  // Inline folder create & rename
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState("");
  const [newFolderColor, setNewFolderColor] = useState<string>(FOLDER_COLORS[0]);
  const [renamingFolderId, setRenamingFolderId] = useState<number | null>(null);
  const [renameText, setRenameText] = useState("");

  // Drag-and-drop workflow -> folder
  const [dragWorkflowId, setDragWorkflowId] = useState<number | null>(null);
  const [dragOverTarget, setDragOverTarget] = useState<"unfiled" | number | null>(null);

  const folderById = useMemo(() => new Map(folders.map((f) => [f.id, f])), [folders]);

  const folderCounts = useMemo(() => {
    const map = new Map<number, number>();
    let unfiled = 0;
    for (const w of items) {
      if (w.folderId != null && folderById.has(w.folderId)) {
        map.set(w.folderId, (map.get(w.folderId) ?? 0) + 1);
      } else {
        unfiled++;
      }
    }
    return { byId: map, unfiled, all: items.length };
  }, [items, folderById]);

  const inSelectedFolder = useMemo(() => {
    if (selectedFolder === "all") return items;
    if (selectedFolder === "unfiled") return items.filter((w) => w.folderId == null || !folderById.has(w.folderId));
    return items.filter((w) => w.folderId === selectedFolder);
  }, [items, selectedFolder, folderById]);

  const counts = useMemo(() => {
    let active = 0;
    let paused = 0;
    let draft = 0;
    for (const w of inSelectedFolder) {
      if (w.status === "active") active++;
      else if (w.status === "paused") paused++;
      else draft++;
    }
    return { all: inSelectedFolder.length, active, paused, draft };
  }, [inSelectedFolder]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = inSelectedFolder.filter((w) => {
      if (statusFilter !== "all" && w.status !== statusFilter) return false;
      if (!q) return true;
      const trigLabel = TRIGGER_MAP[w.triggerType]?.label.toLowerCase() ?? "";
      const folderName = w.folderId != null ? (folderById.get(w.folderId)?.name.toLowerCase() ?? "") : "";
      return (
        w.name.toLowerCase().includes(q) ||
        trigLabel.includes(q) ||
        folderName.includes(q) ||
        w.description.toLowerCase().includes(q)
      );
    });

    const rank: Record<WorkflowStatus, number> = { active: 0, draft: 1, paused: 2 };
    list.sort((a, b) => {
      let cmp = 0;
      switch (sortKey) {
        case "name":
          cmp = a.name.localeCompare(b.name);
          break;
        case "folder": {
          const fa = a.folderId != null ? (folderById.get(a.folderId)?.name ?? "") : "zzz";
          const fb = b.folderId != null ? (folderById.get(b.folderId)?.name ?? "") : "zzz";
          cmp = fa.localeCompare(fb);
          break;
        }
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
  }, [inSelectedFolder, statusFilter, query, sortKey, sortDir, folderById]);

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

  async function moveWorkflowToFolder(workflowId: number, folderId: number | null) {
    if (!isAdmin) return;
    setItems((prev) => prev.map((x) => (x.id === workflowId ? { ...x, folderId } : x)));
    await fetch(`/api/workflows/${workflowId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ folderId }),
    });
  }

  async function handleCreateFolder() {
    const clean = newFolderName.trim();
    if (!clean || !isAdmin) return;
    const res = await fetch("/api/workflows/folders", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: clean, color: newFolderColor }),
    });
    const data = await res.json();
    if (res.ok && data.ok) {
      setFolders((prev) => [...prev, data.folder]);
      setSelectedFolder(data.folder.id);
      setNewFolderName("");
      setCreatingFolder(false);
    }
  }

  async function handleRenameFolder(folderId: number) {
    const clean = renameText.trim();
    setRenamingFolderId(null);
    if (!clean || !isAdmin) return;
    const res = await fetch(`/api/workflows/folders/${folderId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: clean }),
    });
    const data = await res.json();
    if (res.ok && data.ok) {
      setFolders((prev) => prev.map((f) => (f.id === folderId ? { ...f, name: data.folder.name } : f)));
    }
  }

  async function handleDeleteFolder(folder: WorkflowFolder) {
    if (!isAdmin) return;
    if (!window.confirm(`Delete folder "${folder.name}"? Automations inside will stay safe in Unfiled.`)) return;
    const res = await fetch(`/api/workflows/folders/${folder.id}`, { method: "DELETE" });
    if (res.ok) {
      setFolders((prev) => prev.filter((f) => f.id !== folder.id));
      setItems((prev) => prev.map((w) => (w.folderId === folder.id ? { ...w, folderId: null } : w)));
      if (selectedFolder === folder.id) setSelectedFolder("all");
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
    const activeFolderId = typeof selectedFolder === "number" ? selectedFolder : null;
    try {
      const res = await fetch("/api/workflows", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          templateId
            ? { templateId, folderId: activeFolderId }
            : { name: "New automation", triggerType: "lead.created", folderId: activeFolderId },
        ),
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

  const activeFolderObj = typeof selectedFolder === "number" ? folderById.get(selectedFolder) ?? null : null;
  const headingTitle =
    selectedFolder === "all"
      ? "Automations"
      : selectedFolder === "unfiled"
        ? "Unfiled"
        : activeFolderObj?.name ?? "Automations";

  const templateCategories = ["All", "Leads", "Appointments", "Sales", "Integrations"];
  const visibleTemplates = WORKFLOW_TEMPLATES.filter((t) => tplCat === "All" || t.category === tplCat);

  return (
    <div className="wf-shell">
      <header className="wf-topbar">
        <div className="wf-topbar-left">
          <h1 className="wf-topbar-title">{headingTitle}</h1>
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

      <div className="wf-hub-layout">
        <aside className="wf-folder-rail" aria-label="Automation folders">
          <button
            type="button"
            className="wf-folder-item"
            data-active={selectedFolder === "all"}
            onClick={() => setSelectedFolder("all")}
          >
            <span className="wf-folder-item-left">
              <Layers size={14} />
              <span className="wf-folder-name">All automations</span>
            </span>
            <span className="wf-folder-count">{folderCounts.all}</span>
          </button>

          <button
            type="button"
            className="wf-folder-item"
            data-active={selectedFolder === "unfiled"}
            data-drag-over={dragOverTarget === "unfiled"}
            onClick={() => setSelectedFolder("unfiled")}
            onDragOver={(e) => {
              if (!isAdmin || dragWorkflowId == null) return;
              e.preventDefault();
              setDragOverTarget("unfiled");
            }}
            onDragLeave={() => setDragOverTarget((cur) => (cur === "unfiled" ? null : cur))}
            onDrop={(e) => {
              e.preventDefault();
              if (dragWorkflowId != null) void moveWorkflowToFolder(dragWorkflowId, null);
              setDragWorkflowId(null);
              setDragOverTarget(null);
            }}
          >
            <span className="wf-folder-item-left">
              <Inbox size={14} />
              <span className="wf-folder-name">Unfiled</span>
            </span>
            <span className="wf-folder-count">{folderCounts.unfiled}</span>
          </button>

          <div className="wf-folder-section-head">
            <span>Folders</span>
            {isAdmin && (
              <button
                type="button"
                className="wf-icon-btn"
                style={{ width: 22, height: 22 }}
                title="New folder"
                onClick={() => setCreatingFolder((v) => !v)}
              >
                <Plus size={13} />
              </button>
            )}
          </div>

          {creatingFolder && isAdmin && (
            <div className="wf-folder-create-box">
              <input
                type="text"
                className="wf-input"
                style={{ padding: "6px 8px", fontSize: 13 }}
                placeholder="Folder name..."
                value={newFolderName}
                autoFocus
                onChange={(e) => setNewFolderName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void handleCreateFolder();
                  if (e.key === "Escape") {
                    setCreatingFolder(false);
                    setNewFolderName("");
                  }
                }}
              />
              <div className="wf-row" style={{ justifyContent: "space-between" }}>
                <div className="wf-color-dots">
                  {FOLDER_COLORS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      className="wf-color-dot-btn"
                      data-active={newFolderColor === c}
                      style={{ background: c }}
                      aria-label={`Color ${c}`}
                      onClick={() => setNewFolderColor(c)}
                    />
                  ))}
                </div>
                <div className="wf-row" style={{ gap: 4 }}>
                  <button
                    type="button"
                    className="wf-icon-btn"
                    title="Cancel"
                    onClick={() => {
                      setCreatingFolder(false);
                      setNewFolderName("");
                    }}
                  >
                    <X size={13} />
                  </button>
                  <button
                    type="button"
                    className="wf-icon-btn"
                    title="Create folder"
                    disabled={!newFolderName.trim()}
                    onClick={() => void handleCreateFolder()}
                  >
                    <Check size={13} />
                  </button>
                </div>
              </div>
            </div>
          )}

          {folders.map((folder) => {
            const active = selectedFolder === folder.id;
            const cnt = folderCounts.byId.get(folder.id) ?? 0;
            const isRenaming = renamingFolderId === folder.id;

            if (isRenaming) {
              return (
                <div key={folder.id} className="wf-folder-create-box" style={{ padding: 6 }}>
                  <div className="wf-row" style={{ gap: 4 }}>
                    <input
                      type="text"
                      className="wf-input"
                      style={{ padding: "5px 7px", fontSize: 13 }}
                      value={renameText}
                      autoFocus
                      onChange={(e) => setRenameText(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") void handleRenameFolder(folder.id);
                        if (e.key === "Escape") setRenamingFolderId(null);
                      }}
                    />
                    <button
                      type="button"
                      className="wf-icon-btn"
                      onClick={() => void handleRenameFolder(folder.id)}
                      title="Save name"
                    >
                      <Check size={13} />
                    </button>
                  </div>
                </div>
              );
            }

            return (
              <div
                key={folder.id}
                role="button"
                tabIndex={0}
                className="wf-folder-item"
                data-active={active}
                data-drag-over={dragOverTarget === folder.id}
                onClick={() => setSelectedFolder(folder.id)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    setSelectedFolder(folder.id);
                  }
                }}
                onDragOver={(e) => {
                  if (!isAdmin || dragWorkflowId == null) return;
                  e.preventDefault();
                  setDragOverTarget(folder.id);
                }}
                onDragLeave={() => setDragOverTarget((cur) => (cur === folder.id ? null : cur))}
                onDrop={(e) => {
                  e.preventDefault();
                  if (dragWorkflowId != null) void moveWorkflowToFolder(dragWorkflowId, folder.id);
                  setDragWorkflowId(null);
                  setDragOverTarget(null);
                }}
              >
                <span className="wf-folder-item-left">
                  {active ? (
                    <FolderOpen size={14} style={{ color: folder.color || undefined, flexShrink: 0 }} />
                  ) : (
                    <Folder size={14} style={{ color: folder.color || undefined, flexShrink: 0 }} />
                  )}
                  <span className="wf-folder-name">{folder.name}</span>
                </span>
                <span className="wf-folder-count" data-hide-on-hover={isAdmin ? "true" : undefined}>
                  {cnt}
                </span>
                {isAdmin && (
                  <span className="wf-folder-actions" onClick={(e) => e.stopPropagation()}>
                    <button
                      type="button"
                      className="wf-icon-btn"
                      style={{ width: 22, height: 22 }}
                      title="Rename folder"
                      onClick={() => {
                        setRenamingFolderId(folder.id);
                        setRenameText(folder.name);
                      }}
                    >
                      <Pencil size={11} />
                    </button>
                    <button
                      type="button"
                      className="wf-icon-btn"
                      style={{ width: 22, height: 22 }}
                      title="Delete folder"
                      onClick={() => void handleDeleteFolder(folder)}
                    >
                      <Trash2 size={11} />
                    </button>
                  </span>
                )}
              </div>
            );
          })}

          {folders.length === 0 && !creatingFolder && (
            <div className="wf-hint" style={{ padding: "6px 9px" }}>
              No folders yet.
            </div>
          )}
        </aside>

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
                    <button type="button" className="wf-th-btn" onClick={() => toggleSort("folder")}>
                      Folder <ArrowUpDown size={12} />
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
                  const folderObj = w.folderId != null ? folderById.get(w.folderId) : null;
                  return (
                    <tr
                      key={w.id}
                      draggable={isAdmin}
                      onDragStart={() => setDragWorkflowId(w.id)}
                      onDragEnd={() => {
                        setDragWorkflowId(null);
                        setDragOverTarget(null);
                      }}
                    >
                      <td>
                        <Link href={href} className="wf-name-link">
                          <span className="wf-status-dot" data-status={w.status} />
                          <span>{w.name}</span>
                        </Link>
                      </td>
                      <td>
                        {isAdmin ? (
                          <select
                            className="wf-folder-select"
                            aria-label={`Folder for ${w.name}`}
                            value={w.folderId != null && folderObj ? String(w.folderId) : ""}
                            onChange={(e) =>
                              void moveWorkflowToFolder(w.id, e.target.value ? Number(e.target.value) : null)
                            }
                          >
                            <option value="">Unfiled</option>
                            {folders.map((f) => (
                              <option key={f.id} value={f.id}>
                                {f.name}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <span className="wf-hint">{folderObj?.name ?? "Unfiled"}</span>
                        )}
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
                    <td colSpan={8} style={{ textAlign: "center", padding: "32px 16px", color: "var(--text-tertiary)" }}>
                      {selectedFolder !== "all"
                        ? "No automations in this folder yet. Drag one here or click New automation."
                        : "No automations match your filter."}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {showNewModal && (
        <div className="wf-modal-backdrop" onClick={() => setShowNewModal(false)}>
          <div className="wf-modal" style={{ maxWidth: 720 }} onClick={(e) => e.stopPropagation()}>
            <div className="wf-modal-head">
              <h3 className="wf-modal-title">
                New automation{activeFolderObj ? ` in ${activeFolderObj.name}` : ""}
              </h3>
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
