"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, Check, CheckCircle2, Clock, OctagonAlert, RotateCcw, UserRound } from "lucide-react";

import { notify } from "@/lib/toast";
import { alertAction } from "@/app/(console)/inbox/actions";
import type { PlatformAlert, PlatformStaffRow } from "@/lib/types";

function ago(ms: number, now: number): string {
  const mins = Math.floor((now - ms) / 60000);
  if (mins < 60) return mins <= 1 ? "just now" : `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days === 1) return "1 day ago";
  return `${days} days ago`;
}

/** Ranked list: bad, then warn; unacknowledged before acknowledged; oldest first. The server already orders it. */
export function AlertList({
  alerts,
  staff,
  meId,
  now,
  filtered,
}: {
  alerts: PlatformAlert[];
  staff: PlatformStaffRow[];
  meId: number;
  now: number;
  filtered?: boolean;
}) {
  const router = useRouter();
  const [busyId, setBusyId] = useState<number | null>(null);
  const [pending, start] = useTransition();

  const run = (body: Parameters<typeof alertAction>[0], done: string) => {
    setBusyId(body.id);
    start(async () => {
      const r = await alertAction(body);
      setBusyId(null);
      if (r.ok) {
        notify.ok(done);
        router.refresh();
      } else {
        notify.fail(r.error);
      }
    });
  };

  if (alerts.length === 0) {
    return (
      <div className="empty-state">
        <span className="empty-state-icon is-ok" aria-hidden>
          <CheckCircle2 size={18} strokeWidth={1.85} />
        </span>
        <p className="empty-state-title">{filtered ? "No alerts match these filters" : "Nothing needs you"}</p>
        <p className="empty-state-desc">
          {filtered
            ? "Try broadening the filter or showing snoozed alerts."
            : "The fleet is clear. The next automatic sweep runs on the hour."}
        </p>
      </div>
    );
  }

  return (
    <ul className="inbox">
      {alerts.map((a) => {
        const Icon = a.level === "bad" ? OctagonAlert : AlertTriangle;
        const assignee = staff.find((s) => s.userId === a.assignedTo);
        const isSnoozed = Boolean(a.snoozedUntil && a.snoozedUntil > now);
        const isBusy = pending && busyId === a.id;
        return (
          <li
            key={a.id}
            className={`inbox-row is-${a.level}${a.acknowledgedAt ? " is-acked" : ""}`}
            style={isBusy ? { opacity: 0.65 } : undefined}
          >
            <Icon size={16} strokeWidth={1.8} className="inbox-icon" aria-label={a.level === "bad" ? "Urgent" : "Watch"} />
            <div className="inbox-main">
              <Link href={a.href ?? (a.tenantId !== null ? `/gyms/${a.tenantId}` : "/")} className="inbox-title">
                {a.title}
              </Link>
              {a.detail && <div className="inbox-detail">{a.detail}</div>}
              <div className="inbox-meta">
                {a.tenantName && a.tenantId !== null && <Link href={`/gyms/${a.tenantId}`}>{a.tenantName}</Link>}
                <span>opened {ago(a.openedAt, now)}</span>
                {a.acknowledgedAt && <span>acknowledged</span>}
                {isSnoozed && a.snoozedUntil && (
                  <span>snoozed until {new Date(a.snoozedUntil).toLocaleDateString("en-IE", { day: "numeric", month: "short", timeZone: "Europe/Dublin" })}</span>
                )}
                {assignee && (
                  <span>
                    <UserRound size={11} aria-hidden /> {assignee.userId === meId ? "Me" : assignee.name ?? assignee.email}
                  </span>
                )}
              </div>
            </div>
            <div className="inbox-actions">
              {a.acknowledgedAt ? (
                <button
                  type="button"
                  className="btn btn--ghost btn--sm"
                  disabled={isBusy}
                  onClick={() => run({ id: a.id, op: "unack" }, "Alert reopened")}
                >
                  <RotateCcw size={12} aria-hidden /> Reopen
                </button>
              ) : (
                <button
                  type="button"
                  className="btn btn--secondary btn--sm"
                  disabled={isBusy}
                  onClick={() => run({ id: a.id, op: "ack" }, "Alert acknowledged")}
                >
                  <Check size={13} aria-hidden /> Acknowledge
                </button>
              )}
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                disabled={isBusy}
                title="Snooze for 24 hours"
                onClick={() => run({ id: a.id, op: "snooze", until: Date.now() + 86400000 }, "Snoozed for 1 day")}
              >
                <Clock size={12} aria-hidden /> 1d
              </button>
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                disabled={isBusy}
                title="Snooze for 7 days"
                onClick={() => run({ id: a.id, op: "snooze", until: Date.now() + 7 * 86400000 }, "Snoozed for 7 days")}
              >
                7d
              </button>
              <select
                className="input"
                aria-label="Assign to"
                value={a.assignedTo ?? ""}
                disabled={isBusy}
                onChange={(e) =>
                  run(
                    { id: a.id, op: "assign", userId: e.target.value ? Number(e.target.value) : null },
                    e.target.value ? "Alert assigned" : "Alert unassigned",
                  )
                }
                style={{ minHeight: 32, padding: "0 36px 0 10px", fontSize: 12.5, width: "auto" }}
              >
                <option value="">Unassigned</option>
                {staff.map((s) => (
                  <option key={s.userId} value={s.userId}>
                    {s.userId === meId ? "Me" : s.name ?? s.email}
                  </option>
                ))}
              </select>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
