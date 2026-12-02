import Link from "next/link";
import { ArrowRight } from "lucide-react";

import type { MemberActionCue } from "@/lib/clientapp/biometricCoach";

function toneAccent(tone: MemberActionCue["tone"]): { border: string; bg: string; eyebrow: string } {
  if (tone === "warning") {
    return { border: "var(--warning)", bg: "var(--warning-soft)", eyebrow: "var(--warning)" };
  }
  if (tone === "success") {
    return { border: "var(--success)", bg: "var(--success-soft)", eyebrow: "var(--success)" };
  }
  return { border: "var(--accent-ring)", bg: "var(--accent-soft)", eyebrow: "var(--accent-ink)" };
}

export function BiometricActionsCard({ cues }: { cues: MemberActionCue[] }) {
  if (cues.length === 0) return null;

  return (
    <div style={{ display: "grid", gap: 10 }}>
      {cues.map((c) => {
        const t = toneAccent(c.tone);
        return (
          <Link
            key={c.id}
            href={c.href}
            style={{
              display: "grid",
              gap: 6,
              padding: "14px 16px",
              borderRadius: "var(--radius-lg, 14px)",
              background: "var(--surface-1)",
              border: `1px solid ${t.border}`,
              textDecoration: "none",
              boxShadow: "var(--shadow-1)",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
              <span
                style={{
                  fontFamily: "var(--font-mono), monospace",
                  fontSize: 10.5,
                  letterSpacing: "0.08em",
                  color: t.eyebrow,
                  fontWeight: 600,
                }}
              >
                {c.eyebrow}
              </span>
              <span
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 4,
                  fontSize: 12,
                  fontWeight: 600,
                  color: "var(--accent-ink)",
                }}
              >
                {c.ctaLabel} <ArrowRight size={13} />
              </span>
            </div>
            <div style={{ fontSize: 14.5, fontWeight: 600, color: "var(--text-primary)", lineHeight: 1.3 }}>
              {c.title}
            </div>
            <div style={{ fontSize: 12.5, color: "var(--text-secondary)", lineHeight: 1.45 }}>
              {c.body}
            </div>
          </Link>
        );
      })}
    </div>
  );
}
