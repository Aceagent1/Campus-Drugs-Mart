"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";

/**
 * One-time owner setup form. This screen is a convenience only — every
 * rule (setup code, one-admin-ever) is enforced by POST /api/admin/setup.
 */
export function FirstAdminSetup() {
  const router = useRouter();
  const [code, setCode] = useState("");
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{
    totpSecret: string;
    otpauthUri: string;
    recoveryCodes: string[];
  } | null>(null);

  const field =
    "h-12 w-full rounded-xl border border-line bg-surface px-3 text-sm outline-none focus:border-accent";

  const submit = async () => {
    setError(null);
    if (password !== confirm) {
      setError("Passwords do not match. Enter the same password twice.");
      return;
    }
    setBusy(true);
    try {
      const response = await fetch("/api/admin/setup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ setupCode: code.trim(), phone: phone.trim(), password }),
      });
      const body = (await response.json().catch(() => null)) as {
        ok?: boolean;
        data?: { totpSecret: string; otpauthUri: string; recoveryCodes: string[] };
        error?: { message?: string };
      } | null;
      if (!response.ok || !body?.ok || !body.data) {
        setError(body?.error?.message ?? "Setup could not be completed. Check the details and try again.");
        return;
      }
      setDone(body.data);
    } catch {
      setError("Could not reach the server. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  };

  if (done) {
    return (
      <div className="flex flex-col gap-4">
        <p className="rounded-xl border border-line bg-surface px-4 py-3 text-sm leading-relaxed text-text">
          Admin created. **Save the authenticator key and recovery codes below right now** — they are
          shown only once. Add the key to your authenticator app (Google Authenticator, Aegis, etc.),
          then sign in.
        </p>
        <div className="rounded-xl border border-line bg-surface px-4 py-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted">Authenticator manual key</p>
          <p className="mt-1 break-all font-mono text-sm font-bold text-text">{done.totpSecret}</p>
        </div>
        <div className="rounded-xl border border-line bg-surface px-4 py-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted">Recovery codes (each works once)</p>
          <p className="mt-1 font-mono text-sm leading-relaxed text-text">{done.recoveryCodes.join("  ")}</p>
        </div>
        <Button size="lg" onClick={() => router.push("/hub/admin/login")}>
          Continue to admin sign-in
        </Button>
      </div>
    );
  }

  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <label className="flex flex-col gap-1 text-sm font-medium text-text">
        Secret setup code
        <input
          type="password"
          autoComplete="off"
          value={code}
          onChange={(e) => setCode(e.target.value)}
          placeholder="Code only the owner knows"
          className={field}
        />
      </label>
      <label className="flex flex-col gap-1 text-sm font-medium text-text">
        Owner mobile number
        <input
          type="tel"
          inputMode="numeric"
          autoComplete="tel"
          value={phone}
          onChange={(e) => setPhone(e.target.value.replace(/\D/g, "").slice(0, 10))}
          placeholder="10-digit number"
          className={field}
        />
      </label>
      <label className="flex flex-col gap-1 text-sm font-medium text-text">
        New admin password
        <input
          type="password"
          autoComplete="new-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className={field}
        />
      </label>
      <label className="flex flex-col gap-1 text-sm font-medium text-text">
        Confirm password
        <input
          type="password"
          autoComplete="new-password"
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          className={field}
        />
      </label>
      {error ? (
        <p role="alert" className="text-sm font-medium text-coral">
          {error}
        </p>
      ) : null}
      <Button type="submit" size="lg" disabled={busy || !code.trim() || phone.length !== 10 || !password || !confirm}>
        {busy ? "Creating admin…" : "Create the one admin account"}
      </Button>
      <p className="text-xs leading-relaxed text-muted">
        This works only once. After the admin exists, this page closes itself on the server — nobody
        can create another admin from the website. Already set up?{" "}
        <Link href="/hub/admin/login" className="font-semibold text-accent underline-offset-2 hover:underline">
          Go to admin sign-in
        </Link>
      </p>
    </form>
  );
}
