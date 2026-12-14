/**
 * Shared print helpers: HTML escaping, Asia/Kolkata formatting, amount in
 * words (Indian numbering), and invoice header blocks.
 * All templates are pure string builders so they can be unit tested.
 */

export interface PrintShopInfo {
  name: string;
  addressLines: string[];
  gstin: string | null;
  phone: string | null;
}

export function escapeHtml(value: string | null | undefined): string {
  return (value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const KOLKATA = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  day: "2-digit",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: true,
});

export function formatKolkata(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return KOLKATA.format(date);
}

export function formatKolkataDate(iso: string): string {
  return formatKolkata(iso).split(",")[0] ?? "";
}

const ONES = [
  "", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten",
  "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen",
];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];

function twoDigits(n: number): string {
  if (n < 20) return ONES[n] ?? "";
  const tens = TENS[Math.floor(n / 10)] ?? "";
  const ones = ONES[n % 10] ?? "";
  return ones ? `${tens} ${ones}` : tens;
}

/** Indian numbering: crore, lakh, thousand, hundred. */
export function amountInWords(paise: number): string {
  if (!Number.isSafeInteger(paise) || paise < 0) throw new RangeError("amount must be integer paise >= 0");
  const rupees = Math.floor(paise / 100);
  const fraction = paise % 100;
  if (rupees === 0 && fraction === 0) return "Zero Rupees Only";

  const parts: string[] = [];
  const units: Array<{ size: number; label: string }> = [
    { size: 10_000_000, label: "Crore" },
    { size: 100_000, label: "Lakh" },
    { size: 1_000, label: "Thousand" },
    { size: 100, label: "Hundred" },
  ];
  let rest = rupees;
  for (const unit of units) {
    const count = Math.floor(rest / unit.size);
    if (count > 0) {
      parts.push(`${twoDigits(count)} ${unit.label}`);
      rest %= unit.size;
    }
  }
  if (rest > 0) parts.push(twoDigits(rest));
  const rupeeWords = rupees > 0 ? `${parts.join(" ")} Rupees` : "";
  const paiseWords = fraction > 0 ? `${twoDigits(fraction)} Paise` : "";
  return [rupeeWords, paiseWords].filter(Boolean).join(" and ") + " Only";
}
