"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { ArrowRight } from "lucide-react";
import { toast } from "sonner";

import type { MembershipOption } from "@/lib/auth";
import { LogoLoader, finishSwitchLoader } from "@/components/ui/LogoLoader";

export function AccountSelector({
  memberships,
  logos = {},
}: {
  memberships: MembershipOption[];
  /** Small inline logo per business; missing ones show the initial. */
  logos?: Record<number, { src: string; oneColour: boolean } | null>;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [selecting, setSelecting] = useState<number | null>(null);

  function pick(tenantId: number) {
    setSelecting(tenantId);
    const startedAt = Date.now();
    start(async () => {
      try {
        const response = await fetch("/api/auth/select-account", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ tenantId }),
          cache: "no-store",
        });
        if (response.status === 401) {
          window.location.assign("/login");
          return;
        }
        const res = (await response.json().catch(() => ({ ok: false, error: "Could not open account." }))) as
          | { ok: true }
          | { ok: false; error?: string };
        if (!response.ok || !res.ok) {
          toast.error((!res.ok && res.error) || "Could not open account.");
          setSelecting(null);
          return;
        }
        // Hold the branded loader for a full draw cycle, then hard-reload so the
        // root layout renders the chosen tenant's theme/chrome.
        await finishSwitchLoader(startedAt);
      } catch {
        toast.error("Could not reach the server. Try again.");
        setSelecting(null);
      }
    });
  }

  async function signOut() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.replace("/login");
    router.refresh();
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      {selecting !== null && <LogoLoader />}
      {memberships.map((m) => {
        const busy = pending && selecting === m.tenantId;
        return (
          <button
            key={m.tenantId}
            onClick={() => pick(m.tenantId)}
            disabled={pending}
            style={{
              display: "flex",
              alignItems: "center",
              gap: 14,
              width: "100%",
              textAlign: "left",
              background: "var(--surface-2)",
              border: "1px solid var(--hairline)",
              borderRadius: "var(--radius)",
              padding: "14px 16px",
              cursor: pending ? "default" : "pointer",
              opacity: pending && !busy ? 0.5 : 1,
              transition: "border-color 120ms, background 120ms",
            }}
          >
            <span
              style={{
                width: 40,
                height: 40,
                borderRadius: 12,
                background: "var(--bg)",
                overflow: "hidden",
                border: "1px solid var(--hairline)",
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                color: "var(--text-primary)",
                fontSize: 15,
                fontWeight: 500,
                flexShrink: 0,
              }}
            >
              {logos[m.tenantId] ? (
                logos[m.tenantId]!.oneColour ? (
                  <span
                    aria-hidden
                    style={{
                      width: 28,
                      height: 28,
                      backgroundColor: "currentColor",
                      WebkitMaskImage: `url("${logos[m.tenantId]!.src}")`,
                      maskImage: `url("${logos[m.tenantId]!.src}")`,
                      WebkitMaskSize: "contain",
                      maskSize: "contain",
                      WebkitMaskRepeat: "no-repeat",
                      maskRepeat: "no-repeat",
                      WebkitMaskPosition: "center",
                      maskPosition: "center",
                    }}
                  />
                ) : (
                  // eslint-disable-next-line @next/next/no-img-element -- inline data URI, already sized
                  <img src={logos[m.tenantId]!.src} alt="" width={28} height={28} style={{ width: 28, height: 28, objectFit: "contain" }} />
                )
              ) : (
                m.name[0]?.toUpperCase() ?? "?"
              )}
            </span>
            <span style={{ flex: 1, minWidth: 0 }}>
              <span
                style={{
                  display: "block",
                  color: "var(--text-primary)",
                  fontWeight: 500,
                  fontSize: 15,
                }}
              >
                {m.name}
              </span>
              <span
                style={{
                  display: "block",
                  color: "var(--text-tertiary)",
                  fontSize: 12,
                  textTransform: "uppercase",
                  letterSpacing: "0.04em",
                  marginTop: 2,
                }}
              >
                {m.role}
              </span>
            </span>
            <ArrowRight
              size={16}
              strokeWidth={1.75}
              style={{ color: "var(--text-secondary)", flexShrink: 0 }}
            />
            {busy && (
              <span style={{ color: "var(--text-tertiary)", fontSize: 12 }}>
                Opening…
              </span>
            )}
          </button>
        );
      })}

      <button
        onClick={signOut}
        disabled={pending}
        style={{
          alignSelf: "center",
          marginTop: 8,
          background: "none",
          border: "none",
          color: "var(--text-tertiary)",
          fontSize: 13,
          cursor: "pointer",
          fontFamily: "inherit",
        }}
      >
        Sign out
      </button>
    </div>
  );
}
