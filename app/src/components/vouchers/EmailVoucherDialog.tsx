"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ExternalLink, Mail, Send } from "lucide-react";
import { toast } from "sonner";

import { emailVoucherAction } from "@/app/vouchers/[code]/actions";
import { Button } from "@/components/ui/Button";
import { Dialog, DialogClose, DialogContent, DialogTrigger } from "@/components/ui/Dialog";
import { Input, Label, Textarea } from "@/components/ui/Input";
import { formatDate, formatEur } from "@/lib/utils";

export interface EmailVoucherTarget {
  id: number;
  code: string;
  valueEur: number;
  treatmentName?: string | null;
  purchaserName: string;
  purchaserEmail?: string | null;
  recipientName?: string | null;
  recipientEmail?: string | null;
  message?: string | null;
  emailedTo?: string | null;
  emailedAt?: number | null;
}

export function EmailVoucherDialog({
  voucher,
  triggerLabel = "Email voucher",
  triggerVariant = "secondary",
  triggerSize = "md",
}: {
  voucher: EmailVoucherTarget;
  triggerLabel?: string;
  triggerVariant?: "secondary" | "outline" | "ghost";
  triggerSize?: "sm" | "md";
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [sending, startSend] = useTransition();

  const knownRecipient = (voucher.recipientEmail ?? "").trim();
  const knownPurchaser = (voucher.purchaserEmail ?? "").trim();
  const defaultEmail = knownRecipient || knownPurchaser || (voucher.emailedTo ?? "").trim();
  const defaultTemplate: "gift" | "copy" =
    voucher.recipientName && defaultEmail && defaultEmail.toLowerCase() !== knownPurchaser.toLowerCase()
      ? "gift"
      : "copy";

  const [toEmail, setToEmail] = useState(defaultEmail);
  const [template, setTemplate] = useState<"gift" | "copy">(defaultTemplate);
  const [message, setMessage] = useState(voucher.message ?? "");

  function handleOpenChange(next: boolean) {
    setOpen(next);
    if (next) {
      const fresh = knownRecipient || knownPurchaser || (voucher.emailedTo ?? "").trim();
      setToEmail(fresh);
      setTemplate(
        voucher.recipientName && fresh && fresh.toLowerCase() !== knownPurchaser.toLowerCase()
          ? "gift"
          : "copy",
      );
      setMessage(voucher.message ?? "");
    }
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const clean = toEmail.trim();
    if (!clean) {
      toast.error("Enter an email address.");
      return;
    }
    startSend(async () => {
      const res = await emailVoucherAction({
        voucherId: voucher.id,
        toEmail: clean,
        template,
        message,
      });
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      toast.success(`Voucher ${voucher.code} emailed to ${res.toEmail}`);
      setOpen(false);
      router.refresh();
    });
  }

  const quickAddresses: Array<{ label: string; email: string; suggestedTemplate: "gift" | "copy" }> = [];
  if (knownRecipient) {
    quickAddresses.push({
      label: `Recipient (${voucher.recipientName || "gift"})`,
      email: knownRecipient,
      suggestedTemplate: "gift",
    });
  }
  if (knownPurchaser && knownPurchaser.toLowerCase() !== knownRecipient.toLowerCase()) {
    quickAddresses.push({
      label: `Buyer (${voucher.purchaserName})`,
      email: knownPurchaser,
      suggestedTemplate: "copy",
    });
  }

  const summaryTitle = voucher.treatmentName
    ? `${voucher.treatmentName} · ${formatEur(voucher.valueEur)}`
    : formatEur(voucher.valueEur);

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>
        <Button type="button" variant={triggerVariant} size={triggerSize}>
          <Mail size={triggerSize === "sm" ? 13 : 15} />
          {triggerLabel}
        </Button>
      </DialogTrigger>

      <DialogContent
        title={`Email voucher ${voucher.code}`}
        description="Send the branded voucher card and code straight to a customer or gift recipient."
        width={480}
      >
        <form onSubmit={submit} style={{ display: "flex", flexDirection: "column", gap: 15 }}>
          {/* Compact voucher summary strip */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 10,
              padding: "10px 13px",
              borderRadius: "var(--radius)",
              background: "var(--surface-2)",
              border: "1px solid var(--hairline)",
              fontSize: 13,
            }}
          >
            <div style={{ minWidth: 0 }}>
              <div style={{ fontWeight: 600, color: "var(--text-primary)" }}>{summaryTitle}</div>
              <div style={{ fontSize: 12, color: "var(--text-tertiary)", marginTop: 2 }}>
                {voucher.recipientName
                  ? `For ${voucher.recipientName} · from ${voucher.purchaserName}`
                  : `For ${voucher.purchaserName}`}
              </div>
            </div>
            <span
              style={{
                fontFamily: "var(--font-mono), ui-monospace, monospace",
                fontSize: 12,
                color: "var(--text-secondary)",
                padding: "3px 8px",
                borderRadius: 6,
                background: "var(--surface-1)",
                border: "1px solid var(--hairline)",
                flexShrink: 0,
              }}
            >
              {voucher.code}
            </span>
          </div>

          {voucher.emailedTo && voucher.emailedAt && (
            <div style={{ fontSize: 12.5, color: "var(--text-tertiary)", marginTop: -6 }}>
              Last emailed to <strong style={{ color: "var(--text-secondary)", fontWeight: 500 }}>{voucher.emailedTo}</strong> on{" "}
              {formatDate(new Date(voucher.emailedAt))}
            </div>
          )}

          {/* Quick-fill chips if buyer/recipient emails exist */}
          {quickAddresses.length > 0 && (
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              {quickAddresses.map((q) => {
                const selected = toEmail.trim().toLowerCase() === q.email.toLowerCase();
                return (
                  <button
                    key={q.email}
                    type="button"
                    onClick={() => {
                      setToEmail(q.email);
                      setTemplate(q.suggestedTemplate);
                    }}
                    style={{
                      padding: "5px 10px",
                      borderRadius: 999,
                      border: selected ? "1px solid var(--accent-ring)" : "1px solid var(--hairline)",
                      background: selected ? "var(--accent-soft)" : "var(--surface-2)",
                      color: selected ? "var(--accent-ink)" : "var(--text-secondary)",
                      fontSize: 12,
                      fontWeight: 500,
                      cursor: "pointer",
                      fontFamily: "inherit",
                    }}
                  >
                    {q.label}: {q.email}
                  </button>
                );
              })}
            </div>
          )}

          <div>
            <Label htmlFor={`ev-to-${voucher.id}`}>Email address</Label>
            <Input
              id={`ev-to-${voucher.id}`}
              type="email"
              required
              autoFocus
              placeholder="customer@example.ie"
              value={toEmail}
              onChange={(e) => setToEmail(e.target.value)}
              disabled={sending}
            />
          </div>

          <div>
            <Label>Email style</Label>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
              {(
                [
                  {
                    value: "copy" as const,
                    title: "Customer copy",
                    sub: "To print, forward or use themselves",
                  },
                  {
                    value: "gift" as const,
                    title: "Gift to recipient",
                    sub: `"${voucher.purchaserName.split(/\s+/)[0]} sent you a gift"`,
                  },
                ]
              ).map((opt) => {
                const active = template === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    disabled={sending}
                    onClick={() => setTemplate(opt.value)}
                    style={{
                      textAlign: "left",
                      padding: "9px 11px",
                      borderRadius: "var(--radius)",
                      border: active ? "1px solid var(--accent-ring)" : "1px solid var(--hairline)",
                      background: active ? "var(--accent-soft)" : "var(--surface-2)",
                      cursor: "pointer",
                      fontFamily: "inherit",
                    }}
                  >
                    <div
                      style={{
                        fontSize: 13,
                        fontWeight: 600,
                        color: active ? "var(--accent-ink)" : "var(--text-primary)",
                      }}
                    >
                      {opt.title}
                    </div>
                    <div style={{ fontSize: 11.5, color: "var(--text-tertiary)", marginTop: 2 }}>
                      {opt.sub}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <Label htmlFor={`ev-msg-${voucher.id}`}>Personal note (optional)</Label>
            <Textarea
              id={`ev-msg-${voucher.id}`}
              rows={2}
              placeholder="e.g. Happy birthday! Hope you enjoy a relaxing session."
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              disabled={sending}
              style={{ minHeight: 68 }}
            />
          </div>

          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 10,
              flexWrap: "wrap",
              marginTop: 4,
            }}
          >
            <a
              href={`/vouchers/${encodeURIComponent(voucher.code)}/email?mode=${template}`}
              target="_blank"
              rel="noreferrer"
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 5,
                fontSize: 12.5,
                color: "var(--text-secondary)",
                textDecoration: "none",
              }}
            >
              Preview email <ExternalLink size={12} />
            </a>
            <div style={{ display: "flex", gap: 8 }}>
              <DialogClose asChild>
                <Button type="button" variant="ghost" size="sm" disabled={sending}>
                  Cancel
                </Button>
              </DialogClose>
              <Button type="submit" variant="primary" size="sm" loading={sending} disabled={!toEmail.trim()}>
                <Send size={13} />
                Send voucher email
              </Button>
            </div>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
