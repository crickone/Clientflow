"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check, ChevronRight, Copy, Dumbbell, KeyRound, Link2, Plus, Salad, Send, Smartphone, Trash2, X } from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { useConfirm } from "@/components/ui/ConfirmDialog";
import { Input, Label } from "@/components/ui/Input";
import {
  assignNutritionAction,
  assignWorkoutAction,
  copyClientResetLinkAction,
  enableClientLoginAction,
  removeClientLoginAction,
  resetClientPasswordAction,
  sendClientLoginEmailAction,
  setClientLoginActiveAction,
  setWorkoutStartPositionAction,
  unassignNutritionAction,
  unassignWorkoutAction,
  updateClientLoginEmailAction,
} from "@/app/clients/appAccessActions";

interface LoginInfo {
  email: string;
  isActive: boolean;
  mustChangePassword?: boolean;
  lastLoginAt: number | null;
}
interface Item {
  id: number;
  title: string;
  type: string;
  startDayPosition?: number;
  dayOptions?: Array<{ position: number; label: string }>;
}

/** A password that is easy to read out and type: lowercase, no look-alikes (0/o, 1/l/i). */
function genPassword() {
  const chars = "abcdefghjkmnpqrstuvwxyz23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(10));
  return Array.from(bytes, (b) => chars[b % chars.length]).join("");
}

/** Typed passwords are kept exactly: no capitalising, correcting or spell checking. */
/** The exact login just saved, so staff can hand it over in one click without retyping it. */
function SavedPassword({
  email,
  password,
  appLoginUrl,
  businessName,
  note,
  onDismiss,
}: {
  email: string;
  password: string;
  appLoginUrl?: string;
  businessName?: string;
  note?: string | null;
  onDismiss: () => void;
}) {
  const copyPassword = () => {
    navigator.clipboard?.writeText(password).then(
      () => toast.success("Password copied."),
      () => toast.error("Couldn't copy. Select the password and copy it."),
    );
  };
  const copyLoginMessage = () => {
    const lines = [
      businessName ? `Here are your ${businessName} app login details:` : "Here are your app login details:",
      appLoginUrl ? `Login link: ${appLoginUrl}` : null,
      `Email: ${email}`,
      `Password: ${password}`,
    ].filter(Boolean);
    navigator.clipboard?.writeText(lines.join("\n")).then(
      () => toast.success("Login details copied."),
      () => toast.error("Couldn't copy. Select the details and copy them."),
    );
  };
  return (
    <div
      role="status"
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 10,
        padding: "12px 14px",
        border: "1px solid color-mix(in srgb, var(--success, #22c55e) 40%, var(--hairline))",
        borderRadius: "var(--radius)",
        background: "color-mix(in srgb, var(--success, #22c55e) 8%, var(--surface-2))",
      }}
    >
      <div style={{ display: "flex", alignItems: "flex-start", gap: 8 }}>
        <Check size={15} style={{ color: "var(--success, #22c55e)", marginTop: 2, flexShrink: 0 }} />
        <div style={{ flex: 1, minWidth: 0, fontSize: 14, color: "var(--text-secondary)", lineHeight: 1.5 }}>
          <div style={{ color: "var(--text-primary)", fontWeight: 600, marginBottom: 2 }}>Password saved</div>
          <div>
            They can sign in immediately with{" "}
            <strong style={{ color: "var(--text-primary)" }}>{email}</strong> and password{" "}
            <strong
              style={{
                color: "var(--text-primary)",
                fontFamily: "var(--font-mono), monospace",
                userSelect: "all",
                background: "var(--surface-1)",
                padding: "1px 6px",
                borderRadius: 5,
                border: "1px solid var(--hairline)",
              }}
            >
              {password}
            </strong>
          </div>
          {note && <div style={{ fontSize: 13, color: "var(--text-tertiary)", marginTop: 4 }}>{note}</div>}
        </div>
        <Button size="sm" variant="ghost" onClick={onDismiss} type="button" aria-label="Hide saved password">
          <X size={13} />
        </Button>
      </div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <Button size="sm" variant="outline" onClick={copyPassword} type="button">
          <Copy size={13} /> Copy password
        </Button>
        <Button size="sm" variant="outline" onClick={copyLoginMessage} type="button">
          <Copy size={13} /> Copy login details
        </Button>
      </div>
    </div>
  );
}

