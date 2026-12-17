"use client";

import { useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CalendarPlus, Check, CreditCard, Dumbbell, Loader2, Send, Sparkles, X } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/Button";
import { assignMembershipAction } from "@/app/memberships/actions";
import { assignWorkoutAction, sendClientLoginEmailAction } from "@/app/clients/appAccessActions";
import type { AssignablePlanOption } from "@/components/clients/ClientAssignMembership";

export interface OnboardingProgramOption {
  id: number;
  title: string;
}

export function ClientOnboardingStrip({
  clientId,
  clientName,
  clientEmail,
  justCreated,
  today,
  clientAppOn,
  hasAppLogin,
  appLoginStatusLabel,
  hasMembership,
  membershipLabel,
  plans,
  workoutOn,
  hasProgram,
  programLabel,
  programs,
  hasBooking,
  bookHref,
  bookLabel,
  bookDoneLabel = "Session booked",
}: {
  clientId: number;
  clientName: string;
  clientEmail: string | null;
  justCreated: boolean;
  today: string;
  clientAppOn: boolean;
  hasAppLogin: boolean;
  appLoginStatusLabel: string;
  hasMembership: boolean;
  membershipLabel: string | null;
  plans: AssignablePlanOption[];
  workoutOn: boolean;
  hasProgram: boolean;
  programLabel: string | null;
  programs: OnboardingProgramOption[];
  hasBooking: boolean;
  bookHref: string;
  bookLabel: string;
  bookDoneLabel?: string;
}) {
  const router = useRouter();
  const storageKey = `adonis_onboard_dismissed:${clientId}`;
  const [visible, setVisible] = useState(justCreated);
  const [openPicker, setOpenPicker] = useState<"membership" | "program" | null>(null);
  const [selectedPlanId, setSelectedPlanId] = useState(plans[0] ? String(plans[0].id) : "");
  const [startDate, setStartDate] = useState(today);
  const [selectedProgramId, setSelectedProgramId] = useState(programs[0] ? String(programs[0].id) : "");
  const [pendingKey, setPendingKey] = useState<string | null>(null);
  const [, start] = useTransition();

  useEffect(() => {
    try {
      const dismissed = window.localStorage.getItem(storageKey) === "1";
      if (justCreated) {
        setVisible(true);
        const url = new URL(window.location.href);
        if (url.searchParams.has("new")) {
          url.searchParams.delete("new");
          window.history.replaceState({}, "", url.pathname + url.search + url.hash);
        }
      } else {
        setVisible(!dismissed);
      }
    } catch {
      setVisible(true);
    }
  }, [storageKey, justCreated]);

  const dismiss = () => {
    setVisible(false);
    try {
      window.localStorage.setItem(storageKey, "1");
    } catch {
      // ignore
    }
  };

  if (!visible) return null;

  const steps: Array<{ key: string; done: boolean }> = [];
  if (clientAppOn) steps.push({ key: "app", done: hasAppLogin });
  if (plans.length > 0 || hasMembership) steps.push({ key: "membership", done: hasMembership });
  if (workoutOn && (programs.length > 0 || hasProgram)) steps.push({ key: "program", done: hasProgram });
  steps.push({ key: "booking", done: hasBooking });

  const doneCount = steps.filter((s) => s.done).length;
  const allDone = steps.length > 0 && doneCount === steps.length;
  const pct = Math.round((doneCount / Math.max(1, steps.length)) * 100);

  const sendInvite = () => {
    if (!clientEmail) {
      toast.error("Add an email address on Edit first.");
      return;
    }
    setPendingKey("app");
    start(async () => {
      const res = await sendClientLoginEmailAction(clientId, clientEmail);
      setPendingKey(null);
      if (res.ok) {
        toast.success(
          res.linkedExisting
            ? `Linked to existing app login & emailed ${res.email ?? clientEmail}.`
            : `Password setup link emailed to ${res.email ?? clientEmail}.`,
        );
        router.refresh();
      } else {
        toast.error(res.error);
      }
    });
  };

  const assignPlan = () => {
    const mid = Number(selectedPlanId);
    if (!mid) return;
    setPendingKey("membership");
    start(async () => {
      const res = await assignMembershipAction(mid, clientId, startDate);
      setPendingKey(null);
      if (res.ok) {
        toast.success("Membership assigned.");
        setOpenPicker(null);
        router.refresh();
      } else {
        toast.error(res.error);
      }
    });
  };

  const assignProg = () => {
    const pid = Number(selectedProgramId);
    if (!pid) return;
    setPendingKey("program");
    start(async () => {
      await assignWorkoutAction(clientId, pid);
      setPendingKey(null);
      toast.success("Starter program assigned.");
      setOpenPicker(null);
      router.refresh();
    });
  };

  return (
    <section
      aria-label="Quick member onboarding"
      style={{
        marginBottom: 18,
        padding: "14px 16px",
        borderRadius: "var(--radius-lg)",
        border: "1px solid color-mix(in srgb, var(--accent) 32%, var(--hairline))",
        background: "linear-gradient(145deg, color-mix(in srgb, var(--accent) 8%, var(--surface-1)), var(--surface-1))",
        display: "flex",
        flexDirection: "column",
        gap: 12,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <span style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", width: 24, height: 24, borderRadius: 7, background: "var(--accent-soft)", color: "var(--accent-ink)" }}>
            <Sparkles size={13} />
          </span>
          <div>
            <div style={{ fontSize: 13.5, fontWeight: 600, color: "var(--text-primary)" }}>
              {allDone ? `${clientName} is fully onboarded` : `Quick setup for ${clientName}`}
            </div>
            <div style={{ fontSize: 11.5, color: "var(--text-secondary)" }}>
              {doneCount} of {steps.length} complete — finish onboarding right here without switching tabs.
            </div>
          </div>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <div style={{ width: 88, height: 5, borderRadius: 999, background: "var(--surface-2)", overflow: "hidden" }}>
            <div style={{ width: `${pct}%`, height: "100%", background: allDone ? "var(--success)" : "var(--accent)", transition: "width 220ms cubic-bezier(0.23, 1, 0.32, 1)" }} />
          </div>
          <button
            type="button"
            onClick={dismiss}
            aria-label="Dismiss onboarding strip"
            style={{ background: "transparent", border: "none", color: "var(--text-tertiary)", cursor: "pointer", padding: 4, display: "inline-flex", borderRadius: 6 }}
          >
            <X size={15} />
          </button>
        </div>
      </div>

      {/* Action chips */}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        {clientAppOn && (
          hasAppLogin ? (
            <DonePill label={appLoginStatusLabel} />
          ) : (
            <StepButton
              icon={pendingKey === "app" ? <Loader2 size={13} className="spin" /> : <Send size={13} />}
              label={clientEmail ? "Email app invite" : "Add email for app"}
              disabled={pendingKey !== null || !clientEmail}
              onClick={sendInvite}
            />
          )
        )}

        {(plans.length > 0 || hasMembership) && (
          hasMembership ? (
            <DonePill label={membershipLabel ?? "Membership active"} />
          ) : (
            <StepButton
              icon={<CreditCard size={13} />}
              label="Assign membership"
              active={openPicker === "membership"}
              onClick={() => setOpenPicker((cur) => (cur === "membership" ? null : "membership"))}
            />
          )
        )}

        {workoutOn && (programs.length > 0 || hasProgram) && (
          hasProgram ? (
            <DonePill label={programLabel ? `Program: ${programLabel}` : "Program assigned"} />
          ) : (
            <StepButton
              icon={<Dumbbell size={13} />}
              label="Assign starter program"
              active={openPicker === "program"}
              onClick={() => setOpenPicker((cur) => (cur === "program" ? null : "program"))}
            />
          )
        )}

        {hasBooking ? (
          <DonePill label={bookDoneLabel} />
        ) : (
          <Link href={bookHref} style={{ textDecoration: "none" }}>
            <span style={stepBtnStyle(false)}>
              <CalendarPlus size={13} />
              <span>{bookLabel}</span>
            </span>
          </Link>
        )}
      </div>

      {/* Inline quick-assign membership bar */}
      {openPicker === "membership" && plans.length > 0 && (
        <div
          style={{
            display: "flex",
            gap: 8,
            flexWrap: "wrap",
            alignItems: "center",
            padding: "10px 12px",
            borderRadius: "var(--radius)",
            background: "var(--surface-2)",
            border: "1px solid var(--hairline)",
          }}
        >
          <select
            aria-label="Membership plan"
            value={selectedPlanId}
            onChange={(e) => setSelectedPlanId(e.target.value)}
            style={inlineSelect}
          >
            {plans.map((p) => (
              <option key={p.id} value={String(p.id)}>
                {p.name} (€{(p.priceCents / 100).toLocaleString("en-IE", { maximumFractionDigits: 2 })})
              </option>
            ))}
          </select>
          <input
            type="date"
            aria-label="Start date"
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
            style={{ ...inlineSelect, maxWidth: 155 }}
          />
          <Button size="sm" onClick={assignPlan} disabled={pendingKey !== null}>
            {pendingKey === "membership" ? "Assigning…" : "Assign"}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setOpenPicker(null)}>
            Cancel
          </Button>
        </div>
      )}

      {/* Inline quick-assign program bar */}
      {openPicker === "program" && programs.length > 0 && (
        <div
          style={{
            display: "flex",
            gap: 8,
            flexWrap: "wrap",
            alignItems: "center",
            padding: "10px 12px",
            borderRadius: "var(--radius)",
            background: "var(--surface-2)",
            border: "1px solid var(--hairline)",
          }}
        >
          <select
            aria-label="Starter workout program"
            value={selectedProgramId}
            onChange={(e) => setSelectedProgramId(e.target.value)}
            style={inlineSelect}
          >
            {programs.map((p) => (
              <option key={p.id} value={String(p.id)}>
                {p.title}
              </option>
            ))}
          </select>
          <Button size="sm" onClick={assignProg} disabled={pendingKey !== null}>
            {pendingKey === "program" ? "Assigning…" : "Assign program"}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setOpenPicker(null)}>
            Cancel
          </Button>
        </div>
      )}
    </section>
  );
}

