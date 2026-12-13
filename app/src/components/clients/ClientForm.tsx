"use client";

import { useFormStatus } from "react-dom";
import { useActionState } from "react";
import { Smartphone, Stethoscope } from "lucide-react";
import type { Client } from "@/lib/db/schema";
import { Button } from "@/components/ui/Button";
import { FieldError, Input, Label, Textarea } from "@/components/ui/Input";
import { Card, CardLabel } from "@/components/ui/Card";
import { useVocab } from "@/components/providers/VocabProvider";
import {
  createClientAction,
  updateClientAction,
  type ClientFormState,
} from "@/app/clients/actions";

interface Props {
  client?: Client;
  /** The Programs module is on: offer coach guided or DIY when adding a member. */
  showTrainingMode?: boolean;
  /** The Client app module is on: auto-email a create-password invite on creation. */
  clientAppOn?: boolean;
}

export function ClientForm({ client, showTrainingMode = false, clientAppOn = false }: Props) {
  const action = client
    ? updateClientAction.bind(null, client.id)
    : createClientAction;
  const [state, formAction] = useActionState<ClientFormState | null, FormData>(
    action,
    null,
  );

  return (
    <form action={formAction} style={{ display: "flex", flexDirection: "column", gap: 24 }}>
      <Card>
        <CardLabel>Contact</CardLabel>
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "1fr 1fr",
            gap: 16,
          }}
        >
          <Field label="First name" name="firstName" required defaultValue={client?.firstName} error={state?.errors?.firstName} />
          <Field label="Last name" name="lastName" required defaultValue={client?.lastName} error={state?.errors?.lastName} />
          <Field label="Email" name="email" type="email" defaultValue={client?.email ?? ""} error={state?.errors?.email} />
          <Field label="Phone" name="phone" required defaultValue={client?.phone} error={state?.errors?.phone} />
          <Field label="Date of birth" name="dateOfBirth" type="date" defaultValue={client?.dateOfBirth ?? ""} error={state?.errors?.dateOfBirth} />
        </div>
        <div style={{ marginTop: 16 }}>
          <Label htmlFor="address" srOnly>Address</Label>
          <Textarea id="address" name="address" rows={3} placeholder="Address" defaultValue={client?.address ?? ""} />
        </div>
      </Card>

      <Card>
        <CardLabel
          style={{
            display: "flex",
            alignItems: "center",
            gap: 8,
          }}
        >
          <Stethoscope size={13} />
          Medical & emergency
        </CardLabel>
        <div style={{ marginBottom: 16 }}>
          <Label htmlFor="medicalNotes" srOnly>Medical notes</Label>
          <Textarea
            id="medicalNotes"
            name="medicalNotes"
            rows={4}
            defaultValue={client?.medicalNotes ?? ""}
            placeholder="Medical notes"
          />
        </div>
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "1fr 1fr",
            gap: 16,
          }}
        >
          <Field
            label="Emergency contact name"
            name="emergencyContactName"
            defaultValue={client?.emergencyContactName ?? ""}
          />
          <Field
            label="Emergency contact phone"
            name="emergencyContactPhone"
            defaultValue={client?.emergencyContactPhone ?? ""}
          />
        </div>
      </Card>

      {!client && showTrainingMode && (
        <Card>
          <CardLabel>Training</CardLabel>
          <div className="tm-choice" role="radiogroup" aria-label="Training mode">
            <label>
              <input type="radio" name="trainingMode" value="coach" defaultChecked />
              <span>
                <b>Coach guided</b>
                The member follows the programs you assign.
              </span>
            </label>
            <label>
              <input type="radio" name="trainingMode" value="diy" />
              <span>
                <b>DIY</b>
                The member can also pick and run a program from the library on their own.
              </span>
            </label>
          </div>
        </Card>
      )}

      {!client && clientAppOn && (
        <Card>
          <CardLabel
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
            }}
          >
            <Smartphone size={13} />
            Client app access
          </CardLabel>
          <input type="hidden" name="sendAppInvitePresent" value="1" />
          <label
            style={{
              display: "flex",
              alignItems: "flex-start",
              gap: 12,
              cursor: "pointer",
            }}
          >
            <input
              type="checkbox"
              name="sendAppInvite"
              defaultChecked
              style={{ marginTop: 2 }}
            />
            <div>
              <div style={{ color: "var(--text-primary)", fontWeight: 500, fontSize: 14 }}>
                Email link to create their app password
              </div>
              <div style={{ color: "var(--text-tertiary)", fontSize: 12, marginTop: 2 }}>
                When an email address is entered, we&apos;ll create their app login and email them a link to set their password and sign straight in.
              </div>
            </div>
          </label>
        </Card>
      )}

      <Card>
        <CardLabel>Consent</CardLabel>
        <label
          style={{
            display: "flex",
            alignItems: "flex-start",
            gap: 12,
            cursor: "pointer",
          }}
        >
          <input
            type="checkbox"
            name="gdprConsent"
            defaultChecked={client?.gdprConsent ?? false}
            style={{ marginTop: 2 }}
          />
          <div>
            <div style={{ color: "var(--text-primary)", fontWeight: 500, fontSize: 14 }}>
              GDPR consent on file
            </div>
            <div style={{ color: "var(--text-tertiary)", fontSize: 12, marginTop: 2 }}>
              {client?.gdprConsentDate
                ? `Recorded on ${new Date(client.gdprConsentDate).toLocaleDateString("en-IE")}`
                : "Date will be recorded automatically when ticked"}
            </div>
          </div>
        </label>
      </Card>

      <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
        <SubmitButton edit={!!client} />
      </div>
    </form>
  );
}

function Field({
  label,
  name,
  required,
  defaultValue,
  error,
  type = "text",
}: {
  label: string;
  name: string;
  required?: boolean;
  defaultValue?: string;
  error?: string;
  type?: string;
}) {
  // Date pickers paint their own dd/mm/yyyy hint and ignore `placeholder`, so
  // a date field keeps its visible label — everything else carries its name in
  // the placeholder instead (the house field style).
  const namedByPlaceholder = type !== "date";
  return (
    <div>
      <Label htmlFor={name} srOnly={namedByPlaceholder}>
        {label}
        {required && <span style={{ color: "#dc2626", marginLeft: 4 }}>*</span>}
      </Label>
      <Input
        id={name}
        name={name}
        type={type}
        placeholder={
          namedByPlaceholder ? (required ? `${label} *` : label) : undefined
        }
        defaultValue={defaultValue}
        required={required}
        error={error}
      />
      <FieldError message={error} />
    </div>
  );
}

function SubmitButton({ edit }: { edit: boolean }) {
  const { pending } = useFormStatus();
  const vocab = useVocab();
  return (
    <Button type="submit" disabled={pending}>
      {pending
        ? "Saving…"
        : edit
          ? "Save changes"
          : `Add ${vocab.member.toLowerCase()}`}
    </Button>
  );
}
