"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";

import { Logo } from "@/components/ui/Logo";
import { PoweredByAdonis } from "./PoweredByAdonis";
import { Button } from "@/components/ui/Button";
import { Input, Label, PasswordInput } from "@/components/ui/Input";
import { requestClientResetAction } from "@/app/app/reset/actions";

export function ClientLoginForm({ logoSrc, businessName }: { logoSrc: string | null; businessName: string }) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<"signin" | "forgot">("signin");
  const [forgotEmail, setForgotEmail] = useState("");
  const [forgotBusy, setForgotBusy] = useState(false);
  const [forgotSent, setForgotSent] = useState(false);

  const [forgotError, setForgotError] = useState<string | null>(null);

  const submitForgot = async (e: React.FormEvent) => {
    e.preventDefault();
    const target = forgotEmail.trim();
    if (!target.includes("@")) {
      setForgotError("Enter the email address you sign in with.");
      return;
    }
    setForgotError(null);
    setForgotBusy(true);
    try {
      await requestClientResetAction(target);
    } finally {
      // Always show the same confirmation so we never reveal whether the email exists.
      setForgotSent(true);
      setForgotBusy(false);
    }
  };

  if (mode === "forgot") {
    return (
      <div style={{ minHeight: "100vh", display: "flex", flexDirection: "column", justifyContent: "center", padding: "0 24px", gap: 26 }}>
        <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 14 }}>
          <Logo src={logoSrc} alt={businessName} height={34} />
          <div style={{ textAlign: "center" }}>
            <div style={{ fontFamily: "var(--font-heading), sans-serif", fontSize: 22, textTransform: "uppercase", color: "var(--text-primary)" }}>Reset password</div>
            <div style={{ fontSize: 13, color: "var(--text-secondary)", marginTop: 4 }}>We&apos;ll email you a link to set a new one</div>
          </div>
        </div>

        {forgotSent ? (
          <div style={{ textAlign: "center", fontSize: 13.5, color: "var(--text-secondary)", lineHeight: 1.6, maxWidth: 340, margin: "0 auto", display: "flex", flexDirection: "column", gap: 12 }}>
            <div>
              If an account exists for <strong>{forgotEmail.trim()}</strong>, we&apos;ve sent a link to reset your password. Check your inbox (and spam).
            </div>
            <button
              type="button"
              onClick={() => { setForgotSent(false); setForgotError(null); }}
              style={{ background: "none", border: "none", color: "var(--accent-ink, var(--accent))", fontSize: 13, cursor: "pointer" }}
            >
              Try a different email
            </button>
          </div>
        ) : (
          <form onSubmit={submitForgot} style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            <div>
              <Label htmlFor="fp-email" srOnly>Email</Label>
              <Input
                id="fp-email"
                type="email"
                value={forgotEmail}
                onChange={(e) => { setForgotEmail(e.target.value); if (forgotError) setForgotError(null); }}
                placeholder="Email"
                autoComplete="email"
                autoFocus
              />
            </div>
            {forgotError && <div style={{ color: "#f87171", fontSize: 13 }}>{forgotError}</div>}
            <Button type="submit" disabled={forgotBusy} style={{ justifyContent: "center", height: 46, marginTop: 4 }}>
              {forgotBusy ? <Loader2 size={16} className="spin" /> : "Email me a reset link"}
            </Button>
          </form>
        )}

        <div style={{ textAlign: "center" }}>
          <button type="button" onClick={() => { setMode("signin"); setForgotSent(false); setForgotError(null); }} style={{ background: "none", border: "none", color: "var(--text-tertiary)", fontSize: 13, cursor: "pointer" }}>
            Back to sign in
          </button>
        </div>
      </div>
    );
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/client-auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim(), password }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error ?? "Login failed.");
      router.push("/app");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Login failed.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ minHeight: "100vh", display: "flex", flexDirection: "column", justifyContent: "center", padding: "0 24px", gap: 26 }}>
      <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 14 }}>
        <Logo src={logoSrc} alt={businessName} height={34} />
        <div style={{ textAlign: "center" }}>
          <div style={{ fontFamily: "var(--font-heading), sans-serif", fontSize: 22, textTransform: "uppercase", color: "var(--text-primary)" }}>Welcome back</div>
          <div style={{ fontSize: 13, color: "var(--text-secondary)", marginTop: 4 }}>
            {businessName ? `Sign in to your ${businessName} app` : "Sign in to your member app"}
          </div>
        </div>
      </div>

      <form onSubmit={submit} style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        <div>
          <Label htmlFor="cl-email" srOnly>Email</Label>
          <Input id="cl-email" type="email" value={email} onChange={(e) => { setEmail(e.target.value); if (error) setError(null); }} placeholder="Email" autoComplete="email" autoFocus />
        </div>
        <div>
          <Label htmlFor="cl-pass" srOnly>Password</Label>
          <PasswordInput id="cl-pass" value={password} onChange={(e) => { setPassword(e.target.value); if (error) setError(null); }} placeholder="Password" autoComplete="current-password" />
        </div>
        {error && <div style={{ color: "#f87171", fontSize: 13 }}>{error}</div>}
        <Button type="submit" loading={busy} style={{ justifyContent: "center", height: 46, marginTop: 4 }}>
          {busy ? <Loader2 size={16} className="spin" /> : "Sign in"}
        </Button>
      </form>

      <div style={{ textAlign: "center", fontSize: 13 }}>
        <button type="button" onClick={() => { setMode("forgot"); setForgotEmail(email); }} style={{ background: "none", border: "none", color: "var(--text-secondary)", fontSize: 13, cursor: "pointer" }}>
          Forgot password?
        </button>
      </div>
      <PoweredByAdonis compact />
    </div>
  );
}
