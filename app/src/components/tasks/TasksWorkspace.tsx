"use client";

import * as React from "react";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Calendar,
  Check,
  CheckCircle2,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Clock,
  FileText,
  Filter,
  FolderKanban,
  Layers,
  LayoutGrid,
  List,
  Maximize2,
  Minimize2,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Plus,
  Search,
  Settings2,
  Tag,
  Trash2,
  User,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/Button";
import { useConfirm } from "@/components/ui/ConfirmDialog";
import { Dialog, DialogContent } from "@/components/ui/Dialog";
import { Input, Label, Textarea } from "@/components/ui/Input";
import {
  filterTasksForView,
  formatCompactUpdated,
  formatShortDueDate,
  isDueOverdue,
  isTaskClosed,
  PRIORITY_META,
  PROJECT_COLORS,
  shortFirstName,
  sortTasks,
  STATUS_META,
  tagColor,
  TASK_PRIORITIES,
  TASK_STATUSES,
  taskInitials,
  type TaskGroupBy,
  type TaskMemberOption,
  type TaskNavView,
  type TaskPriority,
  type TaskSortKey,
  type TaskStatus,
  type TaskSubtask,
  type TaskViewMode,
  type WorkspaceProject,
  type WorkspaceTask,
} from "@/lib/tasks/model";
import "./tasks.css";

/** Macro/Linear status circle icon (Backlog, Not Started, In Progress, In Review, Completed, Canceled, Duplicate). */
function StatusGlyph({ status, size = 15 }: { status: TaskStatus; size?: number }) {
  switch (status) {
    case "backlog":
      return (
        <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden>
          <circle
            cx="8"
            cy="8"
            r="5.5"
            stroke="#9ca3af"
            strokeOpacity="0.8"
            strokeWidth="1.4"
            strokeDasharray="2.3 2.3"
          />
        </svg>
      );
    case "todo":
      return (
        <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden>
          <circle cx="8" cy="8" r="5.5" stroke="#a1a1aa" strokeOpacity="0.85" strokeWidth="1.45" />
        </svg>
      );
    case "in_progress":
      return (
        <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden>
          <circle cx="8" cy="8" r="5.5" stroke="#f59e0b" strokeWidth="1.45" />
          <path d="M8 4 A4 4 0 0 1 8 12 Z" fill="#f59e0b" />
        </svg>
      );
    case "in_review":
      return (
        <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden>
          <circle cx="8" cy="8" r="5.5" stroke="#a78bfa" strokeWidth="1.45" />
          <path d="M8 4 A4 4 0 1 1 4 8 L8 8 Z" fill="#a78bfa" />
        </svg>
      );
    case "done":
      return (
        <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden>
          <circle cx="8" cy="8" r="6" fill="#34d399" />
          <path
            d="M5.4 8.2 L7.2 10 L10.8 6.2"
            stroke="#0b0c0e"
            strokeWidth="1.65"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case "canceled":
      return (
        <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden>
          <circle cx="8" cy="8" r="6" fill="#71717a" fillOpacity="0.32" stroke="#9ca3af" strokeWidth="1.3" />
          <path
            d="M5.8 5.8 L10.2 10.2 M10.2 5.8 L5.8 10.2"
            stroke="#d4d4d8"
            strokeWidth="1.45"
            strokeLinecap="round"
          />
        </svg>
      );
    case "duplicate":
      return (
        <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden>
          <circle cx="8" cy="8" r="6" fill="#71717a" fillOpacity="0.32" stroke="#9ca3af" strokeWidth="1.3" />
          <path d="M5.3 8 H10.7" stroke="#d4d4d8" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
      );
  }
}

/** Macro-exact searchable status dropdown with keyboard shortcuts 0-6. */
function StatusPickerMenu({
  value,
  onSelect,
  onClose,
}: {
  value: TaskStatus;
  onSelect: (next: TaskStatus) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = React.useState("");
  const [activeIndex, setActiveIndex] = React.useState(-1);
  const q = query.trim().toLowerCase();
  const items = TASK_STATUSES.filter((st) => {
    if (!q) return true;
    const meta = STATUS_META[st];
    return meta.label.toLowerCase().includes(q) || meta.shortcut === q;
  });

  React.useEffect(() => {
    setActiveIndex(q ? 0 : -1);
  }, [q]);

  return (
    <div className="tk-popover tk-status-menu">
      <div className="tk-status-search-wrap">
        <Search size={13} style={{ flexShrink: 0 }} />
        <input
          className="tk-status-search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Change status..."
          autoFocus
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              onClose();
              return;
            }
            if (e.key === "ArrowDown") {
              e.preventDefault();
              if (items.length > 0) setActiveIndex((i) => (i < 0 ? 0 : (i + 1) % items.length));
              return;
            }
            if (e.key === "ArrowUp") {
              e.preventDefault();
              if (items.length > 0) setActiveIndex((i) => (i <= 0 ? items.length - 1 : i - 1));
              return;
            }
            if (!query && /^[0-6]$/.test(e.key)) {
              const hit = TASK_STATUSES.find((s) => STATUS_META[s].shortcut === e.key);
              if (hit) {
                e.preventDefault();
                onSelect(hit);
                onClose();
              }
              return;
            }
            if (e.key === "Enter" && items.length > 0) {
              e.preventDefault();
              const pick = items[activeIndex >= 0 && activeIndex < items.length ? activeIndex : 0];
              onSelect(pick);
              onClose();
            }
          }}
        />
      </div>
      {items.length === 0 ? (
        <div className="tk-pop-label" style={{ padding: "8px 8px" }}>
          No matching status
        </div>
      ) : (
        items.map((st, idx) => {
          const meta = STATUS_META[st];
          const selected = value === st;
          const highlighted = idx === activeIndex;
          return (
            <button
              key={st}
              type="button"
              className={`tk-pop-item${selected || highlighted ? " is-selected" : ""}`}
              onMouseEnter={() => setActiveIndex(idx)}
              onClick={() => {
                onSelect(st);
                onClose();
              }}
            >
              <StatusGlyph status={st} size={15} />
              <span style={{ flex: 1 }}>{meta.label}</span>
              <span className="tk-kbd">{meta.shortcut}</span>
              {selected && <Check size={12.5} style={{ color: "#34d399", flexShrink: 0 }} />}
            </button>
          );
        })
      )}
    </div>
  );
}

/** Macro/Linear 3-bar signal strength priority icon. */
function PriorityGlyph({ priority, size = 14 }: { priority: TaskPriority; size?: number }) {
  if (priority === "urgent") {
    return (
      <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden>
        <rect x="2" y="2" width="12" height="12" rx="3" fill="#f97316" />
        <path d="M8 4.8v3.9" stroke="#0b0c0e" strokeWidth="1.7" strokeLinecap="round" />
        <circle cx="8" cy="11.2" r="0.95" fill="#0b0c0e" />
      </svg>
    );
  }
  if (priority === "none") {
    return (
      <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden>
        <line x1="2.5" y1="8" x2="5" y2="8" stroke="currentColor" strokeOpacity="0.4" strokeWidth="1.6" strokeLinecap="round" />
        <line x1="6.75" y1="8" x2="9.25" y2="8" stroke="currentColor" strokeOpacity="0.4" strokeWidth="1.6" strokeLinecap="round" />
        <line x1="11" y1="8" x2="13.5" y2="8" stroke="currentColor" strokeOpacity="0.4" strokeWidth="1.6" strokeLinecap="round" />
      </svg>
    );
  }
  const lit = priority === "high" ? 3 : priority === "medium" ? 2 : 1;
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden>
      <rect x="2.5" y="9.5" width="2.4" height="4" rx="0.7" fill="currentColor" fillOpacity={lit >= 1 ? 0.85 : 0.22} />
      <rect x="6.8" y="6.5" width="2.4" height="7" rx="0.7" fill="currentColor" fillOpacity={lit >= 2 ? 0.85 : 0.22} />
      <rect x="11.1" y="3.5" width="2.4" height="10" rx="0.7" fill="currentColor" fillOpacity={lit >= 3 ? 0.85 : 0.22} />
    </svg>
  );
}

function IsometricTasksGraphic() {
  return (
    <svg width="176" height="130" viewBox="0 0 200 148" fill="none" aria-hidden="true" style={{ color: "var(--text-primary)", marginBottom: 12 }}>
      <path
        d="M80 54 Q86 51 92 54 L168 92 Q174 95 168 98 L120 122 Q114 125 108 122 L32 84 Q26 81 32 78 Z"
        stroke="currentColor"
        strokeOpacity="0.22"
        strokeWidth="1.2"
        strokeDasharray="3.5 3.5"
        strokeLinejoin="round"
      />
      <path d="M68 38 L122 65 L122 103 L68 76 Z" fill="var(--bg)" stroke="currentColor" strokeOpacity="0.46" strokeWidth="1.2" strokeLinejoin="round" />
      <path d="M80 28 L134 55 L134 93 L80 66 Z" fill="var(--bg)" stroke="currentColor" strokeOpacity="0.65" strokeWidth="1.3" strokeLinejoin="round" />
      <g stroke="currentColor" strokeOpacity="0.45" strokeWidth="1.2" strokeLinecap="round">
        <path d="M88 44 L91 48 L96 44" />
        <line x1="101" y1="48" x2="124" y2="59.5" />
        <circle cx="91" cy="57" r="2.6" />
        <line x1="101" y1="60" x2="122" y2="70.5" strokeOpacity="0.32" />
        <circle cx="91" cy="69" r="2.6" strokeOpacity="0.3" />
        <line x1="101" y1="72" x2="117" y2="80" strokeOpacity="0.24" />
      </g>
    </svg>
  );
}

function addDaysIso(iso: string, days: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;
}

interface GroupBucket {
  id: string;
  label: string;
  priority?: TaskPriority;
  status?: TaskStatus;
  color?: string;
  projectId?: number | null;
  assigneeUserId?: number | null;
  tasks: WorkspaceTask[];
}

export interface TasksWorkspaceProps {
  initialTasks: WorkspaceTask[];
  initialProjects: WorkspaceProject[];
  members: TaskMemberOption[];
  currentUserId: number;
  currentUserName: string;
  todayIso: string;
  weekEndIso: string;
}

const SELECT_FIELD_STYLE: React.CSSProperties = {
  width: "100%",
  height: 36,
  padding: "0 10px",
  borderRadius: 8,
  border: "1px solid var(--field-border)",
  background: "var(--field-bg)",
  color: "var(--text-primary)",
  fontSize: 14,
  outline: "none",
};

type OpenPopover =
  | null
  | { kind: "side-new" }
  | { kind: "top-new" }
  | { kind: "group" }
  | { kind: "sort" }
  | { kind: "status"; taskId: number }
  | { kind: "due"; taskId: number }
  | { kind: "project"; taskId: number }
  | { kind: "assignee"; taskId: number }
  | { kind: "priority"; taskId: number }
  | { kind: "d-status" }
  | { kind: "c-template" }
  | { kind: "c-status" }
  | { kind: "c-priority" }
  | { kind: "c-assignee" }
  | { kind: "c-due" }
  | { kind: "c-project" }
  | { kind: "c-tags" };

