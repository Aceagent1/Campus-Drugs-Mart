/**
 * Isomorphic UUID source: Web Crypto in browsers and Node >= 19, so modules
 * that must run in both (demo bundle, offline cache) never import node:crypto.
 */
export function randomUUID(): string {
  const webCrypto = globalThis.crypto;
  if (webCrypto && typeof webCrypto.randomUUID === "function") {
    return webCrypto.randomUUID();
  }
  throw new Error("Web Crypto randomUUID is not available in this environment.");
}
