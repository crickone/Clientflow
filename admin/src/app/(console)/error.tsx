"use client";

import Link from "next/link";
import { useEffect } from "react";
import { AlertTriangle, RotateCcw } from "lucide-react";

/**
 * A page that failed to render. Next catches the throw and shows this in
 * place of the page, with the shell still around it.
 */
export default function ConsoleError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error("[console]", error);
  }, [error]);
  return (
    <div className="fault" role="alert">
      <span className="fault-icon is-danger" aria-hidden>
        <AlertTriangle size={20} strokeWidth={1.75} />
      </span>
      <h1>This page could not load</h1>
      <p>{error.message || "Something went wrong talking to the platform."}</p>
      {error.digest && <code>ref {error.digest}</code>}
      <div className="fault-actions">
        <button type="button" className="btn btn--primary btn--md" onClick={reset}>
          <RotateCcw size={14} strokeWidth={1.85} aria-hidden />
          Try again
        </button>
        <Link href="/" className="btn btn--secondary btn--md">
          Dashboard
        </Link>
      </div>
    </div>
  );
}
