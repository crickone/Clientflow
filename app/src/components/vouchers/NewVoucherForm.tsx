"use client";

import { useMemo, useState, useTransition } from "react";
import { Mail } from "lucide-react";
import { toast } from "sonner";
import type { Client, Therapy } from "@/lib/db/schema";
import { Button } from "@/components/ui/Button";
import { Card, CardLabel } from "@/components/ui/Card";
import { Input, Label } from "@/components/ui/Input";
import { ClientPicker } from "@/components/clients/ClientPicker";
import { useVocab } from "@/components/providers/VocabProvider";
import { createVoucherAction } from "@/app/vouchers/actions";

interface Props {
  clients: Client[];
  therapies: Therapy[];
}

type Mode = "client" | "guest";

export function NewVoucherForm({ clients: initialClients, therapies }: Props) {
  const vocab = useVocab();
  const [clients, setClients] = useState<Client[]>(initialClients);

  const [purchaserMode, setPurchaserMode] = useState<Mode>("client");
  const [purchaserClientId, setPurchaserClientId] = useState<number | null>(null);
  const [guestPurchaserEmail, setGuestPurchaserEmail] = useState("");

  const [recipientMode, setRecipientMode] = useState<Mode>("guest");
  const [recipientClientId, setRecipientClientId] = useState<number | null>(null);
  const [guestRecipientEmail, setGuestRecipientEmail] = useState("");
  const [sendEmailNow, setSendEmailNow] = useState(false);
  const [emailTo, setEmailTo] = useState("");
  const [emailToTouched, setEmailToTouched] = useState(false);
  const [emailTemplate, setEmailTemplate] = useState<"copy" | "gift">("copy");
  const [saving, startSaving] = useTransition();

  function handleClientCreated(c: Client) {
    setClients((prev) => [c, ...prev]);
  }

  const purchaserClient = clients.find((c) => c.id === purchaserClientId);
  const recipientClient = clients.find((c) => c.id === recipientClientId);
  const resolvedPurchaserEmail =
    purchaserMode === "client" ? (purchaserClient?.email ?? "").trim() : guestPurchaserEmail.trim();
  const resolvedRecipientEmail =
    recipientMode === "client" ? (recipientClient?.email ?? "").trim() : guestRecipientEmail.trim();
  const effectiveEmailTo = (emailToTouched ? emailTo : resolvedRecipientEmail || resolvedPurchaserEmail).trim();

  const defaultExpiry = useMemo(() => {
    const d = new Date();
    // Irish law: a gift voucher lasts at least 5 years (Consumer Rights Act 2022).
    d.setFullYear(d.getFullYear() + 5);
    return d.toISOString().slice(0, 10);
  }, []);

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);

    if (purchaserMode === "client") {
      if (!purchaserClient) {
        toast.error(`Pick a ${vocab.member.toLowerCase()} for the purchaser.`);
        return;
      }
      fd.set("purchaserClientId", String(purchaserClient.id));
      fd.set(
        "purchaserName",
        `${purchaserClient.firstName} ${purchaserClient.lastName}`,
      );
      fd.set("purchaserEmail", purchaserClient.email ?? "");
      fd.set("purchaserPhone", purchaserClient.phone ?? "");
    }

    if (recipientMode === "client") {
      if (!recipientClient) {
        toast.error(`Pick a ${vocab.member.toLowerCase()} for the recipient.`);
        return;
      }
      fd.set("recipientClientId", String(recipientClient.id));
      fd.set(
        "recipientName",
        `${recipientClient.firstName} ${recipientClient.lastName}`,
      );
      fd.set("recipientEmail", recipientClient.email ?? "");
      fd.set("recipientPhone", recipientClient.phone ?? "");
    } else {
      fd.delete("recipientClientId");
    }

    if (sendEmailNow) {
      if (!effectiveEmailTo) {
        toast.error("Enter an email address to send the voucher to, or untick Email voucher now.");
        return;
      }
      fd.set("sendEmailNow", "on");
      fd.set("emailTo", effectiveEmailTo);
      fd.set("emailTemplate", emailTemplate);
    } else {
      fd.delete("sendEmailNow");
    }

    startSaving(async () => {
      const r = await createVoucherAction(fd);
      if (r && !r.ok) toast.error(r.error);
    });
  }

  return (
    <form
      onSubmit={submit}
      style={{ display: "flex", flexDirection: "column", gap: 24 }}
    >
      <Card>
        <CardLabel>Purchaser</CardLabel>
        <ModeToggle value={purchaserMode} onChange={setPurchaserMode} />
        {purchaserMode === "client" ? (
          <ClientPicker
            clients={clients}
            selectedId={purchaserClientId}
            onSelect={setPurchaserClientId}
            onClientCreated={(c) => {
              handleClientCreated(c);
              setPurchaserClientId(c.id);
            }}
          />
        ) : (
          <>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
              <div style={{ gridColumn: "1 / -1" }}>
                <Label htmlFor="purchaserName" srOnly>Name</Label>
                <Input id="purchaserName" name="purchaserName" placeholder="Name" required />
              </div>
              <div>
                <Label htmlFor="purchaserPhone" srOnly>Mobile</Label>
                <Input id="purchaserPhone" name="purchaserPhone" type="tel" inputMode="tel" placeholder="Mobile" />
              </div>
              <div>
                <Label htmlFor="purchaserEmail" srOnly>Email</Label>
                <Input
                  id="purchaserEmail"
                  name="purchaserEmail"
                  type="email"
                  placeholder="Email"
                  value={guestPurchaserEmail}
                  onChange={(e) => setGuestPurchaserEmail(e.target.value)}
                />
              </div>
            </div>
            <p style={{ fontSize: 12, color: "var(--text-tertiary)", margin: "8px 0 0" }}>
              Add a mobile or an email.
            </p>
          </>
        )}
      </Card>

      <Card>
        <CardLabel>Recipient</CardLabel>
        <p
          style={{
            fontSize: 12,
            color: "var(--text-tertiary)",
            margin: "0 0 12px",
          }}
        >
          If you link a {vocab.member.toLowerCase()} here, only that{" "}
          {vocab.member.toLowerCase()} can redeem the voucher. With a mobile
          number, the voucher shows up when they book.
        </p>
        <ModeToggle
          value={recipientMode}
          onChange={setRecipientMode}
          labels={{ client: `Existing ${vocab.member.toLowerCase()}`, guest: "Just a name" }}
        />
        {recipientMode === "client" ? (
          <ClientPicker
            clients={clients}
            selectedId={recipientClientId}
            onSelect={setRecipientClientId}
            onClientCreated={(c) => {
              handleClientCreated(c);
              setRecipientClientId(c.id);
            }}
          />
        ) : (
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
            <div style={{ gridColumn: "1 / -1" }}>
              <Label htmlFor="recipientName" srOnly>Recipient name (optional)</Label>
              <Input id="recipientName" name="recipientName" placeholder="Recipient name (optional)" />
            </div>
            <div>
              <Label htmlFor="recipientPhone" srOnly>Recipient mobile (optional)</Label>
              <Input id="recipientPhone" name="recipientPhone" type="tel" inputMode="tel" placeholder="Recipient mobile (optional)" />
            </div>
            <div>
              <Label htmlFor="recipientEmail" srOnly>Recipient email (optional)</Label>
              <Input
                id="recipientEmail"
                name="recipientEmail"
                type="email"
                placeholder="Recipient email (optional)"
                value={guestRecipientEmail}
                onChange={(e) => setGuestRecipientEmail(e.target.value)}
              />
            </div>
          </div>
        )}
      </Card>

      <Card>
        <CardLabel>Voucher</CardLabel>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
          <div>
            <Label htmlFor="therapyId">{vocab.service}</Label>
            <select
              id="therapyId"
              name="therapyId"
              style={{
                width: "100%",
                background: "var(--bg)",
                border: "1px solid var(--hairline)",
                borderRadius: "var(--radius)",
                padding: "10px 14px",
                color: "var(--text-primary)",
                fontSize: 14,
                fontFamily: "inherit",
              }}
              defaultValue=""
            >
              <option value="">Any {vocab.service.toLowerCase()}</option>
              {therapies.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <Label htmlFor="valueEur">Value (€)</Label>
            <Input
              id="valueEur"
              name="valueEur"
              type="number"
              step="0.01"
              min={0}
              required
              defaultValue={100}
            />
          </div>
          <div>
            <Label htmlFor="expiryDate">Expiry</Label>
            <Input
              id="expiryDate"
              name="expiryDate"
              type="date"
              defaultValue={defaultExpiry}
              min={defaultExpiry}
              required
            />
          </div>
          <div>
            <Label htmlFor="paymentMethod">Paid by</Label>
            <select
              id="paymentMethod"
              name="paymentMethod"
              style={{
                width: "100%",
                background: "var(--bg)",
                border: "1px solid var(--hairline)",
                borderRadius: "var(--radius)",
                padding: "10px 14px",
                color: "var(--text-primary)",
                fontSize: 14,
                fontFamily: "inherit",
              }}
              defaultValue="card"
            >
              <option value="card">Card</option>
              <option value="cash">Cash</option>
              <option value="bank_transfer">Bank transfer</option>
            </select>
          </div>
          <div style={{ gridColumn: "1 / -1" }}>
            <Label htmlFor="message">Personal note (optional)</Label>
            <Input
              id="message"
              name="message"
              placeholder="e.g. Happy birthday! Hope you enjoy a relaxing session."
            />
          </div>
        </div>
      </Card>

      <Card>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
          <label
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 10,
              cursor: "pointer",
              fontSize: 14,
              fontWeight: 600,
              color: "var(--text-primary)",
            }}
          >
            <input
              type="checkbox"
              checked={sendEmailNow}
              onChange={(e) => {
                const checked = e.target.checked;
                setSendEmailNow(checked);
                if (checked) {
                  setEmailTemplate(resolvedRecipientEmail ? "gift" : "copy");
                  if (!emailToTouched) setEmailTo(resolvedRecipientEmail || resolvedPurchaserEmail);
                }
              }}
              style={{ width: 16, height: 16, accentColor: "var(--accent)" }}
            />
            <Mail size={15} style={{ color: "var(--accent-ink)" }} />
            Email this voucher straight away
          </label>
          <span style={{ fontSize: 12, color: "var(--text-tertiary)" }}>
            You can also email it any time from the vouchers list.
          </span>
        </div>

        {sendEmailNow && (
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14, marginTop: 14 }}>
            <div>
              <Label htmlFor="emailTo">Send voucher to</Label>
              <Input
                id="emailTo"
                type="email"
                placeholder="customer@example.ie"
                value={emailToTouched ? emailTo : resolvedRecipientEmail || resolvedPurchaserEmail}
                onChange={(e) => {
                  setEmailToTouched(true);
                  setEmailTo(e.target.value);
                }}
                required={sendEmailNow}
              />
            </div>
            <div>
              <Label htmlFor="emailTemplate">Email style</Label>
              <select
                id="emailTemplate"
                value={emailTemplate}
                onChange={(e) => setEmailTemplate(e.target.value as "copy" | "gift")}
                style={{
                  width: "100%",
                  background: "var(--bg)",
                  border: "1px solid var(--hairline)",
                  borderRadius: "var(--radius)",
                  padding: "10px 14px",
                  color: "var(--text-primary)",
                  fontSize: 14,
                  fontFamily: "inherit",
                }}
              >
                <option value="copy">Customer copy (to buyer / self)</option>
                <option value="gift">Gift email (&ldquo;sent you a gift&rdquo;)</option>
              </select>
            </div>
          </div>
        )}
      </Card>

      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
        }}
      >
        <span style={{ color: "var(--text-tertiary)", fontSize: 12 }}>
          A unique code will be generated automatically.
        </span>
        <Button type="submit" loading={saving}>
          {sendEmailNow ? "Create & email voucher" : "Create voucher"}
        </Button>
      </div>
    </form>
  );
}

function ModeToggle({
  value,
  onChange,
  labels,
}: {
  value: Mode;
  onChange: (m: Mode) => void;
  labels?: { client: string; guest: string };
}) {
  const vocab = useVocab();
  const resolved = labels ?? {
    client: `Existing ${vocab.member.toLowerCase()}`,
    guest: "New person / guest",
  };
  return (
    <div style={{ display: "flex", gap: 8, marginBottom: 14 }}>
      {(["client", "guest"] as const).map((m) => (
        <button
          type="button"
          key={m}
          onClick={() => onChange(m)}
          style={{
            padding: "8px 14px",
            borderRadius: "var(--radius)",
            fontSize: 13,
            border: `1px solid ${
              value === m ? "var(--text-primary)" : "var(--hairline)"
            }`,
            background: value === m ? "var(--text-primary)" : "transparent",
            color: value === m ? "var(--bg)" : "var(--text-secondary)",
            cursor: "pointer",
            fontFamily: "inherit",
          }}
        >
          {resolved[m]}
        </button>
      ))}
    </div>
  );
}
