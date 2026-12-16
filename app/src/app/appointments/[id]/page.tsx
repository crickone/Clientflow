import Link from "next/link";
import { notFound } from "next/navigation";
import {
  ArrowUpRight,
  CalendarPlus,
  HeartPulse,
  Mail,
  Phone,
} from "lucide-react";
import { and, desc, eq, ne, sql } from "drizzle-orm";

import { BackLink } from "@/components/layout/BackLink";
import { Card } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { StatusActions } from "@/components/appointments/StatusActions";
import { RescheduleDialog } from "@/components/appointments/RescheduleDialog";
import { AppointmentNotesCard } from "@/components/appointments/AppointmentNotesCard";
import { CollectBalanceButton } from "@/components/appointments/CollectBalanceButton";
import { compactEur, depositStatusOf } from "@/lib/appointments/depositBalance";
import {
  appointmentDurationMinutes,
  parseAppointmentTherapyIds,
} from "@/lib/appointments/lifecycle";
import { dublinDay } from "@/lib/cashModel";
import { dayWindow } from "@/lib/schedule";
import { blockOutsForDate } from "@/lib/scheduling/bookingRulesRepo";
import { parseBlockTherapyIds } from "@/lib/scheduling/blockOutsModel";
import { STRIP_DAYS, dayStrip, stripStart } from "@/lib/booking/slotModel";
import { blocksCoverDay } from "@/lib/scheduling/bookingRules";
import {
  getAppointment,
  getTherapyMap,
  listPackagesForClient,
} from "@/lib/queries";
import { db, schema } from "@/lib/db";
import { getCurrentTenantDb } from "@/lib/db/tenant";
import { describeRedemption } from "@/lib/payments/redemption";
import { formatDate, formatEur, formatTime } from "@/lib/utils";
import { getVenueType } from "@/lib/settings";
import { getVocab } from "@/lib/vocabulary";

import s from "./appointmentDetail.module.css";

export const dynamic = "force-dynamic";

function initialsOf(first?: string | null, last?: string | null): string {
  const a = (first ?? "").trim().charAt(0);
  const b = (last ?? "").trim().charAt(0);
  return (a + b).toUpperCase() || "?";
}

