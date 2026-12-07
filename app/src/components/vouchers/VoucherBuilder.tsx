"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertCircle } from "lucide-react";

import { RevealCard } from "@/components/vouchers/RevealCard";
import { PaymentTrustBadges } from "@/components/vouchers/PaymentTrustBadges";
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
 * cannot know comes from the site's own stylesheet; it sets layout, and
 * colours only on the card and the Pay button, which wear the chosen
 * colourway. Checks run in the browser with the same rules the server uses
 * (lib/vouchers/model validateOrder), so the server's answer is never a
 * surprise.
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
  /** Optional local town/city shown in the seasonal header eyebrow. */
  town?: string;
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
            content_ids: ["gift-voucher"],
            content_type: "product",
            num_items: 1,
          },
          { eventID: eventId },
        );
      }
    } catch {
      /* the Pixel is optional */
    }
    try {
      const res = await fetch("/api/voucher-store/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: p.token, order: draft, eventId }),
      });
      const data = (await res.json().catch(() => null)) as { ok?: boolean; url?: string; error?: string; field?: OrderDraftField } | null;
      if (data?.ok && data.url) {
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

  return (
    <div className={`vb${isChristmas ? " vb--xmas" : ""}`}>
      <style dangerouslySetInnerHTML={{ __html: isChristmas ? VB_CSS + VB_XMAS_CSS : VB_CSS }} />

      {isChristmas ? (
        <section className="vbx-hero" aria-label="Christmas gift vouchers">
          <svg className="vbx-hero__sprig vbx-hero__sprig--left" viewBox="0 0 220 220" fill="none" aria-hidden>
            <path d="M-8 190 C44 138, 92 92, 168 40" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
            <path d="M22 162 L6 128 M46 140 L26 106 M72 118 L52 86 M100 94 L82 64 M128 72 L114 46 M38 148 L74 160 M64 126 L102 136 M92 102 L128 112 M120 80 L152 86" stroke="currentColor" strokeWidth="1.15" strokeLinecap="round" />
            <circle cx="152" cy="48" r="3" fill="#b4404d" opacity=".78" />
            <circle cx="144" cy="56" r="2.3" fill="#b4404d" opacity=".68" />
            <circle cx="159" cy="57" r="2.1" fill="#b4404d" opacity=".62" />
          </svg>
          <svg className="vbx-hero__sprig vbx-hero__sprig--right" viewBox="0 0 220 220" fill="none" aria-hidden>
            <path d="M228 30 C176 82, 128 128, 52 180" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
            <path d="M198 58 L214 92 M174 80 L194 114 M148 102 L168 134 M120 126 L138 156 M92 148 L106 174 M182 72 L146 60 M156 94 L118 84 M128 118 L92 108 M100 140 L68 134" stroke="currentColor" strokeWidth="1.15" strokeLinecap="round" />
            <path d="M182 26 L184.5 34.5 L193 37 L184.5 39.5 L182 48 L179.5 39.5 L171 37 L179.5 34.5 Z" fill="currentColor" />
            <path d="M158 18 L159.4 22.6 L164 24 L159.4 25.4 L158 30 L156.6 25.4 L152 24 L156.6 22.6 Z" fill="currentColor" opacity=".7" />
          </svg>
          <div className="vbx-hero__inner">
            <div className="vbx-eyebrow">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
                <path d="M12 1l2.4 8.6L23 12l-8.6 2.4L12 23l-2.4-8.6L1 12l8.6-2.4L12 1z" />
              </svg>
              <span>Christmas {christmasYear}{p.town ? ` · ${p.town}` : ""} · Online Gift Vouchers</span>
            </div>
            <h1>Give the gift of feeling well this Christmas.</h1>
            <p className="vbx-hero__lede">
              {p.intro || `A gift voucher for ${p.businessName}. Send it instantly or schedule it for Christmas morning at 9am.`}
            </p>
            <ul className="vbx-pillars">
              <li>
                <span className="vbx-pillar__k">Delivery</span>
                <span className="vbx-pillar__v">Instant or 25 Dec at 9am ({p.whatsapp ? "email & WhatsApp" : "email"})</span>
              </li>
              <li>
                <span className="vbx-pillar__k">No guesswork</span>
                <span className="vbx-pillar__v">Guided on arrival to the right therapy or massage</span>
              </li>
              <li>
                <span className="vbx-pillar__k">Valid {p.settings.expiryYears} years</span>
                <span className="vbx-pillar__v">Any unused balance stays safely on the voucher</span>
              </li>
            </ul>
          </div>
        </section>
      ) : (
        <div className="vb__head">
          <h1>Gift vouchers</h1>
          <p>{p.intro || `Buy a gift voucher for ${p.businessName}. Send it now or on a date you choose.`}</p>
        </div>
      )}

      <div className="vb__grid">
        <div className="vb__preview">
          <div className={isChristmas ? "vbx-stage" : undefined}>
            {isChristmas && (
              <div className="vbx-stage__head">
                <span>Live voucher preview</span>
                <span>{colourway.name}</span>
              </div>
            )}
            <RevealCard
              colourway={colourway}
              businessName={p.businessName}
              title={title}
              forName={toName.trim() || "someone special"}
              code="Your code"
              expiryLabel={expiryLabel}
            />
            {isChristmas ? (
              <div className={`vbx-noteCard${message.trim() ? "" : " vbx-noteCard--empty"}`}>
                <p className="vbx-noteCard__quote">
                  {message.trim() ? <>&ldquo;{message.trim()}&rdquo;</> : "Add a personal Christmas note and it will appear inside their gift card."}
                </p>
                {(fromName.trim() || toName.trim()) && (
                  <p className="vbx-noteCard__sig">
                    {toName.trim() ? `For ${toName.trim()}` : ""}
                    {toName.trim() && fromName.trim() ? " · " : ""}
                    {fromName.trim() ? `From ${fromName.trim()}` : ""}
                  </p>
                )}
              </div>
            ) : (
              message.trim() && <p className="vb__note">&ldquo;{message.trim()}&rdquo;{fromName.trim() ? ` From ${fromName.trim()}.` : ""}</p>
            )}
          </div>

          {isChristmas && (
            <aside className="vbx-guide" aria-label="How this Christmas gift works">
              <div className="vbx-guide__eyebrow">The guided gift</div>
              <h2>Not sure which therapy they would pick?</h2>
              <p>
                Most people receiving a voucher have never tried recovery therapies before. They do not have to guess — when they arrive, we ask how they have been feeling and guide them to what suits best.
              </p>
              <ol className="vbx-guide__steps">
                <li>
                  <strong>Choose a card &amp; amount</strong> — ready in two minutes, right up to Christmas Eve.
                </li>
                <li>
                  <strong>Delivered wrapped digitally</strong> — sent now, or held until Christmas morning at 9am.
                </li>
                <li>
                  <strong>Spend across visits</strong> — valid for {p.settings.expiryYears} years with any remaining balance kept on their voucher.
                </li>
              </ol>
            </aside>
          )}
        </div>

        {!p.token ? (
          <div className="vb__closed">
            <h2>Not taking orders online yet</h2>
            <p>{p.phone ? `To buy a gift voucher, call ${p.phone}.` : `To buy a gift voucher, contact ${p.businessName}.`}</p>
          </div>
        ) : (
          <form className="vb__form" onSubmit={pay} noValidate>
            <fieldset>
              <legend>1. Choose the gift</legend>
              <div className="vb__chips" id={choice.kind === "custom" ? undefined : "vb-amountEur"} tabIndex={-1}>
                {p.settings.amounts.map((a) => (
                  <button key={a} type="button" className="vb__chip" aria-pressed={choice.kind === "amount" && choice.euros === a} onClick={() => {
                      setChoice({ kind: "amount", euros: a });
                      clear("amountEur", "therapyId", "kind");
                    }}>
                    {formatEuro(a)}
                  </button>
                ))}
                {p.settings.allowCustom && (
                  <button type="button" className="vb__chip" aria-pressed={choice.kind === "custom"} onClick={() => {
                      setChoice({ kind: "custom" });
                      clear("amountEur", "therapyId", "kind");
                    }}>
                    Other amount
                  </button>
                )}
                {p.treatments.length > 0 && (
                  <button type="button" className="vb__chip" aria-pressed={choice.kind === "treatment"} onClick={() => {
                      setChoice({ kind: "treatment" });
                      clear("amountEur", "therapyId", "kind");
                    }}>
                    A treatment
                  </button>
                )}
              </div>
              {choice.kind === "custom" && (
                <label className="vb__field">
                  <span>
                    Amount in euros, {formatEuro(p.settings.customMin)} to {formatEuro(p.settings.customMax)}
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
                    <select id="vb-therapyId" value={therapyId ?? ""} onChange={(e) => {
                        setTherapyId(Number(e.target.value) || null);
                        clear("therapyId");
                      }} {...invalid("therapyId")}>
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
              <legend>2. Who is it for?</legend>
              <label className="vb__field">
                <span>To</span>
                <input
                  id="vb-toName"
                  value={toName}
                  maxLength={60}
                  autoComplete="off"
                  aria-required={deliverTo === "recipient" ? "true" : undefined}
                  onChange={(e) => {
                    setToName(e.target.value);
                    clear("toName");
                  }}
                  {...invalid("toName")}
                />
              </label>
              {errorFor("toName")}
              <label className="vb__field">
                <span>From</span>
                <input
                  id="vb-fromName"
                  value={fromName}
                  maxLength={60}
                  aria-required="true"
                  onChange={(e) => {
                    setFromName(e.target.value);
                    clear("fromName");
                  }}
                  {...invalid("fromName")}
                />
              </label>
              {errorFor("fromName")}
              <label className="vb__field">
                <span>Message (optional)</span>
                <textarea
                  id="vb-message"
                  value={message}
                  maxLength={200}
                  rows={3}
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
              <legend>{isChristmas ? "3. Festive card style" : "3. Card colour"}</legend>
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
                        className="vbx-swatchCard__dot"
                        style={{ background: `linear-gradient(135deg, ${c.base}, ${c.base2})`, boxShadow: `inset 0 0 0 2px ${c.foil[0]}` }}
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
              <legend>4. How should it arrive?</legend>
              <div className="vb__chips">
                <button type="button" className="vb__chip" aria-pressed={deliverTo === "recipient"} onClick={() => {
                    setDeliverTo("recipient");
                    clear("deliverTo");
                  }}>
                  Send it to {shownName}
                </button>
                <button type="button" className="vb__chip" aria-pressed={deliverTo === "buyer"} onClick={() => {
                    setDeliverTo("buyer");
                    clear("deliverTo", "recipientEmail", "recipientPhone", "deliverOn");
                  }}>
                  Send it to me
                </button>
              </div>
              {deliverTo === "recipient" && (
                <>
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
                  <p className="vb__hint">
                    {recipientEmail.trim()
                      ? `We email it to ${shownName}.`
                      : p.whatsapp
                        ? `With no email, we send it to ${shownName} on WhatsApp.`
                        : `With no email, we email it to you to pass on.`}
                  </p>
                  <div className="vb__chips">
                    <button type="button" className="vb__chip" aria-pressed={deliveryChoice === "now"} onClick={() => {
                        setWhen("now");
                        clear("deliverOn");
                      }}>
                      Now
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
                      <span>Date (it arrives at 9am)</span>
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
              {deliverTo === "buyer" && <p className="vb__hint">We email the voucher to you. Print it or forward it.</p>}
            </fieldset>

            <fieldset>
              <legend>5. Your details</legend>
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
              <label className="vb__field">
                <span>Your mobile number (optional)</span>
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
            </fieldset>

            {error?.field === "form" || error?.field === "kind" || error?.field === "deliverTo" ? (
              <p className="vb__error" role="alert">
                <AlertCircle size={16} aria-hidden className="vb__errorIcon" />
                <span>{error.message}</span>
              </p>
            ) : null}
            <button type="submit" className="vb__pay" disabled={busy} aria-busy={busy} style={{ background: colourway.base, color: colourway.ink, ["--vb-base" as string]: colourway.base, ["--vb-ink" as string]: colourway.ink }}>
              {busy ? "Opening secure payment" : priceEur > 0 ? `Pay ${formatEuro(priceEur)}` : "Pay"}
            </button>
            <PaymentTrustBadges businessName={p.businessName} expiryLabel={expiryLabel} />
          </form>
        )}
      </div>
    </div>
  );
}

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
.vb--xmas{--x-pine:#152b22;--x-pine-2:#1e3a2e;--x-gold:#c9a462;--x-gold-soft:#e8cfa0;--x-berry:#7d2231;--x-parchment:#faf8f3;--x-sage:#e9eee4;--x-ink:#20221e;--x-muted:#555a51;padding-top:clamp(22px,3.5vw,44px)}
@media(min-width:900px){.vb--xmas{padding-top:124px}}
.vbx-hero{position:relative;overflow:hidden;border-radius:22px;background:radial-gradient(120% 100% at 88% 0%,#244839 0%,#152b22 52%,#0e1e17 100%);color:#fbf6ec;padding:clamp(30px,5vw,56px) clamp(22px,4.5vw,54px);box-shadow:0 28px 60px -34px rgba(14,30,23,.55),inset 0 0 0 1px rgba(232,207,160,.22)}
.vbx-hero::after{content:"";position:absolute;inset:10px;border-radius:14px;border:1px solid rgba(232,207,160,.16);pointer-events:none}
.vbx-hero__sprig{position:absolute;width:clamp(130px,22vw,230px);height:auto;color:var(--x-gold-soft);opacity:.22;pointer-events:none}
.vbx-hero__sprig--left{bottom:-24px;left:-16px}
.vbx-hero__sprig--right{top:-18px;right:-14px}
.vbx-hero__inner{position:relative;z-index:1;max-width:780px}
.vbx-eyebrow{display:inline-flex;align-items:center;gap:8px;padding:6px 14px;border-radius:999px;border:1px solid rgba(232,207,160,.34);background:rgba(255,255,255,.06);color:var(--x-gold-soft);font-size:11.5px;font-weight:600;letter-spacing:.14em;text-transform:uppercase}
.vbx-hero h1{margin:18px 0 0;font-family:"Cormorant Garamond",Georgia,"Times New Roman",serif;font-weight:600;font-size:clamp(36px,5.6vw,62px);line-height:1.02;letter-spacing:-.015em;color:#fbf6ec}
.vbx-hero__lede{margin:16px 0 0;max-width:56ch;font-size:clamp(15px,1.35vw,17px);line-height:1.6;color:rgba(251,246,236,.84)}
.vbx-pillars{list-style:none;margin:28px 0 0;padding:20px 0 0;border-top:1px solid rgba(232,207,160,.2);display:grid;gap:14px 24px}
@media(min-width:680px){.vbx-pillars{grid-template-columns:repeat(3,minmax(0,1fr))}}
.vbx-pillars li{display:flex;flex-direction:column;gap:3px}
.vbx-pillar__k{font-size:11px;font-weight:600;letter-spacing:.14em;text-transform:uppercase;color:var(--x-gold-soft)}
.vbx-pillar__v{font-size:13.5px;line-height:1.45;color:rgba(251,246,236,.9)}

.vb--xmas .vb__grid{margin-top:clamp(24px,3.6vw,38px);gap:clamp(24px,3.4vw,40px)}
@media(min-width:900px){.vb--xmas .vb__grid{grid-template-columns:minmax(0,.95fr) minmax(0,1.05fr)}.vb--xmas .vb__preview{top:88px}}

.vbx-stage{background:linear-gradient(180deg,#f9f6ee 0%,#eff3ea 100%);border:1px solid rgba(21,43,34,.12);border-radius:20px;padding:clamp(18px,3vw,28px);box-shadow:0 18px 40px -30px rgba(21,43,34,.25)}
.vbx-stage__head{display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:16px;font-size:11px;font-weight:600;letter-spacing:.14em;text-transform:uppercase;color:var(--x-pine)}
.vbx-stage__head span:last-child{color:#8a6a35}
.vbx-noteCard{margin-top:18px;padding:16px 18px;border-radius:12px;background:#fffdf9;border:1px solid rgba(201,164,98,.34);text-align:center}
.vbx-noteCard--empty{border-style:dashed;background:rgba(255,253,249,.65)}
.vbx-noteCard__quote{margin:0;font-family:"Cormorant Garamond",Georgia,serif;font-style:italic;font-size:18px;line-height:1.45;color:var(--x-ink);overflow-wrap:anywhere}
.vbx-noteCard--empty .vbx-noteCard__quote{font-family:inherit;font-style:normal;font-size:13px;color:var(--x-muted)}
.vbx-noteCard__sig{margin:8px 0 0;font-size:11.5px;letter-spacing:.1em;text-transform:uppercase;color:#8a6a35;font-weight:600}

.vbx-guide{margin-top:18px;padding:clamp(18px,3vw,26px);border-radius:18px;background:var(--x-sage);border:1px solid rgba(21,43,34,.1);color:var(--x-ink)}
.vbx-guide__eyebrow{font-size:11px;font-weight:600;letter-spacing:.14em;text-transform:uppercase;color:var(--x-pine)}
.vbx-guide h2{margin:8px 0 0;font-family:"Cormorant Garamond",Georgia,serif;font-weight:600;font-size:26px;line-height:1.15;color:var(--x-pine)}
.vbx-guide p{margin:10px 0 0;font-size:14px;line-height:1.6;color:#333932}
.vbx-guide__steps{margin:16px 0 0;padding:0;list-style:none;display:grid;gap:10px;counter-reset:vbx-step}
.vbx-guide__steps li{position:relative;padding-left:32px;font-size:13.5px;line-height:1.5;color:#2b312a;counter-increment:vbx-step}
.vbx-guide__steps li::before{content:counter(vbx-step);position:absolute;left:0;top:1px;width:22px;height:22px;border-radius:50%;background:var(--x-pine);color:var(--x-gold-soft);font-size:11.5px;font-weight:600;display:flex;align-items:center;justify-content:center}
.vbx-guide__steps strong{color:var(--x-pine);font-weight:600}

.vb--xmas .vb__form{background:var(--x-parchment);border:1px solid rgba(201,164,98,.34);border-radius:20px;padding:clamp(20px,3.6vw,34px);box-shadow:0 22px 48px -34px rgba(21,43,34,.22);color:var(--x-ink)}
.vb--xmas fieldset{margin:0 0 26px;padding-bottom:24px;border-bottom:1px solid rgba(21,43,34,.09)}
.vb--xmas fieldset:last-of-type{margin-bottom:22px;padding-bottom:0;border-bottom:0}
.vb--xmas legend{font-size:12px;font-weight:700;letter-spacing:.12em;color:var(--x-pine);margin-bottom:14px}
.vb--xmas .vb__chip{background:#fff;border:1px solid rgba(21,43,34,.22);color:var(--x-ink);padding:0 18px;transition:background-color .15s ease,border-color .15s ease,color .15s ease,box-shadow .15s ease}
.vb--xmas .vb__chip:hover{border-color:var(--x-pine);background:#f3f6f1}
.vb--xmas .vb__chip[aria-pressed="true"]{background:var(--x-pine);border-color:var(--x-pine);color:#fbf6ec;box-shadow:0 0 0 2px rgba(201,164,98,.55)}
.vb--xmas .vbx-chip--xmas{border-color:rgba(125,34,49,.35)}
.vb--xmas .vbx-chip--xmas[aria-pressed="true"]{background:var(--x-berry);border-color:var(--x-berry);color:#fdf6f2;box-shadow:0 0 0 2px rgba(201,164,98,.65)}
.vbx-scheduledNote{margin:6px 0 4px;padding:10px 14px;border-radius:10px;background:#f3ede2;border:1px solid rgba(201,164,98,.4);font-size:13.5px;color:var(--x-pine);font-weight:500;line-height:1.45}

.vb--xmas .vb__field > span:first-child{color:#3c423a;opacity:1;font-weight:500}
.vb--xmas input,.vb--xmas textarea,.vb--xmas select{background:#fff;border:1px solid rgba(21,43,34,.22);color:var(--x-ink)}
.vb--xmas input:focus,.vb--xmas textarea:focus,.vb--xmas select:focus{border-color:var(--x-pine)}
.vb--xmas .vb__hint{color:var(--x-muted);opacity:1}
.vb--xmas .vb__hint+.vb__chips{margin-top:12px}

.vb__swatches--labelled{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}
@media(max-width:440px){.vb__swatches--labelled{grid-template-columns:1fr}}
.vbx-swatchCard{display:flex;align-items:center;gap:12px;min-height:52px;padding:8px 14px;border-radius:12px;border:1px solid rgba(21,43,34,.18);background:#fff;color:var(--x-ink);font:inherit;font-size:14px;font-weight:500;cursor:pointer;text-align:left;transition:border-color .15s ease,box-shadow .15s ease,background-color .15s ease}
.vbx-swatchCard:hover{border-color:var(--x-pine);background:#f7f9f5}
.vbx-swatchCard[aria-pressed="true"]{border-color:var(--x-pine);background:#eff4ee;box-shadow:inset 0 0 0 1px var(--x-pine),0 0 0 2px rgba(201,164,98,.45);font-weight:600}
.vbx-swatchCard__dot{width:30px;height:30px;border-radius:50%;flex:none}
.vbx-swatchCard__name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}

.vb--xmas .vb__pay{min-height:56px;box-shadow:0 14px 28px -16px rgba(14,30,23,.65),inset 0 0 0 1px rgba(232,207,160,.38);letter-spacing:.01em;transition:transform .15s ease,filter .15s ease}
.vb--xmas .vb__pay:hover:not([disabled]){filter:brightness(1.06);transform:translateY(-1px)}
@media(prefers-reduced-motion:reduce){.vb--xmas .vb__pay:hover:not([disabled]){transform:none}}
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
