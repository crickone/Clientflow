"use client";

import { useEffect, useState } from "react";

import { liveBuild } from "@/components/system/UpdateWatcher";
import { looksLikeStaleDeploy, shouldAutoReload } from "@/lib/staleBuildModel";

/**
 * Last resort: the root layout itself failed (for instance a sidebar action on
 * a tab left open across a deploy), so app stylesheets may not be available.
 * Kept self-contained, with automatic one-shot reload when the failure is a
 * stale client build.
 */
export default function GlobalError({
  error,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const [reloading, setReloading] = useState(false);

  useEffect(() => {
    console.error(error);
    let cancelled = false;
    void (async () => {
      const live = await liveBuild();
      let reloadedFor: string | null = null;
      try {
        reloadedFor = sessionStorage.getItem("adonis_reloaded_for");
      } catch {
        /* storage blocked */
      }
      const stale = shouldAutoReload({
        pageBuild: window.__adonisBuild ?? null,
        liveBuild: live,
        reloadedFor,
      });
      if (
        cancelled ||
        !(stale || (looksLikeStaleDeploy(error?.message) && live && reloadedFor !== live))
      ) {
        return;
      }
      try {
        sessionStorage.setItem("adonis_reloaded_for", live ?? "");
      } catch {
        /* storage blocked */
      }
      setReloading(true);
      window.location.reload();
    })();
    return () => {
      cancelled = true;
    };
  }, [error]);

  return (
    <html lang="en">
      <body
        style={{
          margin: 0,
          minHeight: "100vh",
          display: "grid",
          placeItems: "center",
          background: "#0b0b0c",
          color: "#f2f2f0",
          fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
        }}
      >
        <div style={{ maxWidth: 420, padding: 32, textAlign: "center" }}>
          <h1 style={{ fontSize: 24, fontWeight: 600, margin: "0 0 10px" }}>
            {reloading ? "Adonis was just updated" : "AdonisAgent didn\u2019t load"}
          </h1>
          <p style={{ color: "#a1a1a6", lineHeight: 1.5, margin: "0 0 24px" }}>
            {reloading
              ? "Loading the new version..."
              : "Something went wrong on our side. Reloading usually clears it."}
          </p>
          {!reloading && (
            <button
              type="button"
              onClick={() => window.location.reload()}
              style={{
                height: 40,
                padding: "0 20px",
                borderRadius: 999,
                border: 0,
                background: "#f2f2f0",
                color: "#0b0b0c",
                font: "inherit",
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
              Reload
            </button>
          )}
          {!reloading && error?.digest ? (
            <p style={{ marginTop: 20, fontSize: 12, color: "#6e6e73" }}>
              Reference {error.digest}
            </p>
          ) : null}
        </div>
      </body>
    </html>
  );
}
