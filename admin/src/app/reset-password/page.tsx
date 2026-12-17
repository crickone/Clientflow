"use client";

import Link from "next/link";
import { use, useEffect, useState, type FormEvent } from "react";
import { Eye, EyeOff } from "lucide-react";

import { Logo } from "@/components/Logo";
import { completeConsoleResetAction, verifyConsoleResetAction } from "./actions";

/**
 * Set a new console password from an emailed link.
 *
 * The token is checked before the form renders so an expired or used link says
 * so up front. On success it sends the admin to /login rather than signing them
 * in: `completeUserReset` revokes every existing session.
 */
export default function ResetPasswordPage(props: { searchParams: Promise<{ token?: string }> }) {
  const searchParams = use(props.searchParams);
  const token = searchParams.token ?? "";
  const [state, setState] = useState<
    | { phase: "checking" }
    | { phase: "bad"; reason: "expired" | "used" | "invalid" }
    | { phase: "ready"; email: string }
    | { phase: "done" }
  >({ phase: "checking" });
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!token) {
      setState({ phase: "bad", reason: "invalid" });
      return;
    }
    let live = true;
    void verifyConsoleResetAction(token).then((res) => {
      if (!live) return;
      setState(res.ok ? { phase: "ready", email: res.email } : { phase: "bad", reason: res.reason });
    });
    return () => {
      live = false;
    };
  }, [token]);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (password.length < 8) {
      setError("Password must be at least 8 characters.");
      return;
    }
    if (password !== confirm) {
      setError("Those two passwords do not match.");
      return;
    }

    setBusy(true);
    try {
      const res = await completeConsoleResetAction(token, password);
      if (!res.ok) {
        setError(res.error);
        setBusy(false);
        return;
      }
      setBusy(false);
      setState({ phase: "done" });
    } catch {
      setError("Network error — please try again.");
      setBusy(false);
    }
  }

  const title =
    state.phase === "done"
      ? "Password updated"
      : state.phase === "bad"
        ? state.reason === "used"
          ? "Link already used"
          : state.reason === "expired"
            ? "That link has expired"
            : "Invalid reset link"
        : "Set a new password";

  const lede =
    state.phase === "done"
      ? "All previous sessions have been signed out. You can sign in with your new password now."
      : state.phase === "bad"
        ? state.reason === "used"
          ? "This reset link has already been used. Request a fresh one if you still need to change your password."
          : "Reset links last two hours and work once. Request a fresh link and it will arrive in a moment."
        : state.phase === "ready"
          ? `Choose a new password for ${state.email} (minimum 8 characters).`
          : "Checking your link…";

  return (
    <main className="signin">
      <div className="signin-wash" aria-hidden />

      <header className="signin-mark">
        <Logo size={20} />
      </header>

      <div className="signin-body">
        <section className="signin-form">
          <h1>{title}</h1>
          <p className="signin-sub">{lede}</p>

          {state.phase === "ready" ? (
            <form onSubmit={onSubmit} noValidate>
              <div style={{ position: "relative", marginBottom: 12 }}>
                <input
                  className="field"
                  type={showPassword ? "text" : "password"}
                  autoComplete="new-password"
                  placeholder="New password (8+ characters)"
                  aria-label="New password"
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    if (error) setError(null);
                  }}
                  disabled={busy}
                  required
                  style={{ marginBottom: 0, paddingRight: 48 }}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((s) => !s)}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  style={{
                    position: "absolute",
                    right: 12,
                    top: "50%",
                    transform: "translateY(-50%)",
                    background: "transparent",
                    border: 0,
                    color: "var(--text-tertiary)",
                    cursor: "pointer",
                    padding: 6,
                    display: "grid",
                    placeItems: "center",
                  }}
                >
                  {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                </button>
              </div>
              <input
                className="field"
                type={showPassword ? "text" : "password"}
                autoComplete="new-password"
                placeholder="Confirm new password"
                aria-label="Confirm new password"
                value={confirm}
                onChange={(e) => {
                  setConfirm(e.target.value);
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
                {busy ? "Saving…" : "Save password"}
              </button>
            </form>
          ) : state.phase === "done" ? (
            <Link
              href="/login"
              className="signin-go"
              style={{ display: "block", textAlign: "center", textDecoration: "none" }}
            >
              Sign in
            </Link>
          ) : state.phase === "bad" ? (
            <Link
              href="/forgot-password"
              className="signin-go"
              style={{ display: "block", textAlign: "center", textDecoration: "none" }}
            >
              Request a new link
            </Link>
          ) : null}

          {state.phase !== "done" && (
            <Link className="signin-forgot" href="/login">
              Back to sign in
            </Link>
          )}
        </section>
      </div>

      <footer className="signin-foot">
        <span>AdonisAgent Platform</span>
        <a href="https://www.adonisagent.ie/">adonisagent.ie</a>
      </footer>
    </main>
  );
}
