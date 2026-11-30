/**
 * Browser-side signals from SiteTracking, so a page's Meta events fire the
 * moment the visitor accepts the cookie banner instead of polling for the
 * Pixel and giving up (components/campaigns/PixelEvent.tsx).
 *
 *  - ads consent: the visitor said yes (or had before) and the tags were
 *    injected. Withdrawn when they reopen the choice or say no.
 *  - Pixel loaded: Meta's fbevents.js has run, so its _fbp/_fbc cookies
 *    exist for a server copy of an event to carry.
 */
export const ADS_CONSENT_EVENT = "aa:ads-consent";
export const META_PIXEL_LOADED_EVENT = "aa:meta-pixel-loaded";

type Flags = { __aaAdsConsent?: boolean; __aaPixelLoaded?: boolean };
const flags = () => window as unknown as Flags;

/** SiteTracking: the tags are in and the visitor accepted. */
export function announceAdsConsent(): void {
  flags().__aaAdsConsent = true;
  window.dispatchEvent(new Event(ADS_CONSENT_EVENT));
}

/** SiteTracking: no consent now (declined, or the choice reopened). */
export function withdrawAdsConsent(): void {
  flags().__aaAdsConsent = false;
}

/** Run `cb` once the visitor has accepted: now if they already have, else on Accept. Returns a cancel. */
export function whenAdsConsented(cb: () => void): () => void {
  if (flags().__aaAdsConsent) {
    cb();
    return () => undefined;
  }
  const h = () => cb();
  window.addEventListener(ADS_CONSENT_EVENT, h, { once: true });
  return () => window.removeEventListener(ADS_CONSENT_EVENT, h);
}

/** SiteTracking: fbevents.js has loaded (or failed to). */
export function announcePixelLoaded(): void {
  flags().__aaPixelLoaded = true;
  window.dispatchEvent(new Event(META_PIXEL_LOADED_EVENT));
}

/**
 * Run `cb` once Meta's script has loaded, or after `timeoutMs` if it has not
 * (blocked, slow): the server copy goes either way, with whatever cookies
 * exist. Returns a cancel.
 */
export function whenPixelLoaded(cb: () => void, timeoutMs: number): () => void {
  if (flags().__aaPixelLoaded) {
    cb();
    return () => undefined;
  }
  let done = false;
  const run = () => {
    if (done) return;
    done = true;
    window.removeEventListener(META_PIXEL_LOADED_EVENT, run);
    clearTimeout(timer);
    cb();
  };
  window.addEventListener(META_PIXEL_LOADED_EVENT, run);
  const timer = setTimeout(run, timeoutMs);
  return () => {
    done = true;
    window.removeEventListener(META_PIXEL_LOADED_EVENT, run);
    clearTimeout(timer);
  };
}
