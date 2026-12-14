/**
 * Pure launch check for the legal values shown on the policy pages.
 *
 * A value counts as filled when the owner-editable Settings value is
 * non-blank (DB wins) OR the matching SHOP_* env fallback is non-blank.
 * Nothing is invented: a blank in both is reported so the owner can fill it
 * in Admin -> Settings before launch. The second drug licence and the
 * optional identity rows (legal name, pharmacist name/contact, shops &
 * establishment number) are editable too, but they are hidden when blank
 * rather than shown as missing, so they are not launch-blocking here.
 */
import type { Settings } from "@/types";

export interface LegalCompletenessIssue {
  field: string;
  label: string;
}

type LegalSettingsLike = Partial<
  Pick<
    Settings,
    | "drugLicenceNumber"
    | "pharmacistRegistrationNumber"
    | "fssaiNumber"
    | "gstin"
    | "grievanceOfficer"
    | "grievancePhone"
    | "grievanceEmail"
    | "retentionPeriodLabel"
    | "retentionPeriod"
  >
>;

type LegalEnvLike = Record<string, string | undefined>;

const FIELDS: {
  field: string;
  label: string;
  envKey: string;
  settingsKeys: string[];
}[] = [
  {
    field: "drugLicenceNumber",
    label: "Drug licence number",
    envKey: "SHOP_DRUG_LICENCE_NUMBER",
    settingsKeys: ["drugLicenceNumber"],
  },
  {
    field: "pharmacistRegistrationNumber",
    label: "Pharmacist registration number",
    envKey: "SHOP_PHARMACIST_REGISTRATION_NUMBER",
    settingsKeys: ["pharmacistRegistrationNumber"],
  },
  {
    field: "fssaiNumber",
    label: "FSSAI number",
    envKey: "SHOP_FSSAI_NUMBER",
    settingsKeys: ["fssaiNumber"],
  },
  {
    field: "gstin",
    label: "GSTIN",
    envKey: "SHOP_GSTIN",
    settingsKeys: ["gstin"],
  },
  {
    field: "grievanceOfficer",
    label: "Grievance officer",
    envKey: "SHOP_GRIEVANCE_OFFICER",
    settingsKeys: ["grievanceOfficer"],
  },
  {
    field: "grievancePhone",
    label: "Grievance phone",
    envKey: "SHOP_GRIEVANCE_PHONE",
    settingsKeys: ["grievancePhone"],
  },
  {
    field: "grievanceEmail",
    label: "Grievance email",
    envKey: "SHOP_GRIEVANCE_EMAIL",
    settingsKeys: ["grievanceEmail"],
  },
  {
    field: "retentionPeriodLabel",
    label: "Retention period",
    envKey: "SHOP_RETENTION_PERIOD",
    settingsKeys: ["retentionPeriodLabel", "retentionPeriod"],
  },
];

function nonBlank(value: unknown): boolean {
  return typeof value === "string" && value.trim().length > 0;
}

/**
 * List every launch-blocking legal value that is blank in both Settings and
 * the env fallback. `envLike` keys are the SHOP_* names (plain field names
 * are also accepted); omit it, or pass {}, when no env map is available.
 */
export function legalCompletenessIssues(
  settingsLike: LegalSettingsLike | null | undefined,
  envLike: LegalEnvLike = {},
): LegalCompletenessIssue[] {
  const settings = (settingsLike ?? {}) as Record<string, unknown>;
  const env = envLike ?? {};
  return FIELDS.filter((entry) => {
    const fromSettings = entry.settingsKeys.some((key) => nonBlank(settings[key]));
    const fromEnv =
      nonBlank(env[entry.envKey]) ||
      entry.settingsKeys.some((key) => nonBlank(env[key]));
    return !fromSettings && !fromEnv;
  }).map((entry) => ({ field: entry.field, label: entry.label }));
}
