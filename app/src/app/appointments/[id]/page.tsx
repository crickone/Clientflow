import Link from "next/link";
import { notFound } from "next/navigation";
import { Calendar, Clock, HeartPulse, Receipt, User } from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import { Card, CardLabel } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { StatusActions } from "@/components/appointments/StatusActions";
import { RescheduleDialog } from "@/components/appointments/RescheduleDialog";
import { AppointmentNotesCard } from "@/components/appointments/AppointmentNotesCard";
import { appointmentDurationMinutes } from "@/lib/appointments/lifecycle";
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
import { eq } from "drizzle-orm";
import { formatDate, formatEur, formatTime } from "@/lib/utils";
import { getVenueType } from "@/lib/settings";
import { getVocab } from "@/lib/vocabulary";

export const dynamic = "force-dynamic";

export default async function AppointmentDetail(
  props: {
    params: Promise<{ id: string }>;
  }
) {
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
  const therapyIds: number[] = JSON.parse(appt.therapyIds || "[]");
  const therapies = therapyIds
    .map((id) => therapyMap.get(id))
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

  const linkedPackageId =
    apptPayments.find((p) => p.paymentMethod === "package" && p.packageId != null)?.packageId ?? null;

  const today = new Date().toISOString().slice(0, 10);
  const clientPackages = await listPackagesForClient(appt.clientId);
  const activePackages = clientPackages.filter(
    (p) =>
      p.id === linkedPackageId ||
      (p.expiryDate >= today && p.sessionsUsed < p.totalSessions),
  );
  const packageNames = new Map(
    activePackages.map((p) => [
      p.id,
      `${p.packageName} (${p.sessionsUsed}/${p.totalSessions})`,
    ]),
  );

  const canReschedule = appt.status !== "cancelled" && appt.status !== "completed";
  const durationMinutes = appointmentDurationMinutes(appt.startTime, appt.endTime);
  const dublinToday = dublinDay(Date.now());
  const rescheduleStrip = canReschedule
    ? dayStrip(stripStart(dublinToday, appt.date, STRIP_DAYS), STRIP_DAYS, (d) => {
        const win = dayWindow(d);
        const wholeClinicBlocks = blockOutsForDate(d).filter(
          (b) => parseBlockTherapyIds(b.therapyIds).length === 0,
        );
        return win.closed || blocksCoverDay(win.open, win.close, wholeClinicBlocks);
      })
    : [];

  return (
    <div className="app-page">
      <PageHeader
        back={{ href: "/appointments", label: vocab.bookings }}
        eyebrow={`${vocab.booking} #${appt.id}`}
        title={`${formatDate(appt.date)}`}
        subtitle={`${formatTime(appt.startTime)} — ${formatTime(appt.endTime)}`}
        actions={
          canReschedule ? (
            <RescheduleDialog
              appointmentId={appt.id}
              currentDate={appt.date}
              currentStartTime={appt.startTime}
              currentEndTime={appt.endTime}
              durationMinutes={durationMinutes}
              therapyIds={therapyIds}
              clientName={client ? `${client.firstName} ${client.lastName}`.trim() : null}
              strip={rescheduleStrip}
            />
          ) : undefined
        }
      />

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))",
          gap: 20,
          alignItems: "start",
          marginBottom: 24,
        }}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
          <Card>
            <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 16 }}>
              <StatusBadge status={appt.status} />
              <span style={{ color: "var(--text-tertiary)", fontSize: 12 }}>
                Updated {formatDate(appt.updatedAt)}
              </span>
            </div>

            <Row icon={<User size={14} />} label={vocab.member}>
              {client ? (
                <Link
                  href={`/clients/${client.id}`}
                  style={{ color: "var(--text-primary)", fontWeight: 500 }}
                >
                  {client.firstName} {client.lastName}
                </Link>
              ) : (
                "—"
              )}
            </Row>
            <Row icon={<Calendar size={14} />} label="Date">
              {formatDate(appt.date)}
            </Row>
            <Row icon={<Clock size={14} />} label="Time">
              {formatTime(appt.startTime)} – {formatTime(appt.endTime)}
            </Row>
            <Row icon={<Receipt size={14} />} label="Price">
              {formatEur(appt.totalPriceEur)}
            </Row>

            <div style={{ marginTop: 16 }}>
              <div
                style={{
                  fontSize: 11,
                  color: "var(--text-tertiary)",
                  letterSpacing: "0.1em",
                  textTransform: "uppercase",
                  marginBottom: 8,
                  fontWeight: 500,
                }}
              >
                {vocab.services}
              </div>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                {therapies.map((t) => (
                  <Badge key={t.id} colour={t.colourHex}>
                    {t.name}
                  </Badge>
                ))}
              </div>
            </div>
          </Card>

          {client?.medicalNotes?.trim() && (
            <Card
              style={{
                borderColor: "color-mix(in srgb, var(--warning, #f59e0b) 40%, var(--hairline))",
                background: "color-mix(in srgb, var(--warning, #f59e0b) 6%, var(--surface-1))",
              }}
            >
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 10,
                  marginBottom: 8,
                }}
              >
                <span
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 6,
                    fontSize: 11,
                    letterSpacing: "0.08em",
                    textTransform: "uppercase",
                    fontWeight: 600,
                    color: "var(--warning, #f59e0b)",
                  }}
                >
                  <HeartPulse size={13} />
                  {vocab.member} medical notes
                </span>
                <Link
                  href={`/clients/${client.id}/edit`}
                  style={{ fontSize: 12, color: "var(--text-tertiary)" }}
                >
                  Edit on profile
                </Link>
              </div>
              <div
                style={{
                  color: "var(--text-primary)",
                  fontSize: 13.5,
                  lineHeight: 1.55,
                  whiteSpace: "pre-wrap",
                }}
              >
                {client.medicalNotes}
              </div>
            </Card>
          )}
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
          <Card>
            <CardLabel>Status</CardLabel>
            <StatusActions
              appointmentId={appt.id}
              status={appt.status}
              activePackages={activePackages}
              packageNames={packageNames}
              linkedPackageId={linkedPackageId}
            />
          </Card>

          <AppointmentNotesCard
            key={loggedSession?.id ?? "open"}
            appointmentId={appt.id}
            initialNotes={appt.notes ?? ""}
            hasSession={loggedSession !== null}
            initialTherapistNotes={loggedSession?.therapistNotes ?? ""}
            outcomeRating={loggedSession?.outcomeRating ?? null}
          />
        </div>
      </div>

      {apptPayments.length === 0 ? (
        <Card>
          <CardLabel>Payment</CardLabel>
          <div style={{ color: "var(--text-tertiary)", fontSize: 14 }}>
            No payments recorded.
          </div>
        </Card>
      ) : (
        <div>
          <CardLabel>Payment</CardLabel>
          <div className="dt-wrap">
            <table className="dt">
              <thead>
                <tr>
                  <th>Method</th>
                  <th className="dt-num">Amount</th>
                  <th>Recorded</th>
                </tr>
              </thead>
              <tbody>
                {apptPayments.map((p) => (
                  <tr key={p.id}>
                    <td>
                      <Badge>{p.redemption ? p.redemption.method : p.paymentMethod}</Badge>
                      {p.redemption?.detail ? (
                        <span style={{ color: "var(--text-secondary)", marginLeft: 8 }}>{p.redemption.detail}</span>
                      ) : null}
                    </td>
                    {/* A prepaid session or voucher takes nothing today: the money was counted when it was bought (see the detail). */}
                    <td className="dt-num">{p.redemption && !p.amountEur ? "Prepaid" : formatEur(p.amountEur)}</td>
                    <td>{formatDate(p.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

function Row({
  icon,
  label,
  children,
}: {
  icon: React.ReactNode;
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div
      style={{
        display: "grid",
        gridTemplateColumns: "120px 1fr",
        alignItems: "center",
        padding: "10px 0",
        borderBottom: "1px solid var(--hairline)",
        fontSize: 14,
      }}
    >
      <div
        style={{
          color: "var(--text-tertiary)",
          fontSize: 12,
          letterSpacing: "0.06em",
          textTransform: "uppercase",
          fontWeight: 500,
          display: "inline-flex",
          gap: 8,
          alignItems: "center",
        }}
      >
        {icon} {label}
      </div>
      <div style={{ color: "var(--text-primary)" }}>{children}</div>
    </div>
  );
}
