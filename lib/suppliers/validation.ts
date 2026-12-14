/**
 * Supplier master validation + Indian phone normalisation.
 *
 * Rules (from the build brief):
 *  - name is required
 *  - phone is optional, but when present must be a valid Indian number
 *  - lead time is 0..60 days
 *
 * Pure functions: used by the API route, the reorder screen and tests.
 */

export interface SupplierInput {
  name?: unknown;
  phone?: unknown;
  email?: unknown;
  address?: unknown;
  leadTimeDays?: unknown;
  isActive?: unknown;
}

export interface NormalizedSupplierInput {
  name: string;
  phone: string | null;
  email: string | null;
  address: string | null;
  leadTimeDays: number;
  isActive: boolean;
}

export type SupplierValidation =
  | { ok: true; value: NormalizedSupplierInput }
  | { ok: false; errors: Record<string, string> };

export const MAX_LEAD_TIME_DAYS = 60;

/**
 * Accepts "9876543210", "09876543210", "+91 98765 43210", "91-98765-43210".
 * Returns the 10-digit national number, or null when it is not an Indian
 * mobile number (mobile numbers start 6..9).
 */
export function normalizeIndianPhone(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const digits = raw.replace(/\D/g, "");
  if (!digits) return null;
  let local: string;
  if (digits.length === 10) local = digits;
  else if (digits.length === 11 && digits.startsWith("0")) local = digits.slice(1);
  else if (digits.length === 12 && digits.startsWith("91")) local = digits.slice(2);
  else if (digits.length === 13 && digits.startsWith("091")) local = digits.slice(3);
  else return null;
  return /^[6-9]\d{9}$/.test(local) ? local : null;
}

/** WhatsApp needs the country code: 919876543210. Null when there is no valid phone. */
export function toWhatsAppNumber(raw: string | null | undefined): string | null {
  const local = normalizeIndianPhone(raw);
  return local ? `91${local}` : null;
}

function optionalText(value: unknown, maxLength: number): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return trimmed.slice(0, maxLength);
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function validateSupplierInput(input: SupplierInput): SupplierValidation {
  const errors: Record<string, string> = {};

  const name = typeof input.name === "string" ? input.name.trim() : "";
  if (!name) errors.name = "Supplier name is required.";
  else if (name.length > 120) errors.name = "Supplier name is too long (max 120 characters).";

  let phone: string | null = null;
  if (input.phone !== null && input.phone !== undefined && input.phone !== "") {
    if (typeof input.phone !== "string" || !normalizeIndianPhone(input.phone)) {
      errors.phone = "Enter a valid 10-digit Indian mobile number (optional).";
    } else {
      phone = normalizeIndianPhone(input.phone);
    }
  }

  if (input.email !== null && input.email !== undefined && typeof input.email !== "string") {
    errors.email = "Enter a valid email address.";
  }
  const email = optionalText(input.email, 254);
  if (email !== null && !EMAIL_RE.test(email)) errors.email = "Enter a valid email address.";

  const address = optionalText(input.address, 500);

  let leadTimeDays = 0;
  if (input.leadTimeDays !== undefined && input.leadTimeDays !== null && input.leadTimeDays !== "") {
    const parsed =
      typeof input.leadTimeDays === "number" ? input.leadTimeDays : Number(input.leadTimeDays);
    if (
      !Number.isInteger(parsed) ||
      parsed < 0 ||
      parsed > MAX_LEAD_TIME_DAYS
    ) {
      errors.leadTimeDays = `Lead time must be a whole number of days between 0 and ${MAX_LEAD_TIME_DAYS}.`;
    } else {
      leadTimeDays = parsed;
    }
  }

  const isActive = input.isActive === undefined ? true : Boolean(input.isActive);

  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return {
    ok: true,
    value: {
      name,
      phone,
      email,
      address,
      leadTimeDays,
      isActive,
    },
  };
}
