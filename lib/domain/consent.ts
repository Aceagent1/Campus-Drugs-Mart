/**
 * Version of the checkout consent copy the customer agrees to before placing
 * an order: the Terms, Privacy and No-refund policy pages.
 *
 * Bump this string whenever those policies change in a way that affects what
 * the customer is agreeing to. New orders store the version and the server-side
 * acceptance time, so the shop can show exactly which wording was accepted.
 *
 * Historical orders have no version (the field is optional) because consent at
 * checkout was introduced after they were placed.
 */
export const TERMS_VERSION = "2026-12-11";
