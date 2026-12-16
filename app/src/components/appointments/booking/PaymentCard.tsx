"use client";

import { useState } from "react";

import { useVocab } from "@/components/providers/VocabProvider";
import { Card, CardLabel } from "@/components/ui/Card";
import { Input, Label, Textarea } from "@/components/ui/Input";
import type { NewPackageDraft } from "@/lib/booking/bookingPayload";
import { euro, fullDate } from "@/lib/booking/format";
import type { PaymentChoice, PaymentMethod, UsablePackage } from "@/lib/booking/packageChoiceModel";
import type { SecondaryMethod } from "@/lib/booking/summaryModel";
import type { ClientVoucherOption, VoucherCoverage, VoucherInfo } from "@/lib/booking/voucherModel";
import type { PackageTemplate } from "@/lib/db/schema";

import { NewPackagePanel } from "./NewPackagePanel";
import { VoucherPanel } from "./VoucherPanel";
import s from "./booking.module.css";

const METHODS: [Exclude<PaymentMethod, "package">, string][] = [
  ["card", "Card"],
  ["cash", "Cash"],
  ["deposit", "Deposit"],
  ["voucher", "Gift voucher"],
  ["bank_transfer", "Bank transfer"],
];

const DEPOSIT_PAID_BY: [SecondaryMethod, string][] = [
  ["card", "Card"],
  ["cash", "Cash"],
  ["bank_transfer", "Bank transfer"],
];

interface Props {
  choice: PaymentChoice;
  onMethod: (m: PaymentMethod) => void;
  onPackageId: (id: number) => void;
  onSignUp: (signUp: boolean) => void;
  /** The client's packages that can pay for the selected treatment. */
  fits: UsablePackage[];
  therapyId: number | null;
  templates: PackageTemplate[];
  newPackage: NewPackageDraft;
  onNewPackage: (next: NewPackageDraft) => void;
  voucherCode: string;
  onVoucherCode: (code: string) => void;
  voucherInfo: VoucherInfo;
  /** The picked client's vouchers, by their record or their phone. */
  clientVouchers: ClientVoucherOption[];
  /** The picked client's first name (null for a walk-in). */
  clientFirstName: string | null;
  coverage: VoucherCoverage;
  secondary: SecondaryMethod;
  onSecondary: (m: SecondaryMethod) => void;
  depositAmount: number;
  onDepositAmount: (eur: number) => void;
  depositMethod: SecondaryMethod;
  onDepositMethod: (m: SecondaryMethod) => void;
  /** The price the booking will send. */
  price: number;
  onPrice: (eur: number) => void;
  duration: number;
  onDuration: (minutes: number) => void;
  /** Set by the package paying: the price field is read-only. */
  priceLocked: boolean;
  notes: string;
  onNotes: (notes: string) => void;
}

