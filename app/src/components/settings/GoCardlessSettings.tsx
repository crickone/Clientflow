"use client";

import { useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Check, ExternalLink, Landmark, RefreshCw } from "lucide-react";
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

  const dashboardUrl =
    connection?.environment === "live"
      ? "https://manage.gocardless.com"
      : "https://manage-sandbox.gocardless.com";

  const schemeDetail = !connection
    ? ""
    : connection.schemes.length > 0
      ? `Enabled schemes: ${connection.schemes.map(schemeLabel).join(", ")}.`
      : connection.environment === "sandbox"
        ? "Ready to test SEPA Core (EUR) and Bacs (GBP) mandates in sandbox."
        : "SEPA Core (EUR) and Bacs (GBP) mandates unlock once GoCardless finishes creditor verification.";

  const steps = connection
    ? [
        {
          done: true,
          title: "GoCardless account connected",
          detail: `Connected ${shortDate(connection.connectedAt)} (${connection.environment})`,
          action: null as { href: string; label: string } | null,
        },
        {
          done: connection.environment === "sandbox" || connection.verificationStatus === "successful",
          title:
            connection.environment === "sandbox"
              ? "Sandbox mandate collection ready"
              : connection.verificationStatus === "successful"
                ? "Direct Debit schemes verified"
                : "Finish verification in GoCardless",
          detail: schemeDetail,
          action: null as { href: string; label: string } | null,
        },
        {
          done: activeMandates > 0,
          title:
            activeMandates > 0
              ? `${activeMandates} active Direct Debit ${activeMandates === 1 ? "mandate" : "mandates"}`
              : "Invite members to authorise Direct Debit",
          detail:
            "Open any active membership to copy or email a secure setup link. Existing renewal dates stay anchored so members are never double-billed.",
          action: { href: "/memberships", label: "Open Memberships" },
        },
      ]
    : [];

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
            <header className="stp-head">
              <span className="stp-mark" aria-hidden>
                <Landmark size={20} />
              </span>
              <div className="stp-who">
                <h2>{connection.creditorName || "GoCardless account"}</h2>
                <p>
                  {connection.email ? `${connection.email} · ` : ""}
                  <span className="stp-id">{connection.organisationId}</span>
                </p>
              </div>
              {badge && <span className={`stp-pill is-${badge.tone}`}>{badge.text}</span>}
            </header>

            {connection.environment === "sandbox" && (
              <p className="stp-testnote">
                Sandbox account: members authorise test bank mandates only and no real money moves.
              </p>
            )}

            <ol className="stp-steps">
              {steps.map((s) => (
                <li key={s.title} className="stp-step" data-done={s.done}>
                  <span className="stp-tick" aria-hidden>
                    {s.done && <Check size={13} strokeWidth={3} />}
                  </span>
                  <div className="stp-step-text">
                    <span className="stp-step-title">{s.title}</span>
                    <span className="stp-step-detail">{s.detail}</span>
                  </div>
                  {s.action && (
                    <Link className="stp-step-link" href={s.action.href}>
                      {s.action.label}
                    </Link>
                  )}
                </li>
              ))}
            </ol>

            <footer className="stp-foot">
              <Button variant="secondary" size="sm" onClick={refresh} loading={pending && !confirming}>
                {!(pending && !confirming) && <RefreshCw size={14} />} Check status
              </Button>
              <a
                className="btn btn--ghost btn--sm"
                href={dashboardUrl}
                target="_blank"
                rel="noopener noreferrer"
              >
                GoCardless dashboard <ExternalLink size={13} />
              </a>
              <span className="stp-foot-gap" />
              {confirming ? (
                <span className="stp-confirm">
                  New Direct Debit links will stop working.
                  <Button variant="destructive" size="sm" onClick={disconnect} loading={pending}>
                    Disconnect
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => setConfirming(false)} disabled={pending}>
                    Keep it
                  </Button>
                </span>
              ) : (
                <button type="button" className="stp-disconnect" onClick={() => setConfirming(true)}>
                  Disconnect
                </button>
              )}
            </footer>
          </>
        )}
      </section>

      <section className="stp-section">
        <h3>How Direct Debit renewals work</h3>
        <ol className="stp-flow">
          <li>
            <span className="stp-num">1</span>
            Send a member their secure Direct Debit setup link or let them tap it in the member app.
          </li>
          <li>
            <span className="stp-num">2</span>
            They authorise a SEPA (EUR) or Bacs (GBP) bank mandate once on GoCardless&rsquo;s hosted page.
          </li>
          <li>
            <span className="stp-num">3</span>
            Adonis anchors the subscription to their existing next billing date so nobody is double-billed.
          </li>
          <li>
            <span className="stp-num">4</span>
            Confirmed renewals log straight into Payments &amp; receipts and failed collections flag past due.
          </li>
        </ol>
      </section>
    </div>
  );
}
