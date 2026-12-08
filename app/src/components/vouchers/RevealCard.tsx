"use client";

import { useEffect, useRef } from "react";

import { isChristmasColourwayId, type Colourway } from "@/lib/vouchers/model";

/**
 * The gift voucher card: a tactile foil-stamped card in the business's own
 * colours (or seasonal luxury stock) that catches the light as the pointer
 * moves or the phone tilts. Used by the store's live preview, the recipient's
 * gift page, the thank-you view and the staff voucher page, so the voucher
 * looks the same everywhere.
 *
 * Every colour comes from the colourway (lib/vouchers/model); typography
 * inherits the site's own typeface so it belongs natively to the client site.
 */
export interface RevealCardProps {
  colourway: Colourway;
  businessName: string;
  /** "€100", or the treatment's name. */
  title: string;
  /** The recipient's name. */
  forName: string;
  code: string;
  /** "Valid until 23 November 2031". */
  expiryLabel: string;
  /** Optional site brand logo URL (monochrome PNG/SVG hot-foil-stamped onto the card). */
  logoSrc?: string | null;
  /** Optional town/location for subtle provenance on the card (e.g. "Clonmel"). */
  town?: string | null;
  /** When true (pre-checkout preview), displays a clean masked serial instead of placeholder words. */
  preview?: boolean;
}

type OrientationPermission = { requestPermission?: () => Promise<"granted" | "denied"> };

function isLightHex(hex: string): boolean {
  const clean = hex.replace("#", "");
  if (clean.length !== 6) return false;
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.52;
}

function canMonochromeStamp(src: string | null | undefined): boolean {
  if (!src) return false;
  return /\.(png|svg|webp)(?:$|\?)/i.test(src) || /\/site-media\//i.test(src);
}

export function RevealCard({
  colourway: c,
  businessName,
  title,
  forName,
  code,
  expiryLabel,
  logoSrc,
  town,
  preview,
}: RevealCardProps) {
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const card = ref.current;
    if (!card || typeof window === "undefined") return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;

    let frame = 0;
    const set = (x: number, y: number, live: boolean) => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const cx = Math.min(1, Math.max(0, x));
        const cy = Math.min(1, Math.max(0, y));
        card.style.setProperty("--rc-x", cx.toFixed(3));
        card.style.setProperty("--rc-y", cy.toFixed(3));
        card.style.setProperty("--rc-ry", `${((cx - 0.5) * 11).toFixed(2)}deg`);
        card.style.setProperty("--rc-rx", `${((0.5 - cy) * 9).toFixed(2)}deg`);
        card.classList.toggle("is-live", live);
      });
    };
    const onMove = (e: PointerEvent) => {
      const r = card.getBoundingClientRect();
      set((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height, true);
    };
    const onLeave = () => set(0.5, 0.5, false);
    const onTilt = (e: DeviceOrientationEvent) => {
      if (e.gamma == null || e.beta == null) return;
      set(0.5 + e.gamma / 60, 0.5 + (e.beta - 45) / 60, true);
    };
    let asked = false;
    const askForTilt = () => {
      if (asked) return;
      asked = true;
      const D = (window as unknown as { DeviceOrientationEvent?: OrientationPermission }).DeviceOrientationEvent;
      if (D?.requestPermission) {
        D.requestPermission()
          .then((r) => {
            if (r === "granted") window.addEventListener("deviceorientation", onTilt);
          })
          .catch(() => undefined);
      }
    };

    card.addEventListener("pointermove", onMove);
    card.addEventListener("pointerleave", onLeave);
    card.addEventListener("pointerdown", askForTilt);
    const D = (window as unknown as { DeviceOrientationEvent?: OrientationPermission }).DeviceOrientationEvent;
    if (D && !D.requestPermission) window.addEventListener("deviceorientation", onTilt);
    return () => {
      cancelAnimationFrame(frame);
      card.removeEventListener("pointermove", onMove);
      card.removeEventListener("pointerleave", onLeave);
      card.removeEventListener("pointerdown", askForTilt);
      window.removeEventListener("deviceorientation", onTilt);
    };
  }, []);

  const festive = isChristmasColourwayId(c.id);
  const lightSurface = isLightHex(c.base);
  const showLogo = Boolean(logoSrc && canMonochromeStamp(logoSrc));
  const displayCode = preview ? "···· — ····" : code;
  const vars = {
    "--rc-base": c.base,
    "--rc-base2": c.base2,
    "--rc-f1": c.foil[0],
    "--rc-f2": c.foil[1],
    "--rc-f3": c.foil[2],
    "--rc-ink": c.ink,
  } as React.CSSProperties;

  return (
    <div className="rc-wrap">
      <style dangerouslySetInnerHTML={{ __html: RC_CSS }} />
      <div
        ref={ref}
        className={`rc${festive ? " rc--xmas" : ""}${lightSurface ? " rc--light" : " rc--dark"}`}
        style={vars}
        role="img"
        aria-label={`${businessName} ${festive ? "Christmas gift voucher" : "gift voucher"}: ${title} for ${forName}.${preview ? "" : ` Code ${code}.`} ${expiryLabel}.`}
      >
        <div className="rc__grain" aria-hidden />
        <div className="rc__foil" aria-hidden />
        <div className="rc__sheen" aria-hidden />
        {festive && (
          <>
            <div className="rc__frame" aria-hidden />
            <svg className="rc__mark" viewBox="0 0 200 200" fill="none" aria-hidden>
              <circle cx="100" cy="100" r="68" stroke="currentColor" strokeWidth="0.6" />
              <circle cx="100" cy="100" r="46" stroke="currentColor" strokeWidth="0.5" strokeDasharray="2 5" />
              <path
                d="M100 18 L103.5 91 L176 100 L103.5 109 L100 182 L96.5 109 L24 100 L96.5 91 Z"
                stroke="currentColor"
                strokeWidth="0.7"
              />
              <path
                d="M46 46 L97 95 L154 46 M46 154 L97 105 L154 154"
                stroke="currentColor"
                strokeWidth="0.55"
              />
            </svg>
          </>
        )}
        <div className="rc__body" aria-hidden>
          <div className="rc__top">
            {showLogo && logoSrc ? (
              <img
                src={logoSrc}
                alt=""
                className={`rc__logo${lightSurface ? " rc__logo--dark" : " rc__logo--light"}`}
              />
            ) : (
              <span className="rc__brand">{businessName}</span>
            )}
            <span className="rc__tag">
              {festive ? (
                <>
                  <svg className="rc__star" width="9" height="9" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
                    <path d="M12 1l2.2 8.8L23 12l-8.8 2.2L12 23l-2.2-8.8L1 12l8.8-2.2L12 1z" />
                  </svg>
                  Christmas Edition
                </>
              ) : (
                "Gift voucher"
              )}
            </span>
          </div>

          <div className="rc__center">
            <div className={`rc__title${title.length > 10 ? " rc__title--long" : ""}`}>{title}</div>
            <div className="rc__rule" />
            <div className="rc__recipient">
              <span className="rc__label">Presented to</span>
              <span className="rc__for">{forName}</span>
            </div>
          </div>

          <div className="rc__bottom">
            <span className={`rc__code${preview ? " rc__code--preview" : ""}`}>
              {preview ? (town ? `${town}` : displayCode) : displayCode}
            </span>
            <span className="rc__exp">{expiryLabel}</span>
          </div>
        </div>
      </div>
    </div>
  );
}

