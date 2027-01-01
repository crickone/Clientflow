import assert from "node:assert/strict";
import {
  filterTasksForView,
  formatShortDueDate,
  isDueOverdue,
  sortTasks,
  taskInitials,
  type WorkspaceTask,
} from "./model";

function makeTask(overrides: Partial<WorkspaceTask>): WorkspaceTask {
  return {
    id: 1,
    tenantId: 1,
    projectId: null,
    title: "Task",
    description: "",
    status: "todo",
    priority: "medium",
    dueDate: null,
    tags: [],
    subtasks: [],
    assigneeUserId: 10,
    assigneeName: "Christopher Walshe",
    assigneeEmail: "christopher@example.com",
    createdByUserId: 10,
    createdByName: "Christopher Walshe",
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
    completedAt: null,
    ...overrides,
  };
}

const tasks: WorkspaceTask[] = [
  makeTask({ id: 1, title: "Urgent task", priority: "urgent", dueDate: "2027-01-02", updatedAt: 100 }),
  makeTask({ id: 2, title: "Low task", priority: "low", dueDate: "2027-01-20", assigneeUserId: 20, createdByUserId: 20, updatedAt: 300 }),
  makeTask({ id: 3, title: "Done task", priority: "high", status: "done", updatedAt: 200 }),
  makeTask({ id: 4, title: "Overdue task", priority: "high", dueDate: "2026-12-30", updatedAt: 400 }),
];

// My tasks excludes done by default and filters to user 10
const my = filterTasksForView(tasks, {
  navView: "my",
  projectId: null,
  currentUserId: 10,
  todayIso: "2027-01-01",
  weekEndIso: "2027-01-08",
});
assert.deepEqual(my.map((t) => t.id), [1, 4]);

// Week view catches overdue + within 7 days, excludes far future & done
const week = filterTasksForView(tasks, {
  navView: "week",
  projectId: null,
  currentUserId: 10,
  todayIso: "2027-01-01",
  weekEndIso: "2027-01-08",
});
assert.deepEqual(week.map((t) => t.id), [1, 4]);

// Done view returns only done
const done = filterTasksForView(tasks, {
  navView: "done",
  projectId: null,
  currentUserId: 10,
  todayIso: "2027-01-01",
  weekEndIso: "2027-01-08",
});
assert.deepEqual(done.map((t) => t.id), [3]);

// Priority sort
const byPrio = sortTasks(tasks, "priority", "asc");
assert.deepEqual(byPrio.map((t) => t.priority), ["urgent", "high", "high", "low"]);

// Due date sort keeps nulls at bottom
const byDue = sortTasks(tasks, "dueDate", "asc");
assert.equal(byDue[0].id, 4);
assert.equal(byDue[byDue.length - 1].dueDate, null);

assert.equal(isDueOverdue("2026-12-30", "todo", "2027-01-01"), true);
assert.equal(isDueOverdue("2026-12-30", "in_review", "2027-01-01"), true);
assert.equal(isDueOverdue("2026-12-30", "done", "2027-01-01"), false);
assert.equal(isDueOverdue("2026-12-30", "canceled", "2027-01-01"), false);
assert.equal(taskInitials("Christopher Walshe"), "CW");
assert.ok(formatShortDueDate("2027-01-02").includes("Jan"));

console.log("tasks/model.test.ts: ok");
