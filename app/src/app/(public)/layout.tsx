import type { ReactNode } from "react";

import { noteProxiedHost } from "@/lib/clientAppHost";
import "./public.css";

/**
 * Isolated root layout for public client websites (`/site/*`) and public form
 * share links (`/f/*`).
 *
 * Intentionally detached from the `(app)` root layout so visitors never pay for
 * the 647 KB admin CRM stylesheet, admin/Studio fonts, Framer Motion page
 * template, Radix providers, or operator sidebar chunks.
 */
export default function PublicRootLayout({ children }: { children: ReactNode }) {
  // Record verified custom domains arriving through the Cloudflare Worker
  // (throttled to at most one write per host per hour).
  noteProxiedHost();

  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