const GRAIN_SVG = encodeURIComponent(
  `<svg xmlns='http://www.w3.org/2000/svg' width='140' height='140'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='3' stitchTiles='stitch'/></filter><rect width='100%' height='100%' filter='url(#n)' opacity='0.55'/></svg>`,
);

const RC_CSS = `
.rc-wrap{perspective:1400px;display:flex;justify-content:center;width:100%}
.rc{--rc-x:.5;--rc-y:.5;--rc-rx:0deg;--rc-ry:0deg;position:relative;width:min(440px,100%);aspect-ratio:1.586;border-radius:12px;overflow:hidden;isolation:isolate;color:var(--rc-ink);background:linear-gradient(142deg,var(--rc-base) 0%,var(--rc-base2) 100%);transform:rotateX(var(--rc-rx)) rotateY(var(--rc-ry));transition:transform .55s cubic-bezier(.2,.85,.3,1);font-family:inherit}
.rc--dark{box-shadow:0 24px 44px -22px rgba(10,16,13,.62),0 6px 14px -6px rgba(10,16,13,.28),inset 0 1px 0 rgba(255,255,255,.18),inset 0 -1px 0 rgba(0,0,0,.45),inset 0 0 0 1px rgba(255,255,255,.07)}
.rc--light{box-shadow:0 20px 36px -22px rgba(36,35,31,.24),0 4px 10px -4px rgba(36,35,31,.1),inset 0 1px 0 rgba(255,255,255,.9),inset 0 -1px 0 rgba(36,35,31,.08),inset 0 0 0 1px rgba(36,35,31,.14)}
.rc.is-live{transition:transform .09s linear}
.rc__grain{position:absolute;inset:0;background-image:url("data:image/svg+xml,${GRAIN_SVG}");background-size:140px 140px;opacity:.055;mix-blend-mode:overlay;pointer-events:none;z-index:1}
.rc--light .rc__grain{opacity:.075;mix-blend-mode:multiply}
.rc__foil{position:absolute;inset:-40%;background:linear-gradient(122deg,transparent 24%,var(--rc-f2) 44%,var(--rc-f3) 50%,var(--rc-f1) 56%,transparent 76%);transform:translate3d(calc((var(--rc-x) - .5) * 34%),calc((var(--rc-y) - .5) * 24%),0);mix-blend-mode:soft-light;opacity:.42;pointer-events:none;z-index:1;transition:transform .4s ease}
.rc.is-live .rc__foil{transition:none}
.rc--light .rc__foil{opacity:.32;mix-blend-mode:multiply}
.rc__sheen{position:absolute;inset:-20%;background:linear-gradient(115deg,transparent 30%,rgba(255,255,255,.16) 49%,rgba(255,255,255,.04) 54%,transparent 68%);transform:translate3d(calc((var(--rc-x) - .5) * 44%),calc((var(--rc-y) - .5) * 28%),0);pointer-events:none;z-index:2;transition:transform .4s ease}
.rc.is-live .rc__sheen{transition:none}
.rc--light .rc__sheen{background:linear-gradient(115deg,transparent 30%,rgba(255,255,255,.55) 49%,rgba(255,255,255,.12) 55%,transparent 70%)}
.rc__frame{position:absolute;inset:10px;border-radius:6px;border:1px solid var(--rc-f1);opacity:.26;pointer-events:none;z-index:2}
.rc--light .rc__frame{border-color:var(--rc-f1);opacity:.38}
.rc__mark{position:absolute;top:50%;left:50%;width:72%;height:auto;transform:translate(-50%,-50%);color:var(--rc-f1);opacity:.065;pointer-events:none;z-index:1}
.rc--light .rc__mark{opacity:.09}
.rc__body{position:relative;z-index:3;height:100%;box-sizing:border-box;display:flex;flex-direction:column;justify-content:space-between;padding:clamp(18px,4.6vw,26px) clamp(20px,5vw,28px)}
.rc__top{display:flex;justify-content:space-between;align-items:center;gap:14px}
.rc__logo{display:block;height:clamp(20px,4.5vw,26px);width:auto;max-width:48%;object-fit:contain;object-position:left center}
.rc__logo--light{filter:brightness(0) invert(.94) sepia(.18) saturate(.55);opacity:.94}
.rc__logo--dark{filter:brightness(0);opacity:.86}
.rc__brand{font-size:10.5px;font-weight:500;letter-spacing:.2em;text-transform:uppercase;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;opacity:.92}
.rc__tag{display:inline-flex;align-items:center;gap:6px;font-size:9.5px;font-weight:500;letter-spacing:.2em;text-transform:uppercase;color:var(--rc-f1);white-space:nowrap;flex-shrink:0}
.rc--light .rc__tag{color:var(--rc-f3)}
.rc__star{flex:none;opacity:.9}
.rc__center{display:flex;flex-direction:column;align-items:center;text-align:center;margin:auto 0;padding:4px 0}
.rc__title{font-size:clamp(38px,9.5vw,58px);line-height:1;font-weight:400;letter-spacing:-.04em;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
.rc--xmas.rc--dark .rc__title{color:var(--rc-f3)}
@supports (-webkit-background-clip:text){
  .rc--xmas.rc--dark .rc__title{background:linear-gradient(160deg,var(--rc-f3) 0%,var(--rc-f1) 55%,var(--rc-f2) 100%);-webkit-background-clip:text;-webkit-text-fill-color:transparent;color:var(--rc-f3)}
}
.rc__title--long{font-size:clamp(22px,5.8vw,34px);letter-spacing:-.02em;line-height:1.1}
.rc__rule{width:28px;height:1px;background:var(--rc-f1);opacity:.5;margin:clamp(9px,2vw,13px) 0 clamp(8px,1.8vw,11px)}
.rc--light .rc__rule{opacity:.65}
.rc__recipient{display:flex;flex-direction:column;align-items:center;gap:3px}
.rc__label{font-size:8.5px;font-weight:500;letter-spacing:.24em;text-transform:uppercase;opacity:.58}
.rc__for{font-size:clamp(11px,2.6vw,12.5px);font-weight:500;letter-spacing:.18em;text-transform:uppercase;opacity:.94;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.rc__bottom{display:flex;justify-content:space-between;align-items:baseline;gap:12px;padding-top:10px;border-top:1px solid rgba(255,255,255,.14)}
.rc--light .rc__bottom{border-top-color:rgba(31,33,28,.14)}
.rc__code{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11.5px;letter-spacing:.14em;white-space:nowrap;flex-shrink:0;opacity:.9}
.rc__code--preview{font-family:inherit;font-size:9.5px;font-weight:500;letter-spacing:.18em;text-transform:uppercase;opacity:.68}
@media(max-width:420px){.rc__code{font-size:10.5px;letter-spacing:.08em}}
.rc__exp{font-size:9.5px;font-weight:500;letter-spacing:.14em;text-transform:uppercase;opacity:.72;text-align:right;white-space:nowrap}
@media (prefers-reduced-motion:reduce){.rc{transform:none!important;transition:none}.rc__foil,.rc__sheen{transform:none;transition:none}}
@media print{.rc{box-shadow:none;transform:none!important;-webkit-print-color-adjust:exact;print-color-adjust:exact}.rc--xmas.rc--dark .rc__title{-webkit-text-fill-color:var(--rc-ink);background:none}}
`;
