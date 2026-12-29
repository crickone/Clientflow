"use client";

import { useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Check, Landmark, RefreshCw } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/Button";
import {
  disconnectGoCardlessAction,
  refreshGoCardlessAction,
} from "@/app/settings/integrations/gocardless/actions";
import { schemeLabel } from "@/lib/gocardless/model";

export interface GoCardlessSettingsProps {
  configured: boolean;
  platformEnv: "sandbox" | "live" | null;
  connection: {
    organisationId: string;
    creditorName: string | null;
    email: string | null;
    environment: "sandbox" | "live";
    schemes: string[];
    verificationStatus: "successful" | "in_review" | "action_required";
    connectedAt: number;
  } | null;
  activeMandates: number;
  justConnected: boolean;
  error: string | null;
}

const CONNECT_EXISTING = "/api/gocardless/connect?view=login";
const CREATE_NEW = "/api/gocardless/connect?view=signup";

function shortDate(ms: number) {
  return new Date(ms).toLocaleDateString("en-IE", {
    day: "numeric",
    month: "short",
    timeZone: "Europe/Dublin",
  });
}

export function GoCardlessSettings({
  configured,
  platformEnv,
  connection,
  activeMandates,
  justConnected,
  error,
}: GoCardlessSettingsProps) {
  const router = useRouter();
  const pathname = usePathname();
  const [pending, start] = useTransition();
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    if (justConnected) {
      toast.success("GoCardless account connected");
      router.replace(pathname);
    }
  }, [justConnected, pathname, router]);

  function refresh() {
    start(async () => {
      const r = await refreshGoCardlessAction();
      if (!r.ok) toast.error(r.error ?? "Could not check GoCardless status.");
      else toast.success("GoCardless status updated");
      router.refresh();
    });
  }

  function disconnect() {
    start(async () => {
      await disconnectGoCardlessAction();
      toast.success("GoCardless disconnected");
      setConfirming(false);
      router.refresh();
    });
  }

  const badge = !connection
    ? null
    : connection.environment === "sandbox"
      ? { tone: "test", text: "Sandbox mode" }
      : connection.verificationStatus === "successful"
        ? { tone: "good", text: "Collecting Direct Debit" }
        : connection.verificationStatus === "action_required"
          ? { tone: "wait", text: "Verification required" }
          : { tone: "wait", text: "In review" };

  return (
    <div className="stp">
      {error && (
        <div className="stp-alert" role="alert">
          {error}
        </div>
      )}

      <section className="ui-card stp-card">
        {!configured ? (
          <div className="stp-empty">
            <span className="stp-mark" aria-hidden>
              <Landmark size={20} />
            </span>
            <div>
              <h2>GoCardless Partner app is awaiting credentials</h2>
              <p>
                Direct Debit OAuth, SEPA/Bacs Billing Requests, and webhooks are built and ready.
                Add <code>GOCARDLESS_CLIENT_ID</code>, <code>GOCARDLESS_CLIENT_SECRET</code>,{" "}
                <code>GOCARDLESS_WEBHOOK_SECRET</code>, and <code>GOCARDLESS_ENV</code> (<code>sandbox</code> or{" "}
                <code>live</code>) in Railway to enable one-click merchant connections.
              </p>
            </div>
          </div>
        ) : !connection ? (
          <div className="stp-empty">
            <span className="stp-mark" aria-hidden>
              <Landmark size={20} />
            </span>
            <div className="stp-empty-body">
              <h2>Collect recurring memberships by Direct Debit</h2>
              <p>
                Take automated SEPA Core (Ireland EUR) and Bacs (UK GBP) Direct Debit renewals directly
                into your own GoCardless account with lower payment failure rates than cards.
                {platformEnv === "sandbox" ? " Currently running in Sandbox mode for safe testing." : ""}
              </p>
              <div className="stp-connect">
                <a className="btn btn--primary btn--md" href={CONNECT_EXISTING}>
                  Connect your GoCardless account
                </a>
                <span>
                  Already use GoCardless with LegitFit or TeamUp? Sign in to transfer your account with OAuth.
                </span>
              </div>
              <div className="stp-connect">
                <a className="btn btn--secondary btn--md" href={CREATE_NEW}>
                  Create a new GoCardless account
                </a>
                <span>
                  New to GoCardless? Open an account in minutes and connect it straight to Adonis.
                </span>
              </div>
            </div>
          </div>
        ) : (
          <>
            <div className="stp-head">
              <div className="stp-ident">
                <span className="stp-mark" aria-hidden>
                  <Landmark size={18} />
                </span>
                <div>
                  <div className="stp-name">
                    {connection.creditorName || "GoCardless account"}
                    {badge && (
                      <span className="stp-pill" data-tone={badge.tone}>
                        {badge.text}
                      </span>
                    )}
                  </div>
                  <div className="stp-meta">
                    {connection.email ? `${connection.email} · ` : ""}
                    Organisation {connection.organisationId} · Connected {shortDate(connection.connectedAt)}
                  </div>
                </div>
              </div>
              <div className="stp-actions">
                <Button variant="outline" size="sm" onClick={refresh} disabled={pending}>
                  <RefreshCw size={13} />
                  Check status
                </Button>
                {confirming ? (
                  <div style={{ display: "inline-flex", gap: 6 }}>
                    <Button variant="destructive" size="sm" onClick={disconnect} loading={pending}>
                      Confirm disconnect
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => setConfirming(false)} disabled={pending}>
                      Cancel
                    </Button>
                  </div>
                ) : (
                  <Button variant="ghost" size="sm" onClick={() => setConfirming(true)} disabled={pending}>
                    Disconnect
                  </Button>
                )}
              </div>
            </div>

            <div className="stp-steps">
              <div className="stp-step" data-done="true">
                <span className="stp-dot" aria-hidden>
                  <Check size={12} />
                </span>
                <div className="stp-step-body">
                  <strong>GoCardless connected ({connection.environment})</strong>
                  <p>
                    {connection.schemes.length > 0
                      ? `Enabled schemes: ${connection.schemes.map(schemeLabel).join(", ")}.`
                      : "SEPA Core (EUR) and Bacs (GBP) mandates are available once scheme verification completes."}
                  </p>
                </div>
              </div>
              <div className="stp-step" data-done={activeMandates > 0 ? "true" : "false"}>
                <span className="stp-dot" aria-hidden>
                  {activeMandates > 0 ? <Check size={12} /> : null}
                </span>
                <div className="stp-step-body">
                  <strong>
                    {activeMandates > 0
                      ? `${activeMandates} active Direct Debit ${activeMandates === 1 ? "mandate" : "mandates"}`
                      : "Invite members to authorise Direct Debit"}
                  </strong>
                  <p>
                    Open any active membership to copy or email a secure Direct Debit setup link. Existing renewal dates stay anchored so members are never double-billed.
                  </p>
                </div>
                <Link href="/memberships" className="btn btn--outline btn--sm">
                  Open Memberships
                </Link>
              </div>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
