"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";

import { saveNotifyPrefs, saveSettingsCard } from "@/app/(console)/settings/actions";
import { Button } from "@/components/ui/Button";
import { displayValue, SETTINGS_CARDS, type PlatformSettings, type SettingsCard } from "@/lib/settingsCards";
import { notify } from "@/lib/toast";

/** The platform price cards. Data only in, so a server page can render it; each card saves alone. */
export function SettingsCards({ settings }: { settings: PlatformSettings }) {
  return (
    <>
      {SETTINGS_CARDS.map((card) => (
        // Keyed on the saved values so a refresh after a save resets the inputs to what is stored.
        <SettingsCardForm
          key={`${card.id}:${card.fields.map((f) => settings[f.key]).join(",")}`}
          card={card}
          settings={settings}
        />
      ))}
    </>
  );
}

function SettingsCardForm({ card, settings }: { card: SettingsCard; settings: PlatformSettings }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const values: Record<string, string> = {};
    for (const f of card.fields) values[f.name] = String(data.get(f.name) ?? "");
    setError(null);
    start(async () => {
      const res = await saveSettingsCard(card.id, values);
      if (res.ok) {
        notify.ok(`${card.title} settings saved`);
        router.refresh();
      } else {
        setError(res.error);
        notify.fail(res.error);
      }
    });
  }

  return (
    <form onSubmit={onSubmit} className="card" style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <h2 className="card-title" style={{ margin: 0 }}>{card.title}</h2>
      {card.fields.map((f) => (
        <label key={f.name} style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <span style={{ fontSize: 12.5, color: "var(--text-secondary)" }}>{f.label}</span>
          <input
            className="input"
            type="number"
            name={f.name}
            step={f.kind === "int" ? 1 : 0.01}
            min={0}
            max={f.max}
            defaultValue={displayValue(f, settings)}
            onChange={() => {
              if (error) setError(null);
            }}
            disabled={pending}
            required
          />
          {f.hint && <p style={{ margin: 0, fontSize: 12, color: "var(--text-tertiary)", lineHeight: 1.45 }}>{f.hint}</p>}
        </label>
      ))}
      {error && (
        <p role="alert" style={{ margin: 0, color: "var(--red)", fontSize: 13 }}>
          {error}
        </p>
      )}
      <div style={{ marginTop: "auto", paddingTop: 4 }}>
        <Button variant="primary" size="md" type="submit" loading={pending}>
          {pending ? "Saving…" : card.saveLabel}
        </Button>
      </div>
    </form>
  );
}

/** Signed-in operator's personal alert email settings. */
export function NotifyPrefsCard({ initial }: { initial: { instant: boolean; digest: boolean } }) {
  const router = useRouter();
  const [instant, setInstant] = useState(initial.instant);
  const [digest, setDigest] = useState(initial.digest);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  useEffect(() => {
    setInstant(initial.instant);
    setDigest(initial.digest);
  }, [initial.instant, initial.digest]);

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    start(async () => {
      const res = await saveNotifyPrefs({ instant, digest });
      if (res.ok) {
        notify.ok("Alert email preferences saved");
        router.refresh();
      } else {
        setError(res.error);
        notify.fail(res.error);
      }
    });
  }

  return (
    <form onSubmit={onSubmit} className="card" style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div>
        <h2 className="card-title" style={{ margin: "0 0 4px" }}>Alert emails to you</h2>
        <p style={{ margin: 0, fontSize: 12.5, color: "var(--text-tertiary)" }}>
          Personal delivery preferences for inbox alerts.
        </p>
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <label className="check" style={{ cursor: "pointer" }}>
          <input
            type="checkbox"
            checked={instant}
            onChange={(e) => setInstant(e.target.checked)}
            disabled={pending}
          />
          <span>Instant email when a serious alert opens</span>
        </label>
        <label className="check" style={{ cursor: "pointer" }}>
          <input
            type="checkbox"
            checked={digest}
            onChange={(e) => setDigest(e.target.checked)}
            disabled={pending}
          />
          <span>Morning digest at 8am of all open alerts</span>
        </label>
      </div>
      {error && (
        <p role="alert" style={{ margin: 0, color: "var(--red)", fontSize: 13 }}>
          {error}
        </p>
      )}
      <div style={{ marginTop: "auto", paddingTop: 4 }}>
        <Button variant="primary" size="md" type="submit" loading={pending}>
          {pending ? "Saving…" : "Save preferences"}
        </Button>
      </div>
    </form>
  );
}
