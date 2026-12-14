"use client";

import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  AlertIcon,
  ClockIcon,
  GuardIcon,
  LockIcon,
  PhoneIcon,
  ShieldIcon,
  TrashIcon,
} from "@/components/ui/icons";
import { apiRequest, useApi } from "@/hooks/useApi";
import { cn } from "@/lib/cn";

type SessionState = "active" | "revoked" | "expired" | "idle";

type SessionRow = {
  id: string;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
  revokedAt: string | null;
  ip: string | null;
  userAgent: string | null;
  state: SessionState;
  current: boolean;
};

type SecurityData = {
  twoFactorEnabled: boolean;
  recoveryCodesLeft: number;
  idleTimeoutMinutes: number;
  currentSessionId: string | null;
  sessions: SessionRow[];
};

const inputClass =
  "h-11 w-full rounded-xl border border-line bg-surface2 px-3 text-sm text-text outline-none transition placeholder:text-muted/60 focus:border-accent focus:ring-2 focus:ring-accent/20";

const cardClass = "rounded-2xl border border-line/80 bg-surface p-3.5 sm:p-5";

function when(value: string | null): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    dateStyle: "medium",
    timeStyle: "short",
  });
}

/** Short, human label; never render the full user-agent string. */
function deviceLabel(userAgent: string | null): string {
  if (!userAgent) return "Unknown device";
  const browser =
    /\bEdg\//.test(userAgent) ? "Edge"
    : /\bOPR\/|\bOpera\b/.test(userAgent) ? "Opera"
    : /\bChrome\/|\bCriOS\//.test(userAgent) ? "Chrome"
    : /\bFirefox\/|\bFxiOS\//.test(userAgent) ? "Firefox"
    : /\bSafari\//.test(userAgent) ? "Safari"
    : "Browser";
  const os =
    /\bAndroid\b/.test(userAgent) ? "Android"
    : /\biPhone\b|\biPad\b|\biOS\b/.test(userAgent) ? "iPhone/iPad"
    : /\bWindows\b/.test(userAgent) ? "Windows"
    : /\bMac OS X\b|\bMacintosh\b/.test(userAgent) ? "macOS"
    : /\bLinux\b/.test(userAgent) ? "Linux"
    : "device";
  return `${browser} on ${os}`;
}

function StateBadge({ session }: { session: SessionRow }) {
  if (session.current) return <Badge tone="mint">This device</Badge>;
  if (session.state === "active") return <Badge tone="pine">Active</Badge>;
  if (session.state === "idle") return <Badge tone="coral">Idle timeout</Badge>;
  if (session.state === "revoked") return <Badge>Revoked</Badge>;
  return <Badge>Expired</Badge>;
}

function Notice({ tone, children }: { tone: "good" | "bad"; children: React.ReactNode }) {
  return (
    <p
      role={tone === "bad" ? "alert" : "status"}
      className={cn(
        "rounded-lg border px-3 py-2 text-xs",
        tone === "good"
          ? "border-mint/40 bg-mint/10 text-pine dark:text-mint"
          : "border-coral/40 bg-coral/10 text-coral",
      )}
    >
      {children}
    </p>
  );
}

