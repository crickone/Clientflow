"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertCircle } from "lucide-react";

import { RevealCard } from "@/components/vouchers/RevealCard";
import { PaymentTrustBadges } from "@/components/vouchers/PaymentTrustBadges";
import { readArrival } from "@/components/cms/arrivalClient";
import {
  expiryDate,
  formatEuro,
  formatLongDate,
  latestDeliveryDate,
  nextChristmasDate,
  validateOrder,
  voucherTitle,
  type Colourway,
  type DeliverTo,
  type OrderDraft,
  type OrderDraftField,
  type StoreTreatment,
  type VoucherKind,
  type VoucherStoreSettings,
} from "@/lib/vouchers/model";

/**
 * The voucher store, on the business's own site: a live preview of the card
 * beside the choices (what, who, look, delivery, pay). Everything visual it
 * cannot know comes from the site's own stylesheet; typography always inherits
 * the site's brand font. Checks run in the browser with the same rules the
 * server uses (lib/vouchers/model validateOrder), so the server's answer is
 * never a surprise.
 */
export interface VoucherBuilderProps {
  /** Signed store token; null when payments aren't ready (no Pay button). */
  token: string | null;
  businessName: string;
  phone: string;
  intro: string;
  settings: VoucherStoreSettings;
  treatments: StoreTreatment[];
  colourways: Colourway[];
  /** Today in Ireland, YYYY-MM-DD (from the server, so the date range is Irish). */
  today: string;
  /** The business has WhatsApp connected: a gift with no email goes to the recipient's phone. */
  whatsapp?: boolean;
  /** Optional local town/city shown in the seasonal header and preview card. */
  town?: string;
  /** Optional site header logo URL, foil-stamped onto the live voucher card. */
  logoSrc?: string | null;
  /** Optional studio photograph from the site's home page for the editorial band. */
  heroImageSrc?: string | null;
}

type Choice = { kind: "amount"; euros: number } | { kind: "custom" } | { kind: "treatment" };

