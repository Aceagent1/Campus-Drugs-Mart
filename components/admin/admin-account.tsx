"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { GuardIcon, LockIcon, PhoneIcon, ShieldIcon } from "@/components/ui/icons";
import { useApi } from "@/hooks/useApi";

type AccountSummary = {
  phone: string;
  totpEnabled: boolean;
  recoveryCodesLeft: number;
};

type ApiErrorBody = {
  ok: false;
  error: { code: string; message: string; fields?: Record<string, string> };
};

const inputClass =
  "h-11 w-full rounded-xl border border-line bg-surface2 px-3 text-sm text-text outline-none transition placeholder:text-muted/60 focus:border-accent focus:ring-2 focus:ring-accent/20";

const cardClass = "rounded-2xl border border-line/80 bg-surface p-3.5 sm:p-5";

function Field({
  label,
  hint,
  error,
  children,
}: {
  label: string;
  hint?: string;
  error?: string;
  children: React.ReactNode;
}) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-xs font-medium text-muted">{label}</span>
      {children}
      {error ? (
        <span className="text-[11px] text-coral">{error}</span>
      ) : hint ? (
        <span className="text-[11px] leading-relaxed text-muted">{hint}</span>
      ) : null}
    </label>
  );
}

function Notice({ tone, children }: { tone: "good" | "bad"; children: React.ReactNode }) {
  return (
    <p
      role={tone === "bad" ? "alert" : "status"}
      className={`rounded-xl border px-3 py-2 text-xs leading-relaxed ${
        tone === "good"
          ? "border-mint/40 bg-mint/10 text-mint"
          : "border-coral/40 bg-coral/10 text-coral"
      }`}
    >
      {children}
    </p>
  );
}

function CardHeading({
  icon,
  title,
  hint,
}: {
  icon: React.ReactNode;
  title: string;
  hint: string;
}) {
  return (
    <div className="mb-3 flex items-start gap-2.5">
      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-accent/12 text-accent">
        {icon}
      </span>
      <div className="min-w-0">
        <h2 className="font-display text-sm font-bold tracking-tight">{title}</h2>
        <p className="mt-0.5 text-[11px] leading-relaxed text-muted">{hint}</p>
      </div>
    </div>
  );
}

