"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CalendarClock, ArrowRight } from "lucide-react";
import { toast } from "sonner";

import { rescheduleAppointmentAction } from "@/app/appointments/actions";
import { useVocab } from "@/components/providers/VocabProvider";
import { Button } from "@/components/ui/Button";
import { useConfirm } from "@/components/ui/ConfirmDialog";
import { Dialog, DialogClose, DialogContent, DialogTrigger } from "@/components/ui/Dialog";
import { Input, Label } from "@/components/ui/Input";
import { chipTime, clock12, fullDate, weekdayLong } from "@/lib/booking/format";
import { freeTimesNote, groupByPeriod, onGrid, overrideLabel, type StripDay } from "@/lib/booking/slotModel";
import s from "./booking/booking.module.css";
import { useFreeSlots } from "./booking/useFreeSlots";
import { RotaUnfilledBanner } from "./rota/RotaUnfilledBanner";

interface Props {
  appointmentId: number;
  currentDate: string;
  currentStartTime: string;
  currentEndTime: string;
  durationMinutes: number;
  therapyIds: number[];
  clientName?: string | null;
  strip: StripDay[];
  buttonSize?: "sm" | "md";
}

function addMinutesHm(time: string, mins: number): string {
  const [h, m] = time.split(":").map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return time;
  const total = h * 60 + m + mins;
  const hh = Math.floor(total / 60) % 24;
  const mm = total % 60;
  return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
}

