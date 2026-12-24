"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Loader2, Lock } from "lucide-react";
import { WalsheLogo } from "@/components/WalsheLogo";

export default function LoginPage() {
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Sign in failed.");
      router.push("/");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Sign in failed.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center p-4 bg-[var(--bg)]">
      <div className="w-full max-w-md panel-hard p-7 space-y-6">
        <div className="corner-index" />
        <div className="space-y-3 border-b border-[var(--hairline)] pb-5">
          <WalsheLogo variant="lockup" className="h-[26px] w-auto" />
          <div className="spec-label flex items-center gap-2">
            <span className="signal-square" />
            <span>Access Control · Search Authority</span>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block spec-label mb-2">Studio Password</label>
            <input
              type="password"
              required
              autoFocus
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter ADMIN_PASSWORD"
              className="input-field"
            />
          </div>

          {error && (
            <div className="p-3 bg-[var(--danger-soft)] border border-[var(--danger)] text-xs text-[var(--danger)] font-mono">
              {error}
            </div>
          )}

          <button type="submit" disabled={loading} className="btn-signal w-full">
            {loading ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Lock className="w-4 h-4" />
            )}
            {loading ? "Authenticating..." : "Enter Workspace"}
          </button>
        </form>
      </div>
    </div>
  );
}
