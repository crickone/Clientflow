import { DayRow } from "@/components/classes/DayRow";
import { TodayList } from "@/components/dashboard/views/TodayList";
import { appointmentRowStates, appointmentStatusWord, bookedCount } from "@/lib/appointments/appointmentRowState";
import { compactEur } from "@/lib/appointments/depositBalance";
import { formatTime } from "@/lib/utils";

export interface ScheduleItem {
  id: number;
  startTime: string;
  /** "HH:mm"; may be empty on older rows. */
  endTime: string;
  /** The treatments' default lengths added up, for a row with no end time. */
  durationMinutes: number;
  status: string;
  clientName: string;
  therapies: { id: number; name: string; colourHex: string }[];
  /** Remaining balance in EUR when booked on a deposit and not yet paid in full. */
  depositBalanceDueEur?: number;
}

/**
 * Appointments today on the clinic Dashboard: a heading with how many are
 * booked, then one row per appointment in time order, drawn like the gym's
 * class rows (DayRow): time, client, treatments under the name, status on
 * the right in plain words. The next one not yet started is marked; finished
 * ones (status, or end time gone by) are dimmed; one under way stays plain.
 * Each opens the appointment. No box around it.
 *
 * On a phone at the top of the tab the next appointment comes first, then
 * Needs attention, then the rest still to come (TodayList); the ones already
 * over are left out there.
 */
export function TodaysScheduleView({
  items,
  nowHHMM,
  words,
}: {
  items: ScheduleItem[];
  /** Current Irish time, "HH:mm". */
  nowHHMM: string;
  /** From the vocabulary: "Appointments" and "Therapy" on a clinic. */
  words: { bookings: string; service: string };
}) {
  const noService = `No ${words.service.toLowerCase()} listed`;
  return (
    <TodayList
      title={`${words.bookings} today`}
      aside={items.length > 0 ? `${bookedCount(items)} booked` : null}
      items={items}
      states={appointmentRowStates(items, nowHHMM)}
      restKeepsPast={false}
      row={(a, state, hideNextLabel) => {
        const what = a.therapies.map((t) => t.name).join(", ") || noService;
        const status = appointmentStatusWord(a.status);
        const depositBadge =
          a.depositBalanceDueEur && a.depositBalanceDueEur > 0.005
            ? `Deposit · ${compactEur(a.depositBalanceDueEur)} due`
            : null;
        return (
          <DayRow
            time={a.startTime}
            title={a.clientName}
            sub={what}
            aside={status}
            state={state}
            href={`/appointments/${a.id}`}
            label={`${formatTime(a.startTime)} ${a.clientName}, ${what}, ${status}${depositBadge ? `, ${depositBadge}` : ""}`}
            hideNextLabel={hideNextLabel}
            depositBadge={depositBadge}
          />
        );
      }}
      empty="Nothing booked today."
      foot={{ href: "/appointments", label: `View ${words.bookings.toLowerCase()}` }}
    />
  );
}
