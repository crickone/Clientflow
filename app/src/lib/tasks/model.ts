/**
 * Pure domain model, filtering, grouping, and sorting for Adonis Tasks.
 */

export type TaskPriority = "urgent" | "high" | "medium" | "low" | "none";
export type TaskStatus =
  | "backlog"
  | "todo"
  | "in_progress"
  | "in_review"
  | "done"
  | "canceled"
  | "duplicate";
export type TaskViewMode = "list" | "board";
export type TaskGroupBy = "priority" | "status" | "project" | "assignee";
export type TaskNavView = "my" | "all" | "created" | "week" | "team" | "done" | "projects";
export type TaskSortKey = "priority" | "title" | "dueDate" | "updatedAt";

export interface TaskSubtask {
  id: string;
  text: string;
  done: boolean;
}

export interface WorkspaceProject {
  id: number;
  tenantId: number;
  name: string;
  color: string;
  description: string;
  createdByUserId: number;
  createdAt: number;
  updatedAt: number;
}

export interface WorkspaceTask {
  id: number;
  tenantId: number;
  projectId: number | null;
  title: string;
  description: string;
  status: TaskStatus;
  priority: TaskPriority;
  dueDate: string | null; // YYYY-MM-DD
  tags: string[];
  subtasks: TaskSubtask[];
  assigneeUserId: number | null;
  assigneeName: string | null;
  assigneeEmail: string | null;
  createdByUserId: number;
  createdByName: string;
  createdAt: number;
  updatedAt: number;
  completedAt: number | null;
}

export interface TaskMemberOption {
  id: number;
  name: string;
  email: string;
  role: string;
}

export const TASK_PRIORITIES: readonly TaskPriority[] = ["urgent", "high", "medium", "low", "none"];
export const TASK_STATUSES: readonly TaskStatus[] = [
  "backlog",
  "todo",
  "in_progress",
  "in_review",
  "done",
  "canceled",
  "duplicate",
];

export const PRIORITY_META: Record<TaskPriority, { label: string; rank: number; color: string }> = {
  urgent: { label: "Urgent", rank: 0, color: "#f97316" },
  high: { label: "High", rank: 1, color: "#d4d4d8" },
  medium: { label: "Medium", rank: 2, color: "#a1a1aa" },
  low: { label: "Low", rank: 3, color: "#71717a" },
  none: { label: "No priority", rank: 4, color: "#52525b" },
};

export const STATUS_META: Record<
  TaskStatus,
  { label: string; rank: number; color: string; shortcut: string }
> = {
  backlog: { label: "Backlog", rank: 0, color: "#9ca3af", shortcut: "0" },
  todo: { label: "Not Started", rank: 1, color: "#a1a1aa", shortcut: "1" },
  in_progress: { label: "In Progress", rank: 2, color: "#f59e0b", shortcut: "2" },
  in_review: { label: "In Review", rank: 3, color: "#a78bfa", shortcut: "3" },
  done: { label: "Completed", rank: 4, color: "#34d399", shortcut: "4" },
  canceled: { label: "Canceled", rank: 5, color: "#9ca3af", shortcut: "5" },
  duplicate: { label: "Duplicate", rank: 6, color: "#9ca3af", shortcut: "6" },
};

export function isTaskClosed(status: TaskStatus): boolean {
  return status === "done" || status === "canceled" || status === "duplicate";
}

export const PROJECT_COLORS = [
  "#5b95ff",
  "#34d399",
  "#f59e0b",
  "#a78bfa",
  "#f43f5e",
  "#06b6d4",
  "#ec4899",
] as const;

export const TAG_DOT_COLORS = [
  "#5b95ff",
  "#34d399",
  "#f59e0b",
  "#a78bfa",
  "#f43f5e",
  "#38bdf8",
] as const;

export function tagColor(tag: string): string {
  let h = 0;
  for (let i = 0; i < tag.length; i++) {
    h = (h * 31 + tag.charCodeAt(i)) >>> 0;
  }
  return TAG_DOT_COLORS[h % TAG_DOT_COLORS.length];
}

export function isTaskPriority(v: unknown): v is TaskPriority {
  return typeof v === "string" && (TASK_PRIORITIES as readonly string[]).includes(v);
}

export function isTaskStatus(v: unknown): v is TaskStatus {
  return typeof v === "string" && (TASK_STATUSES as readonly string[]).includes(v);
}

export function taskInitials(nameOrEmail: string | null | undefined): string {
  const s = (nameOrEmail || "").trim();
  if (!s) return "?";
  const base = s.includes("@") ? s.split("@")[0].replace(/[._-]+/g, " ") : s;
  const parts = base.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
  return base.slice(0, 2).toUpperCase();
}

