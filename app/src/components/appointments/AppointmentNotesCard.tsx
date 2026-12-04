"use client";

import { useState } from "react";
import { Card, CardLabel } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Label, Textarea } from "@/components/ui/Input";
import { useAutosave } from "@/components/settings/useAutosave";
import { SaveStatus } from "@/components/settings/SaveStatus";
import {
  saveAppointmentNotesAction,
  saveSessionNotesAction,
} from "@/app/appointments/actions";

interface Props {
  appointmentId: number;
  initialNotes: string;
  /** Present when the appointment has been logged/completed in `sessions`. */
  hasSession: boolean;
  initialTherapistNotes: string;
  outcomeRating: number | null;
}

export function AppointmentNotesCard({
  appointmentId,
  initialNotes,
  hasSession,
  initialTherapistNotes,
  outcomeRating,
}: Props) {
  const [notes, setNotes] = useState(initialNotes);
  const [therapistNotes, setTherapistNotes] = useState(initialTherapistNotes);

  const autosave = useAutosave({
    values: { notes, therapistNotes },
    debounceMs: 700,
    save: async (vals) => {
      const res = await saveAppointmentNotesAction({
        appointmentId,
        notes: vals.notes,
      });
      if (!res.ok) throw new Error(res.error);

      if (hasSession) {
        const sRes = await saveSessionNotesAction({
          appointmentId,
          therapistNotes: vals.therapistNotes,
        });
        if (!sRes.ok) throw new Error(sRes.error);
      }
    },
  });

  return (
    <Card>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 10,
          marginBottom: 10,
          flexWrap: "wrap",
        }}
      >
        <CardLabel style={{ marginBottom: 0 }}>Notes</CardLabel>
        <div style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
          <SaveStatus autosave={autosave} sticky={false} />
          {autosave.dirty && (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => autosave.saveNow()}
            >
              Save
            </Button>
          )}
        </div>
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        <div>
          <Label htmlFor="appt-notes">
            Booking &amp; prep notes
          </Label>
          <Textarea
            id="appt-notes"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            onBlur={() => {
              if (autosave.dirty) autosave.saveNow();
            }}
            rows={4}
            placeholder="Add notes for staff — preferences, prep details, requests, or handover notes..."
          />
        </div>

        {hasSession && (
          <div>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                marginBottom: 6,
                gap: 8,
              }}
            >
              <Label htmlFor="therapist-notes">
                Therapist session notes
              </Label>
              {outcomeRating != null && (
                <span
                  style={{
                    fontSize: 11,
                    fontFamily: "var(--font-mono), ui-monospace, monospace",
                    color: "var(--text-secondary)",
                    padding: "2px 7px",
                    borderRadius: 999,
                    background: "var(--surface-2)",
                    border: "1px solid var(--hairline)",
                  }}
                >
                  Outcome {outcomeRating}/5
                </span>
              )}
            </div>
            <Textarea
              id="therapist-notes"
              value={therapistNotes}
              onChange={(e) => setTherapistNotes(e.target.value)}
              onBlur={() => {
                if (autosave.dirty) autosave.saveNow();
              }}
              rows={3}
              placeholder="Treatment summary, pressure/settings used, follow-up recommendations..."
            />
          </div>
        )}
      </div>
    </Card>
  );
}
