"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight, CheckCircle2, Sparkles, X } from "lucide-react";

export interface DayOneWelcomeProps {
  storageKey: string;
  businessName: string;
  firstName: string;
  /** Explicitly arrived from password setup (/app?welcome=1). */
  justActivated: boolean;
  /** Ready items already configured for this member. */
  readyItems: string[];
  primaryAction: {
    label: string;
    href: string;
  };
  secondaryAction?: {
    label: string;
    href: string;
  } | null;
}

export function DayOneWelcomeCard({
  storageKey,
  businessName,
  firstName,
  justActivated,
  readyItems,
  primaryAction,
  secondaryAction = null,
}: DayOneWelcomeProps) {
  const [visible, setVisible] = useState(justActivated);

  useEffect(() => {
    try {
      const dismissed = window.localStorage.getItem(storageKey) === "1";
      if (justActivated) {
        setVisible(true);
        // Clean ?welcome=1 from the URL without triggering a re-render so reload respects dismissal.
        const url = new URL(window.location.href);
        if (url.searchParams.has("welcome")) {
          url.searchParams.delete("welcome");
          window.history.replaceState({}, "", url.pathname + url.search + url.hash);
        }
      } else {
        setVisible(!dismissed);
      }
    } catch {
      setVisible(true);
    }
  }, [storageKey, justActivated]);

  const dismiss = () => {
    setVisible(false);
    try {
      window.localStorage.setItem(storageKey, "1");
    } catch {
      // ignore storage errors in private mode
    }
  };

  if (!visible) return null;

  const name = firstName.trim();

  return (
    <section
      className="pk-magic-card pk-welcome-card"
      aria-label="Welcome to your member app"
    >
      <div className="pk-magic-sheen" aria-hidden />
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 10 }}>
        <div style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 11, fontWeight: 700, letterSpacing: "0.12em", textTransform: "uppercase", color: "var(--accent-ink)" }}>
          <Sparkles size={13} aria-hidden />
          <span>Day 1 · {businessName}</span>
        </div>
        <button
          type="button"
          onClick={dismiss}
          aria-label="Dismiss welcome card"
          style={{
            background: "transparent",
            border: "none",
            color: "var(--text-tertiary)",
            cursor: "pointer",
            padding: 4,
            margin: "-4px -4px 0 0",
            borderRadius: 8,
            display: "inline-flex",
          }}
        >
          <X size={16} />
        </button>
      </div>

      <div style={{ display: "grid", gap: 5 }}>
        <h2 style={{ margin: 0, fontSize: 22, fontWeight: 800, lineHeight: 1.15, letterSpacing: "-0.02em", color: "var(--text-primary)" }}>
          {name ? `You're in, ${name}.` : "You're all set."}
        </h2>
        <p style={{ margin: 0, fontSize: 13.5, lineHeight: 1.5, color: "var(--text-secondary)" }}>
          Your account is live and everything is linked to your profile at {businessName}.
        </p>
      </div>

      {readyItems.length > 0 && (
        <ul style={{ margin: 0, padding: 0, listStyle: "none", display: "grid", gap: 7 }}>
          {readyItems.map((item) => (
            <li
              key={item}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 8,
                fontSize: 13,
                color: "var(--text-primary)",
                fontWeight: 500,
              }}
            >
              <CheckCircle2 size={15} style={{ color: "var(--success)", flexShrink: 0 }} aria-hidden />
              <span>{item}</span>
            </li>
          ))}
        </ul>
      )}

      <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 2 }}>
        <Link href={primaryAction.href} onClick={dismiss} className="pk-magic-cta">
          <span>{primaryAction.label}</span>
          <ArrowRight size={16} aria-hidden />
        </Link>
        {secondaryAction && (
          <Link
            href={secondaryAction.href}
            onClick={dismiss}
            style={{
              textAlign: "center",
              fontSize: 12.5,
              fontWeight: 600,
              color: "var(--text-secondary)",
              textDecoration: "none",
              padding: "4px 0",
            }}
          >
            {secondaryAction.label}
          </Link>
        )}
      </div>
    </section>
  );
}
