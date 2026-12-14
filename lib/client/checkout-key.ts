/**
 * The checkout attempt key is shared by prescription upload and order
 * submission. It stays in sessionStorage so a refresh or retry uses the same
 * key; the in-memory fallback keeps private-mode retries stable too.
 */
const STORAGE_KEY = "cdm.checkout.key";

let memoryKey: string | null = null;

function randomKey(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `ck_${Date.now().toString(36)}_${Math.random().toString(36).slice(2)}`;
  }
}

export function checkoutAttemptKey(): string {
  if (memoryKey) return memoryKey;
  try {
    const saved = window.sessionStorage.getItem(STORAGE_KEY);
    if (saved) {
      memoryKey = saved;
      return saved;
    }
  } catch {
    /* private mode or storage disabled */
  }
  memoryKey = randomKey();
  try {
    window.sessionStorage.setItem(STORAGE_KEY, memoryKey);
  } catch {
    /* the in-memory key still works for this page */
  }
  return memoryKey;
}

export function clearCheckoutAttemptKey(): void {
  memoryKey = null;
  try {
    window.sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    /* nothing to clear */
  }
}
