"use client";

import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronRight, Dumbbell, KeyRound, Plus, Salad, Send, Smartphone, Trash2, X } from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { useConfirm } from "@/components/ui/ConfirmDialog";
import { Input, Label } from "@/components/ui/Input";
import {
  assignNutritionAction,
  assignWorkoutAction,
  enableClientLoginAction,
  removeClientLoginAction,
  resetClientPasswordAction,
  sendClientLoginEmailAction,
  setClientLoginActiveAction,
  unassignNutritionAction,
  unassignWorkoutAction,
} from "@/app/clients/appAccessActions";

interface LoginInfo {
  email: string;
  isActive: boolean;
  lastLoginAt: number | null;
}
interface Item {
  id: number;
  title: string;
  type: string;
}

/** A password that is easy to read out and type: lowercase, no look-alikes (0/o, 1/l/i). */
function genPassword() {
  const chars = "abcdefghjkmnpqrstuvwxyz23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(10));
  return Array.from(bytes, (b) => chars[b % chars.length]).join("");
}

/** Typed passwords are kept exactly: no capitalising, correcting or spell checking. */
/** The exact login just saved, so staff can pass it on without retyping it. */
function SavedPassword({ email, password, onDismiss }: { email: string; password: string; onDismiss: () => void }) {
  const copy = () => {
    navigator.clipboard?.writeText(password).then(
      () => toast.success("Password copied."),
      () => toast.error("Couldn't copy. Select the password and copy it."),
    );
  };
  return (
    <div role="status" style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", padding: "10px 12px", border: "1px solid var(--hairline)", borderRadius: "var(--radius)", background: "var(--surface-2)" }}>
      <div style={{ flex: 1, minWidth: 200, fontSize: 13, color: "var(--text-secondary)", lineHeight: 1.5 }}>
        They sign in with <strong style={{ color: "var(--text-primary)" }}>{email}</strong> and password{" "}
        <strong style={{ color: "var(--text-primary)", fontFamily: "var(--font-mono), monospace", userSelect: "all" }}>{password}</strong>
      </div>
      <Button size="sm" variant="outline" onClick={copy} type="button">Copy password</Button>
      <Button size="sm" variant="ghost" onClick={onDismiss} type="button" aria-label="Hide password">
        <X size={13} />
      </Button>
    </div>
  );
}

const passwordFieldProps = { autoCapitalize: "none", autoCorrect: "off", spellCheck: false, autoComplete: "off" } as const;

export function ClientAppAccess({
  clientId,
  clientEmail,
  login,
  assignedNutrition,
  availableNutrition,
  assignedWorkouts,
  availableWorkouts,
  library = null,
  showNutrition = true,
  showWorkouts = true,
}: {
  clientId: number;
  clientEmail: string | null;
  login: LoginInfo | null;
  assignedNutrition: Item[];
  availableNutrition: Item[];
  assignedWorkouts: Item[];
  availableWorkouts: Item[];
  /** Set when Programs is on: the program library (5/3/1, GZCLP...) lives on its own page. */
  library?: { runningName: string | null; coachSet: boolean } | null;
  showNutrition?: boolean;
  showWorkouts?: boolean;
}) {
  return (
    <div className="ca-grid">
      <LoginCard clientId={clientId} clientEmail={clientEmail} login={login} />
      {showNutrition && (
        <AssignCard
          title="Nutrition plans"
          hrefPrefix="/nutrition"
          icon={<Salad size={18} />}
          clientId={clientId}
          assigned={assignedNutrition}
          available={availableNutrition}
          onAssign={assignNutritionAction}
          onUnassign={unassignNutritionAction}
        />
      )}
      {showWorkouts && (
        <AssignCard
          title="Workout programs"
          hrefPrefix="/workout"
          icon={<Dumbbell size={18} />}
          clientId={clientId}
          assigned={assignedWorkouts}
          available={availableWorkouts}
          onAssign={assignWorkoutAction}
          onUnassign={unassignWorkoutAction}
          footer={library ? <LibraryLink clientId={clientId} runningName={library.runningName} coachSet={library.coachSet} /> : null}
        />
      )}
    </div>
  );
}

