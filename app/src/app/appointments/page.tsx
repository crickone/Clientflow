import Link from "next/link";
import { CalendarPlus, CalendarRange } from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import { ScheduleTabs } from "@/components/layout/ScheduleTabs";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { EmptyState } from "@/components/ui/EmptyState";
import { ViewToggle } from "@/components/appointments/ViewToggle";
import { WeekNav } from "@/components/appointments/WeekNav";
import { WeekCalendar } from "@/components/appointments/WeekCalendar";
import { DayCalendar } from "@/components/appointments/DayCalendar";
import { QuickBlockHeaderButton } from "@/components/appointments/QuickBlockDialog";
import {
  getTherapyMap,
  listAppointmentsBetween,
} from "@/lib/queries";
import { db, schema } from "@/lib/db";
import { eq, inArray } from "drizzle-orm";
import { addDays, formatDate, formatTime, startOfWeek } from "@/lib/utils";
import { getSchedulingMode, getSettings, getVenueType } from "@/lib/settings";
import { getVocab } from "@/lib/vocabulary";
import { listBlockOuts, weekWindow } from "@/lib/schedule";
import { weekUnfilled } from "@/lib/scheduling/rotaRepo";
import { RotaUnfilledBanner } from "@/components/appointments/rota/RotaUnfilledBanner";
import { compactEur, depositStatusOf } from "@/lib/appointments/depositBalance";

export const dynamic = "force-dynamic";

interface Props {
  searchParams: Promise<{ view?: string; week?: string; day?: string }>;
}