export function shortFirstName(nameOrEmail: string | null | undefined): string {
  const s = (nameOrEmail || "").trim();
  if (!s) return "Unassigned";
  if (s.includes("@")) return s.split("@")[0].split(/[._-]/)[0] || s;
  return s.split(/\s+/)[0] || s;
}

export function formatShortDueDate(isoDate: string | null | undefined): string {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return "";
  const [y, m, d] = isoDate.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.toLocaleDateString("en-IE", { day: "numeric", month: "short", timeZone: "UTC" });
}

export function formatCompactUpdated(ms: number): string {
  const dt = new Date(ms);
  const dd = String(dt.getDate()).padStart(2, "0");
  const mm = String(dt.getMonth() + 1).padStart(2, "0");
  const yy = String(dt.getFullYear()).slice(-2);
  return `${dd}/${mm}/${yy}`;
}

export function isDueOverdue(dueDate: string | null, status: TaskStatus, todayIso: string): boolean {
  if (!dueDate || isTaskClosed(status)) return false;
  return dueDate < todayIso;
}

export function isDueWithinWeek(dueDate: string | null, todayIso: string, weekEndIso: string): boolean {
  if (!dueDate) return false;
  return dueDate <= weekEndIso;
}

export function filterTasksForView(
  tasks: readonly WorkspaceTask[],
  opts: {
    navView: TaskNavView;
    projectId: number | null;
    currentUserId: number;
    todayIso: string;
    weekEndIso: string;
    search?: string;
    priorityFilter?: TaskPriority | "all";
    statusFilter?: TaskStatus | "all";
    assigneeFilter?: number | "unassigned" | "all";
    showCompleted?: boolean;
  },
): WorkspaceTask[] {
  const needle = (opts.search || "").trim().toLowerCase();

  return tasks.filter((t) => {
    if (opts.projectId !== null && t.projectId !== opts.projectId) return false;

    if (opts.projectId === null) {
      if (opts.navView === "my") {
        const mine = t.assigneeUserId === opts.currentUserId || (t.assigneeUserId === null && t.createdByUserId === opts.currentUserId);
        if (!mine) return false;
        if (!opts.showCompleted && isTaskClosed(t.status)) return false;
      } else if (opts.navView === "created") {
        if (t.createdByUserId !== opts.currentUserId) return false;
        if (!opts.showCompleted && isTaskClosed(t.status)) return false;
      } else if (opts.navView === "week") {
        if (isTaskClosed(t.status)) return false;
        if (!isDueWithinWeek(t.dueDate, opts.todayIso, opts.weekEndIso)) return false;
      } else if (opts.navView === "done") {
        if (t.status !== "done") return false;
      } else if (opts.navView === "all" || opts.navView === "team") {
        if (!opts.showCompleted && isTaskClosed(t.status)) return false;
      }
    } else if (!opts.showCompleted && isTaskClosed(t.status)) {
      return false;
    }

    if (opts.priorityFilter && opts.priorityFilter !== "all" && t.priority !== opts.priorityFilter) {
      return false;
    }
    if (opts.statusFilter && opts.statusFilter !== "all" && t.status !== opts.statusFilter) {
      return false;
    }
    if (opts.assigneeFilter === "unassigned" && t.assigneeUserId !== null) return false;
    if (typeof opts.assigneeFilter === "number" && t.assigneeUserId !== opts.assigneeFilter) return false;

    if (needle) {
      const hay = `${t.title} ${t.description} ${t.tags.join(" ")} ${t.assigneeName ?? ""}`.toLowerCase();
      if (!hay.includes(needle)) return false;
    }
    return true;
  });
}

export function sortTasks(
  tasks: readonly WorkspaceTask[],
  key: TaskSortKey,
  dir: "asc" | "desc",
): WorkspaceTask[] {
  const mult = dir === "asc" ? 1 : -1;
  return [...tasks].sort((a, b) => {
    switch (key) {
      case "priority": {
        const diff = PRIORITY_META[a.priority].rank - PRIORITY_META[b.priority].rank;
        if (diff !== 0) return diff * mult;
        return b.updatedAt - a.updatedAt;
      }
      case "title":
        return a.title.localeCompare(b.title, undefined, { sensitivity: "base" }) * mult;
      case "dueDate": {
        if (!a.dueDate && !b.dueDate) return b.updatedAt - a.updatedAt;
        if (!a.dueDate) return 1;
        if (!b.dueDate) return -1;
        return a.dueDate.localeCompare(b.dueDate) * mult;
      }
      case "updatedAt":
        return (a.updatedAt - b.updatedAt) * mult;
    }
  });
}
