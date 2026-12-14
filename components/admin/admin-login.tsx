"use client";

import Image from "next/image";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { BackButton } from "@/components/ui/back-button";
import { Button } from "@/components/ui/button";
import { PhoneIcon } from "@/components/ui/icons";

export function AdminLogin({ mode }: { mode: "mock" | "supabase" }) {
  const router = useRouter();
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [challengeId, setChallengeId] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [recoveryMode, setRecoveryMode] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const field = "h-12 w-full rounded-xl border border-line bg-surface px-3 text-sm outline-none focus:border-accent";

  const start = async () => {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/admin/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone, password }),
      });
      const payload = (await response.json()) as
        | { ok: true; data: { challengeId: string; expiresAt: string } }
        | { ok: false; error: { message: string } };
      if (!response.ok || !payload.ok) {
        setError(payload.ok ? "Could not sign in." : payload.error.message);
        return;
      }
      setChallengeId(payload.data.challengeId);
    } catch {
      setError("Network problem. Try again.");
    } finally {
      setBusy(false);
    }
  };

  const verify = async () => {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/admin/login/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ challengeId, code }),
      });
      const payload = (await response.json()) as
        | { ok: true }
        | { ok: false; error: { message: string } };
      if (!response.ok || !payload.ok) {
        setError(payload.ok ? "Could not verify." : payload.error.message);
        return;
      }
      router.push("/hub/admin");
      router.refresh();
    } catch {
      setError("Network problem. Try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <main id="main" data-mode={mode} className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-5 px-5 py-10">
      <BackButton href="/" className="self-start" />
      <div>
        <div className="mb-4 flex items-center gap-3">
          <Image
            src="/brand/v4/logo-master.png"
            alt="Campus Drugs Mart"
            width={72}
            height={72}
            sizes="72px"
            className="h-[72px] w-[72px] shrink-0 rounded-lg object-contain"
          />
          <div>
            <p className="font-display text-sm font-semibold tracking-tight">Campus Drugs Mart</p>
            <h1 className="font-display text-2xl font-bold tracking-tight">Admin panel</h1>
            <p className="text-xs text-muted">Shop owner sign in</p>
          </div>
        </div>
        <p className="text-sm text-muted">
          {challengeId
            ? recoveryMode
              ? "Enter one of your saved recovery codes."
              : "Enter the 6-digit code from your authenticator app."
            : "Enter your registered phone number and password."}
        </p>
      </div>

      {!challengeId ? (
        <>
          <label className="flex flex-col gap-1">
            <span className="text-xs font-medium text-muted">Registered mobile</span>
            <div className="flex items-center gap-2 rounded-xl border border-line bg-surface px-3">
              <PhoneIcon size={16} className="text-muted" />
              <input
                value={phone}
                onChange={(event) => setPhone(event.target.value.replace(/\D/g, "").slice(0, 10))}
                inputMode="numeric"
                placeholder="10-digit number"
                className="h-12 w-full bg-transparent font-mono outline-none"
              />
            </div>
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs font-medium text-muted">Password</span>
            <input className={field} type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="current-password" />
          </label>
          <Button size="lg" disabled={busy || phone.length !== 10 || !password} onClick={() => void start()}>
            {busy ? "Checking…" : "Continue"}
          </Button>
        </>
      ) : (
        <>
          <label className="flex flex-col gap-1">
            <span className="text-xs font-medium text-muted">
              {recoveryMode ? "Recovery code" : "Authenticator code"}
            </span>
            {recoveryMode ? (
              <input
                value={code}
                onChange={(event) => setCode(event.target.value.toUpperCase())}
                placeholder="XXXX-XXXX"
                autoComplete="one-time-code"
                className={`${field} text-center font-mono text-xl tracking-widest`}
              />
            ) : (
              <input
                value={code}
                onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
                inputMode="numeric"
                placeholder="000000"
                autoComplete="one-time-code"
                className={`${field} text-center font-mono text-2xl tracking-[0.4em]`}
              />
            )}
          </label>
          <button
            type="button"
            className="self-start text-xs font-medium text-accent underline"
            onClick={() => { setRecoveryMode((value) => !value); setCode(""); setError(null); }}
          >
            {recoveryMode ? "Use authenticator app instead" : "Use a recovery code"}
          </button>
          <div className="flex gap-2">
            <Button
              size="lg"
              className="flex-1"
              disabled={busy || (recoveryMode ? code.trim().length < 6 : code.length !== 6)}
              onClick={() => void verify()}
            >
              {busy ? "Verifying…" : "Sign in"}
            </Button>
            <Button size="lg" variant="outline" onClick={() => { setChallengeId(null); setCode(""); setRecoveryMode(false); setError(null); }}>Back</Button>
          </div>
        </>
      )}

      {error ? <p role="alert" className="rounded-xl border border-accent/40 bg-accent/10 px-3 py-2 text-sm text-accent">{error}</p> : null}

    </main>
  );
}
