/**
 * Dependency-free RFC-4180 CSV writer (comma separated, CRLF records).
 *
 * Spreadsheet formula injection: Excel / LibreOffice execute cells that start
 * with `=`, `+`, `-`, `@` (or a tab / carriage return). String cells starting
 * with one of those are prefixed with an apostrophe by default so exported
 * reports cannot run formulas. Numbers and booleans are written as-is, so a
 * genuine negative number such as `-500` stays numeric.
 */

export type CsvCell = string | number | boolean | null | undefined;

export interface CsvOptions {
  /** Neutralise spreadsheet formulas in string cells. Default: true. */
  neutraliseFormulas?: boolean;
}

const FORMULA_PREFIX = /^[=+\-@\t\r]/;
const NEEDS_QUOTING = /[",\r\n]/;

/** Escape one CSV cell (RFC 4180) and neutralise formula-like strings. */
export function csvEscape(value: CsvCell, options: CsvOptions = {}): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  let text = value;
  if ((options.neutraliseFormulas ?? true) && FORMULA_PREFIX.test(text)) {
    text = `'${text}`;
  }
  if (NEEDS_QUOTING.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

/** Render rows as a CSV document. Every record (including the last) ends CRLF. */
export function buildCsv(
  rows: readonly (readonly CsvCell[])[],
  options: CsvOptions = {}
): string {
  return rows.map((row) => `${row.map((cell) => csvEscape(cell, options)).join(",")}\r\n`).join("");
}
