"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { Eye, EyeOff } from "lucide-react";

import { Logo } from "@/components/Logo";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Console sign-in.
 *
 * The page is the surface: wordmark pinned top-left, one centred column for
 * the form, a quiet line at the foot. forgot-password and reset-password share
 * the same layout (the .signin classes in globals.css).
 */
export default function LoginPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const trimmedEmail = email.trim();
    if (!EMAIL_RE.test(trimmedEmail)) {
      setError("Enter a valid email address.");
      return;
    }
    if (!password) {
      setError("Enter your password.");
      return;
    }

    setBusy(true);
    try {
      const res = await fetch("/api/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: trimmedEmail, password }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(data.error ?? "Sign-in failed");
        setBusy(false);
        return;
      }
      window.location.href = "/";
    } catch {
      setError("Network error — please try again.");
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
          <h1>Welcome back</h1>
          <p className="signin-sub">Sign in to the AdonisAgent platform console.</p>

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
            <div style={{ position: "relative", marginBottom: 12 }}>
              <input
                className="field"
                type={showPassword ? "text" : "password"}
                autoComplete="current-password"
                placeholder="Password"
                aria-label="Password"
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

            {error ? (
              <p className="signin-error" role="alert">
                {error}
              </p>
            ) : null}

            <button className="signin-go" type="submit" disabled={busy}>
              {busy ? "Signing in…" : "Continue"}
            </button>
          </form>

          <Link className="signin-forgot" href="/forgot-password">
            Forgot your password?
          </Link>

          <p className="signin-note">
            Platform admins only. Business owners sign in at{" "}
            <a href="https://app.adonisagent.ie">app.adonisagent.ie</a>.
          </p>
        </section>
      </div>

      <footer className="signin-foot">
        <span>AdonisAgent Platform</span>
        <a href="https://www.adonisagent.ie/">adonisagent.ie</a>
      </footer>
    </main>
  );
}
