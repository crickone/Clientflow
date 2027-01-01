import "server-only";

import { controlSqlite } from "@/lib/db/control";
import {
  isTaskPriority,
  isTaskStatus,
  PROJECT_COLORS,
  type TaskMemberOption,
  type TaskPriority,
  type TaskStatus,
  type TaskSubtask,
  type WorkspaceProject,
  type WorkspaceTask,
} from "./model";

let ensured = false;

export function ensureTaskTables() {
  if (ensured) return;
  controlSqlite.exec(`
    CREATE TABLE IF NOT EXISTS workspace_projects (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      color TEXT NOT NULL DEFAULT '#5b95ff',
      description TEXT NOT NULL DEFAULT '',
      created_by_user_id INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_workspace_projects_tenant
      ON workspace_projects(tenant_id, name);

    CREATE TABLE IF NOT EXISTS workspace_tasks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id INTEGER NOT NULL,
      project_id INTEGER,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'todo',
      priority TEXT NOT NULL DEFAULT 'medium',
      due_date TEXT,
      tags_json TEXT NOT NULL DEFAULT '[]',
      subtasks_json TEXT NOT NULL DEFAULT '[]',
      assignee_user_id INTEGER,
      assignee_name TEXT,
      assignee_email TEXT,
      created_by_user_id INTEGER NOT NULL,
      created_by_name TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      completed_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_workspace_tasks_tenant_updated
      ON workspace_tasks(tenant_id, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_workspace_tasks_tenant_assignee
      ON workspace_tasks(tenant_id, assignee_user_id, status);
    CREATE INDEX IF NOT EXISTS idx_workspace_tasks_tenant_project
      ON workspace_tasks(tenant_id, project_id);
  `);
  ensured = true;
}

interface RawProjectRow {
  id: number;
  tenant_id: number;
  name: string;
  color: string;
  description: string;
  created_by_user_id: number;
  created_at: number;
  updated_at: number;
}

interface RawTaskRow {
  id: number;
  tenant_id: number;
  project_id: number | null;
  title: string;
  description: string;
  status: string;
  priority: string;
  due_date: string | null;
  tags_json: string | null;
  subtasks_json: string | null;
  assignee_user_id: number | null;
  assignee_name: string | null;
  assignee_email: string | null;
  created_by_user_id: number;
  created_by_name: string;
  created_at: number;
  updated_at: number;
  completed_at: number | null;
}

