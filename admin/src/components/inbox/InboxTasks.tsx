"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Trash2, UserRound } from "lucide-react";

import { inboxTaskDeleteAction, inboxTaskDoneAction } from "@/app/(console)/inbox/actions";
import { useConfirm } from "@/components/ui/ConfirmDialog";
import { notify } from "@/lib/toast";
import type { PlatformStaffRow, Task } from "@/lib/types";

export function InboxTasks({
  tasks,
  staff,
  meId,
  now,
}: {
  tasks: Task[];
  staff: PlatformStaffRow[];
  meId: number;
  now: number;
}) {
  const router = useRouter();
  const ask = useConfirm();
  const [busyId, setBusyId] = useState<number | null>(null);
  const [pending, start] = useTransition();

  function markDone(t: Task) {
    setBusyId(t.id);
    start(async () => {
      const r = await inboxTaskDoneAction(t.id, true, t.tenantId);
      setBusyId(null);
      if (!r.ok) {
        notify.fail(r.error);
        return;
      }
      notify.undo(`Completed "${t.title}"`, {
        label: "Undo",
        onUndo: () => {
          start(async () => {
            const u = await inboxTaskDoneAction(t.id, false, t.tenantId);
            if (!u.ok) notify.fail(u.error);
            else notify.ok("Task reopened");
            router.refresh();
          });
        },
      });
      router.refresh();
    });
  }

  async function remove(t: Task) {
    const ok = await ask({
      title: "Delete task",
      body: `Remove "${t.title}"? This cannot be undone.`,
      confirmLabel: "Delete",
      danger: true,
    });
    if (!ok.ok) return;
    setBusyId(t.id);
    start(async () => {
      const r = await inboxTaskDeleteAction(t.id, t.tenantId);
      setBusyId(null);
      if (!r.ok) notify.fail(r.error);
      else notify.ok("Task deleted");
      router.refresh();
    });
  }

  return (
    <ul className="tasks">
      {tasks.map((t) => {
        const overdue = Boolean(t.dueAt && t.dueAt < now);
        const assignee = staff.find((s) => s.userId === t.assignedTo);
        const isBusy = pending && busyId === t.id;
        return (
          <li key={t.id} style={isBusy ? { opacity: 0.55 } : undefined}>
            <input
              type="checkbox"
              checked={false}
              disabled={isBusy}
              aria-label={`Mark "${t.title}" complete`}
              onChange={() => markDone(t)}
            />
            <span className="task-title">
              {t.tenantName && t.tenantId ? (
                <>
                  <Link href={`/gyms/${t.tenantId}`} style={{ fontWeight: 600 }}>
                    {t.tenantName}
                  </Link>
                  <span style={{ color: "var(--text-tertiary)" }}> · </span>
                </>
              ) : null}
              {t.title}
            </span>
            {assignee && (
              <span className="task-meta" style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                <UserRound size={11} aria-hidden />
                {assignee.userId === meId ? "Me" : assignee.name ?? assignee.email}
              </span>
            )}
            {t.dueAt && (
              <span
                className="task-meta"
                style={
                  overdue
                    ? { color: "var(--danger)", fontWeight: 500 }
                    : { fontVariantNumeric: "tabular-nums" }
                }
              >
                {overdue ? "Overdue · " : ""}
                {new Date(t.dueAt).toLocaleDateString("en-IE", { day: "numeric", month: "short", timeZone: "Europe/Dublin" })}
              </span>
            )}
            <button
              type="button"
              className="btn btn--ghost btn--icon"
              aria-label={`Delete "${t.title}"`}
              disabled={isBusy}
              onClick={() => remove(t)}
            >
              <Trash2 size={13} strokeWidth={1.75} />
            </button>
          </li>
        );
      })}
    </ul>
  );
}
