// app/src/components/clientapp/MyProgramCard.tsx
import Link from "next/link";

import { liveEnrolment, planFor } from "@/lib/programs/enrolments";
import { sessionMinutes } from "@/lib/programs/outline";
import { weekLabel } from "@/lib/programs/planner";
import { openSession } from "@/lib/workoutLog";
import { PkCard, SessionTable } from "@/components/clientapp/programs/kit";
import { StartProgramSessionButton } from "@/components/clientapp/StartProgramSessionButton";
import { QuickSkipButton } from "@/components/clientapp/QuickSkipButton";

/**
 * The member's DIY program and its next session.
 * "full" (Workouts): crisp dark/light card with the day name, estimated duration,
 * inline 1-tap Skip button (with 5.5s Undo), prescribed sets table, and Start CTA.
 * "line" (Home): one compact row with Start button.
 */
export function MyProgramCard({ clientId, variant = "full" }: { clientId: number; variant?: "full" | "line" }) {
  const view = liveEnrolment(clientId);
  if (!view || view.status !== "active") return null;
  const plan = planFor(view);
  const open = openSession(clientId);
  const inProgress = !!open && open.enrolmentId === view.id;
  const week = weekLabel(view.template, view.state);

  if (variant === "line") {
    return (
      <div className="pk-row pk-row--quiet">
        <Link href="/app/programs/mine" className="pk-linkrow" style={{ flex: 1, minWidth: 0 }}>
          <span>{plan ? `${plan.dayName} · ${week}` : view.template.name}</span>
        </Link>
        {plan ? (
          <StartProgramSessionButton label={inProgress ? "Continue" : "Start"} compact />
        ) : (
          <Link href="/app/programs/mine" className="pk-ghost">
            See program
          </Link>
        )}
      </div>
    );
  }

  return (
    <PkCard>
      <div className="pk-row" style={{ alignItems: "flex-start" }}>
        <div style={{ display: "grid", gap: 3, minWidth: 0 }}>
          <span className="la-mono" style={{ fontSize: 10.5, textTransform: "uppercase", letterSpacing: "0.07em", color: "var(--text-tertiary)" }}>
            {view.template.name} · {week}
          </span>
          <h2 className="la-display" style={{ margin: 0, fontSize: 22, color: "var(--text-primary)" }}>
            {plan ? plan.dayName : "Program finished"}
          </h2>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
          {plan && !inProgress && (
            <QuickSkipButton target={{ kind: "program" }} variant="compact" label="Skip" />
          )}
          <Link
            href="/app/programs/mine"
            className="la-press"
            style={{
              display: "inline-flex",
              alignItems: "center",
              height: 32,
              padding: "0 10px",
              borderRadius: 8,
              border: "1px solid var(--hairline)",
              color: "var(--text-secondary)",
              fontSize: 12,
              fontWeight: 500,
              textDecoration: "none",
            }}
          >
            Details
          </Link>
        </div>
      </div>
      {plan ? (
        <>
          <span className="la-mono" style={{ fontSize: 11.5, color: "var(--text-tertiary)" }}>
            About {sessionMinutes(view.template)} min
          </span>
          <SessionTable exercises={plan.exercises} unit={view.unit} />
          <StartProgramSessionButton label={inProgress ? "Continue session" : "Start session"} tall />
        </>
      ) : (
        <Link href="/app/programs/mine" className="pk-ghost">
          {view.assignedBy ? "Block finished. Your coach will set what comes next." : "Program done. Enter your new max to run it again."}
        </Link>
      )}
    </PkCard>
  );
}
