"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Play } from "lucide-react";
import { toast } from "sonner";

import { startCircuitAction } from "@/app/app/actions";

export function StartCircuitButton({ circuitId, label = "Start" }: { circuitId: number; label?: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  const onClick = async () => {
    setBusy(true);
    const res = await startCircuitAction(circuitId);
    setBusy(false);
    if (!res.ok) {
      toast.error(res.error);
      if (res.inProgressId) router.push(`/app/workouts/log/${res.inProgressId}`);
      return;
    }
    router.push(`/app/workouts/log/${res.sessionId}`);
  };

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={busy}
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 5,
        padding: "6px 11px",
        borderRadius: 999,
        border: "none",
        background: "var(--text-primary)",
        color: "var(--surface-1)",
        fontSize: 12,
        fontWeight: 600,
        cursor: busy ? "wait" : "pointer",
        opacity: busy ? 0.6 : 1,
        flexShrink: 0,
      }}
    >
      <Play size={11} fill="currentColor" aria-hidden />
      {busy ? "Starting…" : label}
    </button>
  );
}
