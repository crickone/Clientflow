"use client";

import { useEffect, useMemo, useState } from "react";
import { readArrival } from "@/components/cms/arrivalClient";

export interface PublicBookTherapy {
  id: number;
  name: string;
  group: string;
  durationMinutes: number;
  priceEur: number;
  description: string | null;
}

function buildNextDays(count: number): Array<{ iso: string; dayShort: string; dayNum: string }> {
  const out: Array<{ iso: string; dayShort: string; dayNum: string }> = [];
  const base = new Date();
  for (let i = 0; i < count; i++) {
    const d = new Date(base.getFullYear(), base.getMonth(), base.getDate() + i);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const dd = String(d.getDate()).padStart(2, "0");
    out.push({
      iso: `${y}-${m}-${dd}`,
      dayShort: i === 0 ? "Today" : d.toLocaleDateString("en-IE", { weekday: "short" }),
      dayNum: d.toLocaleDateString("en-IE", { day: "numeric", month: "short" }),
    });
  }
  return out;
}

function fmtEuro(eur: number): string {
  return Number.isInteger(eur) ? `€${eur}` : `€${eur.toFixed(2)}`;
}

export function PublicBookingWidget({
  siteSlug,
  businessName,
  location,
  phone,
  accentHex,
  therapies,
  initialTherapyId,
}: {
  siteSlug: string;
  businessName: string;
  location: string | null;
  phone: string | null;
  accentHex: string;
  therapies: PublicBookTherapy[];
  initialTherapyId?: number;
}) {
  const days = useMemo(() => buildNextDays(14), []);
  const [therapyId, setTherapyId] = useState<number>(
    () => therapies.find((t) => t.id === initialTherapyId)?.id ?? therapies[0]?.id ?? 0,
  );
  const [date, setDate] = useState<string>(() => days[0]?.iso ?? "");
  const [slots, setSlots] = useState<string[]>([]);
  const [closed, setClosed] = useState(false);
  const [loadingSlots, setLoadingSlots] = useState(false);
  const [slotsError, setSlotsError] = useState<string | null>(null);
  const [selectedTime, setSelectedTime] = useState<string | null>(null);

  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [email, setEmail] = useState("");
  const [clientPhone, setClientPhone] = useState("");
  const [notes, setNotes] = useState("");
  const [honeypot, setHoneypot] = useState("");

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState<{
    date: string;
    startTime: string;
    endTime: string;
    therapyName: string;
    priceEur: number;
  } | null>(null);

  const activeTherapy = useMemo(
    () => therapies.find((t) => t.id === therapyId) ?? therapies[0] ?? null,
    [therapies, therapyId],
  );

  useEffect(() => {
    if (!activeTherapy || !date || confirmed) return;
    let cancelled = false;
    setLoadingSlots(true);
    setSlotsError(null);
    setSelectedTime(null);

    fetch(
      `/api/site/book/slots?site=${encodeURIComponent(siteSlug)}&date=${encodeURIComponent(date)}&therapyId=${activeTherapy.id}`,
      { cache: "no-store" },
    )
      .then((res) => res.json())
      .then((json: { ok: boolean; slots?: string[]; closed?: boolean; error?: string }) => {
        if (cancelled) return;
        if (!json.ok) {
          setSlots([]);
          setClosed(false);
          setSlotsError(json.error || "Could not load times.");
          return;
        }
        setSlots(json.slots ?? []);
        setClosed(Boolean(json.closed));
      })
      .catch(() => {
        if (!cancelled) {
          setSlots([]);
          setSlotsError("Could not reach booking calendar. Please try again.");
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingSlots(false);
      });

    return () => {
      cancelled = true;
    };
  }, [siteSlug, activeTherapy, date, confirmed]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!activeTherapy || !selectedTime || submitting) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      const res = await fetch("/api/site/book", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          siteSlug,
          therapyId: activeTherapy.id,
          date,
          startTime: selectedTime,
          firstName,
          lastName,
          email,
          phone: clientPhone,
          notes,
          website: honeypot,
          arrival: readArrival(),
        }),
      });
      const json = (await res.json().catch(() => null)) as
        | { ok: true; date: string; startTime: string; endTime: string; therapyName: string; priceEur: number }
        | { ok: false; error?: string }
        | null;
      if (!res.ok || !json || !json.ok) {
        setSubmitError(json && !json.ok && json.error ? json.error : "Booking failed. Please try another slot.");
        return;
      }
      try {
        const fbq = (window as unknown as { fbq?: (...args: unknown[]) => void }).fbq;
        if (typeof fbq === "function") {
          fbq("track", "Schedule", {
            value: json.priceEur,
            currency: "EUR",
            content_name: json.therapyName,
          });
        }
      } catch {
        /* optional browser pixel */
      }
      setConfirmed({
        date: json.date,
        startTime: json.startTime,
        endTime: json.endTime,
        therapyName: json.therapyName,
        priceEur: json.priceEur,
      });
    } catch {
      setSubmitError("Connection interrupted. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  if (therapies.length === 0) {
    return (
      <div style={{ maxWidth: 680, margin: "40px auto", padding: 24, border: "1px solid #e5e7eb", borderRadius: 12 }}>
        <h2 style={{ margin: "0 0 8px", fontSize: 20 }}>Online booking unavailable</h2>
        <p style={{ margin: 0, color: "#4b5563", fontSize: 14 }}>
          {phone ? `Please call ${businessName} on ${phone} to book your appointment.` : `Contact ${businessName} directly to book.`}
        </p>
      </div>
    );
  }

  return (
    <div
      style={{
        maxWidth: 740,
        margin: "0 auto",
        padding: "28px 18px 48px",
        fontFamily: "system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
        color: "#111827",
      }}
    >
      <div style={{ marginBottom: 22 }}>
        <div style={{ fontSize: 12, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.08em", color: accentHex }}>
          Direct booking · {businessName}
        </div>
        <h1 style={{ margin: "6px 0 6px", fontSize: 28, lineHeight: 1.15, fontWeight: 700, letterSpacing: "-0.02em" }}>
          Book your session online
        </h1>
        <p style={{ margin: 0, color: "#4b5563", fontSize: 14.5 }}>
          Real-time room and therapist availability with instant confirmation.{location ? ` Located at ${location}.` : ""}
        </p>
      </div>

      {confirmed ? (
        <div
          style={{
            padding: 24,
            borderRadius: 14,
            border: `1.5px solid ${accentHex}`,
            background: "#f9fafb",
            display: "grid",
            gap: 10,
          }}
        >
          <div style={{ fontSize: 12, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.07em", color: accentHex }}>
            Booking confirmed
          </div>
          <h2 style={{ margin: 0, fontSize: 22 }}>{confirmed.therapyName}</h2>
          <p style={{ margin: 0, fontSize: 15, color: "#1f2937" }}>
            <strong>{confirmed.date}</strong> · {confirmed.startTime} to {confirmed.endTime}
          </p>
          <p style={{ margin: 0, fontSize: 14, color: "#4b5563" }}>
            Pay at clinic on arrival ({fmtEuro(confirmed.priceEur)}). Confirmation has been sent to your contact details.
            {phone ? ` Need to change your time? Call ${phone}.` : ""}
          </p>
          <div style={{ marginTop: 8 }}>
            <button
              type="button"
              onClick={() => {
                setConfirmed(null);
                setSelectedTime(null);
              }}
              style={{
                padding: "10px 16px",
                borderRadius: 8,
                border: "none",
                background: accentHex,
                color: "#ffffff",
                fontWeight: 600,
                fontSize: 14,
                cursor: "pointer",
              }}
            >
              Book another session
            </button>
          </div>
        </div>
      ) : (
        <form onSubmit={handleSubmit} style={{ display: "grid", gap: 22 }}>
          {/* Step 1: Select Treatment */}
          <section style={{ display: "grid", gap: 8 }}>
            <label htmlFor="public-book-therapy" style={{ fontSize: 12, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.07em", color: "#4b5563" }}>
              1. Choose treatment
            </label>
            <select
              id="public-book-therapy"
              value={therapyId}
              onChange={(e) => setTherapyId(Number(e.target.value))}
              style={{
                height: 46,
                padding: "0 14px",
                borderRadius: 10,
                border: "1px solid #d1d5db",
                background: "#ffffff",
                color: "#111827",
                fontSize: 15,
                fontWeight: 600,
              }}
            >
              {therapies.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} ({t.durationMinutes} min · {fmtEuro(t.priceEur)})
                </option>
              ))}
            </select>
            {activeTherapy?.description && (
              <p style={{ margin: 0, fontSize: 13.5, color: "#4b5563" }}>{activeTherapy.description}</p>
            )}
          </section>

          {/* Step 2: Select Date & Time */}
          <section style={{ display: "grid", gap: 10 }}>
            <div style={{ fontSize: 12, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.07em", color: "#4b5563" }}>
              2. Pick a date &amp; time
            </div>
            <div style={{ display: "flex", gap: 8, overflowX: "auto", paddingBottom: 4 }}>
              {days.map((d) => {
                const active = d.iso === date;
                return (
                  <button
                    key={d.iso}
                    type="button"
                    onClick={() => setDate(d.iso)}
                    style={{
                      flex: "0 0 auto",
                      minWidth: 72,
                      padding: "9px 10px",
                      borderRadius: 10,
                      border: active ? `1.5px solid ${accentHex}` : "1px solid #d1d5db",
                      background: active ? accentHex : "#ffffff",
                      color: active ? "#ffffff" : "#111827",
                      display: "grid",
                      gap: 2,
                      textAlign: "center",
                      cursor: "pointer",
                    }}
                  >
                    <span style={{ fontSize: 11, fontWeight: 700, opacity: active ? 0.92 : 0.65 }}>{d.dayShort}</span>
                    <span style={{ fontSize: 12.5, fontWeight: 600 }}>{d.dayNum}</span>
                  </button>
                );
              })}
            </div>

            {loadingSlots ? (
              <div style={{ padding: 16, borderRadius: 10, border: "1px solid #e5e7eb", color: "#4b5563", fontSize: 14 }}>
                Checking available times...
              </div>
            ) : slotsError ? (
              <div style={{ padding: 16, borderRadius: 10, border: "1px solid #fca5a5", color: "#b91c1c", fontSize: 14 }}>
                {slotsError}
              </div>
            ) : slots.length === 0 ? (
              <div style={{ padding: 16, borderRadius: 10, border: "1px solid #e5e7eb", color: "#4b5563", fontSize: 14 }}>
                {closed ? "Closed on this day. Please pick another date." : "No open slots on this day. Please pick another date."}
              </div>
            ) : (
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(84px, 1fr))", gap: 8 }}>
                {slots.map((time) => {
                  const active = selectedTime === time;
                  return (
                    <button
                      key={time}
                      type="button"
                      onClick={() => setSelectedTime(time)}
                      style={{
                        height: 40,
                        borderRadius: 8,
                        border: active ? `1.5px solid ${accentHex}` : "1px solid #d1d5db",
                        background: active ? accentHex : "#ffffff",
                        color: active ? "#ffffff" : "#111827",
                        fontSize: 13.5,
                        fontWeight: 600,
                        cursor: "pointer",
                      }}
                    >
                      {time}
                    </button>
                  );
                })}
              </div>
            )}
          </section>

          {/* Step 3: Your Details */}
          <section style={{ display: "grid", gap: 10 }}>
            <div style={{ fontSize: 12, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.07em", color: "#4b5563" }}>
              3. Your details
            </div>
            <div style={{ position: "absolute", left: -9999 }} aria-hidden="true">
              <input tabIndex={-1} autoComplete="off" value={honeypot} onChange={(e) => setHoneypot(e.target.value)} />
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 10 }}>
              <input
                type="text"
                required
                placeholder="First name *"
                value={firstName}
                onChange={(e) => setFirstName(e.target.value)}
                style={{ height: 44, padding: "0 12px", borderRadius: 8, border: "1px solid #d1d5db", fontSize: 14.5 }}
              />
              <input
                type="text"
                placeholder="Last name"
                value={lastName}
                onChange={(e) => setLastName(e.target.value)}
                style={{ height: 44, padding: "0 12px", borderRadius: 8, border: "1px solid #d1d5db", fontSize: 14.5 }}
              />
              <input
                type="email"
                placeholder="Email address"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                style={{ height: 44, padding: "0 12px", borderRadius: 8, border: "1px solid #d1d5db", fontSize: 14.5 }}
              />
              <input
                type="tel"
                placeholder="Mobile phone"
                value={clientPhone}
                onChange={(e) => setClientPhone(e.target.value)}
                style={{ height: 44, padding: "0 12px", borderRadius: 8, border: "1px solid #d1d5db", fontSize: 14.5 }}
              />
            </div>
            <input
              type="text"
              placeholder="Optional notes (e.g. first visit, area to focus on)"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              maxLength={250}
              style={{ height: 44, padding: "0 12px", borderRadius: 8, border: "1px solid #d1d5db", fontSize: 14.5 }}
            />
          </section>

          {submitError && (
            <div style={{ color: "#b91c1c", fontSize: 14, fontWeight: 500 }} role="alert">
              {submitError}
            </div>
          )}

          <button
            type="submit"
            disabled={!selectedTime || !firstName.trim() || (!email.trim() && !clientPhone.trim()) || submitting}
            style={{
              height: 48,
              borderRadius: 10,
              border: "none",
              background: accentHex,
              color: "#ffffff",
              fontSize: 15,
              fontWeight: 700,
              cursor: !selectedTime || submitting ? "not-allowed" : "pointer",
              opacity: !selectedTime || !firstName.trim() || (!email.trim() && !clientPhone.trim()) || submitting ? 0.55 : 1,
            }}
          >
            {submitting
              ? "Confirming booking..."
              : selectedTime && activeTherapy
                ? `Confirm ${activeTherapy.name} · ${selectedTime} (${fmtEuro(activeTherapy.priceEur)})`
                : "Select a time to continue"}
          </button>
        </form>
      )}
    </div>
  );
}
