"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { Button, ButtonLink } from "@/components/ui/button";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/states";
import {
  AlertIcon,
  CheckIcon,
  ClipboardIcon,
  ClockIcon,
  GiftIcon,
  LockIcon,
  MinusIcon,
  PhoneIcon,
  PinIcon,
  PlusIcon,
  ReceiptIcon,
  ShieldIcon,
  TrashIcon,
  UserIcon,
} from "@/components/ui/icons";
import { cn } from "@/lib/cn";
import { checkoutAttemptKey, clearCheckoutAttemptKey } from "@/lib/client/checkout-key";
import { fetchReferralOverview, saveReferralToken } from "@/lib/client/referral-proof";
import { formatPaise } from "@/lib/money";
import { productById, useCatalog } from "@/hooks/useCatalog";
import { computeDeliveryFee } from "@/lib/domain/pricing";
import {
  deliveryWindowStatus,
  formatHour,
  resolveDeliveryWindow,
} from "@/lib/domain/delivery-window";
import { PrescriptionUpload } from "./prescription-upload";
import { clearSavedReferralCode, savedReferralCode } from "./referral-capture";
import { useShop } from "./store";

const PHONE = /^[6-9]\d{9}$/;
const FIELD_CLASS =
  "h-12 w-full rounded-xl border border-line bg-surface2 px-3.5 text-base text-text outline-none transition placeholder:text-muted/60 focus:border-accent focus:ring-2 focus:ring-accent/20";

function SectionHeading({
  icon,
  title,
  hint,
}: {
  icon: React.ReactNode;
  title: string;
  hint?: React.ReactNode;
}) {
  return (
    <div className="flex items-start justify-between gap-2 sm:gap-3">
      <div className="flex min-w-0 items-center gap-2 sm:gap-2.5">
        <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg border border-line bg-surface2 text-muted sm:h-8 sm:w-8 sm:rounded-xl">
          {icon}
        </span>
        <h2 className="truncate font-display text-sm font-semibold tracking-tight sm:text-base">{title}</h2>
      </div>
      {hint ? <span className="shrink-0 pt-1 text-[10px] text-muted sm:text-[11px]">{hint}</span> : null}
    </div>
  );
}

function ConsentCheckbox({
  id,
  checked,
  onChange,
  error,
  errorId,
  compact = false,
}: {
  id: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  error?: string;
  errorId: string;
  /** Compact variant for the fixed mobile action bar. */
  compact?: boolean;
}) {
  return (
    <div className="min-w-0">
      <div className="flex items-start gap-2.5">
        <input
          id={id}
          name="termsAccepted"
          type="checkbox"
          checked={checked}
          onChange={(event) => onChange(event.target.checked)}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? errorId : undefined}
          className="mt-0.5 h-5 w-5 shrink-0 accent-accent"
        />
        <label
          htmlFor={id}
          className={cn(
            "min-w-0 cursor-pointer text-muted",
            compact ? "text-[11px] leading-snug" : "text-xs leading-relaxed",
          )}
        >
          I&apos;ve read the{" "}
          <Link
            href="/terms"
            className="font-medium text-accent underline underline-offset-2"
          >
            Terms
          </Link>
          ,{" "}
          <Link
            href="/privacy"
            className="font-medium text-accent underline underline-offset-2"
          >
            Privacy
          </Link>{" "}
          and{" "}
          <Link
            href="/refund-cancellation"
            className="font-medium text-accent underline underline-offset-2"
          >
            No-refund policy
          </Link>
          .
        </label>
      </div>
      {error ? (
        <p
          id={errorId}
          role={compact ? undefined : "alert"}
          className={cn(
            "mt-1 text-coral",
            compact
              ? "pl-[30px] text-[11px] font-medium leading-snug"
              : "pl-[30px] text-xs leading-relaxed",
          )}
        >
          {error}
        </p>
      ) : null}
    </div>
  );
}

function PrivacyNotice({ phone, className }: { phone: string; className?: string }) {
  return (
    <p className={cn("text-[11px] leading-relaxed text-muted sm:text-xs", className)}>
      We use your name, phone, hostel, notes and uploaded prescription only to deliver this
      order. Read our{" "}
      <Link href="/privacy" className="font-medium text-accent underline-offset-2 hover:underline">
        privacy policy
      </Link>
      . To delete your data, call{" "}
      {phone ? (
        <a
          href={`tel:${phone}`}
          className="font-medium text-accent underline-offset-2 hover:underline"
        >
          {phone}
        </a>
      ) : (
        "the shop"
      )}
      .
    </p>
  );
}