function formatDayWithWeekday(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  if (!y || !m || !d) return formatDate(iso);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-IE", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

export default async function AppointmentDetail(props: {
  params: Promise<{ id: string }>;
}) {
  const params = await props.params;
  const vocab = getVocab(getVenueType());
  const id = Number(params.id);
  const appt = await getAppointment(id);
  if (!appt) notFound();

  const client = db
    .select()
    .from(schema.clients)
    .where(eq(schema.clients.id, appt.clientId))
    .get();

  const therapyMap = await getTherapyMap();
  const therapyIds = parseAppointmentTherapyIds(appt.therapyIds);
  const therapies = therapyIds
    .map((tid) => therapyMap.get(tid))
    .filter(Boolean) as Array<{ id: number; name: string; colourHex: string }>;

  const apptSessions = db
    .select()
    .from(schema.sessions)
    .where(eq(schema.sessions.appointmentId, id))
    .all();
  const loggedSession = apptSessions[0] ?? null;

  const apptPayments = db
    .select()
    .from(schema.payments)
    .where(eq(schema.payments.appointmentId, id))
    .all()
    .map((p) => ({ ...p, redemption: describeRedemption(getCurrentTenantDb(), p) }));

  const paidEur =
    Math.round(
      apptPayments.reduce((sum, p) => sum + (Number(p.amountEur) || 0), 0) * 100,
    ) / 100;
  const deposit = depositStatusOf({
    status: appt.status,
    totalPriceEur: appt.totalPriceEur,
    paidEur,
  });

  const linkedPackageId =
    apptPayments.find((p) => p.paymentMethod === "package" && p.packageId != null)?.packageId ?? null;

  const dublinToday = dublinDay(Date.now());
  const clientPackages = await listPackagesForClient(appt.clientId);
  const activePackages = clientPackages.filter(
    (p) =>
      p.id === linkedPackageId ||
      (p.expiryDate >= dublinToday && p.sessionsUsed < p.totalSessions),
  );
  const packageNames = new Map(
    activePackages.map((p) => [
      p.id,
      `${p.packageName} (${p.sessionsUsed}/${p.totalSessions})`,
    ]),
  );

  // Other appointments for this client (clinical continuity) + exact total count
  const totalClientBookings =
    db
      .select({ n: sql<number>`count(*)` })
      .from(schema.appointments)
      .where(eq(schema.appointments.clientId, appt.clientId))
      .get()?.n ?? 1;
  const otherAppointments = db
    .select()
    .from(schema.appointments)
    .where(and(eq(schema.appointments.clientId, appt.clientId), ne(schema.appointments.id, appt.id)))
    .orderBy(desc(schema.appointments.date), desc(schema.appointments.startTime))
    .limit(5)
    .all();

  const canReschedule = appt.status !== "cancelled" && appt.status !== "completed";
  const durationMinutes = appointmentDurationMinutes(appt.startTime, appt.endTime);
  const rescheduleStrip = canReschedule
    ? dayStrip(stripStart(dublinToday, appt.date, STRIP_DAYS), STRIP_DAYS, (d) => {
        const win = dayWindow(d);
        const wholeClinicBlocks = blockOutsForDate(d).filter(
          (b) => parseBlockTherapyIds(b.therapyIds).length === 0,
        );
        return win.closed || blocksCoverDay(win.open, win.close, wholeClinicBlocks);
      })
    : [];

  const fullClientName = client
    ? `${client.firstName} ${client.lastName ?? ""}`.trim()
    : `${vocab.member} #${appt.clientId}`;

  return (
    <div className={`app-page ${s.page}`}>
      <header className={s.header}>
        <BackLink href="/appointments" label={vocab.bookings} />

        <div className={s.headerRow}>
          <div className={s.identity}>
            <div className={s.titleRow}>
              <h1 className={s.title}>
                {client ? (
                  <Link href={`/clients/${client.id}`} className={s.titleLink}>
                    {fullClientName}
                  </Link>
                ) : (
                  fullClientName
                )}
              </h1>
              <StatusBadge status={appt.status} />
              {deposit.isPartial && (
                <Badge tone="amber" dot>
                  Deposit · {compactEur(deposit.balanceDueEur)} due
                </Badge>
              )}
            </div>

            <div className={s.subtitle}>
              <span>{formatDayWithWeekday(appt.date)}</span>
              <span className={s.dot} aria-hidden>·</span>
              <span>
                {formatTime(appt.startTime)} – {formatTime(appt.endTime)} ({durationMinutes} min)
              </span>
              {therapies.length > 0 && (
                <>
                  <span className={s.dot} aria-hidden>·</span>
                  {therapies.map((t, i) => (
                    <span key={t.id} className={s.therapyInline}>
                      <span
                        className={s.therapySwatch}
                        style={{ background: t.colourHex }}
                        aria-hidden
                      />
                      {t.name}
                      {i < therapies.length - 1 ? "," : ""}
                    </span>
                  ))}
                </>
              )}
            </div>
          </div>

          <div className={s.actions}>
            <StatusActions
              appointmentId={appt.id}
              status={appt.status}
              activePackages={activePackages}
              packageNames={packageNames}
              linkedPackageId={linkedPackageId}
              rescheduleSlot={
                canReschedule ? (
                  <RescheduleDialog
                    appointmentId={appt.id}
                    currentDate={appt.date}
                    currentStartTime={appt.startTime}
                    currentEndTime={appt.endTime}
                    durationMinutes={durationMinutes}
                    therapyIds={therapyIds}
                    clientName={fullClientName}
                    strip={rescheduleStrip}
                    buttonSize="sm"
                  />
                ) : null
              }
            />
          </div>
        </div>
      </header>

      <div className={s.grid}>
        {/* Left main work area */}
        <div className={s.main}>
          {deposit.isPartial && (
            <div className={s.depositCard} role="status" aria-label="Partially paid booking">
              <div className={s.depositRow}>
                <div>
                  <div className={s.depositTitle}>
                    Partially paid — {formatEur(deposit.balanceDueEur)} balance due
                  </div>
                  <div className={s.depositSub}>
                    {formatEur(deposit.paidEur)} deposit paid out of {formatEur(deposit.totalEur)} total.
                  </div>
                </div>
                <CollectBalanceButton
                  appointmentId={appt.id}
                  balanceDueEur={deposit.balanceDueEur}
                />
              </div>
            </div>
          )}

          {client?.medicalNotes?.trim() && (
            <div className={s.medicalCard} role="note" aria-label={`${vocab.member} medical notes`}>
              <div className={s.medicalHead}>
                <span className={s.medicalLabel}>
                  <HeartPulse size={13} aria-hidden />
                  Medical notes
                </span>
                <Link href={`/clients/${client.id}/edit`} className={s.subtleLink}>
                  Edit on profile
                </Link>
              </div>
              <div className={s.medicalBody}>{client.medicalNotes}</div>
            </div>
          )}

          <AppointmentNotesCard
            key={loggedSession?.id ?? "open"}
            appointmentId={appt.id}
            initialNotes={appt.notes ?? ""}
            hasSession={loggedSession !== null}
            initialTherapistNotes={loggedSession?.therapistNotes ?? ""}
            outcomeRating={loggedSession?.outcomeRating ?? null}
          />

          <Card>
            <div className={s.sectionHead}>
              <span className={s.sectionTitle}>
                Other {vocab.bookings.toLowerCase()}
              </span>
              {client && (
                <Link
                  href={`/appointments/new?client=${client.id}`}
                  className={s.subtleLink}
                >
                  <CalendarPlus size={13} aria-hidden />
                  Book follow-up
                </Link>
              )}
            </div>

            {otherAppointments.length === 0 ? (
              <div style={{ fontSize: 13, color: "var(--text-tertiary)" }}>
                First {vocab.booking.toLowerCase()} on record for {fullClientName}.
              </div>
            ) : (
              <div className={s.visitsList}>
                {otherAppointments.map((other) => {
                  const otherNames = parseAppointmentTherapyIds(other.therapyIds)
                    .map((tid) => therapyMap.get(tid)?.name)
                    .filter(Boolean)
                    .join(", ");
                  return (
                    <Link
                      key={other.id}
                      href={`/appointments/${other.id}`}
                      className={s.visitRow}
                    >
                      <div className={s.visitWhen}>
                        <span className={s.visitDate}>{formatDate(other.date)}</span>
                        <span className={s.visitTime}>
                          {formatTime(other.startTime)} – {formatTime(other.endTime)}
                        </span>
                      </div>
                      <span className={s.visitService}>
                        {otherNames || vocab.service}
                      </span>
                      <StatusBadge status={other.status} />
                    </Link>
                  );
                })}
              </div>
            )}
          </Card>
        </div>

        {/* Right compact summary rail */}
        <aside className={s.rail}>
          <Card>
            <div className={s.sectionHead}>
              <span className={s.sectionTitle}>{vocab.booking} summary</span>
            </div>

            <div className={s.kvList}>
              <div className={s.kvRow}>
                <span className={s.kvKey}>Date</span>
                <span className={s.kvVal}>{formatDayWithWeekday(appt.date)}</span>
              </div>
              <div className={s.kvRow}>
                <span className={s.kvKey}>Time</span>
                <span className={s.kvVal}>
                  {formatTime(appt.startTime)} – {formatTime(appt.endTime)}
                </span>
              </div>
              <div className={s.kvRow}>
                <span className={s.kvKey}>Duration</span>
                <span className={s.kvVal}>{durationMinutes} min</span>
              </div>
              <div className={s.kvRow}>
                <span className={s.kvKey}>{vocab.services}</span>
                <span className={s.kvVal} style={{ display: "inline-flex", gap: 6, flexWrap: "wrap", justifyContent: "flex-end" }}>
                  {therapies.length > 0 ? (
                    therapies.map((t) => (
                      <Badge key={t.id} colour={t.colourHex}>
                        {t.name}
                      </Badge>
                    ))
                  ) : (
                    "—"
                  )}
                </span>
              </div>
              <div className={s.kvRow}>
                <span className={s.kvKey}>Total</span>
                <span className={s.kvValStrong}>{formatEur(appt.totalPriceEur)}</span>
              </div>
            </div>

            <div className={s.divider} />

            <div className={s.sectionHead} style={{ marginBottom: 10 }}>
              <span className={s.sectionTitle}>Payment</span>
              {deposit.isPartial ? (
                <Badge tone="amber">Deposit · {compactEur(deposit.balanceDueEur)} due</Badge>
              ) : apptPayments.length > 0 ? (
                <Badge tone="green">Paid in full</Badge>
              ) : (
                <Badge tone="neutral">Pay at clinic</Badge>
              )}
            </div>

            {apptPayments.length === 0 ? (
              <div className={s.unpaidNote}>
                <span>No payment recorded yet</span>
                <span className={s.kvValStrong}>{formatEur(appt.totalPriceEur)}</span>
              </div>
            ) : (
              <div className={s.paymentList}>
                {apptPayments.map((p) => (
                  <div key={p.id} className={s.paymentRow}>
                    <div className={s.paymentLeft}>
                      <div style={{ display: "inline-flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                        <Badge>{p.redemption ? p.redemption.method : p.paymentMethod}</Badge>
                        {p.redemption?.detail && (
                          <span style={{ fontSize: 12.5, color: "var(--text-secondary)" }}>
                            {p.redemption.detail}
                          </span>
                        )}
                      </div>
                      <span className={s.paymentMeta}>
                        {p.notes ? `${p.notes} · ` : ""}Recorded {formatDate(p.createdAt)}
                      </span>
                    </div>
                    <span className={s.paymentAmount}>
                      {p.redemption && !p.amountEur ? "Prepaid" : formatEur(p.amountEur)}
                    </span>
                  </div>
                ))}
              </div>
            )}

            <div className={s.refFooter}>
              <span>Ref #{appt.id}</span>
              <span>Updated {formatDate(appt.updatedAt)}</span>
            </div>
          </Card>

          {client && (
            <Card>
              <div className={s.clientHead}>
                <div className={s.clientAvatar} aria-hidden>
                  {initialsOf(client.firstName, client.lastName)}
                </div>
                <div className={s.clientNameWrap}>
                  <Link href={`/clients/${client.id}`} className={s.clientName}>
                    {fullClientName}
                  </Link>
                  <span className={s.clientSub}>
                    {totalClientBookings <= 1
                      ? `First ${vocab.booking.toLowerCase()}`
                      : `${totalClientBookings} ${vocab.bookings.toLowerCase()} on file`}
                  </span>
                </div>
                <Link href={`/clients/${client.id}`} className={s.subtleLink}>
                  Profile
                  <ArrowUpRight size={13} aria-hidden />
                </Link>
              </div>

              {(client.phone || client.email) && (
                <div className={s.contactList}>
                  {client.phone && (
                    <a href={`tel:${client.phone}`} className={s.contactRow}>
                      <Phone size={13} aria-hidden />
                      <span>{client.phone}</span>
                    </a>
                  )}
                  {client.email && (
                    <a href={`mailto:${client.email}`} className={s.contactRow}>
                      <Mail size={13} aria-hidden />
                      <span>{client.email}</span>
                    </a>
                  )}
                </div>
              )}

              {activePackages.length > 0 && (
                <>
                  <div className={s.divider} />
                  <div className={s.sectionHead} style={{ marginBottom: 8 }}>
                    <span className={s.sectionTitle}>Active {vocab.plans.toLowerCase()}</span>
                  </div>
                  <div className={s.packageList}>
                    {activePackages.map((p) => {
                      const left = Math.max(0, p.totalSessions - p.sessionsUsed);
                      return (
                        <div key={p.id} className={s.packageItem}>
                          <span className={s.packageName}>{p.packageName}</span>
                          <span className={s.packageLeft}>{left} left</span>
                        </div>
                      );
                    })}
                  </div>
                </>
              )}
            </Card>
          )}
        </aside>
      </div>
    </div>
  );
}
