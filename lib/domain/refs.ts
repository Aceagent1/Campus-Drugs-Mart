import { randomBytes } from "node:crypto";

/** Human-readable order reference: CDM-YYMMDD-0001 */
export function makeOrderRef(seq: number, date: Date = new Date()): string {
  const yy = String(date.getUTCFullYear()).slice(-2);
  const mm = String(date.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(date.getUTCDate()).padStart(2, "0");
  return `CDM-${yy}${mm}${dd}-${String(seq).padStart(4, "0")}`;
}

export function makeId(prefix: string): string {
  return `${prefix}_${randomBytes(9).toString("base64url")}`;
}