function toProject(r: RawProjectRow): WorkspaceProject {
  return {
    id: r.id,
    tenantId: r.tenant_id,
    name: r.name,
    color: r.color || "#5b95ff",
    description: r.description || "",
    createdByUserId: r.created_by_user_id,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function parseTags(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const arr = JSON.parse(raw);
    return Array.isArray(arr)
      ? arr
          .filter((x): x is string => typeof x === "string" && x.trim().length > 0)
          .map((x) => x.trim().slice(0, 32))
          .slice(0, 8)
      : [];
  } catch {
    return [];
  }
}

function parseSubtasks(raw: string | null | undefined): TaskSubtask[] {
  if (!raw) return [];
  try {
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return [];
    const out: TaskSubtask[] = [];
    for (const item of arr) {
      if (item && typeof item === "object" && typeof item.text === "string" && item.text.trim()) {
        out.push({
          id: typeof item.id === "string" && item.id ? item.id : String(out.length + 1),
          text: item.text.trim().slice(0, 200),
          done: Boolean(item.done),
        });
      }
    }
    return out.slice(0, 30);
  } catch {
    return [];
  }
}

function toTask(r: RawTaskRow): WorkspaceTask {
  return {
    id: r.id,
    tenantId: r.tenant_id,
    projectId: r.project_id,
    title: r.title,
    description: r.description || "",
    status: isTaskStatus(r.status) ? r.status : "todo",
    priority: isTaskPriority(r.priority) ? r.priority : "medium",
    dueDate: r.due_date,
    tags: parseTags(r.tags_json),
    subtasks: parseSubtasks(r.subtasks_json),
    assigneeUserId: r.assignee_user_id,
    assigneeName: r.assignee_name,
    assigneeEmail: r.assignee_email,
    createdByUserId: r.created_by_user_id,
    createdByName: r.created_by_name,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    completedAt: r.completed_at,
  };
}

export function listTenantTaskMembers(tenantId: number): TaskMemberOption[] {
  const rows = controlSqlite
    .prepare(
      `SELECT u.id, u.name, u.email, m.role
       FROM memberships m
       INNER JOIN users u ON u.id = m.user_id
       WHERE m.tenant_id = ? AND m.is_active = 1 AND u.is_active = 1
       ORDER BY COALESCE(u.name, u.email) ASC`,
    )
    .all(tenantId) as Array<{ id: number; name: string | null; email: string; role: string }>;

  return rows.map((r) => ({
    id: r.id,
    name: (r.name || r.email.split("@")[0] || "Team member").trim(),
    email: r.email,
    role: r.role,
  }));
}

function resolveMember(tenantId: number, userId: number | null | undefined): TaskMemberOption | null {
  if (!userId) return null;
  const row = controlSqlite
    .prepare(
      `SELECT u.id, u.name, u.email, m.role
       FROM memberships m
       INNER JOIN users u ON u.id = m.user_id
       WHERE m.tenant_id = ? AND u.id = ? AND m.is_active = 1 AND u.is_active = 1
       LIMIT 1`,
    )
    .get(tenantId, userId) as { id: number; name: string | null; email: string; role: string } | undefined;
  if (!row) return null;
  return {
    id: row.id,
    name: (row.name || row.email.split("@")[0] || "Team member").trim(),
    email: row.email,
    role: row.role,
  };
}

// ── Projects ────────────────────────────────────────────────────────────────

export function listProjectsForTenant(tenantId: number): WorkspaceProject[] {
  ensureTaskTables();
  const rows = controlSqlite
    .prepare("SELECT * FROM workspace_projects WHERE tenant_id = ? ORDER BY name ASC")
    .all(tenantId) as RawProjectRow[];
  return rows.map(toProject);
}

export function createProjectForTenant(input: {
  tenantId: number;
  name: string;
  color?: string;
  description?: string;
  createdByUserId: number;
}): WorkspaceProject {
  ensureTaskTables();
  const now = Date.now();
  const name = input.name.trim().slice(0, 80);
  const color =
    input.color && /^#[0-9a-fA-F]{6}$/.test(input.color.trim())
      ? input.color.trim()
      : PROJECT_COLORS[Math.floor(now / 1000) % PROJECT_COLORS.length];
  const info = controlSqlite
    .prepare(
      `INSERT INTO workspace_projects (tenant_id, name, color, description, created_by_user_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(input.tenantId, name, color, (input.description || "").trim().slice(0, 500), input.createdByUserId, now, now);

  const row = controlSqlite
    .prepare("SELECT * FROM workspace_projects WHERE id = ? AND tenant_id = ?")
    .get(Number(info.lastInsertRowid), input.tenantId) as RawProjectRow;
  return toProject(row);
}

export function updateProjectForTenant(
  tenantId: number,
  projectId: number,
  patch: { name?: string; color?: string; description?: string },
): WorkspaceProject | null {
  ensureTaskTables();
  const existing = controlSqlite
    .prepare("SELECT * FROM workspace_projects WHERE id = ? AND tenant_id = ?")
    .get(projectId, tenantId) as RawProjectRow | undefined;
  if (!existing) return null;

  const nextName = patch.name !== undefined ? patch.name.trim().slice(0, 80) || existing.name : existing.name;
  const nextColor =
    patch.color && /^#[0-9a-fA-F]{6}$/.test(patch.color.trim()) ? patch.color.trim() : existing.color;
  const nextDesc = patch.description !== undefined ? patch.description.trim().slice(0, 500) : existing.description;

  controlSqlite
    .prepare(
      "UPDATE workspace_projects SET name = ?, color = ?, description = ?, updated_at = ? WHERE id = ? AND tenant_id = ?",
    )
    .run(nextName, nextColor, nextDesc, Date.now(), projectId, tenantId);

  const row = controlSqlite
    .prepare("SELECT * FROM workspace_projects WHERE id = ? AND tenant_id = ?")
    .get(projectId, tenantId) as RawProjectRow;
  return toProject(row);
}

export function deleteProjectForTenant(tenantId: number, projectId: number): boolean {
  ensureTaskTables();
  controlSqlite
    .prepare("UPDATE workspace_tasks SET project_id = NULL WHERE tenant_id = ? AND project_id = ?")
    .run(tenantId, projectId);
  const info = controlSqlite
    .prepare("DELETE FROM workspace_projects WHERE id = ? AND tenant_id = ?")
    .run(projectId, tenantId);
  return info.changes > 0;
}

// ── Tasks ───────────────────────────────────────────────────────────────────

export function listTasksForTenant(tenantId: number, limit = 500): WorkspaceTask[] {
  ensureTaskTables();
  const rows = controlSqlite
    .prepare("SELECT * FROM workspace_tasks WHERE tenant_id = ? ORDER BY updated_at DESC LIMIT ?")
    .all(tenantId, limit) as RawTaskRow[];
  return rows.map(toTask);
}

export function countOpenTasksForUser(tenantId: number, userId: number): number {
  ensureTaskTables();
  const row = controlSqlite
    .prepare(
      `SELECT COUNT(*) AS n FROM workspace_tasks
       WHERE tenant_id = ? AND status NOT IN ('done', 'canceled', 'duplicate')
         AND (assignee_user_id = ? OR (assignee_user_id IS NULL AND created_by_user_id = ?))`,
    )
    .get(tenantId, userId, userId) as { n: number } | undefined;
  return row?.n ?? 0;
}

export function getTaskForTenant(tenantId: number, taskId: number): WorkspaceTask | null {
  ensureTaskTables();
  const row = controlSqlite
    .prepare("SELECT * FROM workspace_tasks WHERE id = ? AND tenant_id = ?")
    .get(taskId, tenantId) as RawTaskRow | undefined;
  return row ? toTask(row) : null;
}

function cleanDueDate(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const s = raw.trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
}

export function createTaskForTenant(input: {
  tenantId: number;
  title: string;
  description?: string;
  status?: TaskStatus;
  priority?: TaskPriority;
  dueDate?: string | null;
  projectId?: number | null;
  tags?: string[];
  subtasks?: TaskSubtask[];
  assigneeUserId?: number | null;
  createdByUserId: number;
  createdByName: string;
}): WorkspaceTask {
  ensureTaskTables();
  const now = Date.now();
  const title = input.title.trim().slice(0, 200);
  const status: TaskStatus = isTaskStatus(input.status) ? input.status : "todo";
  const priority: TaskPriority = isTaskPriority(input.priority) ? input.priority : "medium";
  const dueDate = cleanDueDate(input.dueDate);
  const tags = Array.from(
    new Set((input.tags ?? []).map((t) => t.trim().toLowerCase().slice(0, 32)).filter(Boolean)),
  ).slice(0, 8);
  const subtasks = (input.subtasks ?? [])
    .filter((s) => s && typeof s.text === "string" && s.text.trim())
    .map((s, i) => ({ id: s.id || String(i + 1), text: s.text.trim().slice(0, 200), done: Boolean(s.done) }))
    .slice(0, 30);

  let validProjectId: number | null = null;
  if (typeof input.projectId === "number") {
    const exists = controlSqlite
      .prepare("SELECT id FROM workspace_projects WHERE id = ? AND tenant_id = ?")
      .get(input.projectId, input.tenantId) as { id: number } | undefined;
    if (exists) validProjectId = exists.id;
  }

  const member = resolveMember(input.tenantId, input.assigneeUserId);

  const info = controlSqlite
    .prepare(
      `INSERT INTO workspace_tasks (
        tenant_id, project_id, title, description, status, priority, due_date,
        tags_json, subtasks_json, assignee_user_id, assignee_name, assignee_email,
        created_by_user_id, created_by_name, created_at, updated_at, completed_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      input.tenantId,
      validProjectId,
      title,
      (input.description || "").trim().slice(0, 5000),
      status,
      priority,
      dueDate,
      JSON.stringify(tags),
      JSON.stringify(subtasks),
      member?.id ?? null,
      member?.name ?? null,
      member?.email ?? null,
      input.createdByUserId,
      input.createdByName.trim() || "Staff",
      now,
      now,
      status === "done" ? now : null,
    );

  return getTaskForTenant(input.tenantId, Number(info.lastInsertRowid))!;
}

export function updateTaskForTenant(
  tenantId: number,
  taskId: number,
  patch: {
    title?: string;
    description?: string;
    status?: TaskStatus;
    priority?: TaskPriority;
    dueDate?: string | null;
    projectId?: number | null;
    tags?: string[];
    subtasks?: TaskSubtask[];
    assigneeUserId?: number | null;
  },
): WorkspaceTask | null {
  const existing = getTaskForTenant(tenantId, taskId);
  if (!existing) return null;

  const now = Date.now();
  const nextTitle = patch.title !== undefined ? patch.title.trim().slice(0, 200) || existing.title : existing.title;
  const nextDesc = patch.description !== undefined ? patch.description.trim().slice(0, 5000) : existing.description;
  const nextStatus = patch.status !== undefined && isTaskStatus(patch.status) ? patch.status : existing.status;
  const nextPriority = patch.priority !== undefined && isTaskPriority(patch.priority) ? patch.priority : existing.priority;
  const nextDue = patch.dueDate !== undefined ? cleanDueDate(patch.dueDate) : existing.dueDate;

  let nextProjectId = existing.projectId;
  if (patch.projectId !== undefined) {
    if (patch.projectId === null) {
      nextProjectId = null;
    } else {
      const exists = controlSqlite
        .prepare("SELECT id FROM workspace_projects WHERE id = ? AND tenant_id = ?")
        .get(patch.projectId, tenantId) as { id: number } | undefined;
      nextProjectId = exists ? exists.id : null;
    }
  }

  let nextAssigneeId = existing.assigneeUserId;
  let nextAssigneeName = existing.assigneeName;
  let nextAssigneeEmail = existing.assigneeEmail;
  if (patch.assigneeUserId !== undefined) {
    if (patch.assigneeUserId === null) {
      nextAssigneeId = null;
      nextAssigneeName = null;
      nextAssigneeEmail = null;
    } else {
      const m = resolveMember(tenantId, patch.assigneeUserId);
      nextAssigneeId = m?.id ?? null;
      nextAssigneeName = m?.name ?? null;
      nextAssigneeEmail = m?.email ?? null;
    }
  }

  const nextTags =
    patch.tags !== undefined
      ? Array.from(new Set(patch.tags.map((t) => t.trim().toLowerCase().slice(0, 32)).filter(Boolean))).slice(0, 8)
      : existing.tags;

  const nextSubtasks =
    patch.subtasks !== undefined
      ? patch.subtasks
          .filter((s) => s && typeof s.text === "string" && s.text.trim())
          .map((s, i) => ({ id: s.id || String(i + 1), text: s.text.trim().slice(0, 200), done: Boolean(s.done) }))
          .slice(0, 30)
      : existing.subtasks;

  const nextCompletedAt =
    nextStatus === "done" ? existing.completedAt ?? now : null;

  controlSqlite
    .prepare(
      `UPDATE workspace_tasks
       SET project_id = ?, title = ?, description = ?, status = ?, priority = ?, due_date = ?,
           tags_json = ?, subtasks_json = ?, assignee_user_id = ?, assignee_name = ?, assignee_email = ?,
           updated_at = ?, completed_at = ?
       WHERE id = ? AND tenant_id = ?`,
    )
    .run(
      nextProjectId,
      nextTitle,
      nextDesc,
      nextStatus,
      nextPriority,
      nextDue,
      JSON.stringify(nextTags),
      JSON.stringify(nextSubtasks),
      nextAssigneeId,
      nextAssigneeName,
      nextAssigneeEmail,
      now,
      nextCompletedAt,
      taskId,
      tenantId,
    );

  return getTaskForTenant(tenantId, taskId);
}

export function deleteTaskForTenant(tenantId: number, taskId: number): boolean {
  ensureTaskTables();
  const info = controlSqlite
    .prepare("DELETE FROM workspace_tasks WHERE id = ? AND tenant_id = ?")
    .run(taskId, tenantId);
  return info.changes > 0;
}
