/**
 * Server-only reader for the optional details used by the storefront policies.
 *
 * Never import this module from a component marked "use client": it reads
 * process.env. Shop name, address, phone and WhatsApp come from the Settings
 * table. Legal display values (licences, pharmacist, FSSAI/GSTIN/Shops &
 * Establishment numbers, grievance and retention labels) are owner-editable
 * in Admin -> Settings: a non-blank Settings value wins, the matching SHOP_*
 * env var is the fallback, and neither invented nor blank values are shown —
 * the policy pages omit (or mark "To be updated") unconfigured rows.
 */
import type { Settings } from "@/types";
import type { LegalShopInfo } from "./legal";

type LegalSettings = Pick<
  Settings,
  | "shopName"
  | "address"
  | "phone"
  | "whatsapp"
  | "pharmacistPhone"
  | "legalName"
  | "pharmacistName"
  | "pharmacistRegistrationNumber"
  | "pharmacistContact"
  | "drugLicenceNumber"
  | "drugLicenceNumber2"
  | "fssaiNumber"
  | "gstin"
  | "shopsEstablishmentNumber"
  | "grievanceOfficer"
  | "grievancePhone"
  | "grievanceEmail"
  | "retentionPeriodLabel"
  | "retentionPeriod"
> & {
  deliveryStartHour?: number | null;
  deliveryEndHour?: number | null;
};

type LegalEnv = Record<string, string | undefined>;

/** Mirrors lib/security/retention.ts; update both together. */
export const DEFAULT_ORDER_RETENTION_DAYS = 8 * 365;

/**
 * The actual clean-up window used by lib/security/retention.ts.
 *
 * Values below 365 days are ignored deliberately (the shop needs a realistic
 * legal/clinical window), so a typo or a short pilot value cannot wipe records.
 * This helper exists so tests and launch checks can assert the effective value;
 * the public retention label is never guessed.
 */
export function effectiveOrderRetentionDays(raw: string | number | undefined): number {
  const configured = Number(raw);
  return Number.isFinite(configured) && configured >= 365
    ? configured
    : DEFAULT_ORDER_RETENTION_DAYS;
}

function read(env: LegalEnv, key: string): string {
  return (env[key] ?? "").trim();
}

function text(value: string | undefined): string {
  return (value ?? "").trim();
}

/** DB (Settings) value wins over the SHOP_* env fallback; both blank = "". */
function prefer(settingsValue: string | undefined, envValue: string): string {
  return text(settingsValue) || envValue;
}

/**
 * Combine live shop Settings with optional legal environment values.
 *
 * Pass an explicit env map in tests; production uses process.env. An empty
 * string always means "not configured" and is hidden by the page, never shown
 * as a blank row or a bracketed field.
 */
export function getShopLegalInfo(
  settings: LegalSettings,
  env: LegalEnv = process.env,
): LegalShopInfo {
  return {
    shopName: text(settings.shopName),
    legalName: prefer(settings.legalName, read(env, "SHOP_LEGAL_NAME")),
    address: text(settings.address),
    phone: text(settings.phone),
    whatsapp: text(settings.whatsapp),
    pharmacistName: prefer(settings.pharmacistName, read(env, "SHOP_PHARMACIST_NAME")),
    pharmacistRegistrationNumber: prefer(
      settings.pharmacistRegistrationNumber,
      read(env, "SHOP_PHARMACIST_REGISTRATION_NUMBER"),
    ),
    pharmacistContact:
      text(settings.pharmacistContact) ||
      read(env, "SHOP_PHARMACIST_CONTACT") ||
      text(settings.pharmacistPhone),
    drugLicenceNumber: prefer(
      settings.drugLicenceNumber,
      read(env, "SHOP_DRUG_LICENCE_NUMBER"),
    ),
    drugLicenceNumber2: prefer(
      settings.drugLicenceNumber2,
      read(env, "SHOP_DRUG_LICENCE_NUMBER_2"),
    ),
    fssaiNumber: prefer(settings.fssaiNumber, read(env, "SHOP_FSSAI_NUMBER")),
    gstin: prefer(settings.gstin, read(env, "SHOP_GSTIN")),
    shopsEstablishmentNumber: prefer(
      settings.shopsEstablishmentNumber,
      read(env, "SHOP_SHOPS_ESTABLISHMENT_NUMBER"),
    ),
    grievanceOfficer: prefer(settings.grievanceOfficer, read(env, "SHOP_GRIEVANCE_OFFICER")),
    grievancePhone: prefer(settings.grievancePhone, read(env, "SHOP_GRIEVANCE_PHONE")),
    grievanceEmail: prefer(settings.grievanceEmail, read(env, "SHOP_GRIEVANCE_EMAIL")),
    retentionPeriod:
      text(settings.retentionPeriodLabel) ||
      text(settings.retentionPeriod) ||
      read(env, "SHOP_RETENTION_PERIOD"),
    deliveryStartHour: settings.deliveryStartHour ?? undefined,
    deliveryEndHour: settings.deliveryEndHour ?? undefined,
  };
}
