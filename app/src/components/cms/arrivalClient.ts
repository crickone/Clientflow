"use client";

import {
  arrivalFromPage,
  INHERIT_WINDOW_MS,
  isUntraced,
  parseArrival,
  pickBetterArrival,
  type Arrival,
} from "@/lib/arrival";

const SESSION_KEY = "aa_arrival";
const LONG_TERM_KEY = "aa_arrival_lt";

/** The visitor accepted the site's cookie banner (SiteTracking; one site per origin). */
function consented(): boolean {
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith("cms-consent:") && localStorage.getItem(k) === "granted") return true;
    }
  } catch {
    // storage blocked
  }
  return false;
}

function readStored(storage: Storage, key: string, maxAgeMs?: number): Arrival | null {
  try {
    const raw = storage.getItem(key);
    if (!raw) return null;
    const parsed = parseArrival(raw);
    if (!parsed) return null;
    if (maxAgeMs != null && parsed.at != null && Date.now() - parsed.at > maxAgeMs) {
      storage.removeItem(key);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Note how this visit began (UTMs, click ids, referrer) in ephemeral tab
 * sessionStorage so navigating across pages on the business's own site
 * (e.g. / -> /vouchers or /book) never drops ad tags before checkout or form
 * submit, even on sites without third-party tags or before the banner is
 * clicked.
 *
 * When the visitor has explicitly consented to cookies, traced arrivals are
 * also mirrored to localStorage for 30 days so a returning buyer who comes
 * back in a new tab or days later still credits the ad that brought them.
 *
 * A fresh tagged/paid ad click always upgrades an earlier untraced visit
 * (and a plain internal navigation never overwrites a traced ad arrival).
 */
export function rememberArrival(): void {
  try {
    const now = Date.now();
    const incoming =
      arrivalFromPage(window.location.href, document.referrer || "", now) ?? {
        landing: window.location.pathname,
        at: now,
      };
    const existingSession = readStored(sessionStorage, SESSION_KEY);
    const nextSession = pickBetterArrival(existingSession, incoming) ?? incoming;
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(nextSession));

    if (consented() && !isUntraced(nextSession)) {
      const existingLt = readStored(localStorage, LONG_TERM_KEY, INHERIT_WINDOW_MS);
      const nextLt = pickBetterArrival(existingLt, nextSession) ?? nextSession;
      localStorage.setItem(LONG_TERM_KEY, JSON.stringify(nextLt));
    }
  } catch {
    // storage blocked: the journey just won't say how they arrived
  }
}

/**
 * How this visit began: prefers a traced arrival from the current URL or tab
 * session, then (for consented visitors) a 30-day remembered arrival in
 * localStorage, then an untraced landing record.
 */
export function readArrival(): Arrival | null {
  let fromUrl: Arrival | null = null;
  try {
    fromUrl = arrivalFromPage(window.location.href, document.referrer || "", Date.now());
  } catch {
    fromUrl = null;
  }
  const fromSession = typeof sessionStorage !== "undefined" ? readStored(sessionStorage, SESSION_KEY) : null;
  const fromCurrentVisit = pickBetterArrival(fromSession, fromUrl);
  if (fromCurrentVisit && !isUntraced(fromCurrentVisit)) return fromCurrentVisit;

  if (consented() && typeof localStorage !== "undefined") {
    const fromLt = readStored(localStorage, LONG_TERM_KEY, INHERIT_WINDOW_MS);
    if (fromLt && !isUntraced(fromLt)) return fromLt;
  }

  return fromCurrentVisit ?? fromSession ?? fromUrl;
}

let listening = false;

/**
 * The website's own enquiry forms post straight to /api/site/enquiry from the
 * client's bespoke page markup. Add the arrival as a hidden field as each one
 * is sent (capture phase, so it's there before the page's own handler builds
 * its request).
 */
export function attachArrivalToEnquiryForms(): void {
  if (listening) return;
  listening = true;
  document.addEventListener(
    "submit",
    (e) => {
      const form = e.target;
      if (!(form instanceof HTMLFormElement)) return;
      if (!(form.getAttribute("action") ?? "").includes("/api/site/enquiry")) return;
      const a = readArrival();
      if (!a) return;
      let input = form.querySelector<HTMLInputElement>('input[name="arrival"]');
      if (!input) {
        input = document.createElement("input");
        input.type = "hidden";
        input.name = "arrival";
        form.appendChild(input);
      }
      input.value = JSON.stringify(a);
    },
    true,
  );
}
