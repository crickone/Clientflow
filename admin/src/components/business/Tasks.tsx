"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Trash2 } from "lucide-react";

import { notify } from "@/lib/toast";
import { dublinDayStartMs, fmtDate } from "@/lib/format";
import { useConfirm } from "@/components/ui/ConfirmDialog";
import { addTaskAction, deleteTaskAction, setTaskDoneAction } from "@/app/(console)/gyms/[id]/business-actions";
import type { PlatformStaffRow, Task } from "@/lib/types";

export function Tasks({
  tenantId,
  tasks,
  staff,
  meId,
}: {
  tenantId: number;
  tasks: Task[];
  staff: PlatformStaffRow[];
  meId: number;
}) {
  const router = useRouter();
  const ask = useConfirm();
  const [pending, start] = useTransition();
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [due, setDue] = useState("");
  const [who, setWho] = useState(staff.some((s) => s.userId === meId) ? String(meId) : "");
  const [showAllDone, setShowAllDone] = useState(false);

  const after = (r: { ok: boolean; error?: string }, okMsg: string) => {
    setBusyKey(null);
    if (r.ok) {
      notify.ok(okMsg);
      router.refresh();
    } else {
      notify.fail(r.error ?? "That did not work.");
    }
  };

  const open = tasks.filter((t) => !t.doneAt);
  const allDone = tasks.filter((t) => t.doneAt);
  const doneList = showAllDone ? allDone : allDone.slice(0, 5);
  const now = Date.now();

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <form
        className="toolbar"
        onSubmit={(e) => {
          e.preventDefault();
          const trimmed = title.trim();
          if (!trimmed || pending) return;
          let dueAt: number | null = null;
          if (due) {
            const ms = dublinDayStartMs(due);
            if (!Number.isFinite(ms)) {
              notify.fail("Enter a valid due date.");
              return;
            }
            dueAt = ms + 9 * 3600000;
          }
          setBusyKey("add");
          start(async () => {
            const r = await addTaskAction(tenantId, {
              title: trimmed,
              dueAt,
              assignedTo: who ? Number(who) : null,
            });
            after(r, "Task added");
            if (r.ok) {
              setTitle("");
              setDue("");
            }
          });
        }}
      >
        <input
          className="input toolbar-search"
          maxLength={200}
          placeholder="What needs doing?"
          value={title}
          disabled={pending}
          onChange={(e) => setTitle(e.target.value)}
        />
        <input
          className="input"
          type="date"
          value={due}
          disabled={pending}
          onChange={(e) => setDue(e.target.value)}
          aria-label="Due date"
        />
        <select
          className="input"
          value={who}
          disabled={pending}
          onChange={(e) => setWho(e.target.value)}
          aria-label="Assign to"
        >
          <option value="">Unassigned</option>
          {staff.map((s) => (
            <option key={s.userId} value={s.userId}>
              {s.userId === meId ? "Me" : (s.name ?? s.email)}
            </option>
          ))}
        </select>
        <button className="btn btn--primary btn--md" type="submit" disabled={pending || !title.trim()}>
          {busyKey === "add" ? "Adding…" : "Add"}
        </button>
      </form>

      {open.length === 0 && allDone.length === 0 ? (
        <p style={{ margin: 0, fontSize: 13.5, color: "var(--text-secondary)" }}>
          No tasks for this business. Add one above and it also appears in Inbox.
        </p>
      ) : (
        <>
          {open.length === 0 && (
            <p style={{ margin: 0, fontSize: 13.5, color: "var(--text-secondary)" }}>All tasks completed.</p>
          )}
          <ul className="tasks">
            {[...open, ...doneList].map((t) => {
              const overdue = t.dueAt !== null && !t.doneAt && t.dueAt < now;
              const assignee = staff.find((s) => s.userId === t.assignedTo);
              return (
                <li key={t.id} className={t.doneAt ? "is-done" : undefined}>
                  <input
                    type="checkbox"
                    checked={Boolean(t.doneAt)}
                    disabled={pending}
                    aria-label={t.doneAt ? `Reopen ${t.title}` : `Complete ${t.title}`}
                    onChange={() => {
                      setBusyKey(`toggle-${t.id}`);
                      start(async () =>
                        after(await setTaskDoneAction(tenantId, t.id, !t.doneAt), t.doneAt ? "Task reopened" : "Task completed"),
                      );
                    }}
                  />
                  <span className="task-title">{t.title}</span>
                  <span className="task-meta" style={overdue ? { color: "var(--red)" } : undefined}>
                    {overdue ? "Overdue · " : ""}
                    {t.dueAt ? fmtDate(t.dueAt) : ""}
                    {assignee ? `${t.dueAt ? " · " : ""}${assignee.userId === meId ? "Me" : (assignee.name ?? assignee.email)}` : ""}
                  </span>
                  <button
                    type="button"
                    className="btn btn--ghost btn--icon"
                    disabled={pending}
                    aria-label={`Delete ${t.title}`}
                    title="Delete task"
                    onClick={async () => {
                      const r = await ask({
                        title: "Remove this task?",
                        body: t.title,
                        confirmLabel: "Remove",
                        danger: true,
                      });
                      if (r.ok) {
                        setBusyKey(`del-${t.id}`);
                        start(async () => after(await deleteTaskAction(tenantId, t.id), "Task removed"));
                      }
                    }}
                  >
                    <Trash2 size={13} />
                  </button>
                </li>
              );
            })}
          </ul>
          {allDone.length > 5 && (
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              style={{ alignSelf: "flex-start" }}
              onClick={() => setShowAllDone((v) => !v)}
            >
              {showAllDone ? "Show fewer completed" : `Show all ${allDone.length} completed`}
            </button>
          )}
        </>
      )}
    </div>
  );
}