function LoginCard({ clientId, clientEmail, login }: { clientId: number; clientEmail: string | null; login: LoginInfo | null }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const confirm = useConfirm();
  const [email, setEmail] = useState(clientEmail ?? "");
  const [password, setPassword] = useState(genPassword());
  const [resetting, setResetting] = useState(false);
  const [newPass, setNewPass] = useState("");
  // The password just saved, shown until dismissed so it can be passed on exactly.
  const [savedPass, setSavedPass] = useState<string | null>(null);

  const enable = () =>
    start(async () => {
      const res = await enableClientLoginAction(clientId, email, password);
      if (res.ok) {
        toast.success("App login enabled.");
        setSavedPass(password);
        router.refresh();
      } else toast.error(res.error);
    });
  const reset = () =>
    start(async () => {
      const pass = newPass;
      if (pass.length < 6) return void toast.error("Password must be at least 6 characters.");
      const res = await resetClientPasswordAction(clientId, pass);
      if (res.ok) {
        toast.success("Password reset.");
        setSavedPass(pass);
        setResetting(false);
        setNewPass("");
      } else toast.error(res.error);
    });
  const toggle = () =>
    start(async () => {
      await setClientLoginActiveAction(clientId, !login!.isActive);
      router.refresh();
    });
  const remove = () =>
    start(async () => {
      if (!(await confirm({ title: "Remove this client's app login?", destructive: true }))) return;
      await removeClientLoginAction(clientId);
      toast.success("Login removed.");
      router.refresh();
    });
  const sendLogin = () =>
    start(async () => {
      const sure = await confirm({
        title: "Email a new password?",
        body: `This sets a new password and emails it to ${login!.email}. Any password set before stops working.`,
        confirmLabel: "Set and email",
      });
      if (!sure) return;
      const res = await sendClientLoginEmailAction(clientId);
      if (res.ok) {
        toast.success(`New password emailed to ${login!.email}`);
        setSavedPass(null);
        router.refresh();
      } else toast.error(res.error);
    });

  return (
    <div style={card} className="ca-login">
      <Head icon={<Smartphone size={18} />} title="Client app login" />
      {!login ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <div style={{ fontSize: 13, color: "var(--text-secondary)", lineHeight: 1.5 }}>
            Give this client access to the mobile app. Share the email + password below — they can change it later.
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
            <div>
              <Label htmlFor="cl-email" srOnly>Login email</Label>
              <Input id="cl-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Login email" />
            </div>
            <div>
              <Label htmlFor="cl-pass" srOnly>Temporary password</Label>
              <div style={{ display: "flex", gap: 6 }}>
                <Input id="cl-pass" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Temporary password" {...passwordFieldProps} />
                <Button variant="outline" size="sm" onClick={() => setPassword(genPassword())} type="button">New</Button>
              </div>
            </div>
          </div>
          <div>
            <Button onClick={enable} disabled={pending}>
              <KeyRound size={14} /> {pending ? "Enabling…" : "Enable app login"}
            </Button>
          </div>
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          {savedPass && <SavedPassword email={login.email} password={savedPass} onDismiss={() => setSavedPass(null)} />}
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <div style={{ fontSize: 13.5, color: "var(--text-primary)", fontFamily: "var(--font-mono), monospace" }}>{login.email}</div>
            <Badge tone={login.isActive ? "green" : "neutral"}>
              {login.isActive ? "Active" : "Disabled"}
            </Badge>
            <span style={{ fontSize: 12, color: "var(--text-tertiary)", marginLeft: "auto" }}>
              {login.lastLoginAt ? `Last login ${new Date(login.lastLoginAt).toLocaleDateString("en-IE", { day: "2-digit", month: "short", year: "numeric" })}` : "Never signed in"}
            </span>
          </div>

          {resetting ? (
            <div style={{ display: "flex", gap: 6, alignItems: "flex-end" }}>
              <div style={{ flex: 1 }}>
                <Label htmlFor="cl-newpass" srOnly>New password</Label>
                <Input id="cl-newpass" value={newPass} onChange={(e) => setNewPass(e.target.value)} placeholder="New password, at least 6 characters" autoFocus {...passwordFieldProps} />
              </div>
              <Button size="sm" variant="outline" onClick={() => setNewPass(genPassword())} type="button">Suggest</Button>
              <Button size="sm" onClick={reset} disabled={pending}>Save</Button>
              <Button size="sm" variant="ghost" onClick={() => setResetting(false)}>Cancel</Button>
            </div>
          ) : (
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <Button size="sm" onClick={sendLogin} disabled={pending}>
                <Send size={13} /> {pending ? "Sending…" : "Email a new password"}
              </Button>
              <Button size="sm" variant="outline" onClick={() => { setNewPass(""); setResetting(true); }}>
                <KeyRound size={13} /> Reset password
              </Button>
              <Button size="sm" variant="outline" onClick={toggle} disabled={pending}>
                {login.isActive ? "Disable" : "Enable"}
              </Button>
              <Button size="sm" variant="ghost" onClick={remove} disabled={pending} style={{ marginLeft: "auto" }}>
                <Trash2 size={13} /> Remove
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function AssignCard({
  title,
  hrefPrefix,
  icon,
  clientId,
  assigned,
  available,
  onAssign,
  onUnassign,
  footer = null,
}: {
  title: string;
  hrefPrefix: string;
  icon: React.ReactNode;
  clientId: number;
  assigned: Item[];
  available: Item[];
  onAssign: (clientId: number, itemId: number) => Promise<void>;
  onUnassign: (clientId: number, itemId: number) => Promise<void>;
  footer?: React.ReactNode;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [pick, setPick] = useState<number | "">("");

  const assignedIds = useMemo(() => new Set(assigned.map((a) => a.id)), [assigned]);
  const options = available.filter((a) => !assignedIds.has(a.id));

  const add = () => {
    if (!pick) return;
    const itemId = Number(pick);
    setPick("");
    start(async () => {
      await onAssign(clientId, itemId);
      toast.success("Assigned.");
      router.refresh();
    });
  };
  const remove = (itemId: number) =>
    start(async () => {
      await onUnassign(clientId, itemId);
      router.refresh();
    });

  return (
    <div style={card}>
      <Head icon={icon} title={title} />
      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        {assigned.length === 0 && (
          <div style={{ fontSize: 13, color: "var(--text-tertiary)", lineHeight: 1.5 }}>
            {available.length ? (
              "Nothing assigned. Pick one below and it shows in their app."
            ) : (
              <>
                None built yet.{" "}
                <Link href={hrefPrefix} style={{ color: "var(--text-secondary)", textDecoration: "underline" }}>
                  Build one under {title}
                </Link>{" "}
                first.
              </>
            )}
          </div>
        )}
        {assigned.map((a) => (
          <div key={a.id} style={{ display: "flex", alignItems: "center", gap: 10, padding: "9px 12px", border: "1px solid var(--hairline)", borderRadius: "var(--radius)" }}>
            <Link href={`${hrefPrefix}/${a.id}`} style={{ flex: 1, minWidth: 0, textDecoration: "none" }}>
              <div style={{ fontSize: 13.5, color: "var(--text-primary)", fontWeight: 500 }}>{a.title}</div>
              <div style={{ fontSize: 11.5, color: "var(--text-tertiary)" }}>{a.type}</div>
            </Link>
            <button onClick={() => remove(a.id)} disabled={pending} aria-label="Unassign" style={{ background: "transparent", border: "none", color: "var(--text-tertiary)", cursor: "pointer" }}>
              <X size={16} />
            </button>
          </div>
        ))}
      </div>
      <div style={{ display: "flex", gap: 8, marginTop: 4 }}>
        <select value={pick} onChange={(e) => setPick(e.target.value ? Number(e.target.value) : "")} style={selectStyle}>
          <option value="">{options.length ? "Choose to assign…" : "Nothing left to assign"}</option>
          {options.map((o) => (
            <option key={o.id} value={o.id}>{o.title}</option>
          ))}
        </select>
        <Button variant="outline" size="sm" onClick={add} disabled={pending || !pick}>
          <Plus size={14} /> Assign
        </Button>
      </div>
      {footer}
    </div>
  );
}

/** The way into the program library from the Client app tab. */
function LibraryLink({ clientId, runningName, coachSet }: { clientId: number; runningName: string | null; coachSet: boolean }) {
  // Only a coach-set program opens in the editor; one the member started can be replaced from the library.
  const href = runningName && coachSet ? `/clients/${clientId}/program/edit` : `/clients/${clientId}/program/assign`;
  const sub = !runningName ? "5/3/1, GZCLP, Texas Method and the rest" : coachSet ? "Library program running. Edit it" : "Started by the member. Set a different one";
  return (
    <Link
      href={href}
      style={{ display: "flex", alignItems: "center", gap: 10, minHeight: 44, padding: "10px 12px", marginTop: 4, border: "1px solid var(--hairline)", borderRadius: "var(--radius)", textDecoration: "none", color: "inherit" }}
    >
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 13.5, fontWeight: 600, color: "var(--text-primary)" }}>{runningName ? runningName : "Set a program from the library"}</div>
        <div style={{ fontSize: 12, color: "var(--text-tertiary)" }}>{sub}</div>
      </div>
      <ChevronRight size={16} style={{ color: "var(--text-tertiary)" }} />
    </Link>
  );
}

function Head({ icon, title }: { icon: React.ReactNode; title: string }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 9, marginBottom: 2 }}>
      <span style={{ color: "var(--accent-ink)" }}>{icon}</span>
      <div style={{ fontSize: 15, fontWeight: 600, color: "var(--text-primary)" }}>{title}</div>
    </div>
  );
}

const card: React.CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 12,
  border: "1px solid var(--hairline)",
  borderRadius: "var(--radius)",
  background: "var(--surface-1)",
  padding: 18,
};
const selectStyle: React.CSSProperties = {
  flex: 1,
  minWidth: 0,
  height: 38,
  paddingLeft: 12,
  borderRadius: "var(--radius)",
  border: "1px solid var(--hairline)",
  background: "var(--surface-1)",
  color: "var(--text-primary)",
  fontSize: 13,
};
