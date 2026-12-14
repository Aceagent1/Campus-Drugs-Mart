"use client";

import Image from "next/image";
import { useState, type FormEvent } from "react";
import { AlertIcon, ArrowRightIcon, PhoneIcon } from "@/components/ui/icons";
import { greetingForDate } from "./destinations";

/** localStorage key holding this browser's remembered-device id. */
const DEVICE_ID_KEY = "cdm_device_id";

/**
 * The persistent per-browser device id used by the opt-in "remember this
 * device" flow. Generated once with crypto.randomUUID() and kept in
 * localStorage; only sent to the server when the box is ticked.
 */
function getOrCreateDeviceId(): string {
  try {
    const existing = window.localStorage.getItem(DEVICE_ID_KEY);
    if (existing) return existing;
    const webCrypto = globalThis.crypto;
    const fresh =
      webCrypto && typeof webCrypto.randomUUID === "function"
        ? webCrypto.randomUUID()
        : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random()
            .toString(36)
            .slice(2)}`;
    window.localStorage.setItem(DEVICE_ID_KEY, fresh);
    return fresh;
  } catch {
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  }
}

function payloadMessage(payload: unknown): string | null {
  const body = payload as
    | { message?: unknown; error?: { message?: unknown } | string }
    | null;
  const errorField = body?.error;
  if (typeof errorField === "string" && errorField) return errorField;
  if (errorField && typeof errorField === "object" && typeof errorField.message === "string" && errorField.message) {
    return errorField.message;
  }
  if (typeof body?.message === "string" && body.message) return body.message;
  return null;
}

function errorMessageFrom(payload: unknown, status: number): string {
  const message = payloadMessage(payload);
  if (message) return message;
  return status === 401
    ? "Those details did not match. Check your phone number and password."
    : "Sign-in failed. Please try again.";
}

/** First-time setup errors: trust the API message, else map 400/403/409 calmly. */
function setupErrorMessageFrom(payload: unknown, status: number): string {
  const message = payloadMessage(payload);
  if (message) return message;
  if (status === 409) {
    return "This hub is already set up. Sign in with your phone number and password instead.";
  }
  if (status === 403) {
    return "Setup is not available here. Sign in with a verified admin account, or use a development server.";
  }
  if (status === 400) {
    return "Check your phone number and password, then try again.";
  }
  if (status === 429) {
    return "Too many tries. Wait a moment and try again.";
  }
  return "Setup failed. Please try again.";
}

/**
 * Calm hub sign-in: registered phone number + password, one step only.
 * POST /api/hub/login { phone, password, rememberDevice?, deviceId? } mints
 * the hub session (owner or staff); it deliberately does NOT run the admin
 * TOTP step — /hub/admin keeps that step-up at /hub/admin/login (D-017).
 * On success the parent re-probes the session via `onLoggedIn`.
 *
 * First-time setup (D-019): when `setupRequired` is true (no hub-owner
 * credential exists yet), the same gate shows a one-time setup form posting
 * to /api/hub/setup { phone, password, confirmPassword } instead. No OTP
 * field appears in either form.
 */
export function HubLogin({
  onLoggedIn,
  setupRequired = false,
}: {
  onLoggedIn?: () => void;
  setupRequired?: boolean;
}) {
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [rememberDevice, setRememberDevice] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/hub/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          phone: phone.trim(),
          password,
          rememberDevice,
          ...(rememberDevice ? { deviceId: getOrCreateDeviceId() } : {}),
        }),
      });
      const payload: unknown = await response.json().catch(() => null);
      const okField = (payload as { ok?: unknown } | null)?.ok;
      if (!response.ok || okField === false) {
        setError(errorMessageFrom(payload, response.status));
        return;
      }
      onLoggedIn?.();
    } catch {
      setError("Network problem. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  const submitSetup = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    if (password !== confirmPassword) {
      setError("Passwords do not match. Enter the same password twice.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/hub/setup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          phone: phone.trim(),
          password,
          confirmPassword,
        }),
      });
      const payload: unknown = await response.json().catch(() => null);
      const okField = (payload as { ok?: unknown } | null)?.ok;
      if (!response.ok || okField === false) {
        setError(setupErrorMessageFrom(payload, response.status));
        return;
      }
      onLoggedIn?.();
    } catch {
      setError("Network problem. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  if (setupRequired) {
    return (
      <main
        className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center gap-8 px-5 py-12"
        style={{
          backgroundImage:
            "radial-gradient(36rem 20rem at 50% -8%, color-mix(in srgb, var(--accent) 14%, transparent), transparent)",
        }}
      >
        <div className="flex flex-col items-center gap-4 text-center">
          <Image
            src="/brand/v4/logo-master.png"
            alt="Campus Drugs Mart"
            width={64}
            height={64}
            sizes="64px"
            className="h-16 w-16 object-contain"
          />
          <div className="space-y-1.5">
            <h1 className="font-display text-3xl font-extrabold tracking-tight text-text">
              Set up your hub
            </h1>
            <p className="text-sm leading-relaxed text-muted">
              No hub sign-in exists yet. Create the owner sign-in with a phone number and password —
              you&apos;ll use it to sign in here from now on.
            </p>
          </div>
        </div>

        <form
          onSubmit={submitSetup}
          className="space-y-5 rounded-3xl border border-line bg-surface p-6 shadow-sm sm:p-7"
        >
          <div className="space-y-2">
            <label htmlFor="hub-setup-phone" className="text-sm font-semibold text-text">
              Mobile number
            </label>
            <div className="flex min-h-12 items-center gap-2 rounded-2xl border border-line bg-surface2 px-3.5">
              <PhoneIcon size={18} className="shrink-0 text-muted" />
              <input
                id="hub-setup-phone"
                type="tel"
                inputMode="tel"
                autoComplete="username"
                placeholder="Phone number"
                value={phone}
                onChange={(event) => setPhone(event.target.value)}
                disabled={busy}
                className="min-h-12 w-full min-w-0 bg-transparent text-base text-text outline-none placeholder:text-muted"
              />
            </div>
          </div>

          <div className="space-y-2">
            <label htmlFor="hub-setup-password" className="text-sm font-semibold text-text">
              Password
            </label>
            <div className="flex min-h-12 items-center gap-1 rounded-2xl border border-line bg-surface2 pl-3.5 pr-1.5">
              <input
                id="hub-setup-password"
                type={showPassword ? "text" : "password"}
                autoComplete="new-password"
                placeholder="Password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                disabled={busy}
                className="min-h-12 w-full min-w-0 bg-transparent text-base text-text outline-none placeholder:text-muted"
              />
              <button
                type="button"
                onClick={() => setShowPassword((value) => !value)}
                aria-pressed={showPassword}
                aria-label={showPassword ? "Hide password" : "Show password"}
                className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-xl px-2 text-sm font-semibold text-muted hover:bg-surface hover:text-text"
              >
                {showPassword ? "Hide" : "Show"}
              </button>
            </div>
          </div>

          <div className="space-y-2">
            <label htmlFor="hub-setup-confirm-password" className="text-sm font-semibold text-text">
              Confirm password
            </label>
            <div className="flex min-h-12 items-center gap-1 rounded-2xl border border-line bg-surface2 pl-3.5 pr-1.5">
              <input
                id="hub-setup-confirm-password"
                type={showConfirmPassword ? "text" : "password"}
                autoComplete="new-password"
                placeholder="Confirm password"
                value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)}
                disabled={busy}
                className="min-h-12 w-full min-w-0 bg-transparent text-base text-text outline-none placeholder:text-muted"
              />
              <button
                type="button"
                onClick={() => setShowConfirmPassword((value) => !value)}
                aria-pressed={showConfirmPassword}
                aria-label={showConfirmPassword ? "Hide confirm password" : "Show confirm password"}
                className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-xl px-2 text-sm font-semibold text-muted hover:bg-surface hover:text-text"
              >
                {showConfirmPassword ? "Hide" : "Show"}
              </button>
            </div>
          </div>

          {error ? (
            <p
              role="alert"
              className="flex min-h-11 items-start gap-2 rounded-2xl border border-coral/40 bg-coral/10 px-4 py-3 text-sm leading-snug text-text"
            >
              <AlertIcon size={18} className="mt-0.5 shrink-0 text-coral" />
              <span>{error}</span>
            </p>
          ) : null}

          <button
            type="submit"
            disabled={busy || !phone.trim() || !password || !confirmPassword}
            className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-accent px-5 text-base font-bold text-accent-text transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            {busy ? "Setting up…" : "Create hub sign-in"}
            <ArrowRightIcon size={18} />
          </button>
        </form>

        <p className="px-4 text-center text-xs leading-relaxed text-muted">
          Once this is set up, sign in with this phone number and password. The admin panel still
          asks for its own sign-in step when you open it.
        </p>
      </main>
    );
  }

  return (
    <main
      className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center gap-8 px-5 py-12"
      style={{
        backgroundImage:
          "radial-gradient(36rem 20rem at 50% -8%, color-mix(in srgb, var(--accent) 14%, transparent), transparent)",
      }}
    >
      <div className="flex flex-col items-center gap-4 text-center">
        <Image
          src="/brand/v4/logo-master.png"
          alt="Campus Drugs Mart"
          width={64}
          height={64}
          sizes="64px"
          className="h-16 w-16 object-contain"
        />
        <div className="space-y-1.5">
          <h1 className="font-display text-3xl font-extrabold tracking-tight text-text">
            {greetingForDate(new Date())} — welcome to the hub
          </h1>
          <p className="text-sm leading-relaxed text-muted">
            Sign in with your registered phone number and password to open the shop tools.
          </p>
        </div>
      </div>

      <form
        onSubmit={submit}
        className="space-y-5 rounded-3xl border border-line bg-surface p-6 shadow-sm sm:p-7"
      >
        <div className="space-y-2">
          <label htmlFor="hub-login-phone" className="text-sm font-semibold text-text">
            Mobile number
          </label>
          <div className="flex min-h-12 items-center gap-2 rounded-2xl border border-line bg-surface2 px-3.5">
            <PhoneIcon size={18} className="shrink-0 text-muted" />
            <input
              id="hub-login-phone"
              type="tel"
              inputMode="tel"
              autoComplete="username"
              placeholder="Phone number"
              value={phone}
              onChange={(event) => setPhone(event.target.value)}
              disabled={busy}
              className="min-h-12 w-full min-w-0 bg-transparent text-base text-text outline-none placeholder:text-muted"
            />
          </div>
        </div>

        <div className="space-y-2">
          <label htmlFor="hub-login-password" className="text-sm font-semibold text-text">
            Password
          </label>
          <div className="flex min-h-12 items-center gap-1 rounded-2xl border border-line bg-surface2 pl-3.5 pr-1.5">
            <input
              id="hub-login-password"
              type={showPassword ? "text" : "password"}
              autoComplete="current-password"
              placeholder="Password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              disabled={busy}
              className="min-h-12 w-full min-w-0 bg-transparent text-base text-text outline-none placeholder:text-muted"
            />
            <button
              type="button"
              onClick={() => setShowPassword((value) => !value)}
              aria-pressed={showPassword}
              aria-label={showPassword ? "Hide password" : "Show password"}
              className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-xl px-2 text-sm font-semibold text-muted hover:bg-surface hover:text-text"
            >
              {showPassword ? "Hide" : "Show"}
            </button>
          </div>
        </div>

        <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-xl px-1 text-sm text-text">
          <input
            type="checkbox"
            checked={rememberDevice}
            onChange={(event) => setRememberDevice(event.target.checked)}
            disabled={busy}
            className="h-5 w-5 shrink-0 accent-[var(--accent)]"
          />
          <span>
            Remember this device
            <span className="block text-xs text-muted">Stay signed in on this browser for longer.</span>
          </span>
        </label>

        {error ? (
          <p
            role="alert"
            className="flex min-h-11 items-start gap-2 rounded-2xl border border-coral/40 bg-coral/10 px-4 py-3 text-sm leading-snug text-text"
          >
            <AlertIcon size={18} className="mt-0.5 shrink-0 text-coral" />
            <span>{error}</span>
          </p>
        ) : null}

        <button
          type="submit"
          disabled={busy || !phone.trim() || !password}
          className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-accent px-5 text-base font-bold text-accent-text transition-opacity hover:opacity-90 disabled:opacity-50"
        >
          {busy ? "Signing in…" : "Sign in to the hub"}
          <ArrowRightIcon size={18} />
        </button>
      </form>

      <p className="px-4 text-center text-xs leading-relaxed text-muted">
        The admin panel asks for one more sign-in step when you open it — that keeps the shop&apos;s
        controls protected even after this sign-in.
      </p>
    </main>
  );
}