export function CheckoutForm() {
  const router = useRouter();
  const { data, loading, error, reload } = useCatalog();
  const { cart, hydrated, customer, saveCustomer, clearCart, rememberOrder, setQty, removeItem } = useShop();

  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [hostelId, setHostelId] = useState<string | null>(null);
  const [prescriptionId, setPrescriptionId] = useState<string | null>(null);
  const [notes, setNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [referralCode, setReferralCode] = useState("");
  const [referralDiscount, setReferralDiscount] = useState(0);
  const [referralMessage, setReferralMessage] = useState<string | null>(null);
  const [referralBusy, setReferralBusy] = useState(false);
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [ownCredit, setOwnCredit] = useState(0);
  const [streakWeeks, setStreakWeeks] = useState(0);
  const [windowNotice, setWindowNotice] = useState(false);
  const [now, setNow] = useState(() => new Date());

  const autoAppliedRef = useRef("");

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (customer) {
      setName((value) => (value.length > 0 ? value : customer.name));
      setPhone((value) => (value.length > 0 ? value : customer.phone));
    }
  }, [customer]);

  useEffect(() => {
    const saved = savedReferralCode();
    if (saved) setReferralCode(saved);
  }, []);

  useEffect(() => {
    const digits = phone.replace(/\D/g, "");
    setReferralDiscount(0);
    setReferralMessage(null);
    if (digits.length !== 10) {
      setOwnCredit(0);
      setStreakWeeks(0);
      return;
    }
    let cancelled = false;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void fetchReferralOverview<{ creditPaise?: number; streakWeeks?: number }>(
        digits,
        controller.signal,
      ).then((result) => {
        if (!cancelled) {
          setOwnCredit(result.data?.creditPaise ?? 0);
          setStreakWeeks(result.data?.streakWeeks ?? 0);
        }
      });
    }, 250);
    return () => {
      cancelled = true;
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [phone]);

  useEffect(() => {
    if (!windowNotice) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setWindowNotice(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = previous;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [windowNotice]);

  const deliveryWindow = resolveDeliveryWindow({
    deliveryStartHour: data?.settings.deliveryStartHour ?? 20,
    deliveryEndHour: data?.settings.deliveryEndHour ?? 6,
  });
  const windowStatus = deliveryWindowStatus(now, deliveryWindow);
  const windowOpen = windowStatus.open;

  // Cash on delivery is the only payment method.
  const codAvailable = data?.paymentMethods.cod ?? false;
  const anyPaymentAvailable = codAvailable;

  const hostel = data?.hostels.find((item) => item.id === hostelId) ?? null;

  const lines = useMemo(
    () =>
      cart.flatMap((line) => {
        const product = productById(data, line.productId);
        return product ? [{ line, product }] : [];
      }),
    [cart, data],
  );

  const subtotal = lines.reduce((sum, entry) => sum + entry.product.price * entry.line.qty, 0);
  const deliveryFee = data ? computeDeliveryFee(subtotal, data.settings) : 0;
  const baseTotal = subtotal + deliveryFee;
  const creditApplied = referralDiscount > 0 ? 0 : Math.min(ownCredit, baseTotal);
  const total = Math.max(0, baseTotal - referralDiscount - creditApplied);
  const itemCount = lines.reduce((sum, entry) => sum + entry.line.qty, 0);
  const savings = referralDiscount + creditApplied;
  const needsPrescription = lines.some((entry) => entry.product.rxRequired);

  const paymentNote = data?.settings.paymentNote?.trim() ?? "";
  // Never show a stale note that talks about online payment.
  const showPaymentNote =
    Boolean(paymentNote) &&
    anyPaymentAvailable &&
    !/(online|upi|gateway|razorpay)/i.test(paymentNote);

  const boys = data?.hostels.filter((item) => item.gender === "boys") ?? [];
  const girls = data?.hostels.filter((item) => item.gender === "girls") ?? [];

  const selectHostel = (id: string) => {
    setHostelId(id);
    setFieldErrors((current) => ({ ...current, hostelId: "" }));
  };

  const applyReferral = async () => {
    const digits = phone.replace(/\D/g, "");
    if (digits.length !== 10) {
      setReferralDiscount(0);
      setReferralMessage("Enter your mobile number first.");
      return;
    }
    setReferralBusy(true);
    setReferralMessage(null);
    try {
      const response = await fetch("/api/referrals/validate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: referralCode, phone: digits }),
      });
      const payload = (await response.json()) as {
        ok?: boolean;
        data?: { ok: boolean; discountPaise: number; message: string };
        error?: { message: string };
      };
      if (!payload.ok || !payload.data?.ok) {
        setReferralDiscount(0);
        setReferralMessage(payload.ok ? payload.data?.message ?? "Invalid code." : payload.error?.message ?? "Invalid code.");
        return;
      }
      setReferralDiscount(payload.data.discountPaise);
      setReferralMessage(payload.data.message);
    } catch {
      setReferralDiscount(0);
      setReferralMessage("Could not check that code. Try again.");
    } finally {
      setReferralBusy(false);
    }
  };

  useEffect(() => {
    const digits = phone.replace(/\D/g, "");
    if (!referralCode || digits.length !== 10) return;
    const key = `${referralCode}:${digits}`;
    if (autoAppliedRef.current === key) return;
    autoAppliedRef.current = key;
    void applyReferral();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [referralCode, phone]);

  const setTerms = (accepted: boolean) => {
    setTermsAccepted(accepted);
    if (accepted && fieldErrors.termsAccepted) {
      setFieldErrors((current) => ({ ...current, termsAccepted: "" }));
    }
  };

  const validate = (): boolean => {
    const errors: Record<string, string> = {};
    if (name.trim().length < 2) errors.customerName = "Enter your full name.";
    if (!PHONE.test(phone.trim())) errors.customerPhone = "Enter a valid 10-digit mobile number.";
    if (!hostel) errors.hostelId = "Choose your hostel.";
    if (needsPrescription && !prescriptionId) {
      errors.prescriptionId = "Upload your prescription to order this medicine.";
    }
    if (!termsAccepted) {
      errors.termsAccepted = "Please tick the box to agree before placing your order.";
    }
    setFieldErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const submit = async () => {
    setServerError(null);
    if (!anyPaymentAvailable) {
      setServerError("Payments are paused right now. Please try again shortly or call the shop.");
      return;
    }
    if (!validate()) return;
    if (!windowOpen) {
      setWindowNotice(true);
      return;
    }

    const key = checkoutAttemptKey();
    setSubmitting(true);
    try {
      const response = await fetch("/api/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": key },
        body: JSON.stringify({
          customerName: name.trim(),
          customerPhone: phone.trim(),
          hostelId,
          handoff: "gate",
          floor: null,
          room: null,
          items: cart.map((line) => ({ productId: line.productId, qty: line.qty })),
          paymentMode: "cod",
          prescriptionId: needsPrescription ? prescriptionId : null,
          notes: notes.trim(),
          referralCode: referralDiscount > 0 ? referralCode.trim().toUpperCase() : null,
          // Only the explicit flag is sent. The server records its own version
          // and acceptance time, so a client cannot backdate consent.
          termsAccepted: true,
        }),
      });

      const payload = (await response.json()) as
        | {
            ok: true;
            data: {
              orderId: string;
              trackingToken: string;
              referralToken: string;
              order: { ref: string; total: number; status: string; createdAt: string };
            };
          }
        | { ok: false; error: { code: string; message: string; fields?: Record<string, string> } };

      if (!response.ok || !payload.ok) {
        if (!payload.ok && payload.error.fields) setFieldErrors(payload.error.fields);
        if (!payload.ok && payload.error.code === "delivery_window_closed") {
          setWindowNotice(true);
        }
        const message =
          !payload.ok && payload.error.code === "cod_unavailable"
            ? "Payment is unavailable right now. Please refresh and try again, or call the shop."
            : payload.ok
              ? "Could not place the order."
              : payload.error.message;
        setServerError(message);
        return;
      }

      saveCustomer({ name: name.trim(), phone: phone.trim() });
      clearCart();
      clearSavedReferralCode();
      rememberOrder({
        ref: payload.data.order.ref,
        token: payload.data.trackingToken,
        total: payload.data.order.total,
        status: payload.data.order.status,
        createdAt: payload.data.order.createdAt,
        hostelId: hostelId ?? "",
        items: cart.map((line) => ({ productId: line.productId, qty: line.qty })),
      });
      saveReferralToken(payload.data.referralToken);
      clearCheckoutAttemptKey();

      const token = payload.data.trackingToken;

      router.push(`/track/${token}?placed=1`);
    } catch {
      setServerError("Network problem — your order was not placed. Check your connection and tap again.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void submit();
  };

  if (loading && !data) {
    return (
      <div className="flex flex-col gap-4">
        <Skeleton className="h-14 w-full rounded-2xl" />
        <Skeleton className="h-56 w-full rounded-3xl" />
        <Skeleton className="h-40 w-full rounded-3xl" />
      </div>
    );
  }

  if (error && !data) {
    return <ErrorState body={error} onRetry={reload} />;
  }

  if (!data) return null;

  if (hydrated && cart.length === 0) {
    return (
      <EmptyState
        title="Nothing to check out"
        body={`Add a few items to your cart first — flat ${formatPaise(deliveryFee)} delivery to your hostel gate.`}
        action={
          <ButtonLink href="/shop" size="sm" className="active:scale-[0.98]">
            Browse the shop
          </ButtonLink>
        }
      />
    );
  }

  const closed = !data.settings.orderingOpen || data.settings.maintenanceMode;
  const ctaLabel = submitting
    ? "Placing order…"
    : closed
      ? "Ordering paused"
      : !anyPaymentAvailable
        ? "Payment unavailable"
        : "Place order";
  const barNote = closed
    ? "Ordering paused"
    : !anyPaymentAvailable
      ? "Payments paused"
      : `Flat ${formatPaise(deliveryFee)} delivery`;

  return (
    <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-4 sm:gap-5">
      {closed ? (
        <ErrorState
          title="Ordering is paused"
          body={
            data.settings.maintenanceMode
              ? "Campus Drugs Mart is under maintenance. Please come back a little later."
              : "The shop has paused new orders for now. Please try again shortly."
          }
        />
      ) : null}

      {serverError ? <ErrorState body={serverError} /> : null}

      <div
        role="status"
        className={cn(
          "flex items-start gap-2.5 rounded-2xl border px-3.5 py-3 sm:gap-3 sm:px-4 sm:py-3.5",
          windowOpen ? "border-mint/30 bg-mint/10" : "border-amber/30 bg-amber/10",
        )}
      >
        <span
          className={cn(
            "grid h-8 w-8 shrink-0 place-items-center rounded-xl sm:h-9 sm:w-9",
            windowOpen ? "bg-mint/15 text-mint" : "bg-amber/15 text-amber",
          )}
        >
          <ClockIcon size={16} />
        </span>
        <div className="min-w-0 text-[11px] leading-relaxed sm:text-xs">
          <p className="font-semibold text-text">
            {windowOpen ? "Delivery window is open" : "Delivery window is closed"}
          </p>
          <p className="mt-0.5 text-muted" suppressHydrationWarning>
            {windowOpen
              ? `Orders placed now are delivered before ${formatHour(deliveryWindow.endHour)} IST.`
              : `Delivery runs between ${windowStatus.label} IST. It is ${windowStatus.nowLabel} now — your cart is saved. Ordering reopens ${windowStatus.nextOpenLabel ?? formatHour(deliveryWindow.startHour)} IST.`}
          </p>
        </div>
      </div>

      <div className="grid gap-4 sm:gap-5 lg:grid-cols-[minmax(0,1fr)_320px] lg:items-start">
        <div className="flex min-w-0 flex-col gap-4 sm:gap-5">
          <section className="rounded-2xl bg-surface p-3.5 sm:rounded-3xl sm:p-5">
            <SectionHeading
              icon={<UserIcon size={16} />}
              title="Your details"
              hint="Saved on this device"
            />
            <div className="mt-3 flex flex-col gap-4 sm:mt-4">
              <label htmlFor="checkout-name" className="flex flex-col gap-1.5">
                <span className="text-xs font-medium text-muted">Your cute name</span>
                <input
                  id="checkout-name"
                  name="name"
                  autoComplete="name"
                  value={name}
                  onChange={(event) => {
                    setName(event.target.value);
                    if (fieldErrors.customerName) {
                      setFieldErrors((current) => ({ ...current, customerName: "" }));
                    }
                  }}
                  placeholder="eg: Raj"
                  maxLength={60}
                  aria-invalid={Boolean(fieldErrors.customerName)}
                  aria-describedby={fieldErrors.customerName ? "checkout-name-error" : undefined}
                  className={cn(FIELD_CLASS, fieldErrors.customerName && "border-coral/60")}
                />
                {fieldErrors.customerName ? (
                  <p id="checkout-name-error" className="text-xs text-coral">
                    {fieldErrors.customerName}
                  </p>
                ) : null}
              </label>

              <label htmlFor="checkout-phone" className="flex flex-col gap-1.5">
                <span className="text-xs font-medium text-muted">Mobile number</span>
                <div
                  className={cn(
                    "flex h-12 items-center gap-2 rounded-xl border border-line bg-surface2 px-3.5 transition focus-within:border-accent focus-within:ring-2 focus-within:ring-accent/20",
                    fieldErrors.customerPhone && "border-coral/60",
                  )}
                >
                  <span className="font-mono text-sm text-muted">+91</span>
                  <input
                    id="checkout-phone"
                    name="tel"
                    value={phone}
                    onChange={(event) => {
                      setPhone(event.target.value.replace(/\D/g, "").slice(0, 10));
                      if (fieldErrors.customerPhone) {
                        setFieldErrors((current) => ({ ...current, customerPhone: "" }));
                      }
                    }}
                    inputMode="numeric"
                    autoComplete="tel-national"
                    placeholder="10-digit number"
                    maxLength={10}
                    aria-invalid={Boolean(fieldErrors.customerPhone)}
                    aria-describedby={fieldErrors.customerPhone ? "checkout-phone-error" : undefined}
                    className="h-full min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted/60"
                  />
                </div>
                {fieldErrors.customerPhone ? (
                  <p id="checkout-phone-error" className="text-xs text-coral">
                    {fieldErrors.customerPhone}
                  </p>
                ) : null}
              </label>
            </div>
          </section>

          <section className="rounded-2xl bg-surface p-3.5 sm:rounded-3xl sm:p-5">
            <SectionHeading icon={<PinIcon size={16} />} title="Your hostel" hint="Gate handover" />
            <div className="mt-3 flex flex-col gap-4 sm:mt-4">
              {[
                { label: "Boys hostels", items: boys },
                { label: "Girls hostels", items: girls },
              ].map((group) => (
                <div key={group.label} className="flex flex-col gap-2">
                  <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">
                    {group.label}
                  </p>
                  <div className="grid grid-cols-4 gap-1.5 sm:gap-2" role="group" aria-label={group.label}>
                    {group.items.map((item) => {
                      const selected = hostelId === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => selectHostel(item.id)}
                          aria-pressed={selected}
                          data-hostel-id={item.id}
                          className={cn(
                            "flex h-12 flex-col items-center justify-center rounded-xl border text-sm font-semibold transition-[transform,background-color,border-color,color] duration-150 active:scale-[0.98] sm:h-14 sm:rounded-2xl",
                            selected
                              ? "border-accent bg-accent text-accent-text shadow-[0_8px_20px_-12px_var(--accent)]"
                              : "border-line bg-surface2 text-text hover:border-accent/40",
                          )}
                        >
                          {item.id}
                          <span
                            className={cn(
                              "text-[10px] font-normal",
                              selected ? "text-accent-text/70" : "text-muted",
                            )}
                          >
                            {item.gender === "boys" ? "Boys" : "Girls"}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
              {fieldErrors.hostelId ? (
                <p id="checkout-hostel-error" role="alert" className="text-xs text-coral">
                  {fieldErrors.hostelId}
                </p>
              ) : null}
              {hostel ? (
                <div className="flex items-start gap-2.5 rounded-2xl bg-surface2 px-3.5 py-3 text-xs leading-relaxed text-muted">
                  <PinIcon size={15} className="mt-0.5 shrink-0 text-accent" />
                  <p>
                    <span className="font-medium text-text">Gate handover.</span> We&apos;ll meet you at
                    the {hostel.name} gate with your order.
                  </p>
                </div>
              ) : (
                <p className="text-xs leading-relaxed text-muted">
                  Pick your hostel — every order is handed over at the hostel gate.
                </p>
              )}
            </div>
          </section>

          {needsPrescription ? (
            <section className="rounded-2xl bg-surface p-3.5 sm:rounded-3xl sm:p-5">
              <div className="flex items-start gap-3 rounded-2xl bg-surface2 p-3.5">
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-mint/15 text-mint">
                  <ShieldIcon size={16} />
                </span>
                <p className="text-xs leading-relaxed text-muted">
                  <span className="font-medium text-text">Pharmacist review.</span> Your order contains
                  a prescription medicine. We review the upload before the order is accepted.
                </p>
              </div>
              <div className="mt-3 sm:mt-4">
                <PrescriptionUpload
                  value={prescriptionId}
                  onChange={setPrescriptionId}
                  error={prescriptionId ? undefined : fieldErrors.prescriptionId}
                />
              </div>
            </section>
          ) : null}

          <section className="rounded-2xl bg-surface p-3.5 sm:rounded-3xl sm:p-5">
            <SectionHeading
              icon={<GiftIcon size={16} />}
              title="Coins & referrals"
              hint={ownCredit > 0 ? <Badge tone="mint">{formatPaise(ownCredit)} coins</Badge> : undefined}
            />
            <p className="mt-3 text-xs leading-relaxed text-muted">
              {referralDiscount > 0
                ? "A friend's link is applied to this order."
                : ownCredit > 0
                  ? "Your Campus Coins are applied automatically to this order."
                  : "Opening a friend's link fills their code for you. No code to type."}
            </p>

            {streakWeeks >= 1 ? (
              <p className="mt-2 text-xs leading-relaxed text-muted">
                You&apos;re on a {streakWeeks}-week streak — finishing 3 weeks in a row earns ₹20
                Campus Coins on delivery.
              </p>
            ) : null}

            {referralDiscount > 0 ? (
              <div className="mt-3 flex items-start gap-2.5 rounded-2xl border border-mint/30 bg-mint/10 px-3.5 py-3 text-xs">
                <CheckIcon size={15} className="mt-0.5 shrink-0 text-mint" />
                <p className="text-text/80">
                  {referralMessage ?? `Referral applied — ${formatPaise(referralDiscount)} off.`}
                </p>
              </div>
            ) : (
              <details className="mt-3 rounded-2xl border border-line bg-surface2 px-3.5 py-3">
                <summary className="cursor-pointer text-xs font-medium text-muted">
                  Have a friend&apos;s code?
                </summary>
                <div className="mt-3 flex gap-2">
                  <label htmlFor="referral-code" className="sr-only">
                    Referral code
                  </label>
                  <input
                    id="referral-code"
                    value={referralCode}
                    onChange={(event) => {
                      setReferralCode(event.target.value.toUpperCase().slice(0, 20));
                      setReferralDiscount(0);
                      setReferralMessage(null);
                    }}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        void applyReferral();
                      }
                    }}
                    placeholder="CDM-XXXXXX"
                    autoComplete="off"
                    autoCapitalize="characters"
                    spellCheck={false}
                    className="h-11 min-w-0 flex-1 rounded-xl border border-line bg-surface px-3 font-mono text-sm tracking-wider outline-none transition focus:border-accent"
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-11 shrink-0 active:scale-[0.98]"
                    onClick={() => void applyReferral()}
                    disabled={referralBusy || referralCode.trim().length === 0}
                  >
                    {referralBusy ? "Checking" : "Apply"}
                  </Button>
                </div>
              </details>
            )}

            {referralMessage && referralDiscount === 0 ? (
              <p role="status" className="mt-2 text-xs text-coral">
                {referralMessage}
              </p>
            ) : null}
          </section>

          <section className="rounded-2xl bg-surface p-3.5 sm:rounded-3xl sm:p-5">
            <SectionHeading
              icon={<ClipboardIcon size={16} />}
              title="Notes for the shop"
              hint="Optional"
            />
            <label htmlFor="checkout-notes" className="sr-only">
              Notes for the shop
            </label>
            <textarea
              id="checkout-notes"
              name="notes"
              rows={3}
              maxLength={200}
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
              placeholder="Anything we should know? e.g. call when you reach the gate."
              className="mt-3 w-full resize-none rounded-2xl border border-line bg-surface2 px-3.5 py-3 text-base leading-relaxed sm:mt-4 text-text outline-none transition placeholder:text-muted/60 focus:border-accent focus:ring-2 focus:ring-accent/20"
            />
            <div className="mt-1 flex justify-end">
              <span className="text-[11px] text-muted">{notes.length}/200</span>
            </div>
          </section>

          <section className="rounded-2xl bg-surface p-3.5 sm:rounded-3xl sm:p-5">
            <SectionHeading icon={<ShieldIcon size={16} />} title="Payment" />

            {anyPaymentAvailable ? (
              <div className="mt-3 flex min-h-14 w-full items-center gap-2.5 rounded-2xl border border-accent/60 bg-accent/10 px-3 py-3 sm:mt-4 sm:min-h-16 sm:gap-3 sm:px-3.5 sm:py-3.5">
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-accent text-accent-text sm:h-10 sm:w-10">
                  <ClockIcon size={18} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold">Pay at checkout</span>
                  <span className="mt-0.5 block text-xs leading-relaxed text-muted">
                    Amount payable: {formatPaise(total)} · Flat {formatPaise(deliveryFee)}{" "}
                    delivery
                  </span>
                </span>
              </div>
            ) : (
              <div
                role="alert"
                className="mt-4 flex items-start gap-3 rounded-2xl border border-coral/30 bg-coral/10 px-3.5 py-3.5"
              >
                <AlertIcon size={18} className="mt-0.5 shrink-0 text-coral" />
                <div>
                  <p className="text-sm font-semibold">Payments are paused</p>
                  <p className="mt-1 text-xs leading-relaxed text-muted">
                    Please try again shortly, or call the shop and we&apos;ll help you place the order.
                  </p>
                  {data.settings.phone ? (
                    <a
                      href={`tel:${data.settings.phone}`}
                      className="mt-2 inline-flex items-center gap-1.5 text-xs font-medium text-accent underline-offset-4 hover:underline"
                    >
                      <PhoneIcon size={13} />
                      {data.settings.phone}
                    </a>
                  ) : null}
                </div>
              </div>
            )}

            {showPaymentNote ? (
              <p className="mt-3 text-xs leading-relaxed text-muted">{paymentNote}</p>
            ) : null}
          </section>
        </div>

        <aside className="flex min-w-0 flex-col gap-4 lg:self-start">
          <section className="rounded-2xl bg-surface p-3.5 sm:rounded-3xl sm:p-5">
            <SectionHeading
              icon={<ReceiptIcon size={16} />}
              title="Order summary"
              hint={
                <Badge tone="neutral">
                  {itemCount} {itemCount === 1 ? "item" : "items"}
                </Badge>
              }
            />

            <ul className="mt-3 flex flex-col gap-3 sm:mt-4 sm:gap-4">
              {lines.map(({ line, product }) => (
                <li key={product.id} className="min-w-0">
                  <div className="flex items-start gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">{product.name}</p>
                      <p className="mt-0.5 text-[11px] text-muted">{product.unit}</p>
                    </div>
                    <span className="shrink-0 font-mono text-sm font-semibold">
                      {formatPaise(product.price * line.qty)}
                    </span>
                  </div>
                  <div className="mt-2 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1 rounded-xl border border-line bg-surface2 p-0.5">
                      <button
                        type="button"
                        onClick={() => setQty(product.id, line.qty - 1)}
                        className="grid h-10 w-10 place-items-center rounded-lg text-muted transition hover:bg-surface hover:text-text active:scale-[0.96]"
                        aria-label={`Decrease ${product.name} quantity`}
                      >
                        <MinusIcon size={14} />
                      </button>
                      <span className="w-6 text-center font-mono text-xs font-semibold" aria-live="polite">
                        {line.qty}
                      </span>
                      <button
                        type="button"
                        onClick={() => setQty(product.id, line.qty + 1)}
                        className="grid h-10 w-10 place-items-center rounded-lg text-muted transition hover:bg-surface hover:text-text active:scale-[0.96]"
                        aria-label={`Increase ${product.name} quantity`}
                      >
                        <PlusIcon size={14} />
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => removeItem(product.id)}
                      className="inline-flex min-h-10 items-center gap-1 rounded-lg px-2.5 text-[11px] text-muted transition hover:text-coral active:scale-[0.98]"
                      aria-label={`Remove ${product.name}`}
                    >
                      <TrashIcon size={13} />
                      Remove
                    </button>
                  </div>
                </li>
              ))}
            </ul>

            <div className="mt-4 flex flex-col gap-2 text-sm">
              <div className="flex justify-between gap-3">
                <span className="text-muted">Subtotal</span>
                <span aria-hidden="true" className="bill-leader" />
                <span className="font-mono">{formatPaise(subtotal)}</span>
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-muted">Flat delivery</span>
                <span aria-hidden="true" className="bill-leader" />
                <span className="font-mono">{formatPaise(deliveryFee)}</span>
              </div>
              {referralDiscount > 0 ? (
                <div className="flex justify-between gap-3 text-pine dark:text-mint">
                  <span>Referral discount</span>
                  <span className="font-mono">-{formatPaise(referralDiscount)}</span>
                </div>
              ) : null}
              {creditApplied > 0 ? (
                <div className="flex justify-between gap-3 text-pine dark:text-mint">
                  <span>Referral credit</span>
                  <span className="font-mono">-{formatPaise(creditApplied)}</span>
                </div>
              ) : null}
              <div className="mt-1 flex items-baseline justify-between gap-3 text-lg font-semibold">
                <span>Total</span>
                <span aria-hidden="true" className="bill-leader" />
                <span className="font-mono" aria-live="polite">
                  {formatPaise(total)}
                </span>
              </div>
            </div>

            {savings > 0 ? (
              <div className="mt-3 flex items-center justify-between rounded-xl bg-mint/10 px-3 py-2 text-xs text-mint">
                <span>You saved</span>
                <span className="font-mono font-semibold">{formatPaise(savings)}</span>
              </div>
            ) : null}

            <div className="mt-4 rounded-2xl bg-surface2 px-3.5 py-3 text-xs leading-relaxed text-muted">
              {anyPaymentAvailable ? (
                <>
                  Amount payable:{" "}
                  <strong className="font-semibold text-text">{formatPaise(total)}</strong>. Pay at
                  checkout.
                </>
              ) : (
                "Payments are paused right now. Please try again shortly."
              )}
            </div>

            <div className="hidden lg:block">
              <div
                className={cn(
                  "mt-4 rounded-2xl border px-3.5 py-3",
                  fieldErrors.termsAccepted
                    ? "border-coral/50 bg-coral/5"
                    : "border-line bg-surface2",
                )}
              >
                <ConsentCheckbox
                  id="checkout-terms"
                  checked={termsAccepted}
                  onChange={setTerms}
                  error={fieldErrors.termsAccepted}
                  errorId="checkout-terms-error"
                />
              </div>
            </div>

            <PrivacyNotice phone={data.settings.phone} className="mt-4 hidden lg:block" />
            <div className="hidden lg:block">
              <Button
                type="submit"
                size="lg"
                className="mt-2 w-full whitespace-nowrap active:scale-[0.98]"
                disabled={submitting || closed || lines.length === 0 || !anyPaymentAvailable}
              >
                {ctaLabel}
              </Button>
            </div>
            <p className="mt-2 hidden text-center text-[11px] text-muted lg:block">
              Flat {formatPaise(deliveryFee)} delivery · {windowStatus.label} IST
            </p>
          </section>

          <div className="hidden rounded-2xl bg-surface/60 p-4 lg:block">
            <p className="flex items-center gap-2 text-xs leading-relaxed text-muted">
              <LockIcon size={14} className="shrink-0" />
              Your details stay private.
            </p>
          </div>
        </aside>
      </div>

      {windowNotice ? (
        <div
          className="fixed inset-0 z-[60] flex items-end justify-center bg-black/70 p-4 backdrop-blur-sm sm:items-center"
          style={{ paddingBottom: "calc(1rem + env(safe-area-inset-bottom, 0px))" }}
          role="dialog"
          aria-modal="true"
          aria-labelledby="delivery-window-notice"
          aria-describedby="delivery-window-notice-body"
        >
          <div className="max-h-[85dvh] w-full max-w-sm overflow-y-auto rounded-2xl bg-surface p-5 shadow-2xl sm:rounded-3xl sm:p-6">
            <span className="grid h-11 w-11 place-items-center rounded-2xl bg-surface2 text-accent">
              <ClockIcon size={20} />
            </span>
            <h2
              id="delivery-window-notice"
              className="mt-4 font-display text-xl font-bold tracking-tight"
            >
              Ordering opens at {formatHour(deliveryWindow.startHour)}
            </h2>
            <p
              id="delivery-window-notice-body"
              className="mt-2 text-sm leading-relaxed text-muted"
              suppressHydrationWarning
            >
              Delivery runs between {windowStatus.label} IST. It is currently {windowStatus.nowLabel},
              so your cart is saved — place the order during the night window.
            </p>
            <div className="mt-5 flex gap-2">
              <Button
                type="button"
                variant="outline"
                className="min-h-11 flex-1 active:scale-[0.98]"
                onClick={() => router.push("/shop")}
              >
                Keep browsing
              </Button>
              <Button
                type="button"
                autoFocus
                className="min-h-11 flex-1 active:scale-[0.98]"
                onClick={() => setWindowNotice(false)}
              >
                Got it
              </Button>
            </div>
          </div>
        </div>
      ) : null}

      <div aria-hidden="true" className="h-60 lg:hidden" />

      <div
        className="fixed inset-x-0 z-40 px-2.5 sm:px-3 lg:hidden"
        style={{ bottom: "calc(var(--bottom-nav-h) + 0.5rem)" }}
        role="region"
        aria-label="Checkout actions"
      >
        <div className="mx-auto max-w-5xl rounded-2xl bg-surface/95 p-2 shadow-[0_18px_40px_-18px_rgba(0,0,0,0.9)] backdrop-blur-xl sm:p-2.5">
          <PrivacyNotice
            phone={data.settings.phone}
            className="px-1 pb-1.5 leading-snug"
          />
          <div className="px-1 pb-1.5">
            <ConsentCheckbox
              id="checkout-terms-mobile"
              checked={termsAccepted}
              onChange={setTerms}
              error={fieldErrors.termsAccepted}
              errorId="checkout-terms-mobile-error"
              compact
            />
          </div>
          <div className="flex items-center gap-2.5 sm:gap-3">
            <div className="min-w-0 flex-1 pl-1">
              <p className="text-[10px] font-medium uppercase tracking-[0.16em] text-muted">Total</p>
              <p className="truncate font-mono text-base font-semibold leading-tight sm:text-lg">{formatPaise(total)}</p>
              <p className="truncate text-[10px] text-muted">{barNote}</p>
            </div>
            <Button
              type="submit"
              size="lg"
              className="min-h-11 shrink-0 whitespace-nowrap px-4 text-[13px] active:scale-[0.98] sm:min-h-12 sm:px-5 sm:text-sm"
              disabled={submitting || closed || lines.length === 0 || !anyPaymentAvailable}
            >
              {ctaLabel}
            </Button>
          </div>
        </div>
      </div>
    </form>
  );
}
