"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Check,
  Copy,
  Folder,
  FolderOpen,
  GripVertical,
  History,
  Inbox,
  Layers,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Plus,
  Search,
  Settings,
  SlidersHorizontal,
  Trash2,
  X,
  Zap,
} from "lucide-react";

import { useConfirm } from "@/components/ui/ConfirmDialog";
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

function parseFolderParam(param: string | undefined, folders: WorkflowFolder[]): FolderSelection {
  if (!param || param === "all") return "all";
  if (param === "unfiled") return "unfiled";
  const num = Number(param);
  if (Number.isInteger(num) && folders.some((f) => f.id === num)) return num;
  return "all";
}

function parseStatusParam(param: string | undefined): "all" | WorkflowStatus {
  if (param === "active" || param === "paused" || param === "draft") return param;
  return "all";
}

export function WorkflowsListClient({
  initialWorkflows,
  initialFolders,
  isAdmin,
  initialFolderParam,
  initialStatusParam,
  initialQueryParam,
}: {
  initialWorkflows: WorkflowListItem[];
  initialFolders: WorkflowFolder[];
  isAdmin: boolean;
  initialFolderParam?: string;
  initialStatusParam?: string;
  initialQueryParam?: string;
}) {
  const router = useRouter();
  const confirm = useConfirm();

  const [items, setItems] = useState<WorkflowListItem[]>(initialWorkflows);
  const [folders, setFolders] = useState<WorkflowFolder[]>(initialFolders);
  const [selectedFolder, setSelectedFolder] = useState<FolderSelection>(() =>
    parseFolderParam(initialFolderParam, initialFolders),
  );
  const [statusFilter, setStatusFilter] = useState<"all" | WorkflowStatus>(() =>
    parseStatusParam(initialStatusParam),
  );
  const [query, setQuery] = useState(initialQueryParam ?? "");
  const [sortKey, setSortKey] = useState<SortKey>("status");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const [railCollapsed, setRailCollapsed] = useState(false);

  const [showNewModal, setShowNewModal] = useState(false);
  const [tplCat, setTplCat] = useState<string>("All");
  const [busyId, setBusyId] = useState<number | null>(null);
  const [duplicatingFolderId, setDuplicatingFolderId] = useState<number | null>(null);
  const [creating, setCreating] = useState(false);

  // Inline folder create & rename/recolor
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState("");
  const [newFolderColor, setNewFolderColor] = useState<string>(FOLDER_COLORS[0]);
  const [renamingFolderId, setRenamingFolderId] = useState<number | null>(null);
  const [renameText, setRenameText] = useState("");
  const [renameColor, setRenameColor] = useState<string>(FOLDER_COLORS[0]);

  // Drag-and-drop workflow -> folder
  const [dragWorkflowId, setDragWorkflowId] = useState<number | null>(null);
  const [dragOverTarget, setDragOverTarget] = useState<"unfiled" | number | null>(null);

  // Per-row settings / move-to-folder popover menu
  const [menuState, setMenuState] = useState<{
    workflowId: number;
    left: number;
    top?: number;
    bottom?: number;
  } | null>(null);
  const [menuCreatingFolder, setMenuCreatingFolder] = useState(false);
  const [menuNewFolderName, setMenuNewFolderName] = useState("");
  const [menuCreatingBusy, setMenuCreatingBusy] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  function closeRowMenu() {
    setMenuState(null);
    setMenuCreatingFolder(false);
    setMenuNewFolderName("");
  }

  function openRowMenu(e: React.MouseEvent<HTMLButtonElement>, workflowId: number, align: "left" | "right" = "right") {
    e.stopPropagation();
    if (menuState?.workflowId === workflowId) {
      closeRowMenu();
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const menuWidth = 236;
    const estHeight = Math.min(360, 175 + folders.length * 32);
    const rawLeft = align === "left" ? rect.left : rect.right - menuWidth;
    const left = Math.max(12, Math.min(rawLeft, window.innerWidth - menuWidth - 12));
    const openAbove = window.innerHeight - rect.bottom < estHeight + 16 && rect.top > estHeight;
    setMenuCreatingFolder(false);
    setMenuNewFolderName("");
    setMenuState(
      openAbove
        ? { workflowId, left, bottom: Math.max(12, window.innerHeight - rect.top + 6) }
        : { workflowId, left, top: rect.bottom + 6 },
    );
  }

  useEffect(() => {
    if (!menuState) return;
    const onMouseDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (menuRef.current?.contains(target)) return;
      if (target?.closest("[data-row-menu-trigger]")) return;
      closeRowMenu();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeRowMenu();
    };
    const onScroll = (e: Event) => {
      if (menuRef.current && e.target instanceof Node && menuRef.current.contains(e.target)) return;
      closeRowMenu();
    };
    const onResize = () => closeRowMenu();
    document.addEventListener("mousedown", onMouseDown);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onResize);
    return () => {
      document.removeEventListener("mousedown", onMouseDown);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onResize);
    };
  }, [menuState]);

  // Persist active folder/status/query in URL without forcing full re-render
  useEffect(() => {
    const params = new URLSearchParams();
    if (selectedFolder !== "all") params.set("folder", String(selectedFolder));
    if (statusFilter !== "all") params.set("status", statusFilter);
    if (query.trim()) params.set("q", query.trim());
    const qs = params.toString();
    const target = qs ? `/automations?${qs}` : "/automations";
    window.history.replaceState(null, "", target);
  }, [selectedFolder, statusFilter, query]);

  // Escape closes New Automation modal
  useEffect(() => {
    if (!showNewModal) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setShowNewModal(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [showNewModal]);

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

  function ariaSortFor(key: SortKey): "ascending" | "descending" | "none" {
    if (sortKey !== key) return "none";
    return sortDir === "asc" ? "ascending" : "descending";
  }

  function SortIcon({ col }: { col: SortKey }) {
    if (sortKey !== col) return <ArrowUpDown size={12} style={{ opacity: 0.45 }} />;
    return sortDir === "asc" ? <ArrowUp size={12} /> : <ArrowDown size={12} />;
  }

  async function toggleStatus(w: WorkflowListItem) {
    if (!isAdmin) return;
    const prevStatus = w.status;
    const next: WorkflowStatus = w.status === "active" ? "paused" : "active";
    setBusyId(w.id);
    setItems((prev) => prev.map((x) => (x.id === w.id ? { ...x, status: next } : x)));
    try {
      const res = await fetch(`/api/workflows/${w.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: next }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.ok) {
        setItems((prev) => prev.map((x) => (x.id === w.id ? { ...x, status: data.workflow.status } : x)));
        toast.success(data.workflow.status === "active" ? `"${w.name}" activated` : `"${w.name}" paused`);
      } else {
        setItems((prev) => prev.map((x) => (x.id === w.id ? { ...x, status: prevStatus } : x)));
        toast.error(data.error || `Could not ${next === "active" ? "activate" : "pause"} "${w.name}".`);
      }
    } catch {
      setItems((prev) => prev.map((x) => (x.id === w.id ? { ...x, status: prevStatus } : x)));
      toast.error("Network error while updating status.");
    } finally {
      setBusyId(null);
    }
  }

  async function moveWorkflowToFolder(workflowId: number, folderId: number | null) {
    if (!isAdmin) return;
    const existing = items.find((x) => x.id === workflowId);
    if (!existing || existing.folderId === folderId) return;
    const prevFolderId = existing.folderId;
    setItems((prev) => prev.map((x) => (x.id === workflowId ? { ...x, folderId } : x)));
    try {
      const res = await fetch(`/api/workflows/${workflowId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ folderId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        setItems((prev) => prev.map((x) => (x.id === workflowId ? { ...x, folderId: prevFolderId } : x)));
        toast.error(data.error || "Could not move automation to folder.");
      } else {
        const destName = folderId != null ? folderById.get(folderId)?.name ?? "folder" : "Unfiled";
        toast.success(`Moved "${existing.name}" to ${destName}`);
      }
    } catch {
      setItems((prev) => prev.map((x) => (x.id === workflowId ? { ...x, folderId: prevFolderId } : x)));
      toast.error("Network error while moving automation.");
    }
  }

  async function handleCreateFolderAndMove(workflowId: number) {
    const clean = menuNewFolderName.trim();
    if (!clean || !isAdmin || menuCreatingBusy) return;
    setMenuCreatingBusy(true);
    try {
      const color = FOLDER_COLORS[folders.length % FOLDER_COLORS.length];
      const res = await fetch("/api/workflows/folders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: clean, color }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.ok) {
        const created: WorkflowFolder = data.folder;
        setFolders((prev) => [...prev, created]);
        closeRowMenu();
        const existing = items.find((x) => x.id === workflowId);
        setItems((prev) => prev.map((x) => (x.id === workflowId ? { ...x, folderId: created.id } : x)));
        const moveRes = await fetch(`/api/workflows/${workflowId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ folderId: created.id }),
        });
        const moveData = await moveRes.json().catch(() => ({}));
        if (moveRes.ok && moveData.ok) {
          toast.success(`Moved "${existing?.name ?? "automation"}" to ${created.name}`);
        } else {
          setItems((prev) =>
            prev.map((x) => (x.id === workflowId ? { ...x, folderId: existing?.folderId ?? null } : x)),
          );
          toast.error(moveData.error || "Folder created, but could not move automation.");
        }
      } else {
        toast.error(data.error || "Could not create folder.");
      }
    } catch {
      toast.error("Network error while creating folder.");
    } finally {
      setMenuCreatingBusy(false);
    }
  }

  async function handleCreateFolder() {
    const clean = newFolderName.trim();
    if (!clean || !isAdmin) return;
    try {
      const res = await fetch("/api/workflows/folders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: clean, color: newFolderColor }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.ok) {
        setFolders((prev) => [...prev, data.folder]);
        setSelectedFolder(data.folder.id);
        setNewFolderName("");
        setCreatingFolder(false);
        toast.success(`Folder "${data.folder.name}" created`);
      } else {
        toast.error(data.error || "Could not create folder.");
      }
    } catch {
      toast.error("Network error while creating folder.");
    }
  }

  async function handleSaveFolderEdit(folderId: number) {
    const clean = renameText.trim();
    if (!clean || !isAdmin) {
      setRenamingFolderId(null);
      return;
    }
    const prevFolder = folders.find((f) => f.id === folderId);
    setRenamingFolderId(null);
    if (!prevFolder) return;
    setFolders((prev) => prev.map((f) => (f.id === folderId ? { ...f, name: clean, color: renameColor } : f)));
    try {
      const res = await fetch(`/api/workflows/folders/${folderId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: clean, color: renameColor }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.ok) {
        setFolders((prev) =>
          prev.map((f) => (f.id === folderId ? { ...f, name: data.folder.name, color: data.folder.color } : f)),
        );
        toast.success(`Folder updated`);
      } else {
        setFolders((prev) => prev.map((f) => (f.id === folderId ? prevFolder : f)));
        toast.error(data.error || "Could not update folder.");
      }
    } catch {
      setFolders((prev) => prev.map((f) => (f.id === folderId ? prevFolder : f)));
      toast.error("Network error while updating folder.");
    }
  }

  async function handleDuplicateFolder(folder: WorkflowFolder) {
    if (!isAdmin || duplicatingFolderId != null) return;
    setDuplicatingFolderId(folder.id);
    try {
      const res = await fetch(`/api/workflows/folders/${folder.id}/duplicate`, { method: "POST" });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.ok) {
        const createdFolder: WorkflowFolder = data.folder;
        const createdWorkflows: WorkflowListItem[] = Array.isArray(data.workflows) ? data.workflows : [];
        setFolders((prev) => [...prev, createdFolder]);
        if (createdWorkflows.length > 0) {
          setItems((prev) => [...createdWorkflows, ...prev]);
        }
        setSelectedFolder(createdFolder.id);
        toast.success(
          createdWorkflows.length > 0
            ? `Duplicated "${folder.name}" (${createdWorkflows.length} automation${createdWorkflows.length === 1 ? "" : "s"} copied as draft)`
            : `Duplicated folder "${folder.name}"`,
        );
      } else {
        toast.error(data.error || "Could not duplicate folder.");
      }
    } catch {
      toast.error("Network error while duplicating folder.");
    } finally {
      setDuplicatingFolderId(null);
    }
  }

  async function handleDeleteFolder(folder: WorkflowFolder) {
    if (!isAdmin) return;
    const ok = await confirm({
      title: `Delete folder "${folder.name}"?`,
      body: "Automations inside will stay safe and move to Unfiled.",
      confirmLabel: "Delete folder",
      destructive: true,
    });
    if (!ok) return;
    try {
      const res = await fetch(`/api/workflows/folders/${folder.id}`, { method: "DELETE" });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.ok !== false) {
        setFolders((prev) => prev.filter((f) => f.id !== folder.id));
        setItems((prev) => prev.map((w) => (w.folderId === folder.id ? { ...w, folderId: null } : w)));
        if (selectedFolder === folder.id) setSelectedFolder("all");
        toast.success(`Folder "${folder.name}" deleted`);
      } else {
        toast.error(data.error || "Could not delete folder.");
      }
    } catch {
      toast.error("Network error while deleting folder.");
    }
  }

  async function handleDuplicate(w: WorkflowListItem) {
    if (!isAdmin) return;
    setBusyId(w.id);
    try {
      const res = await fetch(`/api/workflows/${w.id}/duplicate`, { method: "POST" });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.ok) {
        toast.success(`Duplicated "${w.name}"`);
        router.push(`/automations/${data.workflow.id}`);
      } else {
        toast.error(data.error || "Could not duplicate automation.");
      }
    } catch {
      toast.error("Network error while duplicating automation.");
    } finally {
      setBusyId(null);
    }
  }

  async function handleDelete(w: WorkflowListItem) {
    if (!isAdmin) return;
    const ok = await confirm({
      title: `Delete "${w.name}"?`,
      body: "Any waiting runs for this automation will stop immediately. This cannot be undone.",
      confirmLabel: "Delete automation",
      destructive: true,
    });
    if (!ok) return;
    setBusyId(w.id);
    try {
      const res = await fetch(`/api/workflows/${w.id}`, { method: "DELETE" });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.ok !== false) {
        setItems((prev) => prev.filter((x) => x.id !== w.id));
        toast.success(`Deleted "${w.name}"`);
      } else {
        toast.error(data.error || "Could not delete automation.");
      }
    } catch {
      toast.error("Network error while deleting automation.");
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
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.ok) {
        setShowNewModal(false);
        router.push(`/automations/${data.workflow.id}`);
      } else {
        toast.error(data.error || "Could not create automation.");
      }
    } catch {
      toast.error("Network error while creating automation.");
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

  const templateCategories = ["All", "Leads", "Appointments", "Sales", "Retention", "Integrations"];
  const visibleTemplates = WORKFLOW_TEMPLATES.filter((t) => tplCat === "All" || t.category === tplCat);

  return (
    <div className="wf-shell">
      <header className="wf-topbar">
        <div className="wf-topbar-left">
          <button
            type="button"
            className="wf-icon-btn"
            title={railCollapsed ? "Show folders" : "Hide folders"}
            aria-label={railCollapsed ? "Show folders" : "Hide folders"}
            onClick={() => setRailCollapsed((v) => !v)}
          >
            {railCollapsed ? <PanelLeftOpen size={15} /> : <PanelLeftClose size={15} />}
          </button>
          <h1 className="wf-topbar-title">{headingTitle}</h1>
          <span className="wf-hint">{counts.active} active</span>
          {activeFolderObj && isAdmin && (
            <button
              type="button"
              className="wf-icon-btn"
              title={`Duplicate folder "${activeFolderObj.name}"`}
              aria-label={`Duplicate folder ${activeFolderObj.name}`}
              disabled={duplicatingFolderId === activeFolderObj.id}
              onClick={() => void handleDuplicateFolder(activeFolderObj)}
            >
              <Copy size={14} />
            </button>
          )}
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

      {/* Mobile horizontal folder bar */}
      <div className="wf-mobile-folder-bar" role="tablist" aria-label="Automation folders">
        <button
          type="button"
          className="wf-pill"
          data-active={selectedFolder === "all"}
          onClick={() => setSelectedFolder("all")}
        >
          All <span className="wf-pill-count">{folderCounts.all}</span>
        </button>
        <button
          type="button"
          className="wf-pill"
          data-active={selectedFolder === "unfiled"}
          onClick={() => setSelectedFolder("unfiled")}
        >
          Unfiled <span className="wf-pill-count">{folderCounts.unfiled}</span>
        </button>
        {folders.map((folder) => (
          <button
            key={folder.id}
            type="button"
            className="wf-pill"
            data-active={selectedFolder === folder.id}
            onClick={() => setSelectedFolder(folder.id)}
          >
            <Folder size={12} style={{ color: folder.color || undefined }} />
            <span>{folder.name}</span>
            <span className="wf-pill-count">{folderCounts.byId.get(folder.id) ?? 0}</span>
          </button>
        ))}
      </div>

      <div className="wf-hub-layout">
        <aside className="wf-folder-rail" data-collapsed={railCollapsed} aria-label="Automation folders">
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
                aria-label="New folder"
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
                    aria-label="Cancel folder creation"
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
                    aria-label="Create folder"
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
                <div key={folder.id} className="wf-folder-create-box" style={{ padding: 8 }}>
                  <input
                    type="text"
                    className="wf-input"
                    style={{ padding: "5px 7px", fontSize: 13 }}
                    value={renameText}
                    autoFocus
                    onChange={(e) => setRenameText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void handleSaveFolderEdit(folder.id);
                      if (e.key === "Escape") setRenamingFolderId(null);
                    }}
                  />
                  <div className="wf-row" style={{ justifyContent: "space-between" }}>
                    <div className="wf-color-dots">
                      {FOLDER_COLORS.map((c) => (
                        <button
                          key={c}
                          type="button"
                          className="wf-color-dot-btn"
                          data-active={renameColor === c}
                          style={{ background: c }}
                          aria-label={`Color ${c}`}
                          onClick={() => setRenameColor(c)}
                        />
                      ))}
                    </div>
                    <div className="wf-row" style={{ gap: 2 }}>
                      <button
                        type="button"
                        className="wf-icon-btn"
                        title="Cancel"
                        aria-label="Cancel folder edit"
                        onClick={() => setRenamingFolderId(null)}
                      >
                        <X size={13} />
                      </button>
                      <button
                        type="button"
                        className="wf-icon-btn"
                        title="Save folder"
                        aria-label="Save folder"
                        disabled={!renameText.trim()}
                        onClick={() => void handleSaveFolderEdit(folder.id)}
                      >
                        <Check size={13} />
                      </button>
                    </div>
                  </div>
                </div>
              );
            }

            return (
              <div
                key={folder.id}
                className="wf-folder-row"
                data-active={active}
                data-drag-over={dragOverTarget === folder.id}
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
                <button
                  type="button"
                  className="wf-folder-row-btn"
                  onClick={() => setSelectedFolder(folder.id)}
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
                </button>
                {isAdmin && (
                  <span className="wf-folder-actions">
                    <button
                      type="button"
                      className="wf-icon-btn"
                      style={{ width: 22, height: 22 }}
                      title="Duplicate folder"
                      aria-label={`Duplicate folder ${folder.name}`}
                      disabled={duplicatingFolderId === folder.id}
                      onClick={() => void handleDuplicateFolder(folder)}
                    >
                      <Copy size={11} />
                    </button>
                    <button
                      type="button"
                      className="wf-icon-btn"
                      style={{ width: 22, height: 22 }}
                      title="Edit folder"
                      aria-label={`Edit folder ${folder.name}`}
                      onClick={() => {
                        setRenamingFolderId(folder.id);
                        setRenameText(folder.name);
                        setRenameColor(folder.color || FOLDER_COLORS[0]);
                      }}
                    >
                      <Pencil size={11} />
                    </button>
                    <button
                      type="button"
                      className="wf-icon-btn wf-icon-btn-danger"
                      style={{ width: 22, height: 22 }}
                      title="Delete folder"
                      aria-label={`Delete folder ${folder.name}`}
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
                aria-label="Search automations"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
          </div>

          <div className="wf-table-card">
            <table className="wf-table">
              <thead>
                <tr>
                  <th aria-sort={ariaSortFor("name")}>
                    <button
                      type="button"
                      className="wf-th-btn"
                      data-sorted={sortKey === "name"}
                      onClick={() => toggleSort("name")}
                    >
                      Name <SortIcon col="name" />
                    </button>
                  </th>
                  <th aria-sort={ariaSortFor("folder")}>
                    <button
                      type="button"
                      className="wf-th-btn"
                      data-sorted={sortKey === "folder"}
                      onClick={() => toggleSort("folder")}
                    >
                      Folder <SortIcon col="folder" />
                    </button>
                  </th>
                  <th aria-sort={ariaSortFor("trigger")}>
                    <button
                      type="button"
                      className="wf-th-btn"
                      data-sorted={sortKey === "trigger"}
                      onClick={() => toggleSort("trigger")}
                    >
                      Trigger <SortIcon col="trigger" />
                    </button>
                  </th>
                  <th aria-sort={ariaSortFor("steps")}>
                    <button
                      type="button"
                      className="wf-th-btn"
                      data-sorted={sortKey === "steps"}
                      onClick={() => toggleSort("steps")}
                    >
                      Steps <SortIcon col="steps" />
                    </button>
                  </th>
                  <th aria-sort={ariaSortFor("runs")}>
                    <button
                      type="button"
                      className="wf-th-btn"
                      data-sorted={sortKey === "runs"}
                      onClick={() => toggleSort("runs")}
                    >
                      Runs <SortIcon col="runs" />
                    </button>
                  </th>
                  <th aria-sort={ariaSortFor("lastRun")}>
                    <button
                      type="button"
                      className="wf-th-btn"
                      data-sorted={sortKey === "lastRun"}
                      onClick={() => toggleSort("lastRun")}
                    >
                      Last run <SortIcon col="lastRun" />
                    </button>
                  </th>
                  <th aria-sort={ariaSortFor("status")}>
                    <button
                      type="button"
                      className="wf-th-btn"
                      data-sorted={sortKey === "status"}
                      onClick={() => toggleSort("status")}
                    >
                      Status <SortIcon col="status" />
                    </button>
                  </th>
                  <th style={{ width: 104 }} />
                </tr>
              </thead>
              <tbody>
                {filtered.map((w) => {
                  const href = `/automations/${w.slug || w.id}`;
                  const trig = TRIGGER_MAP[w.triggerType];
                  const folderObj = w.folderId != null ? folderById.get(w.folderId) : null;
                  const failedRuns = (w as WorkflowListItem & { failedRuns?: number }).failedRuns ?? 0;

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
                        <div className="wf-row" style={{ gap: 6 }}>
                          {isAdmin && (
                            <span
                              className="wf-drag-handle"
                              title="Drag into a folder"
                              aria-hidden="true"
                            >
                              <GripVertical size={13} />
                            </span>
                          )}
                          <Link href={href} className="wf-name-link">
                            <span className="wf-status-dot" data-status={w.status} />
                            <span>{w.name}</span>
                          </Link>
                        </div>
                      </td>
                      <td>
                        {isAdmin ? (
                          <button
                            type="button"
                            className="wf-folder-chip-btn"
                            data-row-menu-trigger="true"
                            data-open={menuState?.workflowId === w.id}
                            aria-label={`Move ${w.name} to another folder`}
                            title="Click to move to another folder"
                            onClick={(e) => openRowMenu(e, w.id, "left")}
                          >
                            {folderObj ? (
                              <>
                                <Folder size={12} style={{ color: folderObj.color || undefined, flexShrink: 0 }} />
                                <span>{folderObj.name}</span>
                              </>
                            ) : (
                              <>
                                <Inbox size={12} style={{ opacity: 0.65, flexShrink: 0 }} />
                                <span style={{ color: "var(--text-tertiary)" }}>Unfiled</span>
                              </>
                            )}
                          </button>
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
                        {w.stepCount === 0 ? (
                          <span
                            className={`wf-chip ${w.status === "active" ? "wf-chip-red" : "wf-chip-amber"}`}
                            title="This automation has no steps yet"
                          >
                            <AlertTriangle size={11} />
                            0 steps
                          </span>
                        ) : (
                          <>
                            {w.stepCount} step{w.stepCount === 1 ? "" : "s"}
                          </>
                        )}
                      </td>
                      <td>
                        <Link href={`${href}?tab=runs`} className="wf-runs-link" title="View run history">
                          <span>{w.totalRuns}</span>
                          {w.activeRuns > 0 ? <span className="wf-hint">({w.activeRuns} live)</span> : null}
                          {failedRuns > 0 ? (
                            <span className="wf-chip wf-chip-red" style={{ height: 19, padding: "0 5px", fontSize: 11 }}>
                              {failedRuns} failed
                            </span>
                          ) : null}
                        </Link>
                      </td>
                      <td>{fmtRelative(w.lastRunAt)}</td>
                      <td>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={w.status === "active"}
                          aria-label={w.status === "active" ? `Pause ${w.name}` : `Activate ${w.name}`}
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
                              data-row-menu-trigger="true"
                              data-active={menuState?.workflowId === w.id}
                              title="Move to folder & settings"
                              aria-label={`Settings and folder for ${w.name}`}
                              aria-expanded={menuState?.workflowId === w.id}
                              aria-haspopup="menu"
                              disabled={busyId === w.id}
                              onClick={(e) => openRowMenu(e, w.id, "right")}
                            >
                              <Settings size={14} />
                            </button>
                            <button
                              type="button"
                              className="wf-icon-btn"
                              title="Duplicate"
                              aria-label={`Duplicate ${w.name}`}
                              disabled={busyId === w.id}
                              onClick={() => void handleDuplicate(w)}
                            >
                              <Copy size={14} />
                            </button>
                            <button
                              type="button"
                              className="wf-icon-btn wf-icon-btn-danger"
                              title="Delete"
                              aria-label={`Delete ${w.name}`}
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
                      {selectedFolder !== "all" && statusFilter === "all" && !query.trim()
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

      {menuState &&
        (() => {
          const target = items.find((x) => x.id === menuState.workflowId);
          if (!target) return null;
          const targetHref = `/automations/${target.slug || target.id}`;
          return (
            <div
              ref={menuRef}
              className="wf-row-menu"
              role="menu"
              aria-label={`Move ${target.name} to folder`}
              style={{
                left: menuState.left,
                top: menuState.top,
                bottom: menuState.bottom,
              }}
            >
              <div className="wf-row-menu-label">Move to folder</div>
              <div className="wf-row-menu-scroll">
                {folders.map((f) => {
                  const isCurrent = target.folderId === f.id;
                  return (
                    <button
                      key={f.id}
                      type="button"
                      role="menuitemradio"
                      aria-checked={isCurrent}
                      className="wf-row-menu-item"
                      data-selected={isCurrent}
                      onClick={() => {
                        closeRowMenu();
                        void moveWorkflowToFolder(target.id, f.id);
                      }}
                    >
                      <span className="wf-row-menu-item-left">
                        <Folder size={13} style={{ color: f.color || undefined, flexShrink: 0 }} />
                        <span className="wf-folder-name">{f.name}</span>
                      </span>
                      {isCurrent && <Check size={13} style={{ flexShrink: 0 }} />}
                    </button>
                  );
                })}
                <button
                  type="button"
                  role="menuitemradio"
                  aria-checked={target.folderId == null}
                  className="wf-row-menu-item"
                  data-selected={target.folderId == null}
                  onClick={() => {
                    closeRowMenu();
                    void moveWorkflowToFolder(target.id, null);
                  }}
                >
                  <span className="wf-row-menu-item-left">
                    <Inbox size={13} style={{ flexShrink: 0 }} />
                    <span className="wf-folder-name">Unfiled</span>
                  </span>
                  {target.folderId == null && <Check size={13} style={{ flexShrink: 0 }} />}
                </button>
              </div>

              {menuCreatingFolder ? (
                <div className="wf-row-menu-new-box">
                  <input
                    type="text"
                    className="wf-input"
                    style={{ padding: "5px 8px", fontSize: 13 }}
                    placeholder="New folder name..."
                    value={menuNewFolderName}
                    autoFocus
                    disabled={menuCreatingBusy}
                    onChange={(e) => setMenuNewFolderName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void handleCreateFolderAndMove(target.id);
                      if (e.key === "Escape") {
                        e.stopPropagation();
                        setMenuCreatingFolder(false);
                        setMenuNewFolderName("");
                      }
                    }}
                  />
                  <button
                    type="button"
                    className="wf-icon-btn"
                    title="Create and move"
                    aria-label="Create folder and move automation"
                    disabled={!menuNewFolderName.trim() || menuCreatingBusy}
                    onClick={() => void handleCreateFolderAndMove(target.id)}
                  >
                    <Check size={13} />
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  role="menuitem"
                  className="wf-row-menu-item wf-row-menu-muted"
                  onClick={() => setMenuCreatingFolder(true)}
                >
                  <span className="wf-row-menu-item-left">
                    <Plus size={13} style={{ flexShrink: 0 }} />
                    <span>New folder...</span>
                  </span>
                </button>
              )}

              <div className="wf-row-menu-sep" />

              <Link
                href={`${targetHref}?tab=settings`}
                role="menuitem"
                className="wf-row-menu-item"
                onClick={closeRowMenu}
              >
                <span className="wf-row-menu-item-left">
                  <SlidersHorizontal size={13} style={{ flexShrink: 0 }} />
                  <span>Automation settings</span>
                </span>
              </Link>
              <Link
                href={`${targetHref}?tab=runs`}
                role="menuitem"
                className="wf-row-menu-item"
                onClick={closeRowMenu}
              >
                <span className="wf-row-menu-item-left">
                  <History size={13} style={{ flexShrink: 0 }} />
                  <span>View runs</span>
                </span>
              </Link>
            </div>
          );
        })()}

      {showNewModal && (
        <div
          className="wf-modal-backdrop"
          onClick={() => setShowNewModal(false)}
          role="presentation"
        >
          <div
            className="wf-modal"
            style={{ maxWidth: 740 }}
            role="dialog"
            aria-modal="true"
            aria-labelledby="wf-new-modal-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="wf-modal-head">
              <h3 id="wf-new-modal-title" className="wf-modal-title">
                New automation{activeFolderObj ? ` in ${activeFolderObj.name}` : ""}
              </h3>
              <button
                type="button"
                className="wf-icon-btn"
                onClick={() => setShowNewModal(false)}
                aria-label="Close"
              >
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
                      Trigger: {TRIGGER_MAP[tpl.triggerType]?.shortLabel} · {tpl.steps.length} top-level step
                      {tpl.steps.length === 1 ? "" : "s"}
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
