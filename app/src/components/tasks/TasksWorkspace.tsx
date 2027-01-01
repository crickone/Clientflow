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
  Filter,
  FolderKanban,
  Layers,
  LayoutGrid,
  List,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Plus,
  Search,
  Trash2,
  UserCheck,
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

/** Crisp Macro/Linear priority signal bars icon (Urgent !, High 3-bar, Medium 2-bar, Low 1-bar, None dashes). */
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
      <rect x="2.5" y="9.5" width="2.4" height="4" rx="0.8" fill="currentColor" fillOpacity={lit >= 1 ? 0.85 : 0.22} />
      <rect x="6.8" y="6.5" width="2.4" height="7" rx="0.8" fill="currentColor" fillOpacity={lit >= 2 ? 0.85 : 0.22} />
      <rect x="11.1" y="3.5" width="2.4" height="10" rx="0.8" fill="currentColor" fillOpacity={lit >= 3 ? 0.85 : 0.22} />
    </svg>
  );
}

function IsometricTasksGraphic() {
  return (
    <svg width="184" height="136" viewBox="0 0 200 148" fill="none" aria-hidden="true" style={{ color: "var(--text-primary)", marginBottom: 12 }}>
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
  fontSize: 13,
  outline: "none",
};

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
  const [activeProjectId, setActiveProjectId] = React.useState<number | null>(null);
  const [viewMode, setViewMode] = React.useState<TaskViewMode>("list");
  const [groupBy, setGroupBy] = React.useState<TaskGroupBy>("priority");
  const [sortKey, setSortKey] = React.useState<TaskSortKey>("priority");
  const [sortDir, setSortDir] = React.useState<"asc" | "desc">("asc");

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
  const [newTitle, setNewTitle] = React.useState("");
  const [newDesc, setNewDesc] = React.useState("");
  const [newPriority, setNewPriority] = React.useState<TaskPriority>("medium");
  const [newDue, setNewDue] = React.useState("");
  const [newProjectId, setNewProjectId] = React.useState<number | null>(null);
  const [newAssigneeId, setNewAssigneeId] = React.useState<number | null>(currentUserId);
  const [newTags, setNewTags] = React.useState("");
  const [creatingTask, setCreatingTask] = React.useState(false);

  const [newProjectOpen, setNewProjectOpen] = React.useState(false);
  const [projName, setProjName] = React.useState("");
  const [projColor, setProjColor] = React.useState<string>(PROJECT_COLORS[0]);
  const [projDesc, setProjDesc] = React.useState("");
  const [creatingProject, setCreatingProject] = React.useState(false);

  // Persist list/board preference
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

  const groups: GroupBucket[] = React.useMemo(() => {
    if (effectiveGroupBy === "priority") {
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
        .filter((g) => viewMode === "board" || g.tasks.length > 0 || quickAddGroup === g.id);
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
      return buckets.filter((g) => viewMode === "board" || g.tasks.length > 0 || quickAddGroup === g.id);
    }

    // Group by assignee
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
    return buckets.filter((g) => viewMode === "board" || g.tasks.length > 0 || quickAddGroup === g.id);
  }, [effectiveGroupBy, filteredTasks, viewMode, projects, members, quickAddGroup]);

  const myOpenCount = React.useMemo(
    () =>
      tasks.filter(
        (t) =>
          t.status !== "done" &&
          (t.assigneeUserId === currentUserId || (t.assigneeUserId === null && t.createdByUserId === currentUserId)),
      ).length,
    [tasks, currentUserId],
  );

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
                : "Projects";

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
    // Optimistic update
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

  function cyclePriority(t: WorkspaceTask) {
    const order: TaskPriority[] = ["urgent", "high", "medium", "low", "none"];
    const next = order[(order.indexOf(t.priority) + 1) % order.length];
    patchTask(t.id, { priority: next });
  }

  function toggleTaskDone(t: WorkspaceTask) {
    const next: TaskStatus = t.status === "done" ? "todo" : "done";
    patchTask(t.id, { status: next });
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
          assigneeUserId:
            group.assigneeUserId !== undefined ? group.assigneeUserId : currentUserId,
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

  function openNewTaskDialog(defaults?: { priority?: TaskPriority; status?: TaskStatus }) {
    setNewTitle("");
    setNewDesc("");
    setNewPriority(defaults?.priority ?? "medium");
    setNewDue(navView === "week" ? todayIso : "");
    setNewProjectId(activeProjectId);
    setNewAssigneeId(currentUserId);
    setNewTags("");
    setNewTaskOpen(true);
  }

  async function submitNewTask(e: React.FormEvent) {
    e.preventDefault();
    if (!newTitle.trim()) {
      toast.error("Enter a task title.");
      return;
    }
    setCreatingTask(true);
    try {
      const tags = newTags
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await fetch("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: newTitle.trim(),
          description: newDesc.trim(),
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
      setNewTaskOpen(false);
      toast.success("Task created.");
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

  return (
    <div className={`tk-shell${panelCollapsed ? " is-panel-collapsed" : ""}`}>
      {/* Macro-style contextual left sub-panel */}
      {!panelCollapsed && (
        <aside className="tk-side" aria-label="Tasks navigation">
          <div className="tk-side-head">
            <span className="tk-side-title">Tasks</span>
            <button
              type="button"
              className="macro-subpanel-icon-btn"
              onClick={() => setPanelCollapsed(true)}
              aria-label="Hide tasks panel"
              title="Hide panel"
            >
              <PanelLeftClose size={15} strokeWidth={1.75} />
            </button>
          </div>

          <div className="tk-side-new-wrap">
            <button type="button" className="tk-side-new" onClick={() => openNewTaskDialog()}>
              <span style={{ display: "inline-flex", alignItems: "center", gap: 7 }}>
                <Plus size={14} strokeWidth={2} /> New
              </span>
            </button>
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
                <UserCheck size={15} strokeWidth={1.75} />
                <span className="tk-side-item-label">My tasks</span>
                {myOpenCount > 0 && <span className="tk-side-item-n">{myOpenCount}</span>}
              </button>
              <button
                type="button"
                className={`tk-side-item${activeProjectId === null && navView === "all" ? " is-active" : ""}`}
                onClick={() => {
                  setActiveProjectId(null);
                  setNavView("all");
                }}
              >
                <CheckSquare size={15} strokeWidth={1.75} />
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
                <Pencil size={15} strokeWidth={1.75} />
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
                <CheckCircle2 size={15} strokeWidth={1.75} />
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
                className={`tk-side-item${activeProjectId === null && navView === "projects" ? " is-active" : ""}`}
                onClick={() => {
                  setActiveProjectId(null);
                  setNavView("projects");
                }}
              >
                <FolderKanban size={15} strokeWidth={1.75} />
                <span className="tk-side-item-label">All projects</span>
                {projects.length > 0 && <span className="tk-side-item-n">{projects.length}</span>}
              </button>
              {projects.map((p) => {
                const n = tasks.filter((t) => t.projectId === p.id && t.status !== "done").length;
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
                <Clock size={15} strokeWidth={1.75} />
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
                <Users size={15} strokeWidth={1.75} />
                <span className="tk-side-item-label">Team</span>
              </button>
            </div>
          </nav>
        </aside>
      )}

      {/* Main Content */}
      <div className="tk-main">
        <header className="tk-topbar">
          <div className="tk-topbar-left">
            {panelCollapsed && (
              <button
                type="button"
                className="tk-tool"
                onClick={() => setPanelCollapsed(false)}
                aria-label="Show tasks panel"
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
                <div className="tk-seg" role="tablist" aria-label="Layout">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={viewMode === "list"}
                    className={viewMode === "list" ? "is-active" : undefined}
                    onClick={() => switchViewMode("list")}
                    title="List"
                  >
                    <List size={14} />
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={viewMode === "board"}
                    className={viewMode === "board" ? "is-active" : undefined}
                    onClick={() => switchViewMode("board")}
                    title="Board"
                  >
                    <LayoutGrid size={14} />
                  </button>
                </div>

                <button
                  type="button"
                  className={`tk-tool${filterOpen || activeFilterCount > 0 ? " is-active" : ""}`}
                  onClick={() => setFilterOpen((o) => !o)}
                  title="Filter tasks"
                >
                  <Filter size={13} />
                  {activeFilterCount > 0 && <span className="tk-tool-badge">{activeFilterCount}</span>}
                </button>

                <label className="tk-tool" style={{ padding: "0 6px" }} title="Group by">
                  <Layers size={13} />
                  <select
                    value={effectiveGroupBy}
                    onChange={(e) => setGroupBy(e.target.value as TaskGroupBy)}
                    aria-label="Group tasks by"
                    style={{
                      border: 0,
                      background: "transparent",
                      color: "inherit",
                      font: "inherit",
                      outline: "none",
                      cursor: "pointer",
                    }}
                  >
                    <option value="priority">Priority</option>
                    <option value="status">Status</option>
                    <option value="project">Project</option>
                    <option value="assignee">Assignee</option>
                  </select>
                </label>

                <button
                  type="button"
                  className="tk-tool"
                  onClick={() => toggleHeaderSort(sortKey === "priority" ? "dueDate" : sortKey === "dueDate" ? "updatedAt" : "priority")}
                  title={`Sorted by ${sortKey}`}
                >
                  <ArrowUpDown size={13} />
                </button>
              </>
            )}

            <button
              type="button"
              className="tk-tool tk-tool--new"
              onClick={() => (navView === "projects" ? setNewProjectOpen(true) : openNewTaskDialog())}
            >
              <Plus size={13} />
              <span>{navView === "projects" ? "New project" : "New"}</span>
            </button>

            {navView !== "projects" && (
              searchOpen ? (
                <div style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                  <input
                    className="tk-search-input"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search tasks..."
                    autoFocus
                  />
                  <button
                    type="button"
                    className="tk-tool"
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
                  className="tk-tool"
                  onClick={() => setSearchOpen(true)}
                  aria-label="Search tasks"
                  title="Search"
                >
                  <Search size={13} />
                </button>
              )
            )}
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
                fontSize: 12.5,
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
                className="tk-tool"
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
            projects.length === 0 ? (
              <div className="tk-empty">
                <div className="tk-empty-inner">
                  <IsometricTasksGraphic />
                  <h2 style={{ margin: 0, fontSize: 15.5, fontWeight: 600 }}>Create your first project</h2>
                  <p style={{ margin: "7px 0 0", fontSize: 13.5, color: "var(--text-tertiary)", lineHeight: 1.5 }}>
                    Group tasks by campaign, launch, or area of the business.
                  </p>
                  <button type="button" className="tk-pill-cta" onClick={() => setNewProjectOpen(true)}>
                    <Plus size={14} /> New project
                  </button>
                </div>
              </div>
            ) : (
              <div className="dt-wrap">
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
                    {projects.map((p) => {
                      const openCount = tasks.filter((t) => t.projectId === p.id && t.status !== "done").length;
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
                                font: "500 14px/1.2 var(--font-body), sans-serif",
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
            /* ── Board View (Macro 4-column Kanban) ── */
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
                  onDrop={(e) => {
                    e.preventDefault();
                    handleBoardDrop(group);
                  }}
                >
                  <div className="tk-col-head">
                    <div className="tk-col-head-left">
                      {group.priority ? (
                        <PriorityGlyph priority={group.priority} size={14} />
                      ) : group.color ? (
                        <span className="tk-proj-dot" style={{ background: group.color }} />
                      ) : null}
                      <span>{group.label}</span>
                      <span className="tk-group-count">{group.tasks.length}</span>
                    </div>
                    <button
                      type="button"
                      className="tk-side-add-mini"
                      onClick={() => {
                        setQuickAddGroup(group.id);
                        setQuickAddTitle("");
                      }}
                      aria-label={`Add task to ${group.label}`}
                    >
                      <Plus size={14} />
                    </button>
                  </div>

                  {quickAddGroup === group.id && (
                    <form onSubmit={(e) => submitQuickAdd(group, e)} className="tk-quick-add">
                      <input
                        value={quickAddTitle}
                        onChange={(e) => setQuickAddTitle(e.target.value)}
                        placeholder="Task title..."
                        autoFocus
                        onKeyDown={(e) => {
                          if (e.key === "Escape") setQuickAddGroup(null);
                        }}
                      />
                      <Button type="submit" size="sm" variant="outline" loading={savingQuick}>
                        Add
                      </Button>
                    </form>
                  )}

                  {group.tasks.length === 0 ? (
                    <div className="tk-col-empty">No matching tasks</div>
                  ) : (
                    group.tasks.map((task) => {
                      const overdue = isDueOverdue(task.dueDate, task.status, todayIso);
                      const proj = task.projectId ? projectById.get(task.projectId) : null;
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
                            className={`tk-card-title${task.status === "done" ? " is-done" : ""}`}
                            onClick={() => setOpenTaskId(task.id)}
                          >
                            {task.title}
                          </button>

                          {(task.tags.length > 0 || proj || task.dueDate) && (
                            <div style={{ display: "flex", flexWrap: "wrap", gap: 5, alignItems: "center" }}>
                              {task.tags.slice(0, 2).map((tag) => (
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
                            <button
                              type="button"
                              className={`tk-check-btn${task.status === "done" ? " is-done" : task.status === "in_progress" ? " is-progress" : ""}`}
                              onClick={() => toggleTaskDone(task)}
                              aria-label={task.status === "done" ? "Mark incomplete" : "Mark complete"}
                            >
                              {task.status === "done" && <Check size={11} strokeWidth={3} />}
                            </button>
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
            /* ── List View (Macro grouped rows) ── */
            <>
              <div className="tk-list-head">
                <button
                  type="button"
                  className={`tk-list-head-btn${sortKey === "title" ? " is-active" : ""}`}
                  onClick={() => toggleHeaderSort("title")}
                >
                  <span>Task</span>
                  {sortKey === "title" && (sortDir === "asc" ? <ArrowUp size={11} /> : <ArrowDown size={11} />)}
                </button>
                <button
                  type="button"
                  className={`tk-list-head-btn${sortKey === "dueDate" ? " is-active" : ""}`}
                  onClick={() => toggleHeaderSort("dueDate")}
                >
                  <span>Due date</span>
                  {sortKey === "dueDate" && (sortDir === "asc" ? <ArrowUp size={11} /> : <ArrowDown size={11} />)}
                </button>
                <span>Project</span>
                <span>Assignees</span>
                <button
                  type="button"
                  className={`tk-list-head-btn${sortKey === "updatedAt" ? " is-active" : ""}`}
                  onClick={() => toggleHeaderSort("updatedAt")}
                >
                  <span>Updated</span>
                  {sortKey === "updatedAt" && (sortDir === "asc" ? <ArrowUp size={11} /> : <ArrowDown size={11} />)}
                </button>
              </div>

              {groups.length === 0 ? (
                <div className="tk-empty">
                  <div className="tk-empty-inner">
                    <IsometricTasksGraphic />
                    <h2 style={{ margin: 0, fontSize: 15.5, fontWeight: 600 }}>No tasks here yet</h2>
                    <p style={{ margin: "7px 0 0", fontSize: 13.5, color: "var(--text-tertiary)", lineHeight: 1.5 }}>
                      Capture follow-ups, team jobs, and launch tasks in one clean workspace.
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
                          ) : group.color ? (
                            <span className="tk-proj-dot" style={{ background: group.color }} />
                          ) : null}
                          <span>{group.label}</span>
                          <span className="tk-group-count">{group.tasks.length}</span>
                        </button>
                        <button
                          type="button"
                          className="tk-side-add-mini"
                          onClick={() => {
                            setCollapsedGroups((cur) => ({ ...cur, [group.id]: false }));
                            setQuickAddGroup(group.id);
                            setQuickAddTitle("");
                          }}
                          aria-label={`Add task to ${group.label}`}
                          title={`Add task to ${group.label}`}
                        >
                          <Plus size={14} />
                        </button>
                      </div>

                      {!isCollapsed && (
                        <div className="tk-group-rows">
                          {group.tasks.map((task) => {
                            const overdue = isDueOverdue(task.dueDate, task.status, todayIso);
                            const doneSub = task.subtasks.filter((s) => s.done).length;
                            return (
                              <div key={task.id} className="tk-row">
                                <div className="tk-row-main">
                                  <button
                                    type="button"
                                    className="tk-prio-btn"
                                    onClick={() => cyclePriority(task)}
                                    title={`Priority: ${PRIORITY_META[task.priority].label} (click to cycle)`}
                                  >
                                    <PriorityGlyph priority={task.priority} size={14} />
                                  </button>

                                  <button
                                    type="button"
                                    className={`tk-check-btn${task.status === "done" ? " is-done" : task.status === "in_progress" ? " is-progress" : ""}`}
                                    onClick={() => toggleTaskDone(task)}
                                    aria-label={task.status === "done" ? "Mark incomplete" : "Mark complete"}
                                  >
                                    {task.status === "done" && <Check size={11} strokeWidth={3} />}
                                  </button>

                                  <button
                                    type="button"
                                    className={`tk-row-title-btn${task.status === "done" ? " is-done" : ""}`}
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

                                {/* Inline Due Date */}
                                <div className="tk-cell-control">
                                  <Calendar size={12} style={{ color: "var(--text-tertiary)", flexShrink: 0 }} />
                                  <input
                                    type="date"
                                    className={`tk-inline-date${overdue ? " is-overdue" : ""}`}
                                    value={task.dueDate ?? ""}
                                    onChange={(e) => patchTask(task.id, { dueDate: e.target.value || null })}
                                    aria-label={`Due date for ${task.title}`}
                                  />
                                </div>

                                {/* Inline Project */}
                                <div className="tk-cell-control">
                                  {task.projectId && projectById.get(task.projectId) && (
                                    <span
                                      className="tk-proj-dot"
                                      style={{ background: projectById.get(task.projectId)!.color }}
                                    />
                                  )}
                                  <select
                                    className={`tk-inline-select${task.projectId == null ? " is-empty" : ""}`}
                                    value={task.projectId == null ? "" : String(task.projectId)}
                                    onChange={(e) =>
                                      patchTask(task.id, {
                                        projectId: e.target.value ? Number(e.target.value) : null,
                                      })
                                    }
                                    aria-label={`Project for ${task.title}`}
                                  >
                                    <option value="">Project</option>
                                    {projects.map((p) => (
                                      <option key={p.id} value={p.id}>
                                        {p.name}
                                      </option>
                                    ))}
                                  </select>
                                </div>

                                {/* Inline Assignee */}
                                <div className="tk-cell-control">
                                  {task.assigneeName && (
                                    <span className="tk-avatar">{taskInitials(task.assigneeName)}</span>
                                  )}
                                  <select
                                    className={`tk-inline-select${task.assigneeUserId == null ? " is-empty" : ""}`}
                                    value={task.assigneeUserId == null ? "" : String(task.assigneeUserId)}
                                    onChange={(e) =>
                                      patchTask(task.id, {
                                        assigneeUserId: e.target.value ? Number(e.target.value) : null,
                                      })
                                    }
                                    aria-label={`Assignee for ${task.title}`}
                                  >
                                    <option value="">Unassigned</option>
                                    {members.map((m) => (
                                      <option key={m.id} value={m.id}>
                                        {shortFirstName(m.name)}
                                      </option>
                                    ))}
                                  </select>
                                </div>

                                {/* Updated + Creator avatar */}
                                <div className="tk-updated-cell">
                                  <span>{formatCompactUpdated(task.updatedAt)}</span>
                                  <span className="tk-avatar" title={task.createdByName}>
                                    {taskInitials(task.createdByName)}
                                  </span>
                                </div>
                              </div>
                            );
                          })}

                          {quickAddGroup === group.id && (
                            <form onSubmit={(e) => submitQuickAdd(group, e)} className="tk-quick-add">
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
                                Add task
                              </Button>
                            </form>
                          )}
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
              <div style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                <button
                  type="button"
                  className={`tk-check-btn${openTask.status === "done" ? " is-done" : openTask.status === "in_progress" ? " is-progress" : ""}`}
                  onClick={() => toggleTaskDone(openTask)}
                >
                  {openTask.status === "done" && <Check size={11} strokeWidth={3} />}
                </button>
                <span style={{ fontSize: 12.5, color: "var(--text-tertiary)" }}>
                  {STATUS_META[openTask.status].label}
                </span>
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

              {/* Tags */}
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
                    style={{ minHeight: 34, padding: "6px 10px", fontSize: 13 }}
                  />
                  <Button type="submit" size="sm" variant="outline">
                    Add
                  </Button>
                </form>
              </div>

              {/* Notes / Description */}
              <div>
                <Label>Notes</Label>
                <Textarea
                  key={`desc-${openTask.id}`}
                  defaultValue={openTask.description}
                  placeholder="Add context, links, or details..."
                  style={{ minHeight: 110, padding: "10px 12px", fontSize: 13.5 }}
                  onBlur={(e) => {
                    if (e.target.value !== openTask.description) {
                      patchTask(openTask.id, { description: e.target.value });
                    }
                  }}
                />
              </div>

              {/* Subtasks */}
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
                        {st.done && <Check size={11} strokeWidth={3} />}
                      </button>
                      <span
                        style={{
                          flex: 1,
                          fontSize: 13,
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
                    style={{ minHeight: 34, padding: "6px 10px", fontSize: 13 }}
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

      {/* ── New Task Dialog ── */}
      <Dialog open={newTaskOpen} onOpenChange={setNewTaskOpen}>
        <DialogContent title="New task" width={520}>
          <form onSubmit={submitNewTask} style={{ display: "grid", gap: 14 }}>
            <div>
              <Label htmlFor="nt-title">Task</Label>
              <Input
                id="nt-title"
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="What needs to get done?"
                autoFocus
                style={{ minHeight: 38, padding: "8px 12px", fontSize: 14 }}
              />
            </div>

            <div>
              <Label htmlFor="nt-desc">Notes (optional)</Label>
              <Textarea
                id="nt-desc"
                value={newDesc}
                onChange={(e) => setNewDesc(e.target.value)}
                placeholder="Add details or links..."
                style={{ minHeight: 82, padding: "8px 12px", fontSize: 13.5 }}
              />
            </div>

            <div className="tk-drawer-grid">
              <div>
                <Label>Priority</Label>
                <select
                  style={SELECT_FIELD_STYLE}
                  value={newPriority}
                  onChange={(e) => setNewPriority(e.target.value as TaskPriority)}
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
                  value={newDue}
                  onChange={(e) => setNewDue(e.target.value)}
                />
              </div>

              <div>
                <Label>Project</Label>
                <select
                  style={SELECT_FIELD_STYLE}
                  value={newProjectId == null ? "" : String(newProjectId)}
                  onChange={(e) => setNewProjectId(e.target.value ? Number(e.target.value) : null)}
                >
                  <option value="">No project</option>
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <Label>Assignee</Label>
                <select
                  style={SELECT_FIELD_STYLE}
                  value={newAssigneeId == null ? "" : String(newAssigneeId)}
                  onChange={(e) => setNewAssigneeId(e.target.value ? Number(e.target.value) : null)}
                >
                  <option value="">Unassigned</option>
                  {members.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <Label htmlFor="nt-tags">Tags (optional, comma-separated)</Label>
              <Input
                id="nt-tags"
                value={newTags}
                onChange={(e) => setNewTags(e.target.value)}
                placeholder="e.g. docs, marketing, front-desk"
                style={{ minHeight: 36, padding: "6px 10px", fontSize: 13 }}
              />
            </div>

            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, paddingTop: 6 }}>
              <Button type="button" variant="ghost" onClick={() => setNewTaskOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" loading={creatingTask}>
                Create task
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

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
                style={{ minHeight: 38, padding: "8px 12px", fontSize: 14 }}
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
                style={{ minHeight: 36, padding: "6px 10px", fontSize: 13 }}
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