export function RescheduleDialog({
  appointmentId,
  currentDate,
  currentStartTime,
  currentEndTime,
  durationMinutes,
  therapyIds,
  clientName,
  strip,
  buttonSize = "md",
}: Props) {
  const [open, setOpen] = useState(false);
  const vocab = useVocab();

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="secondary" size={buttonSize}>
          <CalendarClock size={15} />
          Reschedule
        </Button>
      </DialogTrigger>
      <DialogContent
        title={`Reschedule ${vocab.booking.toLowerCase()}`}
        description={
          clientName
            ? `Move ${clientName}'s ${durationMinutes}-minute booking to a new date or time.`
            : `Move this ${durationMinutes}-minute booking to a new date or time.`
        }
        width={620}
      >
        {open && (
          <RescheduleForm
            appointmentId={appointmentId}
            currentDate={currentDate}
            currentStartTime={currentStartTime}
            currentEndTime={currentEndTime}
            durationMinutes={durationMinutes}
            therapyIds={therapyIds}
            strip={strip}
            onClose={() => setOpen(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function RescheduleForm({
  appointmentId,
  currentDate,
  currentStartTime,
  currentEndTime,
  durationMinutes,
  therapyIds,
  strip,
  onClose,
}: Omit<Props, "clientName" | "buttonSize"> & { onClose: () => void }) {
  const router = useRouter();
  const confirm = useConfirm();
  const [pending, startTransition] = useTransition();

  const [date, setDate] = useState(currentDate);
  const [startTime, setStartTime] = useState(currentStartTime);
  const inStrip = strip.some((d) => d.date === date);
  const [otherDate, setOtherDate] = useState(!inStrip);
  const [otherTime, setOtherTime] = useState(Boolean(currentStartTime) && !onGrid(currentStartTime));

  const slots = useFreeSlots(date, durationMinutes, therapyIds, appointmentId);
  const day = slots.status === "ready" && slots.day.date === date ? slots.day : null;
  const picked = day?.slots.find((x) => x.time === startTime) ?? null;
  const freeCount = day ? day.slots.filter((x) => x.free).length : 0;
  const softCount = day ? day.slots.filter((x) => !x.free && x.canOverride).length : 0;

  const unchanged = date === currentDate && startTime === currentStartTime;
  const hardBlocked = Boolean(picked && !picked.free && !picked.canOverride);
  const newEndTime = /^\d{2}:\d{2}$/.test(startTime) ? addMinutesHm(startTime, durationMinutes) : "";

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (unchanged || !date || !startTime) return;
    startTransition(async () => {
      let res = await rescheduleAppointmentAction({
        appointmentId,
        date,
        startTime,
      });
      if (!res.ok && res.canOverride) {
        const anyway = await confirm({
          title: "Move anyway?",
          body: res.error,
          confirmLabel: "Move anyway",
          cancelLabel: "Go back",
        });
        if (!anyway) return;
        res = await rescheduleAppointmentAction({
          appointmentId,
          date,
          startTime,
          override: true,
        });
      }
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      toast.success(`Rescheduled to ${fullDate(res.date)} at ${chipTime(res.startTime)}.`);
      onClose();
      router.refresh();
    });
  }

  return (
    <form onSubmit={submit} style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          alignItems: "center",
          gap: 8,
          padding: "10px 12px",
          borderRadius: "var(--radius)",
          border: "1px solid var(--hairline)",
          background: "var(--surface-1)",
          fontSize: 13,
          color: "var(--text-secondary)",
        }}
      >
        <span>
          Currently <strong style={{ color: "var(--text-primary)" }}>{fullDate(currentDate)}</strong>{" "}
          {chipTime(currentStartTime)} – {chipTime(currentEndTime)}
        </span>
        {!unchanged && newEndTime && (
          <>
            <ArrowRight size={13} style={{ color: "var(--text-tertiary)" }} />
            <span style={{ color: "var(--accent-ink)", fontWeight: 600 }}>
              {fullDate(date)} · {chipTime(startTime)} – {chipTime(newEndTime)}
            </span>
          </>
        )}
      </div>

      <div>
        <div className={s.cardHead}>
          <span
            style={{
              fontSize: 11,
              fontWeight: 600,
              letterSpacing: "0.08em",
              textTransform: "uppercase",
              color: "var(--text-tertiary)",
            }}
          >
            New date
          </span>
          <button
            type="button"
            className={s.link}
            onClick={() => setOtherDate((v) => !v)}
            aria-expanded={otherDate}
          >
            {otherDate ? "Hide calendar" : "Other date"}
          </button>
        </div>

        {otherDate && (
          <div className={s.inline} style={{ marginTop: 0, marginBottom: 12 }}>
            <Label htmlFor="reschedule-date" srOnly>
              Date
            </Label>
            <Input
              id="reschedule-date"
              type="date"
              value={date}
              onChange={(e) => e.target.value && setDate(e.target.value)}
              style={{ width: 200 }}
            />
          </div>
        )}

        <div className={s.days} role="group" aria-label="Day">
          {strip.map((d) => (
            <button
              key={d.date}
              type="button"
              disabled={d.closed}
              aria-pressed={d.date === date}
              aria-label={`${weekdayLong(d.date)} ${fullDate(d.date)}${d.closed ? ", closed" : ""}`}
              className={`${s.day} ${d.date === date ? s.dayOn : ""}`}
              onClick={() => setDate(d.date)}
            >
              <span className={s.dayName}>{d.weekday}</span>
              <span className={s.dayNum}>{d.day}</span>
            </button>
          ))}
        </div>
      </div>

      {day?.rota?.unfilled && <RotaUnfilledBanner week={day.rota.week} />}

      <div>
        {slots.status === "loading" && <div className={s.muted}>Checking available times…</div>}
        {slots.status === "error" && (
          <div className={s.warn}>Could not load free times. Enter a start time below.</div>
        )}

        {day && !day.closed && (
          <div className={s.periods}>
            {groupByPeriod(day.slots).map((run) => (
              <div key={run.period}>
                <div className={s.period}>{run.period}</div>
                <div className={s.slots}>
                  {run.slots.map((slot) => {
                    const soft = !slot.free && slot.canOverride === true;
                    const isCurrent = date === currentDate && slot.time === currentStartTime;
                    return (
                      <button
                        key={slot.time}
                        type="button"
                        disabled={!slot.free && !soft}
                        aria-pressed={slot.time === startTime}
                        title={
                          isCurrent
                            ? "Current time"
                            : slot.free
                              ? undefined
                              : slot.reason
                        }
                        className={`${s.slot} ${soft ? s.slotSoft : ""} ${slot.time === startTime ? s.slotOn : ""}`}
                        onClick={() => setStartTime(slot.time)}
                      >
                        {soft ? (
                          <>
                            <span className={s.slotTime}>{chipTime(slot.time)}</span>
                            <span className={s.slotTag}>{overrideLabel(slot.code)}</span>
                          </>
                        ) : isCurrent ? (
                          <>
                            <span className={s.slotTime}>{chipTime(slot.time)}</span>
                            <span className={s.slotTag}>Current</span>
                          </>
                        ) : (
                          chipTime(slot.time)
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}

        {day && (
          <div className={s.hint}>
            {day.closed
              ? `${weekdayLong(date)} is closed.`
              : `Free times for a ${durationMinutes}-minute session. ${weekdayLong(date)}: open ${clock12(day.open)} to ${clock12(day.close)}.`}
            {!day.closed ? freeTimesNote(freeCount, softCount) : ""}
          </div>
        )}
        {picked && !picked.free && (
          <div className={s.warn}>
            {picked.canOverride
              ? `${picked.reason} You can still move it here.`
              : `${chipTime(startTime)} is taken for this length. ${picked.reason}`}
          </div>
        )}

        <div className={s.inline}>
          {otherTime || slots.status === "error" || therapyIds.length === 0 ? (
            <>
              <Label htmlFor="reschedule-time" srOnly>
                Start time
              </Label>
              <Input
                id="reschedule-time"
                type="time"
                value={startTime}
                onChange={(e) => setStartTime(e.target.value)}
                style={{ width: 160 }}
              />
              <span className={s.muted}>Checked against clinic rules when you save.</span>
            </>
          ) : (
            <button type="button" className={s.link} onClick={() => setOtherTime(true)}>
              Other time
            </button>
          )}
        </div>
      </div>

      <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, paddingTop: 4 }}>
        <DialogClose asChild>
          <Button type="button" variant="ghost">
            Cancel
          </Button>
        </DialogClose>
        <Button type="submit" disabled={pending || unchanged || hardBlocked || !startTime}>
          {pending ? "Moving…" : "Save new time"}
        </Button>
      </div>
    </form>
  );
}