/** A one-tap setup/reset link generated for WhatsApp, SMS, or in-person handoff. */
function ShareableResetLink({
  email,
  url,
  onDismiss,
}: {
  email: string;
  url: string;
  onDismiss: () => void;
}) {
  const copyUrl = () => {
    navigator.clipboard?.writeText(url).then(
      () => toast.success("Setup link copied."),
      () => toast.error("Couldn't copy. Select the link and copy it."),
    );
  };
  return (
    <div
      role="status"
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 8,
        padding: "12px 14px",
        border: "1px solid var(--hairline)",
        borderRadius: "var(--radius)",
        background: "var(--surface-2)",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
        <div style={{ fontSize: 14, color: "var(--text-primary)", fontWeight: 500 }}>
          Direct setup link for {email}
        </div>
        <Button size="sm" variant="ghost" onClick={onDismiss} type="button" aria-label="Hide link">
          <X size={13} />
        </Button>
      </div>
      <div style={{ fontSize: 13, color: "var(--text-secondary)", lineHeight: 1.45 }}>
        Send this link by WhatsApp or text. Tapping it lets them pick their own password and signs them straight in. Valid for 7 days.
      </div>
      <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
        <Input readOnly value={url} onFocus={(e) => e.currentTarget.select()} style={{ flex: 1, fontSize: 13.5, padding: "8px 10px" }} />
        <Button size="sm" variant="outline" onClick={copyUrl} type="button">
          <Copy size={13} /> Copy
        </Button>
      </div>
    </div>
  );
}

const passwordFieldProps = { autoCapitalize: "none", autoCorrect: "off", spellCheck: false, autoComplete: "off" } as const;

export function ClientAppAccess({
  clientId,
  clientEmail,
  login,
  appLoginUrl,
  businessName,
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
  appLoginUrl?: string;
  businessName?: string;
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
      <LoginCard
        clientId={clientId}
        clientEmail={clientEmail}
        login={login}
        appLoginUrl={appLoginUrl}
        businessName={businessName}
      />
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
          onSetStartPosition={setWorkoutStartPositionAction}
          footer={library ? <LibraryLink clientId={clientId} runningName={library.runningName} coachSet={library.coachSet} /> : null}
        />
      )}
    </div>
  );
}

