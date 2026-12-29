"use client";

import Link from "next/link";
import { useState } from "react";
import { ArrowRight, Send } from "lucide-react";

import type { ConciergeReply } from "@/lib/clientapp/conciergeModel";
import type { SchedulingMode } from "@/lib/scheduling/mode";

interface Turn {
  id: number;
  role: "member" | "assistant";
  text: string;
  links?: ConciergeReply["links"];
}

const GYM_QUICK_PROMPTS = [
  "How many sessions do I have left?",
  "When is my next class?",
  "How is my recovery and InBody progress?",
  "Where are my receipts?",
];

const CLINIC_QUICK_PROMPTS = [
  "How many credits do I have left?",
  "When is my next appointment?",
  "How do I book a session?",
  "Where are my receipts?",
];

const HYBRID_QUICK_PROMPTS = [
  "When is my next class or recovery session?",
  "How many credits do I have left?",
  "How is my recovery and InBody progress?",
  "Where are my receipts?",
];

export function ClientConciergeView({
  businessName,
  firstName,
  initialPrompt = "",
  schedulingMode = "timetable",
}: {
  businessName: string;
  firstName: string;
  initialPrompt?: string;
  schedulingMode?: SchedulingMode;
}) {
  const quickPrompts =
    schedulingMode === "hybrid"
      ? HYBRID_QUICK_PROMPTS
      : schedulingMode === "appointments"
        ? CLINIC_QUICK_PROMPTS
        : GYM_QUICK_PROMPTS;
  const [turns, setTurns] = useState<Turn[]>([
    {
      id: 1,
      role: "assistant",
      text: `Hi ${firstName || "there"}. Ask me anytime about your bookings, remaining session credits, membership, receipts or recovery metrics at ${businessName}.`,
    },
  ]);
  const [input, setInput] = useState(initialPrompt);
  const [busy, setBusy] = useState(false);

  async function ask(question: string) {
    const clean = question.trim();
    if (!clean || busy) return;
    setInput("");
    setBusy(true);
    const userId = Date.now();
    setTurns((prev) => [...prev, { id: userId, role: "member", text: clean }]);

    try {
      const res = await fetch("/api/app/concierge", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: clean }),
      });
      const json = (await res.json().catch(() => null)) as
        | { ok: true; reply: ConciergeReply }
        | { ok: false; error?: string }
        | null;
      if (!res.ok || !json || !json.ok) {
        setTurns((prev) => [
          ...prev,
          { id: userId + 1, role: "assistant", text: json && !json.ok && json.error ? json.error : "Could not check right now. Please try again." },
        ]);
        return;
      }
      setTurns((prev) => [
        ...prev,
        { id: userId + 1, role: "assistant", text: json.reply.answer, links: json.reply.links },
      ]);
    } catch {
      setTurns((prev) => [
        ...prev,
        { id: userId + 1, role: "assistant", text: "Connection interrupted. Please try again in a moment." },
      ]);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ display: "grid", gap: 14 }}>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
        {quickPrompts.map((q) => (
          <button
            key={q}
            type="button"
            disabled={busy}
            onClick={() => ask(q)}
            style={{
              padding: "7px 12px",
              borderRadius: 999,
              border: "1px solid var(--hairline-strong)",
              background: "var(--surface-1)",
              color: "var(--text-secondary)",
              fontSize: 12.5,
              cursor: "pointer",
            }}
          >
            {q}
          </button>
        ))}
      </div>

      <div style={{ display: "grid", gap: 10 }}>
        {turns.map((t) => (
          <div
            key={t.id}
            style={{
              justifySelf: t.role === "member" ? "end" : "start",
              maxWidth: "90%",
              padding: "11px 14px",
              borderRadius: 14,
              background: t.role === "member" ? "var(--accent)" : "var(--surface-1)",
              color: t.role === "member" ? "var(--accent-contrast)" : "var(--text-primary)",
              border: t.role === "member" ? "none" : "1px solid var(--hairline)",
              fontSize: 13.5,
              lineHeight: 1.5,
              display: "grid",
              gap: 8,
            }}
          >
            <div>{t.text}</div>
            {t.links && t.links.length > 0 && (
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                {t.links.map((l) => (
                  <Link
                    key={l.href + l.label}
                    href={l.href}
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 4,
                      padding: "5px 10px",
                      borderRadius: 999,
                      background: "var(--accent-soft)",
                      color: "var(--accent-ink)",
                      fontSize: 12,
                      fontWeight: 600,
                      textDecoration: "none",
                    }}
                  >
                    {l.label} <ArrowRight size={12} />
                  </Link>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          ask(input);
        }}
        style={{
          display: "flex",
          gap: 8,
          padding: 6,
          borderRadius: 14,
          background: "var(--surface-1)",
          border: "1px solid var(--hairline-strong)",
        }}
      >
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Ask about credits, bookings or recovery..."
          maxLength={500}
          style={{
            flex: 1,
            minWidth: 0,
            border: "none",
            background: "transparent",
            padding: "8px 10px",
            fontSize: 14,
            color: "var(--text-primary)",
            outline: "none",
          }}
        />
        <button
          type="submit"
          disabled={busy || !input.trim()}
          aria-label="Send question"
          style={{
            width: 38,
            height: 38,
            borderRadius: 10,
            border: "none",
            background: "var(--accent)",
            color: "var(--accent-contrast)",
            display: "inline-grid",
            placeItems: "center",
            cursor: busy ? "wait" : "pointer",
            opacity: !input.trim() ? 0.5 : 1,
          }}
        >
          <Send size={16} />
        </button>
      </form>
    </div>
  );
}