export function AdminSecurity() {
  const { data, loading, error, reload } = useApi<SecurityData>("/api/admin/security");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [recovery, setRecovery] = useState({
    password: "",
    code: "",
    busy: false,
    error: "",
    codes: [] as string[],
  });

  if (loading && !data) return <div className="h-48 animate-pulse rounded-2xl bg-surface2" />;
  if (error) {
    return (
      <div className="rounded-2xl border border-coral/40 bg-coral/10 p-4 text-sm text-coral">
        {error}
        <button type="button" onClick={() => void reload()} className="ml-2 underline">
          Retry
        </button>
      </div>
    );
  }
  if (!data) return null;

  const activeSessions = data.sessions.filter(
    (session) => session.state === "active" || session.current,
  );
  const otherActive = activeSessions.filter((session) => !session.current);

  const revoke = async (session: SessionRow) => {
    if (!window.confirm(`Sign out ${deviceLabel(session.userAgent)}?`)) return;
    setBusyId(session.id);
    setMessage(null);
    setFailure(null);
    const result = await apiRequest<{ revoked: number }>("/api/admin/security", "POST", {
      action: "revoke_session",
      sessionId: session.id,
    });
    setBusyId(null);
    if (!result.ok) {
      setFailure(result.message);
      return;
    }
    setMessage("That device has been signed out.");
    void reload();
  };

  const revokeOthers = async () => {
    if (!window.confirm("Sign out every other admin session? This device stays signed in.")) return;
    setBusyId("others");
    setMessage(null);
    setFailure(null);
    const result = await apiRequest<{ revoked: number }>("/api/admin/security", "POST", {
      action: "revoke_others",
    });
    setBusyId(null);
    if (!result.ok) {
      setFailure(result.message);
      return;
    }
    setMessage(
      result.data.revoked === 0
        ? "There were no other active sessions."
        : `Signed out ${result.data.revoked} other session${result.data.revoked === 1 ? "" : "s"}.`,
    );
    void reload();
  };

  const regenerate = async (event: React.FormEvent) => {
    event.preventDefault();
    setRecovery((value) => ({ ...value, busy: true, error: "", codes: [] }));
    const result = await apiRequest<{ recoveryCodes: string[] }>(
      "/api/admin/security",
      "POST",
      {
        action: "regenerate_recovery",
        currentPassword: recovery.password,
        code: recovery.code,
      },
    );
    if (!result.ok) {
      setRecovery((value) => ({ ...value, busy: false, error: result.message }));
      return;
    }
    setRecovery({
      password: "",
      code: "",
      busy: false,
      error: "",
      codes: result.data.recoveryCodes,
    });
    void reload();
  };

  return (
    <div className="flex flex-col gap-2.5 sm:gap-4">
      <div className="rounded-2xl border border-line/80 bg-surface p-3.5 sm:p-5">
        <div className="flex items-start gap-3">
          <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-accent/12 text-accent">
            <ShieldIcon size={22} />
          </span>
          <div className="min-w-0">
            <h1 className="font-display text-lg font-bold tracking-tight">Security settings</h1>
            <p className="mt-0.5 text-xs leading-relaxed text-muted">
              Admin sessions end automatically after {data.idleTimeoutMinutes} minutes without
              activity. New sign-ins send an alert to devices opted into admin push alerts.
            </p>
          </div>
        </div>
        <div className="mt-3 grid gap-2 sm:grid-cols-3">
          <div className="rounded-xl border border-line bg-surface2 px-3 py-2.5">
            <p className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wide text-muted">
              <GuardIcon size={13} /> 2-step verification
            </p>
            <p className="mt-1 text-sm font-semibold">
              {data.twoFactorEnabled ? "Authenticator on" : "Not configured"}
            </p>
          </div>
          <div className="rounded-xl border border-line bg-surface2 px-3 py-2.5">
            <p className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wide text-muted">
              <ClockIcon size={13} /> Idle timeout
            </p>
            <p className="mt-1 text-sm font-semibold">{data.idleTimeoutMinutes} minutes</p>
          </div>
          <div className="rounded-xl border border-line bg-surface2 px-3 py-2.5">
            <p className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wide text-muted">
              <LockIcon size={13} /> Recovery codes
            </p>
            <p className="mt-1 text-sm font-semibold">
              {data.recoveryCodesLeft} left
            </p>
          </div>
        </div>
        {!data.twoFactorEnabled ? (
          <p className="mt-2 flex items-start gap-1.5 rounded-lg border border-coral/40 bg-coral/10 px-3 py-2 text-xs text-coral">
            <AlertIcon size={14} className="mt-0.5 shrink-0" />
            Authenticator is not configured. Admin sign-in is disabled until it is set up.
          </p>
        ) : null}
      </div>

      {message ? <Notice tone="good">{message}</Notice> : null}
      {failure ? <Notice tone="bad">{failure}</Notice> : null}

      <section className={cardClass}>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="font-display text-sm font-semibold tracking-tight sm:text-base">
              Signed-in devices
            </h2>
            <p className="mt-0.5 text-[11px] leading-snug text-muted">
              Revoking a device invalidates its cookie immediately.
            </p>
          </div>
          <Button
            size="sm"
            variant="outline"
            disabled={otherActive.length === 0 || busyId === "others"}
            onClick={() => void revokeOthers()}
          >
            {busyId === "others" ? "Revoking…" : "Revoke all others"}
          </Button>
        </div>

        <div className="mt-3 flex flex-col gap-2">
          {data.sessions.length === 0 ? (
            <p className="rounded-xl border border-line bg-surface2 px-3 py-3 text-xs text-muted">
              No session records yet. Sign out and back in to create one.
            </p>
          ) : (
            data.sessions.map((session) => (
              <div
                key={session.id}
                className={cn(
                  "flex flex-wrap items-start justify-between gap-2 rounded-xl border px-3 py-2.5",
                  session.current ? "border-accent/40 bg-accent/5" : "border-line bg-surface2",
                )}
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <p className="text-sm font-semibold">{deviceLabel(session.userAgent)}</p>
                    <StateBadge session={session} />
                  </div>
                  <p className="mt-0.5 text-[11px] leading-relaxed text-muted">
                    {session.ip ? (
                      <>
                        <PhoneIcon size={11} className="mr-1 inline" />
                        {session.ip} ·{" "}
                      </>
                    ) : null}
                    Last active {when(session.lastSeenAt)}
                    <br />
                    Signed in {when(session.createdAt)} · expires {when(session.expiresAt)}
                  </p>
                </div>
                {!session.current && session.state === "active" ? (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busyId === session.id}
                    onClick={() => void revoke(session)}
                    aria-label={`Revoke ${deviceLabel(session.userAgent)}`}
                  >
                    <TrashIcon size={14} />
                    {busyId === session.id ? "Revoking…" : "Revoke"}
                  </Button>
                ) : null}
              </div>
            ))
          )}
        </div>
      </section>

      <section className={cardClass}>
        <h2 className="font-display text-sm font-semibold tracking-tight sm:text-base">
          Regenerate recovery codes
        </h2>
        <p className="mt-0.5 text-[11px] leading-snug text-muted">
          Replaces every old code. The new list is shown once — store it offline. Your current
          password and an authenticator code are required.
        </p>
        <form className="mt-3 flex flex-col gap-2.5" onSubmit={(event) => void regenerate(event)}>
          <div className="grid gap-2.5 sm:grid-cols-2">
            <label className="flex flex-col gap-1.5">
              <span className="text-xs font-medium text-muted">Current password</span>
              <input
                className={inputClass}
                type="password"
                value={recovery.password}
                onChange={(event) =>
                  setRecovery((value) => ({ ...value, password: event.target.value }))
                }
                autoComplete="current-password"
              />
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="text-xs font-medium text-muted">
                Authenticator code or recovery code
              </span>
              <input
                className={inputClass}
                value={recovery.code}
                onChange={(event) =>
                  setRecovery((value) => ({ ...value, code: event.target.value }))
                }
                placeholder="6-digit code or XXXX-XXXX"
                autoComplete="one-time-code"
                spellCheck={false}
              />
            </label>
          </div>
          {recovery.error ? <Notice tone="bad">{recovery.error}</Notice> : null}
          {recovery.codes.length > 0 ? (
            <div className="rounded-xl border border-mint/40 bg-mint/10 p-3">
              <p className="text-xs font-semibold text-pine dark:text-mint">
                New recovery codes — shown once
              </p>
              <div className="mt-2 grid grid-cols-2 gap-1.5 font-mono text-xs sm:grid-cols-3">
                {recovery.codes.map((code) => (
                  <span key={code} className="rounded-lg bg-surface px-2 py-1 tracking-wide">
                    {code}
                  </span>
                ))}
              </div>
            </div>
          ) : null}
          <Button
            type="submit"
            size="sm"
            className="self-start"
            disabled={recovery.busy || !recovery.password || !recovery.code}
          >
            {recovery.busy ? "Regenerating…" : "Regenerate codes"}
          </Button>
        </form>
      </section>
    </div>
  );
}
