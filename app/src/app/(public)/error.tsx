"use client";

import { useEffect } from "react";

export default function PublicError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <main
      style={{
        minHeight: "100vh",
        display: "grid",
        placeItems: "center",
        padding: "32px 20px",
        background: "#fafaf8",
        color: "#141413",
        fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
      }}
    >
      <div style={{ maxWidth: 420, textAlign: "center" }}>
        <p style={{ margin: "0 0 10px", fontSize: 12, letterSpacing: "0.18em", textTransform: "uppercase", opacity: 0.55 }}>
          Temporary error
        </p>
        <h1 style={{ margin: "0 0 10px", fontSize: 26, fontWeight: 600, letterSpacing: "-0.02em" }}>
          This page didn&apos;t load
        </h1>
        <p style={{ margin: "0 0 24px", fontSize: 15, lineHeight: 1.6, opacity: 0.7 }}>
          Please try again in a moment.
        </p>
        <button
          type="button"
          onClick={() => reset()}
          style={{
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            minHeight: 42,
            padding: "0 20px",
            borderRadius: 999,
            border: 0,
            background: "#141413",
            color: "#fafaf8",
            font: "inherit",
            fontSize: 14,
            fontWeight: 500,
            cursor: "pointer",
          }}
        >
          Try again
        </button>
      </div>
    </main>
  );
}