function DonePill({ label }: { label: string }) {
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 6,
        padding: "6px 11px",
        borderRadius: 999,
        background: "color-mix(in srgb, var(--success) 13%, transparent)",
        border: "1px solid color-mix(in srgb, var(--success) 32%, transparent)",
        color: "var(--success)",
        fontSize: 12.5,
        fontWeight: 600,
      }}
    >
      <Check size={13} strokeWidth={2.6} />
      <span>{label}</span>
    </span>
  );
}

function StepButton({
  icon,
  label,
  active = false,
  disabled = false,
  onClick,
}: {
  icon: React.ReactNode;
  label: string;
  active?: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      style={{ ...stepBtnStyle(active), opacity: disabled ? 0.5 : 1, cursor: disabled ? "not-allowed" : "pointer" }}
    >
      {icon}
      <span>{label}</span>
    </button>
  );
}

function stepBtnStyle(active: boolean): React.CSSProperties {
  return {
    display: "inline-flex",
    alignItems: "center",
    gap: 6,
    padding: "6px 12px",
    borderRadius: 999,
    border: `1px solid ${active ? "var(--accent)" : "var(--field-border)"}`,
    background: active ? "var(--accent-soft)" : "var(--surface-2)",
    color: active ? "var(--accent-ink)" : "var(--text-primary)",
    fontSize: 12.5,
    fontWeight: 500,
    fontFamily: "inherit",
    cursor: "pointer",
  };
}

const inlineSelect: React.CSSProperties = {
  flex: "1 1 200px",
  background: "var(--field-bg)",
  border: "1px solid var(--field-border)",
  borderRadius: "var(--radius)",
  padding: "7px 10px",
  color: "var(--text-primary)",
  fontSize: 13,
  fontFamily: "inherit",
};