const TASK_TEMPLATES = [
  { id: "none", label: "No template", title: "", desc: "", tags: [] as string[] },
  {
    id: "followup",
    label: "Client follow-up",
    title: "Follow up with ",
    desc: "Context:\nNext step:\nOutcome:",
    tags: ["follow-up"],
  },
  {
    id: "campaign",
    label: "Campaign task",
    title: "",
    desc: "Offer / angle:\nAssets needed:\nLaunch date:",
    tags: ["marketing"],
  },
  {
    id: "ops",
    label: "Operations checklist",
    title: "",
    desc: "What needs updating:\nOwner:\nDone when:",
    tags: ["ops"],
  },
] as const;

const QUICK_TAG_SUGGESTIONS = ["ops", "marketing", "follow-up", "docs", "admin", "urgent"];

export function TasksWorkspace({
  initialTasks,
  initialProjects,
  members,
  currentUserId,
  todayIso,
  weekEndIso,
}: TasksWorkspaceProps) {
  const confirm = useConfirm();

  const [tasks, setTasks] = React.useState<WorkspaceTask[]>(initialTasks);
  const [projects, setProjects] = React.useState<WorkspaceProject[]>(initialProjects);

  // Navigation & view state
  const [panelCollapsed, setPanelCollapsed] = React.useState(false);
  const [navView, setNavView] = React.useState<TaskNavView>("my");
  const [projectScope, setProjectScope] = React.useState<"my" | "all">("all");
  const [activeProjectId, setActiveProjectId] = React.useState<number | null>(null);
  const [viewMode, setViewMode] = React.useState<TaskViewMode>("list");
  const [groupBy, setGroupBy] = React.useState<TaskGroupBy>("priority");
  const [sortKey, setSortKey] = React.useState<TaskSortKey>("priority");
  const [sortDir, setSortDir] = React.useState<"asc" | "desc">("asc");

  // Single active popover menu (closes cleanly on outside click or Escape)
  const [popover, setPopover] = React.useState<OpenPopover>(null);

  React.useEffect(() => {
    if (!popover) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest("[data-tk-pop]")) return;
      setPopover(null);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPopover(null);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [popover]);

  // Filters & search
  const [filterOpen, setFilterOpen] = React.useState(false);
  const [searchOpen, setSearchOpen] = React.useState(false);
  const [search, setSearch] = React.useState("");
  const [priorityFilter, setPriorityFilter] = React.useState<TaskPriority | "all">("all");
  const [statusFilter, setStatusFilter] = React.useState<TaskStatus | "all">("all");
  const [assigneeFilter, setAssigneeFilter] = React.useState<number | "unassigned" | "all">("all");
  const [showCompleted, setShowCompleted] = React.useState(false);

  // Collapsed list groups & inline quick-add
  const [collapsedGroups, setCollapsedGroups] = React.useState<Record<string, boolean>>({});
  const [quickAddGroup, setQuickAddGroup] = React.useState<string | null>(null);
  const [quickAddTitle, setQuickAddTitle] = React.useState("");
  const [savingQuick, setSavingQuick] = React.useState(false);

  // Drag & drop (board view)
  const [draggingId, setDraggingId] = React.useState<number | null>(null);
  const [dropColId, setDropColId] = React.useState<string | null>(null);

  // Detail drawer & dialogs
  const [openTaskId, setOpenTaskId] = React.useState<number | null>(null);
  const [tagDraft, setTagDraft] = React.useState("");
  const [subtaskDraft, setSubtaskDraft] = React.useState("");

  const [newTaskOpen, setNewTaskOpen] = React.useState(false);
  const [composerExpanded, setComposerExpanded] = React.useState(false);
  const [createMore, setCreateMore] = React.useState(false);
  const [newTemplateId, setNewTemplateId] = React.useState<string>("none");
  const [newTitle, setNewTitle] = React.useState("");
  const [newDesc, setNewDesc] = React.useState("");
  const [newStatus, setNewStatus] = React.useState<TaskStatus>("todo");
  const [newPriority, setNewPriority] = React.useState<TaskPriority>("medium");
  const [newDue, setNewDue] = React.useState("");
  const [newProjectId, setNewProjectId] = React.useState<number | null>(null);
  const [newAssigneeId, setNewAssigneeId] = React.useState<number | null>(currentUserId);
  const [newTagsList, setNewTagsList] = React.useState<string[]>([]);
  const [newTagInput, setNewTagInput] = React.useState("");
  const [creatingTask, setCreatingTask] = React.useState(false);
  const composerTitleRef = React.useRef<HTMLInputElement>(null);

  const [newProjectOpen, setNewProjectOpen] = React.useState(false);
  const [projName, setProjName] = React.useState("");
  const [projColor, setProjColor] = React.useState<string>(PROJECT_COLORS[0]);
  const [projDesc, setProjDesc] = React.useState("");
  const [creatingProject, setCreatingProject] = React.useState(false);

  React.useEffect(() => {
    try {
      const saved = localStorage.getItem("adonis-tasks-view");
      if (saved === "list" || saved === "board") setViewMode(saved);
    } catch {}
  }, []);

  function switchViewMode(mode: TaskViewMode) {
    setViewMode(mode);
    try {
      localStorage.setItem("adonis-tasks-view", mode);
    } catch {}
  }

  const projectById = React.useMemo(
    () => new Map(projects.map((p) => [p.id, p])),
    [projects],
  );

  const visibleProjects = React.useMemo(() => {
    if (projectScope === "all") return projects;
    return projects.filter(
      (p) =>
        p.createdByUserId === currentUserId ||
        tasks.some((t) => t.projectId === p.id && t.assigneeUserId === currentUserId),
    );
  }, [projects, projectScope, currentUserId, tasks]);

  const activeFilterCount =
    (priorityFilter !== "all" ? 1 : 0) +
    (statusFilter !== "all" ? 1 : 0) +
    (assigneeFilter !== "all" ? 1 : 0) +
    (showCompleted ? 1 : 0);

  const filteredTasks = React.useMemo(() => {
    const list = filterTasksForView(tasks, {
      navView,
      projectId: activeProjectId,
      currentUserId,
      todayIso,
      weekEndIso,
      search,
      priorityFilter,
      statusFilter,
      assigneeFilter,
      showCompleted,
    });
    return sortTasks(list, sortKey, sortDir);
  }, [
    tasks,
    navView,
    activeProjectId,
    currentUserId,
    todayIso,
    weekEndIso,
    search,
    priorityFilter,
    statusFilter,
    assigneeFilter,
    showCompleted,
    sortKey,
    sortDir,
  ]);

  const effectiveGroupBy: TaskGroupBy = navView === "team" && activeProjectId === null ? "assignee" : groupBy;
  const hasNarrowFilter = Boolean(search.trim()) || priorityFilter !== "all" || statusFilter !== "all" || assigneeFilter !== "all";

  const groups: GroupBucket[] = React.useMemo(() => {
    if (effectiveGroupBy === "priority") {
      // Macro always displays High / Medium / Low priority strips in List view
      // (plus Urgent / No priority whenever they contain tasks) so the workspace
      // layout is immediately visible and ready for inline task creation.
      const baseVisible = new Set<TaskPriority>(["high", "medium", "low"]);
      const order: TaskPriority[] =
        viewMode === "board" ? ["urgent", "high", "medium", "low"] : ["urgent", "high", "medium", "low", "none"];
      return order
        .map((p) => ({
          id: `prio:${p}`,
          label: PRIORITY_META[p].label,
          priority: p,
          tasks: filteredTasks.filter((t) =>
            viewMode === "board" && p === "low" ? t.priority === "low" || t.priority === "none" : t.priority === p,
          ),
        }))
        .filter((g) => {
          if (viewMode === "board") return true;
          if (g.tasks.length > 0 || quickAddGroup === g.id) return true;
          if (!hasNarrowFilter && navView !== "done" && baseVisible.has(g.priority!)) return true;
          return false;
        });
    }

    if (effectiveGroupBy === "status") {
      return TASK_STATUSES.map((st) => ({
        id: `status:${st}`,
        label: STATUS_META[st].label,
        status: st,
        color: STATUS_META[st].color,
        tasks: filteredTasks.filter((t) => t.status === st),
      }));
    }

    if (effectiveGroupBy === "project") {
      const buckets: GroupBucket[] = projects.map((p) => ({
        id: `proj:${p.id}`,
        label: p.name,
        color: p.color,
        projectId: p.id,
        tasks: filteredTasks.filter((t) => t.projectId === p.id),
      }));
      buckets.push({
        id: "proj:none",
        label: "No project",
        projectId: null,
        tasks: filteredTasks.filter((t) => t.projectId === null),
      });
      return buckets.filter((g) => viewMode === "board" || g.tasks.length > 0 || quickAddGroup === g.id || !hasNarrowFilter);
    }

    const buckets: GroupBucket[] = members.map((m) => ({
      id: `user:${m.id}`,
      label: m.name,
      assigneeUserId: m.id,
      tasks: filteredTasks.filter((t) => t.assigneeUserId === m.id),
    }));
    buckets.push({
      id: "user:none",
      label: "Unassigned",
      assigneeUserId: null,
      tasks: filteredTasks.filter((t) => t.assigneeUserId === null),
    });
    return buckets.filter((g) => viewMode === "board" || g.tasks.length > 0 || quickAddGroup === g.id || !hasNarrowFilter);
  }, [effectiveGroupBy, filteredTasks, viewMode, projects, members, quickAddGroup, hasNarrowFilter, navView]);

  const openTask = React.useMemo(
    () => (openTaskId ? tasks.find((t) => t.id === openTaskId) ?? null : null),
    [tasks, openTaskId],
  );

  const activeProject = activeProjectId ? projectById.get(activeProjectId) ?? null : null;

  const headingTitle = activeProject
    ? activeProject.name
    : navView === "my"
      ? "My tasks"
      : navView === "all"
        ? "All tasks"
        : navView === "created"
          ? "Created by me"
          : navView === "week"
            ? "My week"
            : navView === "team"
              ? "Team"
              : navView === "done"
                ? "Completed"
                : projectScope === "my"
                  ? "My projects"
                  : "All projects";

  // ── Mutations ────────────────────────────────────────────────────────────
  async function patchTask(
    taskId: number,
    patch: Partial<{
      title: string;
      description: string;
      status: TaskStatus;
      priority: TaskPriority;
      dueDate: string | null;
      projectId: number | null;
      tags: string[];
      subtasks: TaskSubtask[];
      assigneeUserId: number | null;
    }>,
  ) {
    const prev = tasks;
    setTasks((cur) =>
      cur.map((t) => {
        if (t.id !== taskId) return t;
        const member =
          patch.assigneeUserId === undefined
            ? undefined
            : patch.assigneeUserId === null
              ? null
              : members.find((m) => m.id === patch.assigneeUserId) ?? null;
        return {
          ...t,
          ...patch,
          assigneeName: member === undefined ? t.assigneeName : member?.name ?? null,
          assigneeEmail: member === undefined ? t.assigneeEmail : member?.email ?? null,
          updatedAt: Date.now(),
        };
      }),
    );

    try {
      const res = await fetch(`/api/tasks/${taskId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      const data = (await res.json()) as { ok?: boolean; task?: WorkspaceTask; error?: string };
      if (!res.ok || !data.ok || !data.task) {
        setTasks(prev);
        toast.error(data.error || "Could not update task.");
        return;
      }
      setTasks((cur) => cur.map((t) => (t.id === taskId ? data.task! : t)));
    } catch {
      setTasks(prev);
      toast.error("Could not update task.");
    }
  }

  async function submitQuickAdd(group: GroupBucket, e: React.FormEvent) {
    e.preventDefault();
    const title = quickAddTitle.trim();
    if (!title) return;
    setSavingQuick(true);
    try {
      const res = await fetch("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title,
          priority: group.priority ?? "medium",
          status: group.status ?? "todo",
          projectId: group.projectId !== undefined ? group.projectId : activeProjectId,
          assigneeUserId: group.assigneeUserId !== undefined ? group.assigneeUserId : currentUserId,
          dueDate: navView === "week" ? todayIso : null,
        }),
      });
      const data = (await res.json()) as { ok?: boolean; task?: WorkspaceTask; error?: string };
      if (!res.ok || !data.ok || !data.task) {
        toast.error(data.error || "Could not create task.");
        return;
      }
      setTasks((cur) => [data.task!, ...cur]);
      setQuickAddTitle("");
      setQuickAddGroup(null);
    } catch {
      toast.error("Could not create task.");
    } finally {
      setSavingQuick(false);
    }
  }

  function openNewTaskDialog(defaults?: {
    priority?: TaskPriority;
    status?: TaskStatus;
    projectId?: number | null;
    assigneeUserId?: number | null;
  }) {
    setPopover(null);
    setNewTemplateId("none");
    setNewTitle("");
    setNewDesc("");
    setNewStatus(defaults?.status ?? "todo");
    setNewPriority(defaults?.priority ?? "medium");
    setNewDue(navView === "week" ? todayIso : "");
    setNewProjectId(defaults?.projectId !== undefined ? defaults.projectId : activeProjectId);
    setNewAssigneeId(defaults?.assigneeUserId !== undefined ? defaults.assigneeUserId : currentUserId);
    setNewTagsList([]);
    setNewTagInput("");
    setNewTaskOpen(true);
    window.setTimeout(() => composerTitleRef.current?.focus(), 20);
  }

  function clearComposerDraft() {
    setNewTemplateId("none");
    setNewTitle("");
    setNewDesc("");
    setNewStatus("todo");
    setNewPriority("medium");
    setNewDue("");
    setNewProjectId(activeProjectId);
    setNewAssigneeId(currentUserId);
    setNewTagsList([]);
    setNewTagInput("");
    composerTitleRef.current?.focus();
  }

  async function submitNewTask(e?: React.FormEvent) {
    e?.preventDefault();
    if (!newTitle.trim() || creatingTask) {
      if (!newTitle.trim()) toast.error("Enter a task title.");
      return;
    }
    setCreatingTask(true);
    try {
      const pendingTag = newTagInput.trim().toLowerCase();
      const tags = Array.from(new Set([...newTagsList, ...(pendingTag ? [pendingTag] : [])]));
      const res = await fetch("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: newTitle.trim(),
          description: newDesc.trim(),
          status: newStatus,
          priority: newPriority,
          dueDate: newDue || null,
          projectId: newProjectId,
          assigneeUserId: newAssigneeId,
          tags,
        }),
      });
      const data = (await res.json()) as { ok?: boolean; task?: WorkspaceTask; error?: string };
      if (!res.ok || !data.ok || !data.task) {
        toast.error(data.error || "Could not create task.");
        return;
      }
      setTasks((cur) => [data.task!, ...cur]);
      setPopover(null);
      if (createMore) {
        setNewTitle("");
        setNewDesc("");
        setNewTagInput("");
        toast.success("Task created.");
        window.setTimeout(() => composerTitleRef.current?.focus(), 10);
      } else {
        setNewTaskOpen(false);
        toast.success("Task created.");
      }
    } catch {
      toast.error("Could not create task.");
    } finally {
      setCreatingTask(false);
    }
  }

  async function deleteTask(task: WorkspaceTask) {
    const ok = await confirm({
      title: `Delete "${task.title}"?`,
      body: "This removes the task and its subtasks permanently.",
      confirmLabel: "Delete task",
      destructive: true,
    });
    if (!ok) return;
    try {
      const res = await fetch(`/api/tasks/${task.id}`, { method: "DELETE" });
      if (!res.ok) {
        toast.error("Could not delete task.");
        return;
      }
      setTasks((cur) => cur.filter((t) => t.id !== task.id));
      if (openTaskId === task.id) setOpenTaskId(null);
      toast.success("Task deleted.");
    } catch {
      toast.error("Could not delete task.");
    }
  }

  async function submitNewProject(e: React.FormEvent) {
    e.preventDefault();
    if (!projName.trim()) {
      toast.error("Enter a project name.");
      return;
    }
    setCreatingProject(true);
    try {
      const res = await fetch("/api/tasks/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: projName.trim(), color: projColor, description: projDesc.trim() }),
      });
      const data = (await res.json()) as { ok?: boolean; project?: WorkspaceProject; error?: string };
      if (!res.ok || !data.ok || !data.project) {
        toast.error(data.error || "Could not create project.");
        return;
      }
      setProjects((cur) => [...cur, data.project!].sort((a, b) => a.name.localeCompare(b.name)));
      setProjName("");
      setProjDesc("");
      setNewProjectOpen(false);
      setActiveProjectId(data.project.id);
      setNavView("all");
      toast.success(`Project "${data.project.name}" created.`);
    } catch {
      toast.error("Could not create project.");
    } finally {
      setCreatingProject(false);
    }
  }

  async function deleteProject(proj: WorkspaceProject) {
    const ok = await confirm({
      title: `Delete project "${proj.name}"?`,
      body: "Tasks in this project will be kept as unassigned to any project.",
      confirmLabel: "Delete project",
      destructive: true,
    });
    if (!ok) return;
    try {
      const res = await fetch(`/api/tasks/projects/${proj.id}`, { method: "DELETE" });
      if (!res.ok) {
        toast.error("Could not delete project.");
        return;
      }
      setProjects((cur) => cur.filter((p) => p.id !== proj.id));
      setTasks((cur) => cur.map((t) => (t.projectId === proj.id ? { ...t, projectId: null } : t)));
      if (activeProjectId === proj.id) setActiveProjectId(null);
      toast.success("Project deleted.");
    } catch {
      toast.error("Could not delete project.");
    }
  }

  function handleBoardDrop(group: GroupBucket) {
    setDropColId(null);
    if (draggingId == null) return;
    const id = draggingId;
    setDraggingId(null);
    if (group.priority) patchTask(id, { priority: group.priority });
    else if (group.status) patchTask(id, { status: group.status });
    else if (group.projectId !== undefined) patchTask(id, { projectId: group.projectId });
    else if (group.assigneeUserId !== undefined) patchTask(id, { assigneeUserId: group.assigneeUserId });
  }

  function toggleHeaderSort(key: TaskSortKey) {
    if (sortKey === key) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDir(key === "updatedAt" ? "desc" : "asc");
    }
  }

  const tomorrowIso = addDaysIso(todayIso, 1);
  const nextWeekIso = addDaysIso(todayIso, 7);

  return (
    <div className={`tk-shell${panelCollapsed ? " is-panel-collapsed" : ""}`}>
      {/* Macro-exact left sub-panel */}
      {!panelCollapsed && (
        <aside className="tk-side" aria-label="Tasks navigation">
          <div className="tk-side-head">
            <span className="tk-side-title-btn">
              <span>Tasks</span>
              <ChevronDown size={13} style={{ color: "var(--text-tertiary)" }} />
            </span>
            <button
              type="button"
              className="macro-subpanel-icon-btn"
              onClick={() => setPanelCollapsed(true)}
              aria-label="Hide tasks panel"
              title="Hide panel"
            >
              <PanelLeftClose size={14} strokeWidth={1.75} />
            </button>
          </div>

          <div className="tk-side-new-wrap" data-tk-pop>
            <div className="tk-side-new-split">
              <button
                type="button"
                className="tk-side-new-main"
                onClick={() => openNewTaskDialog()}
              >
                <Plus size={13} strokeWidth={2} />
                <span>New</span>
              </button>
              <button
                type="button"
                className="tk-side-new-caret"
                onClick={() =>
                  setPopover((cur) => (cur?.kind === "side-new" ? null : { kind: "side-new" }))
                }
                aria-label="More create options"
              >
                <ChevronDown size={13} />
              </button>
            </div>
            {popover?.kind === "side-new" && (
              <div className="tk-popover" style={{ width: "calc(100% - 20px)", left: 10 }}>
                <button type="button" className="tk-pop-item" onClick={() => openNewTaskDialog()}>
                  <CheckSquare size={13} />
                  <span>New task</span>
                </button>
                <button
                  type="button"
                  className="tk-pop-item"
                  onClick={() => {
                    setPopover(null);
                    setNewProjectOpen(true);
                  }}
                >
                  <FolderKanban size={13} />
                  <span>New project</span>
                </button>
              </div>
            )}
          </div>

          <nav className="tk-side-nav">
            <div className="tk-side-sec">
              <button
                type="button"
                className={`tk-side-item${activeProjectId === null && navView === "my" ? " is-active" : ""}`}
                onClick={() => {
                  setActiveProjectId(null);
                  setNavView("my");
                }}
              >
                <User size={14} strokeWidth={1.75} />
                <span className="tk-side-item-label">My tasks</span>
              </button>
              <button
                type="button"
                className={`tk-side-item${activeProjectId === null && navView === "all" ? " is-active" : ""}`}
                onClick={() => {
                  setActiveProjectId(null);
                  setNavView("all");
                }}
              >
                <CheckSquare size={14} strokeWidth={1.75} />
                <span className="tk-side-item-label">All tasks</span>
              </button>
              <button
                type="button"
                className={`tk-side-item${activeProjectId === null && navView === "created" ? " is-active" : ""}`}
                onClick={() => {
                  setActiveProjectId(null);
                  setNavView("created");
                }}
              >
                <Pencil size={14} strokeWidth={1.75} />
                <span className="tk-side-item-label">Created by me</span>
              </button>
              <button
                type="button"
                className={`tk-side-item${activeProjectId === null && navView === "done" ? " is-active" : ""}`}
                onClick={() => {
                  setActiveProjectId(null);
                  setNavView("done");
                }}
              >
                <CheckCircle2 size={14} strokeWidth={1.75} />
                <span className="tk-side-item-label">Completed</span>
              </button>
            </div>

            <div className="tk-side-sec">
              <div className="tk-side-sec-head">
                <span>Projects</span>
                <button
                  type="button"
                  className="tk-side-add-mini"
                  onClick={() => setNewProjectOpen(true)}
                  aria-label="New project"
                  title="New project"
                >
                  <Plus size={13} />
                </button>
              </div>
              <button
                type="button"
                className={`tk-side-item${activeProjectId === null && navView === "projects" && projectScope === "my" ? " is-active" : ""}`}
                onClick={() => {
                  setActiveProjectId(null);
                  setProjectScope("my");
                  setNavView("projects");
                }}
              >
                <User size={14} strokeWidth={1.75} />
                <span className="tk-side-item-label">My projects</span>
              </button>
              <button
                type="button"
                className={`tk-side-item${activeProjectId === null && navView === "projects" && projectScope === "all" ? " is-active" : ""}`}
                onClick={() => {
                  setActiveProjectId(null);
                  setProjectScope("all");
                  setNavView("projects");
                }}
              >
                <FolderKanban size={14} strokeWidth={1.75} />
                <span className="tk-side-item-label">All projects</span>
              </button>
              {projects.map((p) => {
                const n = tasks.filter((t) => t.projectId === p.id && !isTaskClosed(t.status)).length;
                return (
                  <button
                    key={p.id}
                    type="button"
                    className={`tk-side-item${activeProjectId === p.id ? " is-active" : ""}`}
                    onClick={() => {
                      setActiveProjectId(p.id);
                      setNavView("all");
                    }}
                  >
                    <span className="tk-proj-dot" style={{ background: p.color }} aria-hidden />
                    <span className="tk-side-item-label">{p.name}</span>
                    {n > 0 && <span className="tk-side-item-n">{n}</span>}
                  </button>
                );
              })}
            </div>

            <div className="tk-side-sec">
              <div className="tk-side-sec-head">
                <span>Time</span>
              </div>
              <button
                type="button"
                className={`tk-side-item${activeProjectId === null && navView === "week" ? " is-active" : ""}`}
                onClick={() => {
                  setActiveProjectId(null);
                  setNavView("week");
                }}
              >
                <Clock size={14} strokeWidth={1.75} />
                <span className="tk-side-item-label">My week</span>
              </button>
              <button
                type="button"
                className={`tk-side-item${activeProjectId === null && navView === "team" ? " is-active" : ""}`}
                onClick={() => {
                  setActiveProjectId(null);
                  setNavView("team");
                }}
              >
                <Users size={14} strokeWidth={1.75} />
                <span className="tk-side-item-label">Team</span>
              </button>
            </div>
          </nav>
        </aside>
      )}

      {/* Main Content */}
      <div className="tk-main">
        {/* Macro-exact seamless top header + borderless icon toolbar */}
        <header className="tk-topbar">
          <div className="tk-topbar-left">
            {panelCollapsed && (
              <button
                type="button"
                className="tk-icon-btn"
                onClick={() => setPanelCollapsed(false)}
                aria-label="Show tasks panel"
                title="Show panel"
              >
                <PanelLeftOpen size={14} />
              </button>
            )}
            <h1 className="tk-topbar-title">
              {activeProject && (
                <span className="tk-proj-dot" style={{ background: activeProject.color }} aria-hidden />
              )}
              <span>{headingTitle}</span>
            </h1>
          </div>

          <div className="tk-topbar-right">
            {navView !== "projects" && (
              <>
                <button
                  type="button"
                  className={`tk-icon-btn${viewMode === "list" ? " is-active" : ""}`}
                  onClick={() => switchViewMode("list")}
                  title="List view"
                  aria-label="List view"
                >
                  <List size={14} />
                </button>
                <button
                  type="button"
                  className={`tk-icon-btn${viewMode === "board" ? " is-active" : ""}`}
                  onClick={() => switchViewMode("board")}
                  title="Board view"
                  aria-label="Board view"
                >
                  <LayoutGrid size={14} />
                </button>

                <span className="tk-topbar-sep" aria-hidden />

                <button
                  type="button"
                  className={`tk-icon-btn${filterOpen || activeFilterCount > 0 ? " is-active" : ""}`}
                  onClick={() => setFilterOpen((o) => !o)}
                  title="Filter"
                  aria-label="Filter tasks"
                >
                  <Filter size={13.5} />
                  {activeFilterCount > 0 && <span className="tk-filter-pill">{activeFilterCount}</span>}
                </button>

                <div className="tk-pop-wrap" data-tk-pop>
                  <button
                    type="button"
                    className={`tk-icon-btn${popover?.kind === "sort" ? " is-active" : ""}`}
                    onClick={() =>
                      setPopover((cur) => (cur?.kind === "sort" ? null : { kind: "sort" }))
                    }
                    title="Sort"
                    aria-label="Sort tasks"
                  >
                    <ArrowUpDown size={13.5} />
                  </button>
                  {popover?.kind === "sort" && (
                    <div className="tk-popover tk-popover--right">
                      <div className="tk-pop-label">Sort by</div>
                      {(
                        [
                          ["priority", "Priority"],
                          ["dueDate", "Due date"],
                          ["updatedAt", "Updated"],
                          ["title", "Title"],
                        ] as const
                      ).map(([key, label]) => (
                        <button
                          key={key}
                          type="button"
                          className={`tk-pop-item${sortKey === key ? " is-selected" : ""}`}
                          onClick={() => {
                            toggleHeaderSort(key);
                            setPopover(null);
                          }}
                        >
                          <span style={{ flex: 1 }}>{label}</span>
                          {sortKey === key &&
                            (sortDir === "asc" ? <ArrowUp size={12} /> : <ArrowDown size={12} />)}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div className="tk-pop-wrap" data-tk-pop>
                  <button
                    type="button"
                    className={`tk-icon-btn${popover?.kind === "group" ? " is-active" : ""}`}
                    onClick={() =>
                      setPopover((cur) => (cur?.kind === "group" ? null : { kind: "group" }))
                    }
                    title={`Group by: ${effectiveGroupBy}`}
                    aria-label="Group tasks"
                  >
                    <Layers size={13.5} />
                  </button>
                  {popover?.kind === "group" && (
                    <div className="tk-popover tk-popover--right">
                      <div className="tk-pop-label">Group by</div>
                      {(
                        [
                          ["priority", "Priority"],
                          ["status", "Status"],
                          ["project", "Project"],
                          ["assignee", "Assignee"],
                        ] as const
                      ).map(([key, label]) => (
                        <button
                          key={key}
                          type="button"
                          className={`tk-pop-item${effectiveGroupBy === key ? " is-selected" : ""}`}
                          onClick={() => {
                            setGroupBy(key);
                            setPopover(null);
                          }}
                        >
                          <span style={{ flex: 1 }}>{label}</span>
                          {effectiveGroupBy === key && <Check size={12} />}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </>
            )}

            <div className="tk-pop-wrap" data-tk-pop>
              {navView === "projects" ? (
                <button
                  type="button"
                  className="tk-new-btn"
                  onClick={() => setNewProjectOpen(true)}
                >
                  <Plus size={13} />
                  <span>New project</span>
                </button>
              ) : (
                <div className="tk-new-split">
                  <button
                    type="button"
                    className="tk-new-split-main"
                    onClick={() => openNewTaskDialog()}
                  >
                    <Plus size={13} />
                    <span>New</span>
                  </button>
                  <button
                    type="button"
                    className="tk-new-split-caret"
                    onClick={() =>
                      setPopover((cur) => (cur?.kind === "top-new" ? null : { kind: "top-new" }))
                    }
                    aria-label="More create options"
                  >
                    <ChevronDown size={12} />
                  </button>
                </div>
              )}
              {popover?.kind === "top-new" && (
                <div className="tk-popover tk-popover--right">
                  <button type="button" className="tk-pop-item" onClick={() => openNewTaskDialog()}>
                    <CheckSquare size={13} />
                    <span>New task</span>
                  </button>
                  <button
                    type="button"
                    className="tk-pop-item"
                    onClick={() => {
                      setPopover(null);
                      setNewProjectOpen(true);
                    }}
                  >
                    <FolderKanban size={13} />
                    <span>New project</span>
                  </button>
                </div>
              )}
            </div>

            {navView !== "projects" &&
              (searchOpen ? (
                <div style={{ display: "inline-flex", alignItems: "center", gap: 4, marginLeft: 4 }}>
                  <input
                    className="tk-search-input"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search tasks..."
                    autoFocus
                  />
                  <button
                    type="button"
                    className="tk-icon-btn"
                    onClick={() => {
                      setSearch("");
                      setSearchOpen(false);
                    }}
                    aria-label="Close search"
                  >
                    <X size={13} />
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  className="tk-icon-btn"
                  onClick={() => setSearchOpen(true)}
                  aria-label="Search tasks"
                  title="Search"
                >
                  <Search size={13.5} />
                </button>
              ))}
          </div>
        </header>

        {/* Expandable filter strip */}
        {filterOpen && navView !== "projects" && (
          <div className="tk-filter-bar">
            <select
              className="tk-tool-select"
              value={priorityFilter}
              onChange={(e) => setPriorityFilter(e.target.value as TaskPriority | "all")}
              aria-label="Filter priority"
            >
              <option value="all">All priorities</option>
              {TASK_PRIORITIES.map((p) => (
                <option key={p} value={p}>
                  {PRIORITY_META[p].label}
                </option>
              ))}
            </select>

            <select
              className="tk-tool-select"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as TaskStatus | "all")}
              aria-label="Filter status"
            >
              <option value="all">All statuses</option>
              {TASK_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {STATUS_META[s].label}
                </option>
              ))}
            </select>

            <select
              className="tk-tool-select"
              value={String(assigneeFilter)}
              onChange={(e) => {
                const v = e.target.value;
                setAssigneeFilter(v === "all" ? "all" : v === "unassigned" ? "unassigned" : Number(v));
              }}
              aria-label="Filter assignee"
            >
              <option value="all">All assignees</option>
              <option value="unassigned">Unassigned</option>
              {members.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>

            <label
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                fontSize: 13.5,
                color: "var(--text-secondary)",
                cursor: "pointer",
                marginLeft: 4,
              }}
            >
              <input
                type="checkbox"
                checked={showCompleted}
                onChange={(e) => setShowCompleted(e.target.checked)}
              />
              Show completed
            </label>

            {activeFilterCount > 0 && (
              <button
                type="button"
                className="tk-icon-btn"
                style={{ marginLeft: "auto" }}
                onClick={() => {
                  setPriorityFilter("all");
                  setStatusFilter("all");
                  setAssigneeFilter("all");
                  setShowCompleted(false);
                }}
              >
                Reset
              </button>
            )}
          </div>
        )}

        {/* Main Workspace Canvas */}
        <div className="tk-scroll">
          {navView === "projects" && activeProjectId === null ? (
            visibleProjects.length === 0 ? (
              <div className="tk-empty">
                <div className="tk-empty-inner">
                  <IsometricTasksGraphic />
                  <h2 style={{ margin: 0, fontSize: 16, fontWeight: 550 }}>Create your first project</h2>
                  <p style={{ margin: "7px 0 0", fontSize: 14, color: "var(--text-tertiary)", lineHeight: 1.5 }}>
                    Group tasks by campaign, launch, or area of the business.
                  </p>
                  <button type="button" className="tk-pill-cta" onClick={() => setNewProjectOpen(true)}>
                    <Plus size={14} /> New project
                  </button>
                </div>
              </div>
            ) : (
              <div className="dt-wrap" style={{ marginTop: 8 }}>
                <table className="dt">
                  <thead>
                    <tr>
                      <th>Project</th>
                      <th className="dt-num">Open</th>
                      <th className="dt-num">Completed</th>
                      <th>Updated</th>
                      <th className="dt-num">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleProjects.map((p) => {
                      const openCount = tasks.filter((t) => t.projectId === p.id && !isTaskClosed(t.status)).length;
                      const doneCount = tasks.filter((t) => t.projectId === p.id && t.status === "done").length;
                      return (
                        <tr key={p.id}>
                          <td>
                            <button
                              type="button"
                              onClick={() => {
                                setActiveProjectId(p.id);
                                setNavView("all");
                              }}
                              style={{
                                display: "inline-flex",
                                alignItems: "center",
                                gap: 8,
                                border: 0,
                                background: "transparent",
                                padding: 0,
                                color: "var(--text-primary)",
                                font: "500 13.5px/1.2 var(--font-body), sans-serif",
                                cursor: "pointer",
                              }}
                            >
                              <span className="tk-proj-dot" style={{ background: p.color }} />
                              <span>{p.name}</span>
                            </button>
                          </td>
                          <td className="dt-num">{openCount}</td>
                          <td className="dt-num dt-muted">{doneCount}</td>
                          <td className="dt-muted">{formatCompactUpdated(p.updatedAt)}</td>
                          <td className="dt-num">
                            <Button
                              variant="ghost"
                              size="icon"
                              aria-label={`Delete ${p.name}`}
                              onClick={() => deleteProject(p)}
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
            )
          ) : viewMode === "board" ? (
            /* ── Board View (4-column Kanban) ── */
            <div className="tk-board">
              {groups.map((group) => (
                <section
                  key={group.id}
                  className={`tk-col${dropColId === group.id ? " is-drop" : ""}`}
                  onDragOver={(e) => {
                    e.preventDefault();
                    if (dropColId !== group.id) setDropColId(group.id);
                  }}
                  onDragLeave={() => {
                    if (dropColId === group.id) setDropColId(null);
                  }}
                  onDrop={() => handleBoardDrop(group)}
                >
                  <div className="tk-col-head">
                    <div className="tk-col-head-left">
                      {group.priority ? (
                        <PriorityGlyph priority={group.priority} size={14} />
                      ) : group.status ? (
                        <StatusGlyph status={group.status} size={14} />
                      ) : group.color ? (
                        <span className="tk-proj-dot" style={{ background: group.color }} />
                      ) : null}
                      <span>{group.label}</span>
                      <span className="tk-group-count">{group.tasks.length}</span>
                    </div>
                    <button
                      type="button"
                      className="tk-side-add-mini"
                      onClick={() =>
                        openNewTaskDialog({
                          priority: group.priority,
                          status: group.status,
                        })
                      }
                      aria-label={`Add task to ${group.label}`}
                    >
                      <Plus size={14} />
                    </button>
                  </div>

                  {group.tasks.length === 0 ? (
                    <div className="tk-col-empty">Drop tasks here</div>
                  ) : (
                    group.tasks.map((task) => {
                      const proj = task.projectId ? projectById.get(task.projectId) : null;
                      const overdue = isDueOverdue(task.dueDate, task.status, todayIso);
                      return (
                        <div
                          key={task.id}
                          className="tk-card"
                          draggable
                          onDragStart={() => setDraggingId(task.id)}
                          onDragEnd={() => {
                            setDraggingId(null);
                            setDropColId(null);
                          }}
                        >
                          <button
                            type="button"
                            className={`tk-card-title${isTaskClosed(task.status) ? " is-done" : ""}`}
                            onClick={() => setOpenTaskId(task.id)}
                          >
                            {task.title}
                          </button>

                          {(task.tags.length > 0 || proj || task.dueDate) && (
                            <div style={{ display: "flex", flexWrap: "wrap", gap: 5 }}>
                              {task.tags.map((tag) => (
                                <span key={tag} className="tk-tag-pill">
                                  <span className="tk-tag-dot" style={{ background: tagColor(tag) }} />
                                  {tag}
                                </span>
                              ))}
                              {proj && (
                                <span className="tk-tag-pill">
                                  <span className="tk-tag-dot" style={{ background: proj.color }} />
                                  {proj.name}
                                </span>
                              )}
                              {task.dueDate && (
                                <span
                                  className="tk-tag-pill"
                                  style={overdue ? { color: "#f87171", borderColor: "rgba(248,113,113,0.35)" } : undefined}
                                >
                                  {formatShortDueDate(task.dueDate)}
                                </span>
                              )}
                            </div>
                          )}

                          <div className="tk-card-foot">
                            <div className="tk-pop-wrap" data-tk-pop>
                              <button
                                type="button"
                                className={`tk-status-btn${popover?.kind === "status" && popover.taskId === task.id ? " is-open" : ""}`}
                                onClick={() =>
                                  setPopover((cur) =>
                                    cur?.kind === "status" && cur.taskId === task.id
                                      ? null
                                      : { kind: "status", taskId: task.id },
                                  )
                                }
                                title={`Status: ${STATUS_META[task.status].label}`}
                                aria-label={`Change status for ${task.title}`}
                              >
                                <StatusGlyph status={task.status} size={15} />
                              </button>
                              {popover?.kind === "status" && popover.taskId === task.id && (
                                <StatusPickerMenu
                                  value={task.status}
                                  onSelect={(st) => patchTask(task.id, { status: st })}
                                  onClose={() => setPopover(null)}
                                />
                              )}
                            </div>
                            {task.assigneeName && (
                              <span className="tk-avatar" title={task.assigneeName}>
                                {taskInitials(task.assigneeName)}
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                </section>
              ))}
            </div>
          ) : (
            /* ── List View (EXACT Macro grouped layout) ── */
            <>
              <div className="tk-list-head">
                <button
                  type="button"
                  className={`tk-list-head-btn${sortKey === "title" ? " is-active" : ""}`}
                  onClick={() => toggleHeaderSort("title")}
                >
                  <span>Task</span>
                  {sortKey === "title" ? (
                    sortDir === "asc" ? <ArrowUp size={11} /> : <ArrowDown size={11} />
                  ) : (
                    <ArrowDown size={11} style={{ opacity: 0.45 }} />
                  )}
                </button>
                <button
                  type="button"
                  className={`tk-list-head-btn${sortKey === "dueDate" ? " is-active" : ""}`}
                  onClick={() => toggleHeaderSort("dueDate")}
                >
                  <span>Due date</span>
                  {sortKey === "dueDate" ? (
                    sortDir === "asc" ? <ArrowUp size={11} /> : <ArrowDown size={11} />
                  ) : (
                    <ArrowDown size={11} style={{ opacity: 0.45 }} />
                  )}
                </button>
                <span>Project</span>
                <span>Assignees</span>
                <button
                  type="button"
                  className={`tk-list-head-btn${sortKey === "updatedAt" ? " is-active" : ""}`}
                  onClick={() => toggleHeaderSort("updatedAt")}
                >
                  <span>Updated</span>
                  {sortKey === "updatedAt" ? (
                    sortDir === "asc" ? <ArrowUp size={11} /> : <ArrowDown size={11} />
                  ) : (
                    <ArrowDown size={11} style={{ opacity: 0.45 }} />
                  )}
                </button>
                <span style={{ display: "inline-flex", justifyContent: "flex-end" }} aria-hidden>
                  <UserPlus size={13} />
                </span>
              </div>

              {groups.length === 0 ? (
                <div className="tk-empty">
                  <div className="tk-empty-inner">
                    <IsometricTasksGraphic />
                    <h2 style={{ margin: 0, fontSize: 16, fontWeight: 550 }}>No matching tasks</h2>
                    <p style={{ margin: "7px 0 0", fontSize: 14, color: "var(--text-tertiary)", lineHeight: 1.5 }}>
                      Try clearing a filter or add a new task.
                    </p>
                    <button type="button" className="tk-pill-cta" onClick={() => openNewTaskDialog()}>
                      <Plus size={14} /> New task
                    </button>
                  </div>
                </div>
              ) : (
                groups.map((group) => {
                  const isCollapsed = Boolean(collapsedGroups[group.id]);
                  return (
                    <section key={group.id} className="tk-group">
                      <div className="tk-group-head">
                        <button
                          type="button"
                          className="tk-group-toggle"
                          onClick={() =>
                            setCollapsedGroups((cur) => ({ ...cur, [group.id]: !cur[group.id] }))
                          }
                        >
                          {isCollapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
                          {group.priority ? (
                            <PriorityGlyph priority={group.priority} size={14} />
                          ) : group.status ? (
                            <StatusGlyph status={group.status} size={14} />
                          ) : group.color ? (
                            <span className="tk-proj-dot" style={{ background: group.color }} />
                          ) : null}
                          <span>{group.label}</span>
                          <span className="tk-group-count">{group.tasks.length}</span>
                        </button>
                        <button
                          type="button"
                          className="tk-side-add-mini"
                          onClick={() =>
                            openNewTaskDialog({
                              priority: group.priority,
                              status: group.status,
                              projectId: group.projectId,
                              assigneeUserId: group.assigneeUserId,
                            })
                          }
                          aria-label={`Add task to ${group.label}`}
                          title={`Add task to ${group.label}`}
                        >
                          <Plus size={13.5} />
                        </button>
                      </div>

                      {!isCollapsed && (
                        <div className="tk-group-rows">
                          {group.tasks.map((task) => {
                            const overdue = isDueOverdue(task.dueDate, task.status, todayIso);
                            const doneSub = task.subtasks.filter((s) => s.done).length;
                            const proj = task.projectId ? projectById.get(task.projectId) : null;
                            const dueOpen = popover?.kind === "due" && popover.taskId === task.id;
                            const projOpen = popover?.kind === "project" && popover.taskId === task.id;
                            const assigneeOpen = popover?.kind === "assignee" && popover.taskId === task.id;
                            const prioOpen = popover?.kind === "priority" && popover.taskId === task.id;

                            return (
                              <div key={task.id} className="tk-row">
                                {/* Col 1: Priority + Status + Title + flush-right Tags */}
                                <div className="tk-row-main">
                                  <div className="tk-pop-wrap" data-tk-pop>
                                    <button
                                      type="button"
                                      className="tk-prio-btn"
                                      onClick={() =>
                                        setPopover((cur) =>
                                          cur?.kind === "priority" && cur.taskId === task.id
                                            ? null
                                            : { kind: "priority", taskId: task.id },
                                        )
                                      }
                                      title={`Priority: ${PRIORITY_META[task.priority].label}`}
                                    >
                                      <PriorityGlyph priority={task.priority} size={14} />
                                    </button>
                                    {prioOpen && (
                                      <div className="tk-popover">
                                        {TASK_PRIORITIES.map((p) => (
                                          <button
                                            key={p}
                                            type="button"
                                            className={`tk-pop-item${task.priority === p ? " is-selected" : ""}`}
                                            onClick={() => {
                                              patchTask(task.id, { priority: p });
                                              setPopover(null);
                                            }}
                                          >
                                            <PriorityGlyph priority={p} size={13} />
                                            <span style={{ flex: 1 }}>{PRIORITY_META[p].label}</span>
                                            {task.priority === p && <Check size={12} />}
                                          </button>
                                        ))}
                                      </div>
                                    )}
                                  </div>

                                  <div className="tk-pop-wrap" data-tk-pop>
                                    <button
                                      type="button"
                                      className={`tk-status-btn${popover?.kind === "status" && popover.taskId === task.id ? " is-open" : ""}`}
                                      onClick={() =>
                                        setPopover((cur) =>
                                          cur?.kind === "status" && cur.taskId === task.id
                                            ? null
                                            : { kind: "status", taskId: task.id },
                                        )
                                      }
                                      title={`Status: ${STATUS_META[task.status].label}`}
                                      aria-label={`Change status for ${task.title}`}
                                    >
                                      <StatusGlyph status={task.status} size={15} />
                                    </button>
                                    {popover?.kind === "status" && popover.taskId === task.id && (
                                      <StatusPickerMenu
                                        value={task.status}
                                        onSelect={(st) => patchTask(task.id, { status: st })}
                                        onClose={() => setPopover(null)}
                                      />
                                    )}
                                  </div>

                                  <button
                                    type="button"
                                    className={`tk-row-title-btn${isTaskClosed(task.status) ? " is-done" : ""}`}
                                    onClick={() => setOpenTaskId(task.id)}
                                  >
                                    {task.title}
                                  </button>

                                  {task.subtasks.length > 0 && (
                                    <span className="tk-group-count">
                                      {doneSub}/{task.subtasks.length}
                                    </span>
                                  )}

                                  {task.tags.length > 0 && (
                                    <div className="tk-row-tags">
                                      {task.tags.slice(0, 2).map((tag) => (
                                        <span key={tag} className="tk-tag-pill">
                                          <span className="tk-tag-dot" style={{ background: tagColor(tag) }} />
                                          {tag}
                                        </span>
                                      ))}
                                    </div>
                                  )}
                                </div>

                                {/* Col 2: Clean Macro Due Date trigger + popover */}
                                <div className="tk-pop-wrap" data-tk-pop>
                                  <button
                                    type="button"
                                    className={`tk-cell-btn${!task.dueDate ? " is-empty" : ""}${overdue ? " is-overdue" : ""}`}
                                    onClick={() =>
                                      setPopover((cur) =>
                                        dueOpen ? null : { kind: "due", taskId: task.id },
                                      )
                                    }
                                  >
                                    <Calendar size={12} style={{ flexShrink: 0 }} />
                                    <span className="tk-cell-btn-text">
                                      {task.dueDate ? formatShortDueDate(task.dueDate) : "Due Date"}
                                    </span>
                                    <ChevronDown size={11} className="tk-cell-chev" />
                                  </button>
                                  {dueOpen && (
                                    <div className="tk-popover tk-popover--wide">
                                      <button
                                        type="button"
                                        className="tk-pop-item"
                                        onClick={() => {
                                          patchTask(task.id, { dueDate: todayIso });
                                          setPopover(null);
                                        }}
                                      >
                                        <Calendar size={12} />
                                        <span style={{ flex: 1 }}>Today</span>
                                        <span style={{ fontSize: 12, color: "var(--text-tertiary)" }}>
                                          {formatShortDueDate(todayIso)}
                                        </span>
                                      </button>
                                      <button
                                        type="button"
                                        className="tk-pop-item"
                                        onClick={() => {
                                          patchTask(task.id, { dueDate: tomorrowIso });
                                          setPopover(null);
                                        }}
                                      >
                                        <Calendar size={12} />
                                        <span style={{ flex: 1 }}>Tomorrow</span>
                                        <span style={{ fontSize: 12, color: "var(--text-tertiary)" }}>
                                          {formatShortDueDate(tomorrowIso)}
                                        </span>
                                      </button>
                                      <button
                                        type="button"
                                        className="tk-pop-item"
                                        onClick={() => {
                                          patchTask(task.id, { dueDate: nextWeekIso });
                                          setPopover(null);
                                        }}
                                      >
                                        <Calendar size={12} />
                                        <span style={{ flex: 1 }}>Next week</span>
                                        <span style={{ fontSize: 12, color: "var(--text-tertiary)" }}>
                                          {formatShortDueDate(nextWeekIso)}
                                        </span>
                                      </button>
                                      <div className="tk-pop-sep" />
                                      <div className="tk-pop-date-row">
                                        <input
                                          type="date"
                                          className="tk-pop-date-input"
                                          value={task.dueDate ?? ""}
                                          onChange={(e) => {
                                            patchTask(task.id, { dueDate: e.target.value || null });
                                            setPopover(null);
                                          }}
                                        />
                                      </div>
                                      {task.dueDate && (
                                        <>
                                          <div className="tk-pop-sep" />
                                          <button
                                            type="button"
                                            className="tk-pop-item"
                                            onClick={() => {
                                              patchTask(task.id, { dueDate: null });
                                              setPopover(null);
                                            }}
                                          >
                                            <X size={12} />
                                            <span>Clear due date</span>
                                          </button>
                                        </>
                                      )}
                                    </div>
                                  )}
                                </div>

                                {/* Col 3: Clean Macro Project trigger + popover */}
                                <div className="tk-pop-wrap" data-tk-pop>
                                  <button
                                    type="button"
                                    className={`tk-cell-btn${!proj ? " is-empty" : ""}`}
                                    onClick={() =>
                                      setPopover((cur) =>
                                        projOpen ? null : { kind: "project", taskId: task.id },
                                      )
                                    }
                                  >
                                    {proj ? (
                                      <span className="tk-proj-dot" style={{ background: proj.color }} />
                                    ) : (
                                      <Settings2 size={12} style={{ flexShrink: 0 }} />
                                    )}
                                    <span className="tk-cell-btn-text">{proj ? proj.name : "Project"}</span>
                                    <ChevronDown size={11} className="tk-cell-chev" />
                                  </button>
                                  {projOpen && (
                                    <div className="tk-popover tk-popover--wide">
                                      <button
                                        type="button"
                                        className={`tk-pop-item${task.projectId == null ? " is-selected" : ""}`}
                                        onClick={() => {
                                          patchTask(task.id, { projectId: null });
                                          setPopover(null);
                                        }}
                                      >
                                        <span style={{ flex: 1 }}>No project</span>
                                        {task.projectId == null && <Check size={12} />}
                                      </button>
                                      {projects.length > 0 && <div className="tk-pop-sep" />}
                                      {projects.map((p) => (
                                        <button
                                          key={p.id}
                                          type="button"
                                          className={`tk-pop-item${task.projectId === p.id ? " is-selected" : ""}`}
                                          onClick={() => {
                                            patchTask(task.id, { projectId: p.id });
                                            setPopover(null);
                                          }}
                                        >
                                          <span className="tk-proj-dot" style={{ background: p.color }} />
                                          <span style={{ flex: 1 }}>{p.name}</span>
                                          {task.projectId === p.id && <Check size={12} />}
                                        </button>
                                      ))}
                                      <div className="tk-pop-sep" />
                                      <button
                                        type="button"
                                        className="tk-pop-item"
                                        onClick={() => {
                                          setPopover(null);
                                          setNewProjectOpen(true);
                                        }}
                                      >
                                        <Plus size={12} />
                                        <span>New project</span>
                                      </button>
                                    </div>
                                  )}
                                </div>

                                {/* Col 4: Clean Macro Assignee trigger + popover */}
                                <div className="tk-pop-wrap" data-tk-pop>
                                  <button
                                    type="button"
                                    className={`tk-cell-btn${!task.assigneeName ? " is-empty" : ""}`}
                                    onClick={() =>
                                      setPopover((cur) =>
                                        assigneeOpen ? null : { kind: "assignee", taskId: task.id },
                                      )
                                    }
                                  >
                                    {task.assigneeName ? (
                                      <span className="tk-avatar">{taskInitials(task.assigneeName)}</span>
                                    ) : (
                                      <User size={12} style={{ flexShrink: 0 }} />
                                    )}
                                    <span className="tk-cell-btn-text">
                                      {task.assigneeName ? shortFirstName(task.assigneeName) : "Unassigned"}
                                    </span>
                                    <ChevronDown size={11} className="tk-cell-chev" />
                                  </button>
                                  {assigneeOpen && (
                                    <div className="tk-popover tk-popover--right tk-popover--wide">
                                      <button
                                        type="button"
                                        className={`tk-pop-item${task.assigneeUserId == null ? " is-selected" : ""}`}
                                        onClick={() => {
                                          patchTask(task.id, { assigneeUserId: null });
                                          setPopover(null);
                                        }}
                                      >
                                        <User size={12} />
                                        <span style={{ flex: 1 }}>Unassigned</span>
                                        {task.assigneeUserId == null && <Check size={12} />}
                                      </button>
                                      <div className="tk-pop-sep" />
                                      {members.map((m) => (
                                        <button
                                          key={m.id}
                                          type="button"
                                          className={`tk-pop-item${task.assigneeUserId === m.id ? " is-selected" : ""}`}
                                          onClick={() => {
                                            patchTask(task.id, { assigneeUserId: m.id });
                                            setPopover(null);
                                          }}
                                        >
                                          <span className="tk-avatar">{taskInitials(m.name)}</span>
                                          <span style={{ flex: 1 }}>{shortFirstName(m.name)}</span>
                                          {task.assigneeUserId === m.id && <Check size={12} />}
                                        </button>
                                      ))}
                                    </div>
                                  )}
                                </div>

                                {/* Col 5: Updated date */}
                                <span className="tk-updated-text">{formatCompactUpdated(task.updatedAt)}</span>

                                {/* Col 6: Far-right avatar */}
                                <div className="tk-avatar-cell">
                                  <span className="tk-avatar" title={task.createdByName}>
                                    {taskInitials(task.createdByName)}
                                  </span>
                                </div>
                              </div>
                            );
                          })}

                          {quickAddGroup === group.id ? (
                            <form onSubmit={(e) => submitQuickAdd(group, e)} className="tk-quick-add">
                              {group.priority && <PriorityGlyph priority={group.priority} size={14} />}
                              <span className="tk-check-btn" aria-hidden />
                              <input
                                value={quickAddTitle}
                                onChange={(e) => setQuickAddTitle(e.target.value)}
                                placeholder={`Add a ${group.label.toLowerCase()} task...`}
                                autoFocus
                                onKeyDown={(e) => {
                                  if (e.key === "Escape") setQuickAddGroup(null);
                                }}
                              />
                              <Button type="button" size="sm" variant="ghost" onClick={() => setQuickAddGroup(null)}>
                                Cancel
                              </Button>
                              <Button type="submit" size="sm" variant="outline" loading={savingQuick}>
                                Add
                              </Button>
                            </form>
                          ) : null}
                        </div>
                      )}
                    </section>
                  );
                })
              )}
            </>
          )}
        </div>
      </div>

      {/* ── Slide-Over Task Detail Drawer ── */}
      {openTask && (
        <div
          className="tk-drawer-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) setOpenTaskId(null);
          }}
        >
          <aside className="tk-drawer" aria-label="Task details">
            <div className="tk-drawer-head">
              <div className="tk-pop-wrap" data-tk-pop>
                <button
                  type="button"
                  className="tk-composer-chip is-set"
                  onClick={() =>
                    setPopover((cur) => (cur?.kind === "d-status" ? null : { kind: "d-status" }))
                  }
                >
                  <StatusGlyph status={openTask.status} size={14} />
                  <span>{STATUS_META[openTask.status].label}</span>
                  <ChevronDown size={11} className="tk-cell-chev" />
                </button>
                {popover?.kind === "d-status" && (
                  <StatusPickerMenu
                    value={openTask.status}
                    onSelect={(st) => patchTask(openTask.id, { status: st })}
                    onClose={() => setPopover(null)}
                  />
                )}
              </div>
              <div style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                <Button variant="ghost" size="icon" onClick={() => deleteTask(openTask)} aria-label="Delete task">
                  <Trash2 size={14} />
                </Button>
                <Button variant="ghost" size="icon" onClick={() => setOpenTaskId(null)} aria-label="Close">
                  <X size={15} />
                </Button>
              </div>
            </div>

            <div className="tk-drawer-body">
              <input
                className="tk-drawer-title"
                defaultValue={openTask.title}
                key={`title-${openTask.id}`}
                onBlur={(e) => {
                  const v = e.target.value.trim();
                  if (v && v !== openTask.title) patchTask(openTask.id, { title: v });
                }}
              />

              <div className="tk-drawer-grid">
                <div>
                  <Label>Status</Label>
                  <select
                    style={SELECT_FIELD_STYLE}
                    value={openTask.status}
                    onChange={(e) => patchTask(openTask.id, { status: e.target.value as TaskStatus })}
                  >
                    {TASK_STATUSES.map((s) => (
                      <option key={s} value={s}>
                        {STATUS_META[s].label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <Label>Priority</Label>
                  <select
                    style={SELECT_FIELD_STYLE}
                    value={openTask.priority}
                    onChange={(e) => patchTask(openTask.id, { priority: e.target.value as TaskPriority })}
                  >
                    {TASK_PRIORITIES.map((p) => (
                      <option key={p} value={p}>
                        {PRIORITY_META[p].label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <Label>Due date</Label>
                  <input
                    type="date"
                    style={SELECT_FIELD_STYLE}
                    value={openTask.dueDate ?? ""}
                    onChange={(e) => patchTask(openTask.id, { dueDate: e.target.value || null })}
                  />
                </div>

                <div>
                  <Label>Project</Label>
                  <select
                    style={SELECT_FIELD_STYLE}
                    value={openTask.projectId == null ? "" : String(openTask.projectId)}
                    onChange={(e) =>
                      patchTask(openTask.id, { projectId: e.target.value ? Number(e.target.value) : null })
                    }
                  >
                    <option value="">No project</option>
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div style={{ gridColumn: "1 / -1" }}>
                  <Label>Assignee</Label>
                  <select
                    style={SELECT_FIELD_STYLE}
                    value={openTask.assigneeUserId == null ? "" : String(openTask.assigneeUserId)}
                    onChange={(e) =>
                      patchTask(openTask.id, {
                        assigneeUserId: e.target.value ? Number(e.target.value) : null,
                      })
                    }
                  >
                    <option value="">Unassigned</option>
                    {members.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name} ({m.email})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <Label>Tags</Label>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 8 }}>
                  {openTask.tags.map((tag) => (
                    <span key={tag} className="tk-tag-pill">
                      <span className="tk-tag-dot" style={{ background: tagColor(tag) }} />
                      {tag}
                      <button
                        type="button"
                        onClick={() =>
                          patchTask(openTask.id, { tags: openTask.tags.filter((x) => x !== tag) })
                        }
                        style={{ border: 0, background: "transparent", color: "inherit", cursor: "pointer", padding: 0, display: "inline-flex" }}
                        aria-label={`Remove tag ${tag}`}
                      >
                        <X size={11} />
                      </button>
                    </span>
                  ))}
                </div>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const t = tagDraft.trim().toLowerCase();
                    if (!t) return;
                    patchTask(openTask.id, { tags: Array.from(new Set([...openTask.tags, t])) });
                    setTagDraft("");
                  }}
                  style={{ display: "flex", gap: 6 }}
                >
                  <Input
                    value={tagDraft}
                    onChange={(e) => setTagDraft(e.target.value)}
                    placeholder="Add tag (e.g. docs, ops, marketing)"
                    style={{ minHeight: 34, padding: "6px 10px", fontSize: 14 }}
                  />
                  <Button type="submit" size="sm" variant="outline">
                    Add
                  </Button>
                </form>
              </div>

              <div>
                <Label>Notes</Label>
                <Textarea
                  key={`desc-${openTask.id}`}
                  defaultValue={openTask.description}
                  placeholder="Add context, links, or details..."
                  style={{ minHeight: 110, padding: "10px 12px", fontSize: 14.5 }}
                  onBlur={(e) => {
                    if (e.target.value !== openTask.description) {
                      patchTask(openTask.id, { description: e.target.value });
                    }
                  }}
                />
              </div>

              <div>
                <Label>Subtasks</Label>
                <div style={{ display: "grid", gap: 6, marginBottom: 8 }}>
                  {openTask.subtasks.map((st) => (
                    <div key={st.id} className="tk-subtask-row">
                      <button
                        type="button"
                        className={`tk-check-btn${st.done ? " is-done" : ""}`}
                        onClick={() =>
                          patchTask(openTask.id, {
                            subtasks: openTask.subtasks.map((x) =>
                              x.id === st.id ? { ...x, done: !x.done } : x,
                            ),
                          })
                        }
                      >
                        {st.done && <Check size={10} strokeWidth={3} />}
                      </button>
                      <span
                        style={{
                          flex: 1,
                          fontSize: 14,
                          color: st.done ? "var(--text-tertiary)" : "var(--text-primary)",
                          textDecoration: st.done ? "line-through" : "none",
                        }}
                      >
                        {st.text}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          patchTask(openTask.id, {
                            subtasks: openTask.subtasks.filter((x) => x.id !== st.id),
                          })
                        }
                        style={{ border: 0, background: "transparent", color: "var(--text-tertiary)", cursor: "pointer" }}
                        aria-label="Remove subtask"
                      >
                        <X size={13} />
                      </button>
                    </div>
                  ))}
                </div>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const text = subtaskDraft.trim();
                    if (!text) return;
                    const next: TaskSubtask[] = [
                      ...openTask.subtasks,
                      { id: String(Date.now()), text, done: false },
                    ];
                    patchTask(openTask.id, { subtasks: next });
                    setSubtaskDraft("");
                  }}
                  style={{ display: "flex", gap: 6 }}
                >
                  <Input
                    value={subtaskDraft}
                    onChange={(e) => setSubtaskDraft(e.target.value)}
                    placeholder="Add a subtask..."
                    style={{ minHeight: 34, padding: "6px 10px", fontSize: 14 }}
                  />
                  <Button type="submit" size="sm" variant="outline">
                    Add
                  </Button>
                </form>
              </div>
            </div>
          </aside>
        </div>
      )}

      {/* ── Macro-Exact New Task Composer Modal ── */}
      {newTaskOpen && (
        <div
          className="tk-modal-backdrop"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) {
              setPopover(null);
              setNewTaskOpen(false);
            }
          }}
        >
          <form
            className={`tk-composer${composerExpanded ? " is-expanded" : ""}`}
            onSubmit={submitNewTask}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                e.preventDefault();
                void submitNewTask();
              }
              if (e.key === "Escape" && !popover) {
                setNewTaskOpen(false);
              }
            }}
          >
            {/* Top utility row: template picker, Clear Draft, expand, close */}
            <div className="tk-composer-top">
              <div className="tk-pop-wrap" data-tk-pop>
                <button
                  type="button"
                  className={`tk-composer-chip${popover?.kind === "c-template" ? " is-open" : ""}`}
                  onClick={() =>
                    setPopover((cur) => (cur?.kind === "c-template" ? null : { kind: "c-template" }))
                  }
                >
                  <FileText size={12} />
                  <span>{TASK_TEMPLATES.find((t) => t.id === newTemplateId)?.label ?? "No template"}</span>
                  <ChevronDown size={11} className="tk-cell-chev" />
                </button>
                {popover?.kind === "c-template" && (
                  <div className="tk-popover tk-popover--wide">
                    {TASK_TEMPLATES.map((tpl) => (
                      <button
                        key={tpl.id}
                        type="button"
                        className={`tk-pop-item${newTemplateId === tpl.id ? " is-selected" : ""}`}
                        onClick={() => {
                          setNewTemplateId(tpl.id);
                          if (tpl.title && !newTitle.trim()) setNewTitle(tpl.title);
                          setNewDesc(tpl.desc);
                          if (tpl.tags.length > 0) setNewTagsList([...tpl.tags]);
                          setPopover(null);
                          composerTitleRef.current?.focus();
                        }}
                      >
                        <FileText size={12} />
                        <span style={{ flex: 1 }}>{tpl.label}</span>
                        {newTemplateId === tpl.id && <Check size={12} />}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="tk-composer-top-right">
                <button
                  type="button"
                  className="tk-composer-chip"
                  onClick={clearComposerDraft}
                >
                  Clear Draft
                </button>
                <button
                  type="button"
                  className="tk-icon-btn"
                  onClick={() => setComposerExpanded((x) => !x)}
                  aria-label={composerExpanded ? "Collapse composer" : "Expand composer"}
                  title={composerExpanded ? "Collapse" : "Expand"}
                >
                  {composerExpanded ? <Minimize2 size={13.5} /> : <Maximize2 size={13.5} />}
                </button>
                <button
                  type="button"
                  className="tk-icon-btn"
                  onClick={() => {
                    setPopover(null);
                    setNewTaskOpen(false);
                  }}
                  aria-label="Close"
                >
                  <X size={15} />
                </button>
              </div>
            </div>

            {/* Borderless title & description canvas */}
            <div className="tk-composer-body">
              <input
                ref={composerTitleRef}
                className="tk-composer-title"
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="New task"
                autoFocus
              />
              <textarea
                className="tk-composer-desc"
                value={newDesc}
                onChange={(e) => setNewDesc(e.target.value)}
                placeholder="Add description..."
              />
            </div>

            {/* Macro inline property pill strip */}
            <div className="tk-composer-props">
              {/* Status pill */}
              <div className="tk-pop-wrap" data-tk-pop>
                <button
                  type="button"
                  className={`tk-composer-chip is-set${popover?.kind === "c-status" ? " is-open" : ""}`}
                  onClick={() =>
                    setPopover((cur) => (cur?.kind === "c-status" ? null : { kind: "c-status" }))
                  }
                >
                  <StatusGlyph status={newStatus} size={14} />
                  <span>{STATUS_META[newStatus].label}</span>
                  <ChevronDown size={11} className="tk-cell-chev" />
                </button>
                {popover?.kind === "c-status" && (
                  <StatusPickerMenu
                    value={newStatus}
                    onSelect={(st) => setNewStatus(st)}
                    onClose={() => setPopover(null)}
                  />
                )}
              </div>

              {/* Priority pill */}
              <div className="tk-pop-wrap" data-tk-pop>
                <button
                  type="button"
                  className={`tk-composer-chip is-set${popover?.kind === "c-priority" ? " is-open" : ""}`}
                  onClick={() =>
                    setPopover((cur) => (cur?.kind === "c-priority" ? null : { kind: "c-priority" }))
                  }
                >
                  <PriorityGlyph priority={newPriority} size={13} />
                  <span>{PRIORITY_META[newPriority].label}</span>
                  <ChevronDown size={11} className="tk-cell-chev" />
                </button>
                {popover?.kind === "c-priority" && (
                  <div className="tk-popover">
                    {(["high", "medium", "low", "urgent", "none"] as const).map((p) => (
                      <button
                        key={p}
                        type="button"
                        className={`tk-pop-item${newPriority === p ? " is-selected" : ""}`}
                        onClick={() => {
                          setNewPriority(p);
                          setPopover(null);
                        }}
                      >
                        <PriorityGlyph priority={p} size={13} />
                        <span style={{ flex: 1 }}>{PRIORITY_META[p].label}</span>
                        {newPriority === p && <Check size={12} />}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Assignee pill */}
              <div className="tk-pop-wrap" data-tk-pop>
                {(() => {
                  const selMember = newAssigneeId != null ? members.find((m) => m.id === newAssigneeId) : null;
                  return (
                    <button
                      type="button"
                      className={`tk-composer-chip${selMember ? " is-set" : ""}${popover?.kind === "c-assignee" ? " is-open" : ""}`}
                      onClick={() =>
                        setPopover((cur) => (cur?.kind === "c-assignee" ? null : { kind: "c-assignee" }))
                      }
                    >
                      {selMember ? (
                        <span className="tk-avatar" style={{ width: 17, height: 17, fontSize: 9.5 }}>
                          {taskInitials(selMember.name)}
                        </span>
                      ) : (
                        <User size={12} />
                      )}
                      <span>{selMember ? shortFirstName(selMember.name) : "Assignee"}</span>
                      <ChevronDown size={11} className="tk-cell-chev" />
                    </button>
                  );
                })()}
                {popover?.kind === "c-assignee" && (
                  <div className="tk-popover tk-popover--wide">
                    <button
                      type="button"
                      className={`tk-pop-item${newAssigneeId == null ? " is-selected" : ""}`}
                      onClick={() => {
                        setNewAssigneeId(null);
                        setPopover(null);
                      }}
                    >
                      <User size={12} />
                      <span style={{ flex: 1 }}>Unassigned</span>
                      {newAssigneeId == null && <Check size={12} />}
                    </button>
                    <div className="tk-pop-sep" />
                    {members.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        className={`tk-pop-item${newAssigneeId === m.id ? " is-selected" : ""}`}
                        onClick={() => {
                          setNewAssigneeId(m.id);
                          setPopover(null);
                        }}
                      >
                        <span className="tk-avatar">{taskInitials(m.name)}</span>
                        <span style={{ flex: 1 }}>{shortFirstName(m.name)}</span>
                        {newAssigneeId === m.id && <Check size={12} />}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Due date pill */}
              <div className="tk-pop-wrap" data-tk-pop>
                <button
                  type="button"
                  className={`tk-composer-chip${newDue ? " is-set" : ""}${popover?.kind === "c-due" ? " is-open" : ""}`}
                  onClick={() =>
                    setPopover((cur) => (cur?.kind === "c-due" ? null : { kind: "c-due" }))
                  }
                >
                  <Calendar size={12} />
                  <span>{newDue ? formatShortDueDate(newDue) : "Due"}</span>
                  <ChevronDown size={11} className="tk-cell-chev" />
                </button>
                {popover?.kind === "c-due" && (
                  <div className="tk-popover tk-popover--wide">
                    <button
                      type="button"
                      className="tk-pop-item"
                      onClick={() => {
                        setNewDue(todayIso);
                        setPopover(null);
                      }}
                    >
                      <Calendar size={12} />
                      <span style={{ flex: 1 }}>Today</span>
                      <span style={{ fontSize: 12, color: "var(--text-tertiary)" }}>
                        {formatShortDueDate(todayIso)}
                      </span>
                    </button>
                    <button
                      type="button"
                      className="tk-pop-item"
                      onClick={() => {
                        setNewDue(tomorrowIso);
                        setPopover(null);
                      }}
                    >
                      <Calendar size={12} />
                      <span style={{ flex: 1 }}>Tomorrow</span>
                      <span style={{ fontSize: 12, color: "var(--text-tertiary)" }}>
                        {formatShortDueDate(tomorrowIso)}
                      </span>
                    </button>
                    <button
                      type="button"
                      className="tk-pop-item"
                      onClick={() => {
                        setNewDue(nextWeekIso);
                        setPopover(null);
                      }}
                    >
                      <Calendar size={12} />
                      <span style={{ flex: 1 }}>Next week</span>
                      <span style={{ fontSize: 12, color: "var(--text-tertiary)" }}>
                        {formatShortDueDate(nextWeekIso)}
                      </span>
                    </button>
                    <div className="tk-pop-sep" />
                    <div className="tk-pop-date-row">
                      <input
                        type="date"
                        className="tk-pop-date-input"
                        value={newDue}
                        onChange={(e) => {
                          setNewDue(e.target.value);
                          setPopover(null);
                        }}
                      />
                    </div>
                    {newDue && (
                      <>
                        <div className="tk-pop-sep" />
                        <button
                          type="button"
                          className="tk-pop-item"
                          onClick={() => {
                            setNewDue("");
                            setPopover(null);
                          }}
                        >
                          <X size={12} />
                          <span>Clear due date</span>
                        </button>
                      </>
                    )}
                  </div>
                )}
              </div>

              {/* Project pill */}
              <div className="tk-pop-wrap" data-tk-pop>
                {(() => {
                  const selProj = newProjectId != null ? projectById.get(newProjectId) : null;
                  return (
                    <button
                      type="button"
                      className={`tk-composer-chip${selProj ? " is-set" : ""}${popover?.kind === "c-project" ? " is-open" : ""}`}
                      onClick={() =>
                        setPopover((cur) => (cur?.kind === "c-project" ? null : { kind: "c-project" }))
                      }
                    >
                      {selProj ? (
                        <span className="tk-proj-dot" style={{ background: selProj.color }} />
                      ) : (
                        <Settings2 size={12} />
                      )}
                      <span>{selProj ? selProj.name : "Project"}</span>
                      <ChevronDown size={11} className="tk-cell-chev" />
                    </button>
                  );
                })()}
                {popover?.kind === "c-project" && (
                  <div className="tk-popover tk-popover--wide">
                    <button
                      type="button"
                      className={`tk-pop-item${newProjectId == null ? " is-selected" : ""}`}
                      onClick={() => {
                        setNewProjectId(null);
                        setPopover(null);
                      }}
                    >
                      <span style={{ flex: 1 }}>No project</span>
                      {newProjectId == null && <Check size={12} />}
                    </button>
                    {projects.length > 0 && <div className="tk-pop-sep" />}
                    {projects.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        className={`tk-pop-item${newProjectId === p.id ? " is-selected" : ""}`}
                        onClick={() => {
                          setNewProjectId(p.id);
                          setPopover(null);
                        }}
                      >
                        <span className="tk-proj-dot" style={{ background: p.color }} />
                        <span style={{ flex: 1 }}>{p.name}</span>
                        {newProjectId === p.id && <Check size={12} />}
                      </button>
                    ))}
                    <div className="tk-pop-sep" />
                    <button
                      type="button"
                      className="tk-pop-item"
                      onClick={() => {
                        setPopover(null);
                        setNewProjectOpen(true);
                      }}
                    >
                      <Plus size={12} />
                      <span>New project</span>
                    </button>
                  </div>
                )}
              </div>

              {/* Tags pill */}
              <div className="tk-pop-wrap" data-tk-pop>
                <button
                  type="button"
                  className={`tk-composer-chip${newTagsList.length > 0 ? " is-set" : ""}${popover?.kind === "c-tags" ? " is-open" : ""}`}
                  onClick={() =>
                    setPopover((cur) => (cur?.kind === "c-tags" ? null : { kind: "c-tags" }))
                  }
                >
                  {newTagsList.length > 0 ? (
                    <>
                      <span className="tk-tag-dot" style={{ background: tagColor(newTagsList[0]) }} />
                      <span>
                        {newTagsList[0]}
                        {newTagsList.length > 1 ? ` +${newTagsList.length - 1}` : ""}
                      </span>
                    </>
                  ) : (
                    <>
                      <Tag size={12} />
                      <span>Tags</span>
                    </>
                  )}
                  <ChevronDown size={11} className="tk-cell-chev" />
                </button>
                {popover?.kind === "c-tags" && (
                  <div className="tk-popover tk-popover--right tk-popover--wide">
                    <div className="tk-pop-date-row">
                      <input
                        className="tk-pop-date-input"
                        value={newTagInput}
                        onChange={(e) => setNewTagInput(e.target.value)}
                        placeholder="Add tag + Enter"
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            const t = newTagInput.trim().toLowerCase();
                            if (t) {
                              setNewTagsList((cur) => Array.from(new Set([...cur, t])));
                              setNewTagInput("");
                            }
                          }
                        }}
                      />
                    </div>
                    <div className="tk-pop-sep" />
                    {QUICK_TAG_SUGGESTIONS.map((t) => {
                      const active = newTagsList.includes(t);
                      return (
                        <button
                          key={t}
                          type="button"
                          className={`tk-pop-item${active ? " is-selected" : ""}`}
                          onClick={() =>
                            setNewTagsList((cur) =>
                              cur.includes(t) ? cur.filter((x) => x !== t) : [...cur, t],
                            )
                          }
                        >
                          <span className="tk-tag-dot" style={{ background: tagColor(t) }} />
                          <span style={{ flex: 1 }}>{t}</span>
                          {active && <Check size={12} />}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            {/* Bottom bar: Create More switch + Create task button */}
            <div className="tk-composer-foot">
              <label className="tk-switch-label" onClick={() => setCreateMore((v) => !v)}>
                <button
                  type="button"
                  role="switch"
                  aria-checked={createMore}
                  className={`tk-switch${createMore ? " is-on" : ""}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    setCreateMore((v) => !v);
                  }}
                >
                  <span className="tk-switch-thumb" />
                </button>
                <span>Create More</span>
              </label>

              <button
                type="submit"
                className="tk-composer-submit"
                disabled={!newTitle.trim() || creatingTask}
              >
                {creatingTask ? "Creating..." : "Create task"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ── New Project Dialog ── */}
      <Dialog open={newProjectOpen} onOpenChange={setNewProjectOpen}>
        <DialogContent title="New project" width={420}>
          <form onSubmit={submitNewProject} style={{ display: "grid", gap: 14 }}>
            <div>
              <Label htmlFor="np-name">Project name</Label>
              <Input
                id="np-name"
                value={projName}
                onChange={(e) => setProjName(e.target.value)}
                placeholder="e.g. Q1 Gym Launch, Operations"
                autoFocus
                style={{ minHeight: 38, padding: "8px 12px", fontSize: 15 }}
              />
            </div>

            <div>
              <Label>Colour</Label>
              <div style={{ display: "flex", gap: 8, marginTop: 4 }}>
                {PROJECT_COLORS.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    onClick={() => setProjColor(hex)}
                    aria-label={`Select color ${hex}`}
                    style={{
                      width: 24,
                      height: 24,
                      borderRadius: 999,
                      border: projColor === hex ? "2px solid var(--text-primary)" : "2px solid transparent",
                      background: hex,
                      cursor: "pointer",
                    }}
                  />
                ))}
              </div>
            </div>

            <div>
              <Label htmlFor="np-desc">Description (optional)</Label>
              <Input
                id="np-desc"
                value={projDesc}
                onChange={(e) => setProjDesc(e.target.value)}
                placeholder="Short goal or note"
                style={{ minHeight: 36, padding: "6px 10px", fontSize: 14 }}
              />
            </div>

            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
              <Button type="button" variant="ghost" onClick={() => setNewProjectOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" loading={creatingProject}>
                Create project
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