export function VoucherBuilder(p: VoucherBuilderProps) {
  const firstChoice: Choice = p.settings.amounts.length
    ? { kind: "amount", euros: p.settings.amounts[Math.min(1, p.settings.amounts.length - 1)]! }
    : p.settings.allowCustom
      ? { kind: "custom" }
      : { kind: "treatment" };
  const [choice, setChoice] = useState<Choice>(firstChoice);
  const [custom, setCustom] = useState("");
  const [therapyId, setTherapyId] = useState<number | null>(p.treatments[0]?.id ?? null);
  const [toName, setToName] = useState("");
  const [fromName, setFromName] = useState("");
  const [message, setMessage] = useState("");
  const [colourwayId, setColourwayId] = useState(p.colourways[0]?.id ?? "");
  const [deliverTo, setDeliverTo] = useState<DeliverTo>("recipient");
  const [when, setWhen] = useState<"now" | "date">("now");
  const [deliverOn, setDeliverOn] = useState(p.today);
  const [recipientEmail, setRecipientEmail] = useState("");
  const [recipientPhone, setRecipientPhone] = useState("");
  const [buyerName, setBuyerName] = useState("");
  const [buyerEmail, setBuyerEmail] = useState("");
  const [buyerPhone, setBuyerPhone] = useState("");
  const [error, setError] = useState<{ field: OrderDraftField | "form"; message: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const kind: VoucherKind = choice.kind === "treatment" ? "treatment" : "amount";
  const amountEur = choice.kind === "amount" ? choice.euros : choice.kind === "custom" && custom.trim() ? Number(custom) : null;
  const treatment = p.treatments.find((t) => t.id === therapyId) ?? null;
  const colourway = p.colourways.find((c) => c.id === colourwayId) ?? p.colourways[0]!;
  const latest = latestDeliveryDate(p.today);
  const expiryLabel = `Valid until ${formatLongDate(expiryDate(p.today, p.settings.expiryYears))}`;
  const title =
    kind === "treatment"
      ? voucherTitle({ kind, valueEur: treatment?.priceEur ?? 0, therapyName: treatment?.name ?? "Treatment" })
      : amountEur && Number.isFinite(amountEur) && amountEur > 0
        ? formatEuro(amountEur)
        : "€";
  const priceEur = kind === "treatment" ? treatment?.priceEur ?? 0 : amountEur ?? 0;

  const draft: OrderDraft = useMemo(
    () => ({
      kind,
      amountEur,
      therapyId: kind === "treatment" ? therapyId : null,
      toName,
      fromName,
      message,
      colourwayId,
      deliverTo,
      recipientEmail,
      recipientPhone,
      deliverOn: deliverTo === "recipient" && when === "date" ? deliverOn : null,
      buyerName,
      buyerEmail,
      buyerPhone,
    }),
    [kind, amountEur, therapyId, toName, fromName, message, colourwayId, deliverTo, recipientEmail, recipientPhone, when, deliverOn, buyerName, buyerEmail, buyerPhone],
  );

  const errorFor = (field: OrderDraftField) =>
    error && error.field === field ? (
      <p className="vb__error" role="alert" id={`vb-err-${field}`}>
        <AlertCircle size={16} aria-hidden className="vb__errorIcon" />
        <span>{error.message}</span>
      </p>
    ) : null;
  // aria-invalid + aria-describedby for a field; `extra` is an always-on description (the counter).
  const invalid = (field: OrderDraftField, extra?: string) => {
    const ids = [extra, error?.field === field ? `vb-err-${field}` : undefined].filter(Boolean).join(" ");
    return {
      ...(error?.field === field ? { "aria-invalid": true as const } : {}),
      ...(ids ? { "aria-describedby": ids } : {}),
    };
  };
  // Typing in (or changing) a field clears that field's own error, and only that one.
  const clear = (...fields: Array<OrderDraftField | "form">) => setError((e) => (e && fields.includes(e.field) ? null : e));

  // Coming back from Stripe with the browser's back button restores this page
  // from the back/forward cache with busy still true: free the Pay button.
  useEffect(() => {
    const onShow = (ev: PageTransitionEvent) => {
      if (ev.persisted) setBusy(false);
    };
    window.addEventListener("pageshow", onShow);
    return () => window.removeEventListener("pageshow", onShow);
  }, []);

  async function pay(e: React.FormEvent) {
    e.preventDefault();
    if (!p.token || busy) return;
    const check = validateOrder(draft, { settings: p.settings, treatments: p.treatments, colourwayIds: p.colourways.map((c) => c.id), today: p.today });
    if (!check.ok) {
      setError({ field: check.field, message: check.error });
      document.getElementById(`vb-${check.field}`)?.focus();
      return;
    }
    setError(null);
    setBusy(true);
    const eventId = `ic-${typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`}`;
    try {
      const fbq = (window as unknown as { fbq?: (...args: unknown[]) => void }).fbq;
      if (typeof fbq === "function") {
        fbq(
          "track",
          "InitiateCheckout",
          {
            value: check.order.valueCents / 100,
            currency: "EUR",
            content_name: title,
            content_ids: [check.order.kind === "treatment" ? `voucher-therapy-${check.order.therapyId}` : "gift-voucher"],
            content_type: "product",
            num_items: 1,
          },
          { eventID: eventId },
        );
      }
    } catch {
      /* the Pixel is optional and must never block checkout */
    }
    try {
      const res = await fetch("/api/voucher-store/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: p.token, order: draft, eventId, arrival: readArrival() }),
      });
      const data = (await res.json().catch(() => null)) as { ok?: boolean; url?: string; error?: string; field?: OrderDraftField } | null;
      if (res.ok && data?.ok && data.url) {
        window.location.assign(data.url);
        return;
      }
      setError({ field: data?.field ?? "form", message: data?.error ?? "Payments aren't working right now. Nothing was charged." });
    } catch {
      setError({ field: "form", message: "We couldn't reach the payment page. Nothing was charged. Please try again." });
    }
    setBusy(false);
  }

  const shownName = toName.trim() || "them";
  const isChristmas = p.settings.theme === "christmas";
  const christmasDay = isChristmas ? nextChristmasDate(p.today) : null;
  const christmasYear = p.today.slice(0, 4);
  const deliveryChoice: "now" | "christmas" | "date" =
    when === "now" ? "now" : christmasDay && deliverOn === christmasDay ? "christmas" : "date";

  const formContent = !p.token ? (
    <div className="vb__closed">
      <h2>Not taking orders online yet</h2>
      <p>{p.phone ? `To buy a gift voucher, call ${p.phone}.` : `To buy a gift voucher, contact ${p.businessName}.`}</p>
    </div>
  ) : (
    <form className="vb__form" onSubmit={pay} noValidate>
      <fieldset>
        <legend>
          {isChristmas ? (
            <>
              <span className="vbx-stepNum">01</span> Choose the gift
            </>
          ) : (
            "1. Choose the gift"
          )}
        </legend>
        {isChristmas ? (
          <>
            <div className="vbx-amountGrid" id={choice.kind === "custom" ? undefined : "vb-amountEur"} tabIndex={-1}>
              {p.settings.amounts.map((a) => (
                <button
                  key={a}
                  type="button"
                  className="vb__chip vbx-amountTile"
                  aria-pressed={choice.kind === "amount" && choice.euros === a}
                  onClick={() => {
                    setChoice({ kind: "amount", euros: a });
                    clear("amountEur", "therapyId", "kind");
                  }}
                >
                  {formatEuro(a)}
                </button>
              ))}
            </div>
            {(p.settings.allowCustom || p.treatments.length > 0) && (
              <div className="vbx-altRow">
                {p.settings.allowCustom && (
                  <button
                    type="button"
                    className="vb__chip vbx-altTile"
                    aria-pressed={choice.kind === "custom"}
                    onClick={() => {
                      setChoice({ kind: "custom" });
                      clear("amountEur", "therapyId", "kind");
                    }}
                  >
                    Other amount
                  </button>
                )}
                {p.treatments.length > 0 && (
                  <button
                    type="button"
                    className="vb__chip vbx-altTile"
                    aria-pressed={choice.kind === "treatment"}
                    onClick={() => {
                      setChoice({ kind: "treatment" });
                      clear("amountEur", "therapyId", "kind");
                    }}
                  >
                    Choose a specific treatment
                  </button>
                )}
              </div>
            )}
          </>
        ) : (
          <div className="vb__chips" id={choice.kind === "custom" ? undefined : "vb-amountEur"} tabIndex={-1}>
            {p.settings.amounts.map((a) => (
              <button
                key={a}
                type="button"
                className="vb__chip"
                aria-pressed={choice.kind === "amount" && choice.euros === a}
                onClick={() => {
                  setChoice({ kind: "amount", euros: a });
                  clear("amountEur", "therapyId", "kind");
                }}
              >
                {formatEuro(a)}
              </button>
            ))}
            {p.settings.allowCustom && (
              <button
                type="button"
                className="vb__chip"
                aria-pressed={choice.kind === "custom"}
                onClick={() => {
                  setChoice({ kind: "custom" });
                  clear("amountEur", "therapyId", "kind");
                }}
              >
                Other amount
              </button>
            )}
            {p.treatments.length > 0 && (
              <button
                type="button"
                className="vb__chip"
                aria-pressed={choice.kind === "treatment"}
                onClick={() => {
                  setChoice({ kind: "treatment" });
                  clear("amountEur", "therapyId", "kind");
                }}
              >
                A treatment
              </button>
            )}
          </div>
        )}
        {choice.kind === "custom" && (
          <label className="vb__field">
            <span>
              Amount in euros ({formatEuro(p.settings.customMin)} to {formatEuro(p.settings.customMax)})
            </span>
            <input
              id="vb-amountEur"
              inputMode="numeric"
              pattern="[0-9]*"
              aria-required="true"
              value={custom}
              onChange={(e) => {
                setCustom(e.target.value.replace(/[^0-9]/g, ""));
                clear("amountEur");
              }}
              {...invalid("amountEur")}
            />
          </label>
        )}
        {choice.kind === "treatment" && (
          <label className="vb__field">
            <span>Treatment</span>
            <span className="vb__select">
              <select
                id="vb-therapyId"
                value={therapyId ?? ""}
                onChange={(e) => {
                  setTherapyId(Number(e.target.value) || null);
                  clear("therapyId");
                }}
                {...invalid("therapyId")}
              >
                {p.treatments.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}, {formatEuro(t.priceEur)}
                  </option>
                ))}
              </select>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
                <path d="m6 9 6 6 6-6" />
              </svg>
            </span>
          </label>
        )}
        {errorFor("amountEur")}
        {errorFor("therapyId")}
      </fieldset>

      <fieldset>
        <legend>
          {isChristmas ? (
            <>
              <span className="vbx-stepNum">02</span> Personalise
            </>
          ) : (
            "2. Who is it for?"
          )}
        </legend>
        <div className={isChristmas ? "vbx-row2" : undefined}>
          <div>
            <label className="vb__field">
              <span>To</span>
              <input
                id="vb-toName"
                value={toName}
                maxLength={60}
                autoComplete="off"
                placeholder={isChristmas ? "Recipient's name" : undefined}
                aria-required={deliverTo === "recipient" ? "true" : undefined}
                onChange={(e) => {
                  setToName(e.target.value);
                  clear("toName");
                }}
                {...invalid("toName")}
              />
            </label>
            {errorFor("toName")}
          </div>
          <div>
            <label className="vb__field">
              <span>From</span>
              <input
                id="vb-fromName"
                value={fromName}
                maxLength={60}
                placeholder={isChristmas ? "Your name on the card" : undefined}
                aria-required="true"
                onChange={(e) => {
                  setFromName(e.target.value);
                  clear("fromName");
                }}
                {...invalid("fromName")}
              />
            </label>
            {errorFor("fromName")}
          </div>
        </div>
        <label className="vb__field">
          <span>Personal message (optional)</span>
          <textarea
            id="vb-message"
            value={message}
            maxLength={200}
            rows={3}
            placeholder={isChristmas ? "Wishing you a restful Christmas and a bright New Year..." : undefined}
            onChange={(e) => {
              setMessage(e.target.value);
              clear("message");
            }}
            {...invalid("message", "vb-message-count")}
          />
        </label>
        <p className="vb__hint" id="vb-message-count">
          {200 - message.length} characters left
        </p>
        {errorFor("message")}
      </fieldset>

      <fieldset>
        <legend>
          {isChristmas ? (
            <>
              <span className="vbx-stepNum">03</span> Card finish
            </>
          ) : (
            "3. Card colour"
          )}
        </legend>
        <div className={`vb__swatches${isChristmas ? " vb__swatches--labelled" : ""}`} id="vb-colourwayId" tabIndex={-1}>
          {p.colourways.map((c) =>
            isChristmas ? (
              <button
                key={c.id}
                type="button"
                className="vbx-swatchCard"
                aria-pressed={c.id === colourwayId}
                onClick={() => {
                  setColourwayId(c.id);
                  clear("colourwayId");
                }}
              >
                <span
                  className="vbx-swatchCard__mini"
                  style={{
                    background: `linear-gradient(135deg, ${c.base}, ${c.base2})`,
                    ["--sw-foil" as string]: c.foil[0],
                  }}
                  aria-hidden
                />
                <span className="vbx-swatchCard__name">{c.name}</span>
              </button>
            ) : (
              <button
                key={c.id}
                type="button"
                className="vb__swatch"
                aria-pressed={c.id === colourwayId}
                aria-label={c.name}
                title={c.name}
                onClick={() => {
                  setColourwayId(c.id);
                  clear("colourwayId");
                }}
                style={{ background: `linear-gradient(135deg, ${c.base}, ${c.base2})`, boxShadow: `inset 0 0 0 3px ${c.foil[1]}` }}
              />
            ),
          )}
        </div>
        {errorFor("colourwayId")}
      </fieldset>

      <fieldset>
        <legend>
          {isChristmas ? (
            <>
              <span className="vbx-stepNum">04</span> Delivery
            </>
          ) : (
            "4. How should it arrive?"
          )}
        </legend>
        <div className={isChristmas ? "vbx-seg2" : "vb__chips"}>
          <button
            type="button"
            className="vb__chip"
            aria-pressed={deliverTo === "recipient"}
            onClick={() => {
              setDeliverTo("recipient");
              clear("deliverTo");
            }}
          >
            Send it to {shownName}
          </button>
          <button
            type="button"
            className="vb__chip"
            aria-pressed={deliverTo === "buyer"}
            onClick={() => {
              setDeliverTo("buyer");
              clear("deliverTo", "recipientEmail", "recipientPhone", "deliverOn");
            }}
          >
            Send it to me
          </button>
        </div>
        {deliverTo === "recipient" && (
          <>
            <div className={isChristmas ? "vbx-row2" : undefined}>
              <div>
                <label className="vb__field">
                  <span>Their mobile number</span>
                  <input
                    id="vb-recipientPhone"
                    type="tel"
                    inputMode="tel"
                    autoComplete="off"
                    aria-required="true"
                    value={recipientPhone}
                    onChange={(e) => {
                      setRecipientPhone(e.target.value);
                      clear("recipientPhone");
                    }}
                    {...invalid("recipientPhone")}
                  />
                </label>
                {errorFor("recipientPhone")}
              </div>
              <div>
                <label className="vb__field">
                  <span>Their email (optional)</span>
                  <input
                    id="vb-recipientEmail"
                    type="email"
                    inputMode="email"
                    autoComplete="off"
                    value={recipientEmail}
                    onChange={(e) => {
                      setRecipientEmail(e.target.value);
                      clear("recipientEmail");
                    }}
                    {...invalid("recipientEmail")}
                  />
                </label>
                {errorFor("recipientEmail")}
              </div>
            </div>
            <p className="vb__hint">
              {recipientEmail.trim()
                ? `We email it to ${shownName}.`
                : p.whatsapp
                  ? `With no email, we send it to ${shownName} on WhatsApp.`
                  : `With no email, we email it to you to pass on.`}
            </p>
            {isChristmas && <div className="vbx-subLabel">When should it arrive?</div>}
            <div className={isChristmas ? "vbx-timingRow" : "vb__chips"}>
              <button
                type="button"
                className="vb__chip"
                aria-pressed={deliveryChoice === "now"}
                onClick={() => {
                  setWhen("now");
                  clear("deliverOn");
                }}
              >
                {isChristmas ? "Send now" : "Now"}
              </button>
              {christmasDay && (
                <button
                  type="button"
                  className="vb__chip vbx-chip--xmas"
                  aria-pressed={deliveryChoice === "christmas"}
                  onClick={() => {
                    setWhen("date");
                    setDeliverOn(christmasDay);
                    clear("deliverOn");
                  }}
                >
                  <span className="vbx-dot" aria-hidden />
                  Christmas morning (25 Dec)
                </button>
              )}
              <button
                type="button"
                className="vb__chip"
                aria-pressed={deliveryChoice === "date"}
                onClick={() => {
                  setWhen("date");
                  if (christmasDay && deliverOn === christmasDay) setDeliverOn(p.today);
                }}
              >
                {christmasDay ? "Another date" : "On a date"}
              </button>
            </div>
            {when === "date" && deliveryChoice === "christmas" && christmasDay && (
              <p className="vbx-scheduledNote">
                Scheduled for Christmas morning, {formatLongDate(christmasDay)} at 9:00am.
              </p>
            )}
            {when === "date" && deliveryChoice !== "christmas" && (
              <label className="vb__field">
                <span>Delivery date (arrives at 9am)</span>
                <input
                  id="vb-deliverOn"
                  type="date"
                  min={p.today}
                  max={latest}
                  aria-required="true"
                  value={deliverOn}
                  onChange={(e) => {
                    setDeliverOn(e.target.value);
                    clear("deliverOn");
                  }}
                  {...invalid("deliverOn")}
                />
              </label>
            )}
            {errorFor("deliverOn")}
          </>
        )}
        {deliverTo === "buyer" && <p className="vb__hint">We email the voucher directly to you so you can print or forward it.</p>}
      </fieldset>

      <fieldset>
        <legend>
          {isChristmas ? (
            <>
              <span className="vbx-stepNum">05</span> Your details
            </>
          ) : (
            "5. Your details"
          )}
        </legend>
        <div className={isChristmas ? "vbx-row2" : undefined}>
          <div>
            <label className="vb__field">
              <span>Your name</span>
              <input
                id="vb-buyerName"
                autoComplete="name"
                aria-required="true"
                value={buyerName}
                maxLength={60}
                onChange={(e) => {
                  setBuyerName(e.target.value);
                  clear("buyerName");
                }}
                {...invalid("buyerName")}
              />
            </label>
            {errorFor("buyerName")}
          </div>
          <div>
            <label className="vb__field">
              <span>Your mobile (optional)</span>
              <input
                id="vb-buyerPhone"
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                value={buyerPhone}
                onChange={(e) => {
                  setBuyerPhone(e.target.value);
                  clear("buyerPhone");
                }}
                {...invalid("buyerPhone")}
              />
            </label>
            {errorFor("buyerPhone")}
          </div>
        </div>
        <label className="vb__field">
          <span>{deliverTo === "buyer" ? "Your email (for the voucher and receipt)" : "Your email (for the receipt)"}</span>
          <input
            id="vb-buyerEmail"
            type="email"
            inputMode="email"
            autoComplete="email"
            aria-required="true"
            value={buyerEmail}
            onChange={(e) => {
              setBuyerEmail(e.target.value);
              clear("buyerEmail");
            }}
            {...invalid("buyerEmail")}
          />
        </label>
        {errorFor("buyerEmail")}
      </fieldset>

      {error?.field === "form" || error?.field === "kind" || error?.field === "deliverTo" ? (
        <p className="vb__error" role="alert">
          <AlertCircle size={16} aria-hidden className="vb__errorIcon" />
          <span>{error.message}</span>
        </p>
      ) : null}
      <button
        type="submit"
        className="vb__pay"
        disabled={busy}
        aria-busy={busy}
        style={{
          background: isChristmas ? "#122019" : colourway.base,
          color: isChristmas ? "#f4f2ec" : colourway.ink,
          ["--vb-base" as string]: isChristmas ? "#122019" : colourway.base,
          ["--vb-ink" as string]: isChristmas ? "#f4f2ec" : colourway.ink,
        }}
      >
        {busy
          ? "Opening secure payment"
          : isChristmas
            ? priceEur > 0
              ? `Continue to payment — ${formatEuro(priceEur)}`
              : "Continue to payment"
            : priceEur > 0
              ? `Pay ${formatEuro(priceEur)}`
              : "Pay"}
      </button>
      <PaymentTrustBadges businessName={p.businessName} expiryLabel={expiryLabel} />
    </form>
  );

  if (isChristmas) {
    return (
      <div className="vbx">
        <style dangerouslySetInnerHTML={{ __html: VB_CSS + VB_XMAS_CSS }} />

        <section className="vbx-hero" aria-label="Christmas gift vouchers">
          <div className="vbx-hero__grain" aria-hidden />
          <div className="vbx-wrap">
            <div className="vbx-spread">
              <span>Christmas {christmasYear}</span>
              <span className="vbx-spread__mid">Online Gift Vouchers</span>
              {p.town && <span>{p.town}</span>}
            </div>
            <div className="vbx-hero__grid">
              <div className="vbx-hero__copy">
                <h1>The gift of feeling well.</h1>
                <div className="vbx-rule" aria-hidden />
                <p className="vbx-hero__lede">
                  {p.intro || `A gift voucher for ${p.businessName}. Send it now or schedule it for Christmas morning at 9am.`}
                </p>
              </div>
              <dl className="vbx-ledger">
                <div>
                  <dt>Delivery</dt>
                  <dd>Instant, or 25 December at 9am ({p.whatsapp ? "email & WhatsApp" : "email"})</dd>
                </div>
                <div>
                  <dt>Guidance</dt>
                  <dd>We help them choose the right therapy on arrival</dd>
                </div>
                <div>
                  <dt>Validity</dt>
                  <dd>{p.settings.expiryYears} years · remaining balance stays on card</dd>
                </div>
              </dl>
            </div>
          </div>
        </section>

        <section className="vb vb--xmas" aria-label="Configure your Christmas gift voucher">
          <div className="vb__grid">
            <div className="vb__preview">
              <div className="vbx-stage">
                <div className="vbx-stage__head">
                  <span>Live preview</span>
                  <span>{colourway.name}</span>
                </div>
                <div className="vbx-stage__card">
                  <RevealCard
                    colourway={colourway}
                    businessName={p.businessName}
                    title={title}
                    forName={toName.trim() || "Someone special"}
                    code="Issued"
                    expiryLabel={expiryLabel}
                    logoSrc={p.logoSrc}
                    town={p.town}
                    preview
                  />
                </div>
                <p className="vbx-stage__cue">Hover or tilt to preview the foil finish.</p>

                <div className={`vbx-slip${message.trim() ? "" : " vbx-slip--empty"}`}>
                  <span className="vbx-slip__k">Personal note</span>
                  <p className="vbx-slip__body">
                    {message.trim()
                      ? `“${message.trim()}”`
                      : "Add a personal note in Step 02 to include it inside their digital gift card."}
                  </p>
                  {fromName.trim() && <p className="vbx-slip__sig">— {fromName.trim()}</p>}
                </div>
              </div>
            </div>

            {formContent}
          </div>
        </section>

        <section className={`vbx-editorial${p.heroImageSrc ? " vbx-editorial--split" : ""}`} aria-label="How this Christmas gift works">
          {p.heroImageSrc && (
            <div className="vbx-editorial__media">
              <img src={p.heroImageSrc} alt={`${p.businessName} interior`} loading="lazy" />
            </div>
          )}
          <div className="vbx-editorial__body">
            <div className="vbx-editorial__inner">
              <p className="vbx-editorial__k">The guided gift</p>
              <h2>They don&apos;t need to know which therapy to pick.</h2>
              <p className="vbx-editorial__lede">
                Most people receiving a voucher have never tried recovery therapies before. When they arrive, we ask how they have been feeling and guide them to what suits best.
              </p>
              <ol className="vbx-rows">
                <li>
                  <span className="vbx-rows__n">01</span>
                  <div>
                    <strong>Choose a finish &amp; amount</strong>
                    <p>Ready in two minutes, right up to Christmas Eve.</p>
                  </div>
                </li>
                <li>
                  <span className="vbx-rows__n">02</span>
                  <div>
                    <strong>Delivered wrapped digitally</strong>
                    <p>Send straight away or hold until Christmas morning at 9am.</p>
                  </div>
                </li>
                <li>
                  <span className="vbx-rows__n">03</span>
                  <div>
                    <strong>Spend across visits for {p.settings.expiryYears} years</strong>
                    <p>Valid for any therapy or massage, with any remaining balance kept on their voucher.</p>
                  </div>
                </li>
              </ol>
            </div>
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="vb">
      <style dangerouslySetInnerHTML={{ __html: VB_CSS }} />
      <div className="vb__head">
        <h1>Gift vouchers</h1>
        <p>{p.intro || `Buy a gift voucher for ${p.businessName}. Send it now or on a date you choose.`}</p>
      </div>
      <div className="vb__grid">
        <div className="vb__preview">
          <RevealCard
            colourway={colourway}
            businessName={p.businessName}
            title={title}
            forName={toName.trim() || "someone special"}
            code="Issued"
            expiryLabel={expiryLabel}
            logoSrc={p.logoSrc}
            town={p.town}
            preview
          />
          {message.trim() && <p className="vb__note">&ldquo;{message.trim()}&rdquo;{fromName.trim() ? ` From ${fromName.trim()}.` : ""}</p>}
        </div>
        {formContent}
      </div>
    </div>
  );
}

const HERO_GRAIN_SVG = encodeURIComponent(
  `<svg xmlns='http://www.w3.org/2000/svg' width='160' height='160'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='0.8' numOctaves='3' stitchTiles='stitch'/></filter><rect width='100%' height='100%' filter='url(#n)' opacity='0.5'/></svg>`,
);

const VB_CSS = `
.vb{max-width:1180px;margin:0 auto;padding:clamp(40px,7vw,96px) 16px clamp(56px,8vw,110px);box-sizing:border-box}
@media(min-width:640px){.vb{padding-left:clamp(18px,4vw,40px);padding-right:clamp(18px,4vw,40px)}}
.vb *,.vb *::before,.vb *::after{box-sizing:border-box}
.vb__head h1{font-size:clamp(34px,6vw,60px);line-height:1.05;margin:0}
.vb__head p{margin:.7em 0 0;max-width:56ch;opacity:.78;line-height:1.6}
.vb__grid{display:grid;gap:clamp(28px,4vw,56px);margin-top:clamp(26px,4vw,44px)}
@media(min-width:900px){.vb__grid{grid-template-columns:minmax(0,1fr) minmax(0,1fr);align-items:start}.vb__preview{position:sticky;top:96px}}
.vb__note{margin:18px auto 0;max-width:420px;text-align:center;font-style:italic;opacity:.8;line-height:1.6;overflow-wrap:anywhere}
.vb fieldset{border:0;padding:0;margin:0 0 28px;min-width:0}
.vb legend{font-size:13px;font-weight:600;letter-spacing:.06em;text-transform:uppercase;margin:0 0 12px;padding:0}
.vb__chips{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:12px;outline:none}
.vb__chip{min-height:44px;padding:0 18px;border-radius:999px;border:1px solid rgba(127,127,127,.55);background:transparent;color:inherit;font:inherit;font-size:15px;line-height:1.2;cursor:pointer;max-width:100%;overflow-wrap:anywhere}
.vb__chip[aria-pressed="true"]{border-color:currentColor;box-shadow:inset 0 0 0 1px currentColor;font-weight:600}
.vb__field{display:block;margin:0 0 12px}
.vb__field > span:first-child{display:block;font-size:14px;margin-bottom:6px;opacity:.8}
.vb input,.vb textarea,.vb select{display:block;width:100%;min-height:48px;padding:12px 16px;border-radius:10px;border:1px solid rgba(127,127,127,.55);background:transparent;color:inherit;font:inherit;font-size:16px}
.vb textarea{min-height:96px;resize:vertical}
.vb__select{position:relative;display:block}
.vb select{appearance:none;-webkit-appearance:none;padding-right:40px;cursor:pointer}
/* Kept on purpose: the native dropdown list is painted by the browser on a light panel even on dark sites, and the select inherits a light text colour there. */
.vb select option{color:#111;background:#fff}
.vb__select svg{position:absolute;right:12px;top:50%;transform:translateY(-50%);pointer-events:none;opacity:.75}
.vb__swatches{display:flex;flex-wrap:wrap;gap:12px;outline:none}
.vb__swatch{width:48px;height:48px;border-radius:50%;border:2px solid transparent;cursor:pointer;padding:0}
.vb__swatch[aria-pressed="true"]{outline:2px solid currentColor;outline-offset:3px}
.vb__hint{margin:4px 0 0;font-size:13px;opacity:.7;line-height:1.5}
.vb__error{display:flex;align-items:flex-start;gap:8px;margin:4px 0 12px;padding-left:10px;border-left:3px solid currentColor;font-size:14px;line-height:1.4;font-weight:600}
.vb__errorIcon{flex:none;margin-top:1px}
.vb__pay{display:block;width:100%;min-height:54px;padding:0 24px;border:0;border-radius:999px;font:inherit;font-size:17px;font-weight:600;cursor:pointer;margin-top:4px}
.vb__pay[disabled]{opacity:.65;cursor:progress}
.vb__trust{margin-top:14px;display:flex;flex-direction:column;gap:10px}
.vb__badges{list-style:none;display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin:0;padding:0}
.vb__badge{display:inline-flex;align-items:center;justify-content:center;height:32px;padding:0 10px;border-radius:6px;background:#fff;border:1px solid rgba(127,127,127,.28);box-shadow:0 1px 2px rgba(0,0,0,.04)}
.vb__badge svg{display:block}
.vb__secure{display:flex;align-items:flex-start;gap:6px;margin:0}
.vb__lock{flex:none;margin-top:3px;opacity:.85}
.vb__closed{padding:clamp(20px,4vw,32px);border:1px solid rgba(127,127,127,.4);border-radius:14px}
.vb__closed h2{margin:0 0 .4em;font-size:clamp(22px,3vw,28px)}
.vb__closed p{margin:0;line-height:1.6;opacity:.85}
.vb :focus-visible{outline:2px solid currentColor;outline-offset:3px}
.vb__pay:focus-visible{outline:2px solid var(--vb-base,currentColor);outline-offset:2px;box-shadow:inset 0 0 0 2px var(--vb-ink,#fff)}
`;

const VB_XMAS_CSS = `
.vbx{--x-pine:#122019;--x-pine-2:#1c3127;--x-timber:#b0844f;--x-brass:#d8bc86;--x-berry:#5c1926;--x-sage:#c7d2bb;--x-plaster:#f2f3ed;--x-bone:#faf9f4;--x-stage:#e9ebe3;--x-ink:#24231f;--x-muted:#575950;width:100%}
.vbx *,.vbx *::before,.vbx *::after{box-sizing:border-box}

/* ── Full-bleed architectural winter hero ── */
.vbx-hero{position:relative;overflow:hidden;background:var(--x-pine);color:#f3f1ea;padding:clamp(38px,7vw,62px) 0 clamp(44px,6vw,76px);border-bottom:1px solid rgba(216,188,134,.22)}
@media(min-width:981px){.vbx-hero{padding-top:clamp(134px,12.5vw,160px)}}
.vbx-hero__grain{position:absolute;inset:0;background-image:url("data:image/svg+xml,${HERO_GRAIN_SVG}");background-size:160px 160px;opacity:.045;mix-blend-mode:overlay;pointer-events:none}
.vbx-wrap{position:relative;z-index:1;max-width:1280px;margin:0 auto;padding:0 clamp(20px,4.2vw,60px)}
.vbx-spread{display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px 20px;padding-top:12px;border-top:1px dotted rgba(242,243,237,.36);font-size:11px;font-weight:500;letter-spacing:.16em;text-transform:uppercase;color:var(--x-sage)}
@media(max-width:520px){.vbx-spread__mid{display:none}}
.vbx-hero__grid{display:grid;gap:clamp(28px,4.5vw,64px);margin-top:clamp(28px,4vw,48px);align-items:end}
@media(min-width:900px){.vbx-hero__grid{grid-template-columns:minmax(0,1.15fr) minmax(0,.85fr)}}
.vbx-hero h1{margin:0;font-family:inherit;font-weight:400;font-size:clamp(36px,4.8vw,64px);line-height:1.02;letter-spacing:-.03em;color:#f5f3ec}
.vbx-rule{width:48px;height:1px;background:var(--x-timber);margin:clamp(18px,2.4vw,26px) 0}
.vbx-hero__lede{margin:0;max-width:46ch;font-size:clamp(15px,1.2vw,17px);line-height:1.6;font-weight:400;color:rgba(242,243,237,.78)}

.vbx-ledger{margin:0;padding:0;border-top:1px solid rgba(242,243,237,.16)}
.vbx-ledger > div{display:grid;grid-template-columns:102px minmax(0,1fr);gap:14px;padding:13px 0;border-bottom:1px solid rgba(242,243,237,.16);align-items:baseline}
@media(max-width:440px){.vbx-ledger > div{grid-template-columns:1fr;gap:4px}}
.vbx-ledger dt{margin:0;font-size:11px;font-weight:500;letter-spacing:.16em;text-transform:uppercase;color:var(--x-brass)}
.vbx-ledger dd{margin:0;font-size:14px;line-height:1.45;color:rgba(242,243,237,.88)}

/* ── Main builder workspace (flat, architectural, zero rounded cards) ── */
.vb--xmas{max-width:1280px;padding:clamp(40px,5.5vw,76px) clamp(20px,4.2vw,60px) clamp(56px,7vw,96px)}
.vb--xmas .vb__grid{margin-top:0;gap:clamp(32px,5vw,72px)}
@media(min-width:900px){.vb--xmas .vb__grid{grid-template-columns:minmax(0,.92fr) minmax(0,1.08fr);align-items:start}.vb--xmas .vb__preview{position:sticky;top:36px}}

/* ── Left gallery presentation pedestal ── */
.vbx-stage{background:var(--x-stage);border:1px solid rgba(36,35,31,.1);border-radius:4px;padding:clamp(20px,3vw,30px)}
.vbx-stage__head{display:flex;justify-content:space-between;align-items:center;gap:12px;padding-bottom:14px;margin-bottom:24px;border-bottom:1px solid rgba(36,35,31,.12);font-size:11px;font-weight:500;letter-spacing:.16em;text-transform:uppercase;color:var(--x-ink)}
.vbx-stage__head span:last-child{color:#6d5434}
.vbx-stage__card{padding:4px 0 8px}
.vbx-stage__cue{margin:16px 0 0;text-align:center;font-size:12px;letter-spacing:.02em;color:var(--x-muted)}

.vbx-slip{margin-top:20px;padding:16px 18px;background:var(--x-bone);border:1px solid rgba(36,35,31,.1);border-top:2px solid var(--x-timber);border-radius:2px}
.vbx-slip--empty{background:rgba(250,249,244,.65)}
.vbx-slip__k{display:block;font-size:10px;font-weight:500;letter-spacing:.18em;text-transform:uppercase;color:#6d5434;margin-bottom:6px}
.vbx-slip__body{margin:0;font-size:14.5px;line-height:1.55;color:var(--x-ink);overflow-wrap:anywhere}
.vbx-slip--empty .vbx-slip__body{font-size:13px;color:var(--x-muted)}
.vbx-slip__sig{margin:8px 0 0;font-size:12px;font-weight:500;letter-spacing:.08em;text-transform:uppercase;color:var(--x-muted)}

/* ── Right architectural form ── */
.vb--xmas .vb__form{color:var(--x-ink)}
.vb--xmas fieldset{margin:0 0 30px;padding:0 0 28px;border-bottom:1px solid rgba(36,35,31,.14)}
.vb--xmas fieldset:last-of-type{margin-bottom:24px;padding-bottom:0;border-bottom:0}
.vb--xmas legend{display:flex;align-items:baseline;gap:10px;font-size:12px;font-weight:500;letter-spacing:.16em;text-transform:uppercase;color:var(--x-ink);margin:0 0 16px}
.vbx-stepNum{color:#7c5d36;font-variant-numeric:tabular-nums}

.vbx-amountGrid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;outline:none}
@media(max-width:420px){.vbx-amountGrid{grid-template-columns:repeat(2,minmax(0,1fr))}}
.vbx-altRow{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:8px;margin-top:8px;margin-bottom:12px}
.vbx-seg2{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin-bottom:16px}
@media(max-width:440px){.vbx-seg2{grid-template-columns:1fr}}
.vbx-row2{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}
@media(max-width:560px){.vbx-row2{grid-template-columns:1fr;gap:0}}

.vb--xmas .vb__chip{min-height:46px;padding:0 16px;border-radius:4px;border:1px solid rgba(36,35,31,.2);background:var(--x-bone);color:var(--x-ink);font-size:14.5px;font-weight:500;letter-spacing:-.005em;transition:background-color .15s ease,border-color .15s ease,color .15s ease}
.vb--xmas .vb__chip:hover{border-color:var(--x-ink);background:#ffffff}
.vb--xmas .vb__chip[aria-pressed="true"]{background:var(--x-pine);border-color:var(--x-pine);color:#f5f3ec;box-shadow:inset 0 -2px 0 var(--x-timber);font-weight:500}
.vb--xmas .vbx-amountTile{font-variant-numeric:tabular-nums;min-height:48px}
.vb--xmas .vbx-altTile{min-height:42px;font-size:13.5px;color:var(--x-muted)}
.vb--xmas .vbx-altTile[aria-pressed="true"]{color:#f5f3ec}

.vbx-subLabel{margin:18px 0 10px;padding-top:14px;border-top:1px solid rgba(36,35,31,.1);font-size:11px;font-weight:500;letter-spacing:.14em;text-transform:uppercase;color:var(--x-muted)}
.vbx-timingRow{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:10px}
.vbx-timingRow .vb__chip{flex:1 1 auto;display:inline-flex;align-items:center;justify-content:center;text-align:center}
@media(max-width:520px){.vbx-timingRow{display:grid;grid-template-columns:1fr}}
.vb--xmas .vbx-chip--xmas{display:inline-flex;align-items:center;gap:8px;border-color:rgba(92,25,38,.36)}
.vbx-dot{width:7px;height:7px;border-radius:50%;background:var(--x-berry);flex:none}
.vb--xmas .vbx-chip--xmas[aria-pressed="true"]{background:var(--x-berry);border-color:var(--x-berry);color:#faf4ee;box-shadow:inset 0 -2px 0 var(--x-brass)}
.vb--xmas .vbx-chip--xmas[aria-pressed="true"] .vbx-dot{background:var(--x-brass)}
.vbx-scheduledNote{margin:8px 0 4px;padding:11px 14px;border-radius:4px;background:var(--x-stage);border-left:2px solid var(--x-timber);font-size:13.5px;color:var(--x-ink);line-height:1.45}

.vb--xmas .vb__field > span:first-child{font-size:13px;font-weight:500;color:var(--x-ink);opacity:.86;margin-bottom:6px}
.vb--xmas input,.vb--xmas textarea,.vb--xmas select{border-radius:4px;border:1px solid rgba(36,35,31,.22);background:var(--x-bone);color:var(--x-ink);padding:12px 14px;font-size:15px}
.vb--xmas input::placeholder,.vb--xmas textarea::placeholder{color:rgba(87,89,80,.62)}
.vb--xmas input:focus,.vb--xmas textarea:focus,.vb--xmas select:focus{border-color:var(--x-pine);background:#fff;outline:none;box-shadow:0 0 0 1px var(--x-pine)}
.vb--xmas .vb__hint{color:var(--x-muted);opacity:1;font-size:13px}

/* ── Miniature card finish swatches ── */
.vb__swatches--labelled{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}
@media(max-width:460px){.vb__swatches--labelled{grid-template-columns:1fr}}
.vbx-swatchCard{display:flex;align-items:center;gap:12px;min-height:56px;padding:9px 14px;border-radius:4px;border:1px solid rgba(36,35,31,.18);background:var(--x-bone);color:var(--x-ink);font:inherit;font-size:13.5px;font-weight:500;cursor:pointer;text-align:left;transition:border-color .15s ease,background-color .15s ease}
.vbx-swatchCard:hover{border-color:var(--x-ink);background:#fff}
.vbx-swatchCard[aria-pressed="true"]{border-color:var(--x-pine);background:#fff;box-shadow:inset 0 0 0 1px var(--x-pine),inset 0 -2px 0 var(--x-timber)}
.vbx-swatchCard__mini{position:relative;width:44px;height:28px;border-radius:3px;flex:none;border:1px solid rgba(36,35,31,.18);overflow:hidden}
.vbx-swatchCard__mini::after{content:"";position:absolute;inset:3px;border-radius:1px;border:1px solid var(--sw-foil,#d8bc86);opacity:.55}
.vbx-swatchCard__name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}

/* ── Primary checkout CTA + calm trust footer ── */
.vb--xmas .vb__pay{display:inline-flex;align-items:center;justify-content:center;gap:10px;width:100%;min-height:54px;border-radius:4px;font-size:12.5px;font-weight:500;letter-spacing:.14em;text-transform:uppercase;box-shadow:none;transition:background-color .18s ease,color .18s ease}
.vb--xmas .vb__pay::after{content:"+";font-size:1.2em;line-height:0;transform:translateY(-1px)}
.vb--xmas .vb__pay:hover:not([disabled]){background:var(--x-timber)!important;color:var(--x-ink)!important}
.vb--xmas .vb__trust{margin-top:16px;gap:10px}
.vb--xmas .vb__badge{height:28px;padding:0 8px;border-radius:3px;background:rgba(255,255,255,.72);border:1px solid rgba(36,35,31,.12);box-shadow:none;opacity:.88}

/* ── Full-bleed matte sage editorial band ("The Guided Gift") ── */
.vbx-editorial{background:var(--x-sage);color:var(--x-ink);border-top:1px solid rgba(36,35,31,.1)}
.vbx-editorial--split{display:grid}
@media(min-width:900px){.vbx-editorial--split{grid-template-columns:minmax(0,1fr) minmax(0,1fr)}}
.vbx-editorial__media{position:relative;min-height:300px;background:#24231f;overflow:hidden}
.vbx-editorial__media img{width:100%;height:100%;object-fit:cover;display:block}
.vbx-editorial__body{padding:clamp(44px,6vw,84px) clamp(20px,4.8vw,64px);display:flex;align-items:center}
.vbx-editorial__inner{max-width:560px;width:100%}
.vbx-editorial:not(.vbx-editorial--split) .vbx-editorial__inner{max-width:1160px;margin:0 auto}
.vbx-editorial__k{margin:0;font-size:11px;font-weight:500;letter-spacing:.16em;text-transform:uppercase;color:#3d4734}
.vbx-editorial h2{margin:14px 0 0;font-family:inherit;font-weight:400;font-size:clamp(26px,3vw,38px);line-height:1.1;letter-spacing:-.025em;color:var(--x-ink)}
.vbx-editorial__lede{margin:16px 0 0;font-size:15px;line-height:1.65;color:rgba(36,35,31,.82);max-width:50ch}
.vbx-rows{margin:28px 0 0;padding:0;list-style:none;border-top:1px solid rgba(36,35,31,.2)}
.vbx-rows li{display:grid;grid-template-columns:36px minmax(0,1fr);gap:14px;padding:16px 0;border-bottom:1px solid rgba(36,35,31,.2);align-items:baseline}
.vbx-rows__n{font-size:11.5px;font-weight:500;letter-spacing:.12em;color:#4a553f;font-variant-numeric:tabular-nums}
.vbx-rows strong{display:block;font-size:14.5px;font-weight:500;color:var(--x-ink);margin-bottom:3px}
.vbx-rows p{margin:0;font-size:13.5px;line-height:1.5;color:rgba(36,35,31,.76)}
`;


/**
 * The "confirming your payment" view re-checks on its own: the server page
 * asks Stripe again each time it renders. Every 5 seconds, at most 12 times.
 */
export function AutoRefresh({ everyMs = 5000, max = 12 }: { everyMs?: number; max?: number }) {
  const router = useRouter();
  useEffect(() => {
    let n = 0;
    const id = window.setInterval(() => {
      n += 1;
      router.refresh();
      if (n >= max) window.clearInterval(id);
    }, everyMs);
    return () => window.clearInterval(id);
  }, [router, everyMs, max]);
  return null;
}
