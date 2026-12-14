import { randomBytes } from "node:crypto";

/**
 * One CSP builder shared by the proxy and its tests.
 *
 * Scripts use a per-request nonce plus `strict-dynamic`; there is no
 * `'unsafe-inline'` for scripts. Inline style attributes are still used
 * throughout the UI, so they are allowed only through `style-src-attr`.
 * Style elements themselves must be external or carry the nonce.
 */
export function createCspNonce(): string {
  return randomBytes(18).toString("base64");
}

export function buildContentSecurityPolicy(nonce: string, isDev = false): string {
  const script = [
    "'self'",
    `'nonce-${nonce}'`,
    "'strict-dynamic'",
    ...(isDev ? ["'unsafe-eval'"] : []),
  ].join(" ");
  // Next's development overlay injects style elements without a nonce, and a
  // nonce makes browsers ignore 'unsafe-inline'. Production builds do not
  // include that overlay, so dev gets the relaxed style policy only.
  const style = isDev ? "'self' 'unsafe-inline'" : `'self' 'nonce-${nonce}'`;
  return [
    "default-src 'self'",
    `script-src ${script}`,
    "script-src-attr 'none'",
    `style-src ${style}`,
    // Inline style={{...}} attributes are used for chart widths and theme
    // previews. CSP nonces cannot cover style attributes, so permit only that
    // surface; script execution remains nonce-only.
    "style-src-attr 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "connect-src 'self'",
    "object-src 'none'",
    "frame-src 'none'",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "manifest-src 'self'",
  ].join("; ");
}