async function postAccount(body: Record<string, unknown>) {
  const response = await fetch("/api/admin/account", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const payload = (await response.json().catch(() => null)) as
    | { ok: true; data: Record<string, unknown> }
    | ApiErrorBody
    | null;
  return { response, payload };
}

function CodeField({
  code,
  setCode,
  error,
}: {
  code: string;
  setCode: (value: string) => void;
  error?: string;
}) {
  return (
    <Field
      label="Authenticator code or recovery code"
      hint="Required again for every change."
      error={error}
    >
      <input
        className={inputClass}
        value={code}
        onChange={(event) => setCode(event.target.value)}
        placeholder="6-digit code or XXXX-XXXX"
        autoComplete="one-time-code"
        spellCheck={false}
      />
    </Field>
  );
}

function PasswordField({
  label,
  value,
  onChange,
  error,
  autoComplete = "current-password",
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  error?: string;
  autoComplete?: string;
}) {
  return (
    <Field label={label} error={error}>
      <input
        className={inputClass}
        type="password"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        autoComplete={autoComplete}
      />
    </Field>
  );
}

export function AdminAccount() {
  const { data, loading, error, reload } = useApi<AccountSummary>("/api/admin/account");

  const [phone, setPhone] = useState({ newPhone: "", password: "", code: "", busy: false, message: "", error: "" });
  const [pass, setPass] = useState({ current: "", code: "", next: "", confirm: "", busy: false, message: "", error: "" });
  const [recovery, setRecovery] = useState({ current: "", code: "", busy: false, error: "", codes: [] as string[] });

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

  const changePhone = async (event: React.FormEvent) => {
    event.preventDefault();
    setPhone((value) => ({ ...value, busy: true, message: "", error: "" }));
    const { payload } = await postAccount({
      action: "change_phone",
      currentPassword: phone.password,
      code: phone.code,
      newPhone: phone.newPhone,
    });
    if (!payload || !payload.ok) {
      setPhone((value) => ({ ...value, busy: false, error: payload?.error.message ?? "Could not change the number." }));
      return;
    }
    setPhone({ newPhone: "", password: "", code: "", busy: false, message: "Login phone changed. Other sessions were signed out.", error: "" });
    void reload();
  };

  const changePassword = async (event: React.FormEvent) => {
    event.preventDefault();
    setPass((value) => ({ ...value, busy: true, message: "", error: "" }));
    const { payload } = await postAccount({
      action: "change_password",
      currentPassword: pass.current,
      code: pass.code,
      newPassword: pass.next,
      confirmPassword: pass.confirm,
    });
    if (!payload || !payload.ok) {
      setPass((value) => ({ ...value, busy: false, error: payload?.error.message ?? "Could not change the password." }));
      return;
    }
    setPass({ current: "", code: "", next: "", confirm: "", busy: false, message: "Password changed. Other sessions were signed out.", error: "" });
  };

  const regenerate = async (event: React.FormEvent) => {
    event.preventDefault();
    setRecovery((value) => ({ ...value, busy: true, error: "", codes: [] }));
    const { payload } = await postAccount({
      action: "regenerate_recovery",
      currentPassword: recovery.current,
      code: recovery.code,
    });
    if (!payload || !payload.ok) {
      setRecovery((value) => ({ ...value, busy: false, error: payload?.error.message ?? "Could not regenerate codes." }));
      return;
    }
    const codes = Array.isArray(payload.data.recoveryCodes)
      ? (payload.data.recoveryCodes as string[])
      : [];
    setRecovery({ current: "", code: "", busy: false, error: "", codes });
    void reload();
  };

  return (
    <div className="flex flex-col gap-2.5 sm:gap-4">
      <div className="rounded-2xl border border-line/80 bg-surface p-3.5 sm:p-5">
        <div className="flex items-start gap-3">
          <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-accent/12 text-accent">
            <GuardIcon size={22} />
          </span>
          <div className="min-w-0">
            <h1 className="font-display text-lg font-bold tracking-tight">My account</h1>
            <p className="mt-0.5 text-xs leading-relaxed text-muted">
              Signed in as <span className="font-mono text-text">{data.phone}</span>
              {data.totpEnabled ? " · authenticator on" : " · authenticator missing"} ·{" "}
              {data.recoveryCodesLeft} recovery code{data.recoveryCodesLeft === 1 ? "" : "s"} left
            </p>
          </div>
        </div>
      </div>

      <div className="grid gap-2.5 lg:grid-cols-2 sm:gap-4">
        <section className={cardClass}>
          <CardHeading
            icon={<PhoneIcon size={17} />}
            title="Change login phone"
            hint="The phone is only your login name. No SMS is sent. Admin and staff numbers must stay unique."
          />
          <form className="flex flex-col gap-2.5" onSubmit={(event) => void changePhone(event)}>
            <Field label="New 10-digit mobile number">
              <input
                className={inputClass}
                value={phone.newPhone}
                onChange={(event) =>
                  setPhone((value) => ({
                    ...value,
                    newPhone: event.target.value.replace(/\D/g, "").slice(0, 10),
                  }))
                }
                inputMode="numeric"
                placeholder="10-digit number"
                autoComplete="tel"
              />
            </Field>
            <PasswordField
              label="Current password"
              value={phone.password}
              onChange={(password) => setPhone((value) => ({ ...value, password }))}
            />
            <CodeField
              code={phone.code}
              setCode={(code) => setPhone((value) => ({ ...value, code }))}
            />
            {phone.message ? <Notice tone="good">{phone.message}</Notice> : null}
            {phone.error ? <Notice tone="bad">{phone.error}</Notice> : null}
            <Button type="submit" size="sm" disabled={phone.busy || phone.newPhone.length !== 10}>
              {phone.busy ? "Changing…" : "Change number"}
            </Button>
          </form>
        </section>

        <section className={cardClass}>
          <CardHeading
            icon={<LockIcon size={17} />}
            title="Change password"
            hint="12+ characters with upper/lowercase, a number and a symbol."
          />
          <form className="flex flex-col gap-2.5" onSubmit={(event) => void changePassword(event)}>
            <PasswordField
              label="Current password"
              value={pass.current}
              onChange={(current) => setPass((value) => ({ ...value, current }))}
            />
            <CodeField code={pass.code} setCode={(code) => setPass((value) => ({ ...value, code }))} />
            <PasswordField
              label="New password"
              value={pass.next}
              onChange={(next) => setPass((value) => ({ ...value, next }))}
              autoComplete="new-password"
            />
            <PasswordField
              label="Confirm new password"
              value={pass.confirm}
              onChange={(confirm) => setPass((value) => ({ ...value, confirm }))}
              autoComplete="new-password"
            />
            {pass.message ? <Notice tone="good">{pass.message}</Notice> : null}
            {pass.error ? <Notice tone="bad">{pass.error}</Notice> : null}
            <Button type="submit" size="sm" disabled={pass.busy || !pass.next || !pass.confirm}>
              {pass.busy ? "Changing…" : "Change password"}
            </Button>
          </form>
        </section>

        <section className={`${cardClass} lg:col-span-2`}>
          <CardHeading
            icon={<ShieldIcon size={17} />}
            title="Regenerate recovery codes"
            hint="Replaces every old code. The new list is shown once - store it offline."
          />
          <form className="flex flex-col gap-2.5" onSubmit={(event) => void regenerate(event)}>
            <div className="grid gap-2.5 sm:grid-cols-2">
              <PasswordField
                label="Current password"
                value={recovery.current}
                onChange={(current) => setRecovery((value) => ({ ...value, current }))}
              />
              <CodeField
                code={recovery.code}
                setCode={(code) => setRecovery((value) => ({ ...value, code }))}
              />
            </div>
            {recovery.error ? <Notice tone="bad">{recovery.error}</Notice> : null}
            {recovery.codes.length > 0 ? (
              <div className="rounded-xl border border-mint/40 bg-mint/10 p-3">
                <p className="text-xs font-semibold text-mint">
                  New recovery codes - shown once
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
            <Button type="submit" size="sm" disabled={recovery.busy} className="self-start">
              {recovery.busy ? "Regenerating…" : "Regenerate codes"}
            </Button>
          </form>
        </section>
      </div>
    </div>
  );
}
