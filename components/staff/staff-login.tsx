"use client";

import Image from "next/image";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { BackButton } from "@/components/ui/back-button";
import { Button } from "@/components/ui/button";
import { ArrowRightIcon } from "@/components/ui/icons";
import { cn } from "@/lib/cn";

export function StaffLogin() {
  const router = useRouter();
  const [phone, setPhone] = useState("");
  const [pin, setPin] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/staff/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone, pin }),
      });
      const payload = (await response.json()) as
        | { ok: true; data: { name: string } }
        | { ok: false; error: { message: string } };
      if (!response.ok || !payload.ok) {
        setError(payload.ok ? "Sign in failed." : payload.error.message);
        return;
      }
      router.push("/hub/delivery");
      router.refresh();
    } catch {
      setError("Network problem. Try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <main id="main" className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-6 px-5 py-10">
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
            <h1 className="font-display text-3xl font-semibold">Staff sign in</h1>
          </div>
        </div>
        <p className="mt-2 text-sm text-muted">
          Delivery app for campus employees. Use your registered phone number and 6-digit PIN.
        </p>
      </div>

      <div className="flex flex-col gap-2">
        <label className="text-xs font-medium text-muted">Mobile number</label>
        <div className="flex items-center gap-2 rounded-xl border border-line bg-surface px-3">
          <span className="font-mono text-sm text-muted">+91</span>
          <input
            value={phone}
            onChange={(event) => setPhone(event.target.value.replace(/\D/g, "").slice(0, 10))}
            inputMode="numeric"
            autoComplete="username"
            placeholder="10-digit number"
            className="h-12 w-full bg-transparent font-mono outline-none"
          />
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <label className="text-xs font-medium text-muted">6-digit PIN</label>
        <div className="rounded-xl border border-line bg-surface p-3">
          <p className="text-center font-mono text-2xl tracking-[0.4em]" aria-live="polite">
            {pin ? pin.padEnd(6, "•") : "••••••"}
          </p>
          <div className="mt-3 grid grid-cols-3 gap-2">
            {["1", "2", "3", "4", "5", "6", "7", "8", "9", "", "0", "del"].map((key, index) => (
              <button
                key={index}
                type="button"
                disabled={key === ""}
                onClick={() => {
                  if (key === "del") setPin((value) => value.slice(0, -1));
                  else if (key) setPin((value) => (value.length < 6 ? value + key : value));
                }}
                className={cn(
                  "h-11 rounded-lg text-sm",
                  key === ""
                    ? "invisible"
                    : key === "del"
                      ? "border border-line text-muted"
                      : "border border-line bg-surface2 font-mono hover:border-accent/60",
                )}
              >
                {key === "del" ? "Del" : key}
              </button>
            ))}
          </div>
        </div>
      </div>

      {error ? (
        <p role="alert" className="rounded-xl border border-accent/40 bg-accent/10 px-3 py-2 text-sm text-accent">
          {error}
        </p>
      ) : null}

      <Button size="lg" disabled={busy || phone.length !== 10 || pin.length !== 6} onClick={() => void submit()}>
        {busy ? "Signing in…" : "Sign in"} <ArrowRightIcon size={18} />
      </Button>

    </main>
  );
}
