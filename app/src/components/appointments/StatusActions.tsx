"use client";

import { useState, useTransition, type ReactNode } from "react";
import {
  CheckCircle2,
  Circle,
  MoreHorizontal,
  RotateCcw,
  Trash2,
  UserX,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogTrigger,
  DialogClose,
} from "@/components/ui/Dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/DropdownMenu";
import { Button } from "@/components/ui/Button";
import { useConfirm } from "@/components/ui/ConfirmDialog";
import { Label, Textarea } from "@/components/ui/Input";
import { useVocab } from "@/components/providers/VocabProvider";
import {
  completeAppointmentAction,
  uncompleteAppointmentAction,
  updateStatusAction,
  deleteAppointmentAction,
} from "@/app/appointments/actions";
import type { Package } from "@/lib/db/schema";

interface Props {
  appointmentId: number;
  status: string;
  activePackages: Package[];
  packageNames: Map<number, string>;
  /** Package already attached to this booking's payment row, if booked on a package. */
  linkedPackageId?: number | null;
  /** Optional Reschedule button/dialog rendered inline beside primary actions. */
  rescheduleSlot?: ReactNode;
}

export function StatusActions({
  appointmentId,
  status,
  activePackages,
  packageNames,
  linkedPackageId = null,
  rescheduleSlot,
}: Props) {
  const [pending, start] = useTransition();
  const confirm = useConfirm();
  const [openComplete, setOpenComplete] = useState(false);
  const vocab = useVocab();

  function update(next: "scheduled" | "confirmed" | "cancelled" | "no_show") {
    start(async () => {
      let res = await updateStatusAction(appointmentId, next);
      // A soft refusal (turnaround into a block-out or past closing, or a full daily limit): staff may put it back anyway.
      if (!res.ok && "canOverride" in res && res.canOverride) {
        const anyway = await confirm({
          title: "Book anyway?",
          body: res.error,
          confirmLabel: "Book anyway",
          cancelLabel: "Go back",
        });
        if (!anyway) return;
        res = await updateStatusAction(appointmentId, next, true);
      }
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      toast.success(`Marked ${next.replace("_", " ")}.`);
    });
  }

  async function remove() {
    if (
      !(await confirm({
        title: `Delete this ${vocab.booking.toLowerCase()}?`,
        body: "This cannot be undone.",
        destructive: true,
      }))
    )
      return;
    start(async () => {
      await deleteAppointmentAction(appointmentId);
    });
  }

  async function undoComplete() {
    if (
      !(await confirm({
        title: "Undo completion?",
        body: `This will delete the session log(s), refund any ${vocab.plan.toLowerCase()} credit used, and move the ${vocab.booking.toLowerCase()} back to Scheduled.`,
        confirmLabel: "Undo",
        destructive: true,
      }))
    )
      return;
    start(async () => {
      try {
        await uncompleteAppointmentAction(appointmentId);
        toast.success("Completion undone.");
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Undo failed.");
      }
    });
  }

  async function markNoShow() {
    if (status === "completed") {
      const ok = await confirm({
        title: "Mark as no-show?",
        body: `This will remove the logged session and refund any ${vocab.plan.toLowerCase()} credit used so the ${vocab.member.toLowerCase()} can rebook.`,
        confirmLabel: "Mark no-show",
        cancelLabel: "Keep completed",
      });
      if (!ok) return;
    }
    update("no_show");
  }

  async function cancelBooking() {
    const body =
      status === "completed"
        ? `This will remove the logged session and refund any ${vocab.plan.toLowerCase()} credit used.`
        : undefined;
    if (
      await confirm({
        title: `Cancel this ${vocab.booking.toLowerCase()}?`,
        body,
        confirmLabel: "Cancel booking",
        cancelLabel: "Keep",
      })
    ) {
      update("cancelled");
    }
  }

  const isActive = status === "scheduled" || status === "confirmed";

  return (
    <div style={{ display: "inline-flex", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
      {status === "scheduled" && (
        <Button
          variant="secondary"
          size="sm"
          disabled={pending}
          onClick={() => update("confirmed")}
        >
          <Circle size={14} />
          Confirm
        </Button>
      )}

      {status === "cancelled" && (
        <Button
          variant="secondary"
          size="sm"
          disabled={pending}
          onClick={() => update("scheduled")}
        >
          <RotateCcw size={14} />
          Restore
        </Button>
      )}

      {rescheduleSlot}

      {(isActive || status === "no_show") && (
        <Dialog open={openComplete} onOpenChange={setOpenComplete}>
          <DialogTrigger asChild>
            <Button size="sm" disabled={pending}>
              <CheckCircle2 size={14} />
              Complete
            </Button>
          </DialogTrigger>
          <DialogContent title="Log this session">
            <CompleteForm
              appointmentId={appointmentId}
              activePackages={activePackages}
              packageNames={packageNames}
              linkedPackageId={linkedPackageId}
              onDone={() => {
                setOpenComplete(false);
                toast.success("Session logged.");
              }}
            />
          </DialogContent>
        </Dialog>
      )}

      {status === "completed" && (
        <Button
          variant="outline"
          size="sm"
          disabled={pending}
          onClick={undoComplete}
        >
          <RotateCcw size={14} />
          Undo completion
        </Button>
      )}

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="outline"
            size="sm"
            disabled={pending}
            aria-label="More booking actions"
            style={{ padding: "0 9px" }}
          >
            <MoreHorizontal size={15} />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {status === "no_show" && (
            <DropdownMenuItem onSelect={() => update("confirmed")}>
              <Circle size={14} />
              Mark confirmed
            </DropdownMenuItem>
          )}
          {status !== "no_show" && status !== "cancelled" && (
            <DropdownMenuItem onSelect={markNoShow}>
              <UserX size={14} />
              Mark no-show
            </DropdownMenuItem>
          )}
          {status !== "cancelled" && (
            <DropdownMenuItem onSelect={cancelBooking}>
              <XCircle size={14} />
              Cancel {vocab.booking.toLowerCase()}
            </DropdownMenuItem>
          )}
          {status !== "cancelled" && <DropdownMenuSeparator />}
          <DropdownMenuItem destructive onSelect={remove}>
            <Trash2 size={14} />
            Delete {vocab.booking.toLowerCase()}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

function CompleteForm({
  appointmentId,
  activePackages,
  packageNames,
  linkedPackageId,
  onDone,
}: {
  appointmentId: number;
  activePackages: Package[];
  packageNames: Map<number, string>;
  linkedPackageId: number | null;
  onDone: () => void;
}) {
  const [pending, start] = useTransition();
  const [outcomeRating, setOutcomeRating] = useState<number | null>(null);
  const vocab = useVocab();

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    fd.set("appointmentId", String(appointmentId));
    start(async () => {
      await completeAppointmentAction(fd);
      onDone();
    });
  }

  return (
    <form onSubmit={submit} style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div>
        <Label htmlFor="therapistNotes" srOnly>Therapist notes</Label>
        <Textarea
          id="therapistNotes"
          name="therapistNotes"
          rows={4}
          placeholder="Therapist notes"
        />
      </div>
      <div>
        <Label htmlFor="outcomeRating">Outcome (1–5)</Label>
        <div style={{ display: "flex", gap: 6 }}>
          {[1, 2, 3, 4, 5].map((n) => {
            const selected = outcomeRating === n;
            return (
              <label
                key={n}
                className="outcome-pill"
                style={{
                  position: "relative",
                  flex: 1,
                  border: selected ? "1px solid var(--accent)" : "1px solid var(--hairline)",
                  borderRadius: "var(--radius)",
                  padding: "10px 0",
                  textAlign: "center",
                  cursor: "pointer",
                  background: selected ? "var(--accent-soft)" : "transparent",
                  color: selected ? "var(--accent-ink)" : "var(--text-secondary)",
                  fontSize: 14,
                  fontWeight: selected ? 700 : 500,
                  transition: "background 0.15s var(--ease), border-color 0.15s var(--ease), color 0.15s var(--ease)",
                }}
              >
                <input
                  type="radio"
                  name="outcomeRating"
                  value={n}
                  checked={selected}
                  onChange={() => setOutcomeRating(n)}
                  style={{
                    position: "absolute",
                    width: 1,
                    height: 1,
                    padding: 0,
                    margin: -1,
                    overflow: "hidden",
                    clip: "rect(0, 0, 0, 0)",
                    whiteSpace: "nowrap",
                    border: 0,
                    opacity: 0,
                  }}
                />
                {n}
              </label>
            );
          })}
        </div>
      </div>
      {activePackages.length > 0 && (
        <div>
          <Label htmlFor="packageId">
            {linkedPackageId != null
              ? `${vocab.plan} credit (linked to booking)`
              : `Use ${vocab.plan.toLowerCase()} credit (optional)`}
          </Label>
          <select
            id="packageId"
            name="packageId"
            style={{
              width: "100%",
              background: "var(--bg)",
              border: "1px solid var(--hairline)",
              borderRadius: "var(--radius)",
              padding: "10px 14px",
              color: "var(--text-primary)",
              fontSize: 14,
              fontFamily: "inherit",
            }}
            defaultValue={linkedPackageId != null ? String(linkedPackageId) : ""}
          >
            {linkedPackageId == null && (
              <option value="">No {vocab.plan.toLowerCase()}</option>
            )}
            {activePackages.map((p) => (
              <option key={p.id} value={p.id}>
                {packageNames.get(p.id) ?? p.packageName}
              </option>
            ))}
          </select>
          {linkedPackageId != null && (
            <p style={{ margin: "6px 0 0", fontSize: 12, color: "var(--text-tertiary)" }}>
              Booked with this {vocab.plan.toLowerCase()} — 1 session credit will be marked used when you log this session.
            </p>
          )}
        </div>
      )}
      <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
        <DialogClose asChild>
          <Button type="button" variant="ghost">
            Cancel
          </Button>
        </DialogClose>
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : "Log session"}
        </Button>
      </div>
    </form>
  );
}