function LoginCard({
  clientId,
  clientEmail,
  login,
  appLoginUrl,
  businessName,
}: {
  clientId: number;
  clientEmail: string | null;
  login: LoginInfo | null;
  appLoginUrl?: string;
  businessName?: string;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const confirm = useConfirm();
  const [email, setEmail] = useState(clientEmail ?? "");
  // Generate client-side after mount so SSR and client never mismatch on random bytes.
  const [password, setPassword] = useState("");
  const [manualSetup, setManualSetup] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [newPass, setNewPass] = useState("");
  const [inlineError, setInlineError] = useState<string | null>(null);
  // The password just saved, shown until dismissed so it can be passed on exactly.
  const [savedPass, setSavedPass] = useState<{ email: string; password: string; note?: string | null } | null>(null);
  const [shareLink, setShareLink] = useState<{ email: string; url: string } | null>(null);

  useEffect(() => {
    setPassword((prev) => prev || genPassword());
  }, []);

  const runAction = (key: string, fn: () => Promise<void>) => {
    setInlineError(null);
    setBusyAction(key);
    start(async () => {
      try {
        await fn();
      } catch (err) {
        const msg = err instanceof Error && err.message && err.message !== "FORBIDDEN"
          ? err.message
          : "Something went wrong. Please try again.";
        setInlineError(msg);
        toast.error(msg);
      } finally {
        setBusyAction(null);
      }
    });
  };

  const enable = (e?: React.FormEvent) => {
    e?.preventDefault();
    const chosen = password || genPassword();
    if (!email.trim().includes("@")) {
      const msg = "Enter a valid email address first.";
      setInlineError(msg);
      toast.error(msg);
      return;
    }
    if (chosen.length < 6) {
      const msg = "Password must be at least 6 characters.";
      setInlineError(msg);
      toast.error(msg);
      return;
    }
    runAction("enable", async () => {
      const res = await enableClientLoginAction(clientId, email, chosen);
      if (res.ok) {
        const notes: string[] = [];
        if ((res.syncedTenantCount ?? 1) > 1) {
          notes.push(`Also synced across ${res.syncedTenantCount} of your linked businesses.`);
        }
        if (res.hasUnlinkedOtherBusinesses) {
          notes.push("They also belong to another business on Adonis. Send a reset link if they want one password everywhere.");
        }
        toast.success("App login enabled.");
        setSavedPass({ email: res.email ?? email.trim().toLowerCase(), password: chosen, note: notes.join(" ") || null });
        setShareLink(null);
        setManualSetup(false);
        router.refresh();
      } else {
        setInlineError(res.error);
        toast.error(res.error);
      }
    });
  };

  const inviteByEmail = () => {
    const target = email.trim();
    if (!target.includes("@")) {
      const msg = "Enter a valid email address first.";
      setInlineError(msg);
      toast.error(msg);
      return;
    }
    runAction("invite", async () => {
      const res = await sendClientLoginEmailAction(clientId, target);
      if (res.ok) {
        toast.success(
          res.linkedExisting
            ? `Linked to existing app login & emailed ${res.email ?? target}.`
            : `Password setup link emailed to ${res.email ?? target}.`,
        );
        setSavedPass(null);
        setShareLink(null);
        router.refresh();
      } else {
        setInlineError(res.error);
        toast.error(res.error);
      }
    });
  };

  const reset = (e?: React.FormEvent) => {
    e?.preventDefault();
    const pass = newPass;
    if (pass.length < 6) {
      const msg = "Password must be at least 6 characters.";
      setInlineError(msg);
      toast.error(msg);
      return;
    }
    runAction("reset", async () => {
      const res = await resetClientPasswordAction(clientId, pass);
      if (res.ok) {
        const notes: string[] = [];
        if (res.reactivated) notes.push("Their disabled app login was re-enabled.");
        if (res.syncedTenantCount > 1) {
          notes.push(`Also synced across ${res.syncedTenantCount} of your linked businesses.`);
        }
        if (res.hasUnlinkedOtherBusinesses) {
          notes.push("They also belong to another business on Adonis. Send a reset link if they want one password everywhere.");
        }
        toast.success("Password updated.");
        setSavedPass({ email: res.email, password: pass, note: notes.join(" ") || null });
        setShareLink(null);
        setResetting(false);
        setNewPass("");
        router.refresh();
      } else {
        setInlineError(res.error);
        toast.error(res.error);
      }
    });
  };

  const copyResetLink = (overrideEmail?: string) => {
    if (!login && !(overrideEmail ?? email).trim().includes("@")) {
      const msg = "Enter a valid email address first.";
      setInlineError(msg);
      toast.error(msg);
      return;
    }
    runAction("link", async () => {
      const res = await copyClientResetLinkAction(clientId, overrideEmail);
      if (res.ok) {
        setShareLink({ email: res.email, url: res.url });
        setSavedPass(null);
        navigator.clipboard?.writeText(res.url).then(
          () => toast.success("Setup link copied to clipboard."),
          () => toast.success("Setup link ready below."),
        );
        router.refresh();
      } else {
        setInlineError(res.error);
        toast.error(res.error);
      }
    });
  };

  const syncLoginEmail = (nextEmail: string) => {
    runAction("sync-email", async () => {
      const res = await updateClientLoginEmailAction(clientId, nextEmail);
      if (res.ok) {
        toast.success(`Login email updated to ${res.email ?? nextEmail}.`);
        router.refresh();
      } else {
        setInlineError(res.error);
        toast.error(res.error);
      }
    });
  };

  const toggle = () =>
    runAction("toggle", async () => {
      await setClientLoginActiveAction(clientId, !login!.isActive);
      toast.success(login!.isActive ? "App login disabled." : "App login enabled.");
      router.refresh();
    });

  const remove = () =>
    runAction("remove", async () => {
      if (!(await confirm({ title: "Remove this client's app login?", destructive: true }))) return;
      const res = await removeClientLoginAction(clientId);
      if (!res.ok) {
        setInlineError(res.error);
        toast.error(res.error);
        return;
      }
      setSavedPass(null);
      setShareLink(null);
      toast.success("Login removed.");
      router.refresh();
    });

  const sendLogin = () =>
    runAction("send", async () => {
      const res = await sendClientLoginEmailAction(clientId);
      if (res.ok) {
        toast.success(`Password link emailed to ${res.email ?? login!.email}.`);
        setSavedPass(null);
        router.refresh();
      } else {
        setInlineError(res.error);
        toast.error(res.error);
      }
    });

  const awaitingPassword = Boolean(login?.isActive && login?.mustChangePassword && !login?.lastLoginAt);
  const normClientEmail = (clientEmail ?? "").trim().toLowerCase();
  const emailDiffers = Boolean(login && normClientEmail.includes("@") && normClientEmail !== login.email.toLowerCase());
  const passHasEdgeSpace = newPass.length > 0 && newPass !== newPass.trim();

  return (
    <div style={card} className="ca-login">
      <Head icon={<Smartphone size={18} />} title="Client app login" />
      {inlineError && (
        <div
          role="alert"
          style={{
            padding: "9px 12px",
            borderRadius: "var(--radius)",
            border: "1px solid rgba(220, 38, 38, 0.35)",
            background: "rgba(220, 38, 38, 0.08)",
            color: "#ef4444",
            fontSize: 14,
            lineHeight: 1.45,
          }}
        >
          {inlineError}
        </div>
      )}
      {!login ? (
        <form onSubmit={manualSetup ? enable : (e) => { e.preventDefault(); inviteByEmail(); }} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <div style={{ fontSize: 14, color: "var(--text-secondary)", lineHeight: 1.5 }}>
            Email this member a link to create their own password and sign straight into the app, copy a link for WhatsApp, or set a password for them right now.
          </div>
          <div style={{ display: "grid", gridTemplateColumns: manualSetup ? "1fr 1fr" : "1fr", gap: 12 }}>
            <div>
              <Label htmlFor="cl-email" srOnly>Login email</Label>
              <Input
                id="cl-email"
                type="email"
                value={email}
                onChange={(e) => { setEmail(e.target.value); if (inlineError) setInlineError(null); }}
                placeholder="Login email"
              />
            </div>
            {manualSetup && (
              <div>
                <Label htmlFor="cl-pass" srOnly>Password</Label>
                <div style={{ display: "flex", gap: 6 }}>
                  <Input
                    id="cl-pass"
                    value={password}
                    onChange={(e) => { setPassword(e.target.value); if (inlineError) setInlineError(null); }}
                    placeholder="Password (min 6 chars)"
                    {...passwordFieldProps}
                  />
                  <Button variant="outline" size="sm" onClick={() => setPassword(genPassword())} type="button">Suggest</Button>
                </div>
              </div>
            )}
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            {manualSetup ? (
              <>
                <Button type="submit" disabled={pending}>
                  <KeyRound size={14} /> {busyAction === "enable" ? "Saving..." : "Save password"}
                </Button>
                <Button variant="ghost" size="sm" type="button" onClick={() => { setManualSetup(false); setInlineError(null); }} disabled={pending}>
                  Cancel
                </Button>
              </>
            ) : (
              <>
                <Button type="submit" disabled={pending || !email.trim()}>
                  <Send size={14} /> {busyAction === "invite" ? "Sending..." : "Email setup link"}
                </Button>
                <Button type="button" variant="outline" onClick={() => copyResetLink(email)} disabled={pending || !email.trim()}>
                  <Link2 size={14} /> {busyAction === "link" ? "Creating..." : "Copy setup link"}
                </Button>
                <Button type="button" variant="outline" onClick={() => { setManualSetup(true); setInlineError(null); }} disabled={pending}>
                  <KeyRound size={14} /> Set password
                </Button>
              </>
            )}
          </div>
        </form>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          {savedPass && (
            <SavedPassword
              email={savedPass.email}
              password={savedPass.password}
              appLoginUrl={appLoginUrl}
              businessName={businessName}
              note={savedPass.note}
              onDismiss={() => setSavedPass(null)}
            />
          )}
          {shareLink && (
            <ShareableResetLink
              email={shareLink.email}
              url={shareLink.url}
              onDismiss={() => setShareLink(null)}
            />
          )}
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <div style={{ fontSize: 14.5, color: "var(--text-primary)", fontFamily: "var(--font-mono), monospace" }}>{login.email}</div>
            <Badge tone={!login.isActive ? "neutral" : awaitingPassword ? "amber" : "green"}>
              {!login.isActive ? "Disabled" : awaitingPassword ? "Awaiting password" : "Active"}
            </Badge>
            <span style={{ fontSize: 13, color: "var(--text-tertiary)", marginLeft: "auto" }}>
              {login.lastLoginAt
                ? `Last login ${new Date(login.lastLoginAt).toLocaleDateString("en-IE", { day: "2-digit", month: "short", year: "numeric" })}`
                : awaitingPassword
                  ? "Invite emailed"
                  : "Never signed in"}
            </span>
          </div>

          {emailDiffers && (
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 10,
                flexWrap: "wrap",
                padding: "9px 12px",
                borderRadius: "var(--radius)",
                border: "1px solid rgba(217, 119, 6, 0.35)",
                background: "rgba(217, 119, 6, 0.08)",
                fontSize: 13.5,
                color: "var(--text-secondary)",
              }}
            >
              <span style={{ flex: 1, minWidth: 180 }}>
                Profile email is <strong style={{ color: "var(--text-primary)" }}>{normClientEmail}</strong>, while app login uses{" "}
                <strong style={{ color: "var(--text-primary)" }}>{login.email}</strong>.
              </span>
              <Button size="sm" variant="outline" type="button" onClick={() => syncLoginEmail(normClientEmail)} disabled={pending}>
                {busyAction === "sync-email" ? "Updating..." : "Match profile email"}
              </Button>
            </div>
          )}

          {resetting ? (
            <form onSubmit={reset} style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
                <div style={{ flex: 1, minWidth: 180 }}>
                  <Label htmlFor="cl-newpass" srOnly>New password</Label>
                  <Input
                    id="cl-newpass"
                    value={newPass}
                    onChange={(e) => { setNewPass(e.target.value); if (inlineError) setInlineError(null); }}
                    placeholder="New password (at least 6 characters)"
                    autoFocus
                    {...passwordFieldProps}
                  />
                </div>
                <Button size="sm" variant="outline" onClick={() => { setNewPass(genPassword()); setInlineError(null); }} type="button" disabled={pending}>
                  Suggest
                </Button>
                <Button size="sm" type="submit" disabled={pending}>
                  {busyAction === "reset" ? "Saving..." : "Save"}
                </Button>
                <Button size="sm" variant="ghost" type="button" onClick={() => { setResetting(false); setInlineError(null); }} disabled={pending}>
                  Cancel
                </Button>
              </div>
              {passHasEdgeSpace && (
                <div style={{ fontSize: 13, color: "#d97706" }}>
                  Heads up: this password starts or ends with a space.
                </div>
              )}
            </form>
          ) : (
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <Button size="sm" type="button" onClick={sendLogin} disabled={pending}>
                <Send size={13} /> {busyAction === "send" ? "Sending..." : awaitingPassword ? "Resend setup link" : "Email password link"}
              </Button>
              <Button size="sm" variant="outline" type="button" onClick={() => copyResetLink()} disabled={pending}>
                <Link2 size={13} /> {busyAction === "link" ? "Creating..." : "Copy reset link"}
              </Button>
              <Button size="sm" variant="outline" type="button" onClick={() => { setNewPass(""); setInlineError(null); setResetting(true); }} disabled={pending}>
                <KeyRound size={13} /> Set password
              </Button>
              <Button size="sm" variant="outline" type="button" onClick={toggle} disabled={pending}>
                {login.isActive ? "Disable" : "Enable"}
              </Button>
              <Button size="sm" variant="ghost" type="button" onClick={remove} disabled={pending} style={{ marginLeft: "auto" }}>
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
  onSetStartPosition,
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
  onSetStartPosition?: (clientId: number, itemId: number, pos: number) => Promise<{ ok: boolean }>;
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
  const setStart = (itemId: number, pos: number) => {
    if (!onSetStartPosition) return;
    start(async () => {
      const res = await onSetStartPosition(clientId, itemId, pos);
      if (res.ok) {
        toast.success("Starting point updated.");
        router.refresh();
      } else {
        toast.error("Could not update starting point.");
      }
    });
  };

  return (
    <div style={card}>
      <Head icon={icon} title={title} />
      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        {assigned.length === 0 && (
          <div style={{ fontSize: 14, color: "var(--text-tertiary)", lineHeight: 1.5 }}>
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
          <div key={a.id} style={{ display: "flex", flexDirection: "column", gap: 8, padding: "9px 12px", border: "1px solid var(--hairline)", borderRadius: "var(--radius)" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <Link href={`${hrefPrefix}/${a.id}`} style={{ flex: 1, minWidth: 0, textDecoration: "none" }}>
                <div style={{ fontSize: 14.5, color: "var(--text-primary)", fontWeight: 500 }}>{a.title}</div>
                <div style={{ fontSize: 12.5, color: "var(--text-tertiary)" }}>{a.type}</div>
              </Link>
              <button onClick={() => remove(a.id)} disabled={pending} aria-label="Unassign" style={{ background: "transparent", border: "none", color: "var(--text-tertiary)", cursor: "pointer" }}>
                <X size={16} />
              </button>
            </div>
            {onSetStartPosition && a.dayOptions && a.dayOptions.length > 1 && (
              <div style={{ display: "flex", alignItems: "center", gap: 8, paddingTop: 6, borderTop: "1px solid var(--hairline)" }}>
                <label
                  htmlFor={`start-pos-${a.id}`}
                  style={{ fontSize: 13, color: "var(--text-tertiary)", whiteSpace: "nowrap" }}
                >
                  Starts at
                </label>
                <select
                  id={`start-pos-${a.id}`}
                  value={Math.min(a.startDayPosition ?? 0, a.dayOptions.length - 1)}
                  disabled={pending}
                  onChange={(e) => setStart(a.id, Number(e.target.value))}
                  style={{ ...selectStyle, height: 32, fontSize: 13.5 }}
                >
                  {a.dayOptions.map((opt) => (
                    <option key={opt.position} value={opt.position}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            )}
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
        <div style={{ fontSize: 14.5, fontWeight: 600, color: "var(--text-primary)" }}>{runningName ? runningName : "Set a program from the library"}</div>
        <div style={{ fontSize: 13, color: "var(--text-tertiary)" }}>{sub}</div>
      </div>
      <ChevronRight size={16} style={{ color: "var(--text-tertiary)" }} />
    </Link>
  );
}

function Head({ icon, title }: { icon: React.ReactNode; title: string }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 9, marginBottom: 2 }}>
      <span style={{ color: "var(--accent-ink)" }}>{icon}</span>
      <div style={{ fontSize: 16, fontWeight: 600, color: "var(--text-primary)" }}>{title}</div>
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
  fontSize: 14,
};
