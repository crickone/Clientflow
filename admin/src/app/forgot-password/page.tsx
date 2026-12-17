"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";

import { Logo } from "@/components/Logo";
import { requestConsoleResetAction } from "./actions";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Console password reset — the console's own page.
 * The token is the same control-plane one; only the journey stays inside the console.
 */
export default function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const trimmed = email.trim();
    if (!EMAIL_RE.test(trimmed)) {
      setError("Enter a valid email address.");
      return;
    }

    setBusy(true);
    try {
      await requestConsoleResetAction(trimmed);
      setSentTo(trimmed);
    } catch {
      setError("Network error — please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="signin">
      <div className="signin-wash" aria-hidden />

      <header className="signin-mark">
        <Logo size={20} />
      </header>

      <div className="signin-body">
        <section className="signin-form">
          <h1>Reset your password</h1>
          <p className="signin-sub">Enter the email you sign in with and we&apos;ll send a one-time reset link.</p>

          {sentTo ? (
            <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
              <p className="signin-sent" role="status">
                If a console account exists for <strong>{sentTo}</strong>, the link is on its way. It expires in two
                hours and works once. Check your spam folder if it does not arrive shortly.
              </p>
              <div>
                <button
                  type="button"
                  className="btn btn--ghost btn--sm"
                  onClick={() => {
                    setSentTo(null);
                    setError(null);
                  }}
                >
                  Try a different email
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={onSubmit} noValidate>
              <input
                className="field"
                type="email"
                autoComplete="username"
                placeholder="Email address"
                aria-label="Email address"
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  if (error) setError(null);
                }}
                disabled={busy}
                required
              />
              {error ? (
                <p className="signin-error" role="alert">
                  {error}
                </p>
              ) : null}
              <button className="signin-go" type="submit" disabled={busy}>
                {busy ? "Sending…" : "Send reset link"}
              </button>
            </form>
          )}

          <Link className="signin-forgot" href="/login">
            Back to sign in
          </Link>
        </section>
      </div>

      <footer className="signin-foot">
        <span>AdonisAgent Platform</span>
        <a href="https://www.adonisagent.ie/">adonisagent.ie</a>
      </footer>
    </main>
  );
}
