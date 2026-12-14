/**
 * Device-local proof for the guest referral wallet.
 *
 * The server no longer accepts a bare phone number. A successful order stores
 * a signed referral token here; older devices can still use the raw tracking
 * token of their most recent order. Clearing device data removes both.
 */
const REFERRAL_TOKEN_KEY = "cdm.referral.token.v1";
const ORDERS_KEY = "cdm.orders.v1";

function readLocal(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function saveReferralToken(token: string | null | undefined): void {
  const value = token?.trim() ?? "";
  if (value.length < 20) return;
  try {
    window.localStorage.setItem(REFERRAL_TOKEN_KEY, value);
  } catch {
    /* storage full or disabled */
  }
}

export function clearReferralToken(): void {
  try {
    window.localStorage.removeItem(REFERRAL_TOKEN_KEY);
  } catch {
    /* nothing to clear */
  }
}

/** Newest saved order first; its tracking token proves ownership of the phone. */
export function latestOrderToken(): string | null {
  const raw = readLocal(ORDERS_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return null;
    for (const entry of parsed) {
      if (!entry || typeof entry !== "object") continue;
      const token = (entry as { token?: unknown }).token;
      if (typeof token === "string" && token.trim()) return token.trim();
    }
  } catch {
    return null;
  }
  return null;
}

export interface ReferralLookup<T> {
  ok: boolean;
  data: T | null;
}

/**
 * Try the signed token first, then the order tracking token. A stale signed
 * token is removed so the next request does not send it again.
 */
export async function fetchReferralOverview<T>(
  phone: string,
  signal?: AbortSignal,
): Promise<ReferralLookup<T>> {
  const digits = phone.replace(/\D/g, "").slice(-10);
  if (digits.length !== 10) return { ok: false, data: null };

  const signed = readLocal(REFERRAL_TOKEN_KEY)?.trim() ?? "";
  const orderToken = latestOrderToken();
  const proofs: ({ kind: "signed"; value: string } | { kind: "order"; value: string })[] = [];
  if (signed) proofs.push({ kind: "signed", value: signed });
  if (orderToken && orderToken !== signed) proofs.push({ kind: "order", value: orderToken });
  if (proofs.length === 0) return { ok: false, data: null };

  for (const proof of proofs) {
    const params = new URLSearchParams({ phone: digits });
    const headers: Record<string, string> = { Accept: "application/json" };
    if (proof.kind === "signed") headers["x-referral-token"] = proof.value;
    else params.set("orderToken", proof.value);

    try {
      const response = await fetch(`/api/referrals/me?${params.toString()}`, {
        cache: "no-store",
        headers,
        signal,
      });
      const payload = (await response.json().catch(() => null)) as
        | { ok: true; data: T }
        | { ok: false; error?: { message?: string } }
        | null;
      if (response.ok && payload?.ok) return { ok: true, data: payload.data };
      if (response.status === 401 && proof.kind === "signed") clearReferralToken();
      if (response.status !== 401) return { ok: false, data: null };
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") {
        return { ok: false, data: null };
      }
      return { ok: false, data: null };
    }
  }

  return { ok: false, data: null };
}