export default async function AppointmentsPage(props: Props) {
  const searchParams = await props.searchParams;
  const vocab = getVocab(getVenueType());
  const view: "day" | "week" | "list" =
    searchParams.view === "day" ? "day" : searchParams.view === "list" ? "list" : "week";
  const todayIso = isoOf(new Date());
  const validDayParam =
    searchParams.day && /^\d{4}-\d{2}-\d{2}$/.test(searchParams.day)
      ? searchParams.day
      : null;
  const validWeekParam =
    searchParams.week && /^\d{4}-\d{2}-\d{2}$/.test(searchParams.week)
      ? searchParams.week
      : null;

  const anchorDate = validDayParam
    ? new Date(`${validDayParam}T12:00:00`)
    : validWeekParam
      ? new Date(`${validWeekParam}T12:00:00`)
      : new Date();
  const weekStart = startOfWeek(anchorDate);
  const weekEnd = addDays(weekStart, 5);
  const isoStart = isoOf(weekStart);
  const isoEnd = isoOf(weekEnd);
  const isoQueryEnd = isoOf(addDays(weekStart, 6));
  const dayIso =
    validDayParam ??
    (todayIso >= isoStart && todayIso <= isoEnd ? todayIso : isoStart);

  const appointments = await listAppointmentsBetween(isoStart, isoQueryEnd);
  const therapyMap = await getTherapyMap();
  const appointmentIds = appointments.map((a) => a.id);
  const paidByAppointment: Record<number, number> = {};
  if (appointmentIds.length > 0) {
    const paymentRows = db
      .select({
        appointmentId: schema.payments.appointmentId,
        amountEur: schema.payments.amountEur,
      })
      .from(schema.payments)
      .where(inArray(schema.payments.appointmentId, appointmentIds))
      .all();
    for (const row of paymentRows) {
      if (row.appointmentId == null) continue;
      paidByAppointment[row.appointmentId] =
        Math.round(((paidByAppointment[row.appointmentId] ?? 0) + (Number(row.amountEur) || 0)) * 100) / 100;
    }
  }
  const clientIds = [...new Set(appointments.map((a) => a.clientId))];
  const clients = clientIds.length
    ? new Map(
        db
          .select()
          .from(schema.clients)
          .where(inArray(schema.clients.id, clientIds))
          .all()
          .map((c) => [c.id, c]),
      )
    : new Map();

  const mode = getSchedulingMode();
  const therapyList = db
    .select()
    .from(schema.therapies)
    .where(eq(schema.therapies.isActive, true))
    .orderBy(schema.therapies.id)
    .all();

  return (
    <div className="workspace-tabs-wrap">
      <ScheduleTabs mode={mode} bookingsLabel={vocab.bookings} />
      <div className="app-page">
        <PageHeader
          eyebrow="Schedule"
          title={vocab.bookings}
          actions={
            <div style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
              <QuickBlockHeaderButton defaultDate={dayIso} therapies={therapyList} />
              <Link href="/appointments/new">
                <Button>
                  <CalendarPlus size={15} />
                  {vocab.bookVerb}
                </Button>
              </Link>
            </div>
          }
        />

      {weekUnfilled(isoStart) && <RotaUnfilledBanner week={isoStart} />}

      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 16,
          marginBottom: 20,
          flexWrap: "wrap",
        }}
      >
        <WeekNav weekStart={weekStart} view={view} dayIso={dayIso} />
        <div style={{ marginLeft: "auto" }}>
          <ViewToggle dayIso={dayIso} />
        </div>
      </div>

      {view === "week" || view === "day" ? (
        (() => {
          const settings = getSettings();
          const window = weekWindow();
          const blocks = listBlockOuts();
          if (view === "day") {
            return (
              <DayCalendar
                weekStart={weekStart}
                dayIso={dayIso}
                weekAppointments={appointments}
                clients={clients}
                therapies={therapyMap}
                therapyList={therapyList}
                openingHours={settings.openingHours}
                blockOuts={blocks}
                windowOpen={window.open}
                windowClose={window.close}
                paidByAppointment={paidByAppointment}
              />
            );
          }
          return (
            <WeekCalendar
              weekStart={weekStart}
              appointments={appointments}
              clients={clients}
              therapies={therapyMap}
              therapyList={therapyList}
              openingHours={settings.openingHours}
              blockOuts={blocks}
              windowOpen={window.open}
              windowClose={window.close}
              paidByAppointment={paidByAppointment}
            />
          );
        })()
      ) : appointments.length === 0 ? (
        <EmptyState
          icon={<CalendarRange size={32} strokeWidth={1.4} />}
          title={`No ${vocab.bookings.toLowerCase()} this week`}
          message="Quiet stretch. Book one to fill it."
          action={
            <Link href="/appointments/new">
              <Button>
                <CalendarPlus size={15} />
                {vocab.bookVerb}
              </Button>
            </Link>
          }
        />
      ) : (
        <div className="dt-wrap">
          <table className="dt">
            <thead>
              <tr>
                <th>Date</th>
                <th>Time</th>
                <th>{vocab.member}</th>
                <th>{vocab.services}</th>
                <th className="dt-num">Price</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {appointments.map((a) => {
                const tids: number[] = JSON.parse(a.therapyIds || "[]");
                const client = clients.get(a.clientId);
                const dep = depositStatusOf({
                  status: a.status,
                  totalPriceEur: a.totalPriceEur,
                  paidEur: paidByAppointment[a.id] ?? 0,
                });
                return (
                  <tr key={a.id}>
                    <td>
                      <Link href={`/appointments/${a.id}`}>
                        {formatDate(a.date)}
                      </Link>
                    </td>
                    <td>
                      {formatTime(a.startTime)}–{formatTime(a.endTime)}
                    </td>
                    <td>
                      {client ? (
                        <Link href={`/clients/${client.id}`}>
                          {client.firstName} {client.lastName}
                        </Link>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td>
                      <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
                        {tids.map((tid) => {
                          const t = therapyMap.get(tid);
                          if (!t) return null;
                          return (
                            <Badge key={tid} colour={t.colourHex}>
                              {t.name}
                            </Badge>
                          );
                        })}
                      </div>
                    </td>
                    <td className="dt-num">
                      <div style={{ display: "inline-flex", alignItems: "center", gap: 6, justifyContent: "flex-end", flexWrap: "wrap" }}>
                        <span>€{a.totalPriceEur.toFixed(2)}</span>
                        {dep.isPartial && (
                          <Badge tone="amber">Deposit · {compactEur(dep.balanceDueEur)} due</Badge>
                        )}
                      </div>
                    </td>
                    <td>
                      <StatusBadge status={a.status} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      </div>
    </div>
  );
}

function isoOf(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
