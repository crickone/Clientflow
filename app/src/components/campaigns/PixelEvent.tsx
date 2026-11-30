"use client";

import { useEffect } from "react";

import { whenAdsConsented, whenPixelLoaded } from "@/components/cms/adsConsent";
import { cleanEventUrl } from "@/lib/facebook/eventUrl";

declare global {
  interface Window {
    fbq?: (...args: unknown[]) => void;
  }
}

/** How long the server copy waits for Meta's script (and its cookies) before going without them. */
const PIXEL_WAIT_MS = 3000;

/**
 * Fire one Meta Pixel event, once per event id. The Pixel only loads after
 * the visitor accepts cookies (SiteTracking), so this waits for that answer:
 * it fires on the Accept click itself, or at once for a visitor who accepted
 * before. Nothing fires before consent, and nothing after a Decline.
 *
 * The server sends the same event with the same id (lib/facebook/capi.ts), so
 * Meta keeps one of the two. When the page could not send it at render (the
 * visitor had not accepted yet), `serverToken` is the page's signed claim,
 * posted to /api/site/view-content once Meta's script has set its cookies.
 */
export function PixelEvent({ name, eventId, params, serverToken }: { name: string; eventId: string; params?: Record<string, unknown>; serverToken?: string | null }) {
  useEffect(() => {
    const key = `pixel-sent:${eventId}`;
    try {
      if (window.sessionStorage.getItem(key)) return;
    } catch {
      /* storage blocked: fall through, eventID still dedupes */
    }
    let cancelServer: (() => void) | null = null;
    const cancelConsent = whenAdsConsented(() => {
      // No Pixel on this site (a Google tag only): nothing to send to Meta.
      if (typeof window.fbq !== "function") return;
      window.fbq("track", name, params ?? {}, { eventID: eventId });
      try {
        window.sessionStorage.setItem(key, "1");
      } catch {
        /* ignore */
      }
      const token = serverToken;
      if (token) {
        cancelServer = whenPixelLoaded(() => {
          try {
            void fetch("/api/site/view-content", {
              method: "POST",
              keepalive: true,
              headers: { "content-type": "application/json" },
              // Origin, path and fbclid only, as the server render sends (lib/facebook/eventUrl.ts).
              body: JSON.stringify({ token, u: cleanEventUrl(window.location.href) }),
            }).catch(() => undefined);
          } catch {
            /* the server copy is optional */
          }
        }, PIXEL_WAIT_MS);
      }
    });
    return () => {
      cancelConsent();
      cancelServer?.();
    };
    // The params and token are fixed for an event id.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [name, eventId]);
  return null;
}
