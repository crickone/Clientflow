import { Suspense } from "react";

import { api, soft } from "@/lib/api";
import { requireAdminSession } from "@/lib/session";
import { Card } from "@/components/ui/Card";
import { PageHeader } from "@/components/ui/PageHeader";
import { AlertList } from "@/components/inbox/AlertList";
import { InboxFilters } from "@/components/inbox/InboxFilters";
import { InboxTasks } from "@/components/inbox/InboxTasks";
import type { AlertsResponse, StaffResponse, Task } from "@/lib/types";

export const dynamic = "force-dynamic";

/** What needs a platform operator, across every business, ranked. */
export default async function InboxPage(props: {
  searchParams: Promise<{ snoozed?: string; mine?: string; level?: string }>;
}) {
  const sp = await props.searchParams;
  const mine = Boolean(sp.mine);
  const snoozed = Boolean(sp.snoozed);
  const level = sp.level === "bad" || sp.level === "warn" ? sp.level : "";

  const me = await requireAdminSession();
  const tasksQuery = mine ? `/tasks?open=1&assignedTo=${me.userId}` : "/tasks?open=1";
  const [{ alerts, counts }, staff, tasks] = await Promise.all([
    api<AlertsResponse>(`/alerts${snoozed ? "?snoozed=1" : ""}`),
    api<StaffResponse>("/staff", { revalidate: 30, tags: ["fleet"] }),
    soft(api<{ tasks: Task[] }>(tasksQuery), { tasks: [] }, "open tasks"),
  ]);

  const now = Date.now();
  const scoped = mine ? alerts.filter((a) => a.assignedTo === me.userId) : alerts;
  const shown = level ? scoped.filter((a) => a.level === level) : scoped;
  const scopedCounts = {
    all: scoped.length,
    bad: scoped.filter((a) => a.level === "bad").length,
    warn: scoped.filter((a) => a.level === "warn").length,
  };
  const filtered = mine || snoozed || Boolean(level);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <PageHeader
        title="Inbox"
        sub={
          counts.bad + counts.warn === 0
            ? "Nothing open across the fleet. Sweeps run every hour."
            : `${counts.bad} ${counts.bad === 1 ? "needs" : "need"} action · ${counts.warn} to watch · checked hourly`
        }
      />

      <Suspense fallback={null}>
        <InboxFilters mine={mine} snoozed={snoozed} level={level} counts={scopedCounts} />
      </Suspense>

      {tasks.tasks.length > 0 && (
        <Card>
          <div className="need-head" style={{ marginBottom: 10 }}>
            <div className="need-head-left">
              <h2 className="card-title">Open tasks</h2>
              <span className="need-pill">{tasks.tasks.length}</span>
            </div>
          </div>
          <InboxTasks tasks={tasks.tasks} staff={staff.staff} meId={me.userId} now={now} />
        </Card>
      )}

      <Card style={{ padding: "8px 24px" }}>
        <AlertList alerts={shown} staff={staff.staff} meId={me.userId} now={now} filtered={filtered} />
      </Card>
    </div>
  );
}