/** Card 4: how it is paid, plus the price/length and note behind links. */
export function PaymentCard(p: Props) {
  const vocab = useVocab();
  const plan = vocab.plan.toLowerCase();
  const [adjust, setAdjust] = useState(false);
  const [note, setNote] = useState(Boolean(p.notes));
  const signingUp = p.choice.paymentMethod === "package" && p.choice.packageMode === "new";
  const usingPackage = p.choice.paymentMethod === "package" && p.choice.packageMode === "existing";
  const showPrepaid = p.fits.length > 0 || usingPackage;

  return (
    <Card>
      <CardLabel>Payment</CardLabel>
      <div className={s.chips} role="group" aria-label="Payment method">
        {showPrepaid && (
          <button
            type="button"
            aria-pressed={usingPackage}
            className={`${s.chip} ${usingPackage ? s.chipOn : ""}`}
            onClick={() => p.onMethod("package")}
          >
            Prepaid {plan}
          </button>
        )}
        {METHODS.map(([m, label]) => (
          <button
            key={m}
            type="button"
            aria-pressed={p.choice.paymentMethod === m}
            className={`${s.chip} ${p.choice.paymentMethod === m ? s.chipOn : ""}`}
            onClick={() => p.onMethod(m)}
          >
            {label}
          </button>
        ))}
      </div>

      {usingPackage && p.fits.length > 1 && (
        <div className={s.panel}>
          <div className={s.fieldLabel} style={{ marginBottom: 0 }}>
            Which {plan} pays
          </div>
          <div className={s.stack}>
            {p.fits.map((pkg) => (
              <button
                key={pkg.id}
                type="button"
                aria-pressed={p.choice.packageId === pkg.id}
                className={`${s.option} ${p.choice.packageId === pkg.id ? s.optionOn : ""}`}
                onClick={() => p.onPackageId(pkg.id)}
              >
                <div className={s.optionName}>{pkg.packageName}</div>
                <div className={s.optionSub}>
                  {pkg.available} left to book · {pkg.sessionsUsed}/{pkg.totalSessions} used · use by {fullDate(pkg.expiryDate)}
                </div>
              </button>
            ))}
          </div>
        </div>
      )}

      {signingUp && <NewPackagePanel therapyId={p.therapyId} templates={p.templates} draft={p.newPackage} onDraft={p.onNewPackage} />}

      {p.choice.paymentMethod === "voucher" && (
        <VoucherPanel
          code={p.voucherCode}
          onCode={p.onVoucherCode}
          info={p.voucherInfo}
          clientVouchers={p.clientVouchers}
          clientFirstName={p.clientFirstName}
          coverage={p.coverage}
          price={p.price}
          secondary={p.secondary}
          onSecondary={p.onSecondary}
        />
      )}

      {p.choice.paymentMethod === "deposit" && (() => {
        const dep = Number.isFinite(p.depositAmount) ? Math.max(0, p.depositAmount) : 0;
        const balance = Math.max(0, Math.round((p.price - dep) * 100) / 100);
        const half = p.price > 0 ? Math.round((p.price / 2) * 100) / 100 : 0;
        const presets = Array.from(
          new Set(
            [20, 30, half].filter((v) => v > 0 && (p.price <= 0 || v < p.price)),
          ),
        ).sort((a, b) => a - b);

        return (
          <div className={s.split} style={{ marginTop: 14 }}>
            <div className={s.splitTitle}>Deposit — partially paid</div>
            <div className={s.splitText}>
              Record what the client paid over the phone or at reception. The remaining balance stays highlighted on the appointment card until settled.
            </div>
            <div className={s.fieldGrid}>
              <div>
                <label className={s.fieldLabel} htmlFor="booking-deposit-amount">
                  Deposit paid now (€)
                </label>
                <Input
                  id="booking-deposit-amount"
                  type="number"
                  step="0.01"
                  min={0}
                  max={p.price > 0 ? Math.max(0, p.price - 0.01) : undefined}
                  value={p.depositAmount || ""}
                  placeholder="e.g. 20"
                  onChange={(e) => p.onDepositAmount(Number(e.target.value))}
                />
                {presets.length > 0 && (
                  <div className={s.chips} style={{ marginTop: 8 }}>
                    {presets.map((amt) => (
                      <button
                        key={amt}
                        type="button"
                        className={`${s.chip} ${s.chipSm} ${Math.abs(dep - amt) < 0.005 ? s.chipOn : ""}`}
                        onClick={() => p.onDepositAmount(amt)}
                      >
                        {amt === half && half !== 20 && half !== 30 ? `50% (${euro(amt)})` : euro(amt)}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <div>
                <div className={s.fieldLabel}>Paid by</div>
                <div className={s.chips} role="group" aria-label="Deposit payment method">
                  {DEPOSIT_PAID_BY.map(([m, label]) => (
                    <button
                      key={m}
                      type="button"
                      aria-pressed={p.depositMethod === m}
                      className={`${s.chip} ${s.chipSm} ${p.depositMethod === m ? s.chipOn : ""}`}
                      onClick={() => p.onDepositMethod(m)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
            {p.price > 0 && (
              <div className={s.msgs} style={{ marginTop: 12 }}>
                {dep > 0 && dep < p.price ? (
                  <span className={s.msgWarn}>
                    {euro(dep)} paid now · <strong>{euro(balance)} balance due</strong> on the day (full price {euro(p.price)}).
                  </span>
                ) : dep >= p.price ? (
                  <span className={s.msgBad}>
                    Deposit must be less than {euro(p.price)} — choose Card, Cash, or Bank transfer for full payment.
                  </span>
                ) : (
                  <span className={s.msg}>Enter the deposit amount received.</span>
                )}
              </div>
            )}
          </div>
        );
      })()}

      <div className={s.links}>
        <button type="button" className={s.link} onClick={() => p.onSignUp(!signingUp)}>
          {signingUp ? `Cancel the new ${plan}` : `Sign up for a new ${plan}`}
        </button>
        <button type="button" className={s.link} onClick={() => setAdjust((v) => !v)} aria-expanded={adjust}>
          Adjust price or length
        </button>
        {!note && (
          <button type="button" className={s.link} onClick={() => setNote(true)}>
            Add a note
          </button>
        )}
      </div>

      {adjust && (
        <div className={s.fieldGrid} style={{ marginTop: 14 }}>
          <div>
            <label className={s.fieldLabel} htmlFor="booking-duration">
              Length (minutes)
            </label>
            <Input id="booking-duration" type="number" min={0} value={p.duration} onChange={(e) => p.onDuration(Number(e.target.value))} />
          </div>
          <div>
            <label className={s.fieldLabel} htmlFor="booking-price">
              Price (€)
            </label>
            <Input
              id="booking-price"
              type="number"
              step="0.01"
              min={0}
              value={p.price}
              disabled={p.priceLocked}
              onChange={(e) => p.onPrice(Number(e.target.value))}
            />
            {p.priceLocked && (
              <div className={s.optionSub} style={{ marginTop: 6 }}>
                Set by the {plan}: {euro(p.price)} a session.
              </div>
            )}
          </div>
        </div>
      )}

      {note && (
        <div style={{ marginTop: 14 }}>
          <Label htmlFor="booking-notes" srOnly>
            Note
          </Label>
          <Textarea id="booking-notes" placeholder="Anything we should know?" rows={3} value={p.notes} onChange={(e) => p.onNotes(e.target.value)} />
        </div>
      )}
    </Card>
  );
}
