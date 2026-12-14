/**
 * Allowlist for Web Push endpoints.
 *
 * Push subscription endpoints are attacker-controlled input: the server POSTs
 * to them later when delivering notifications, so an unchecked URL is an SSRF
 * primitive. We only accept the real push services and compare the *parsed*
 * hostname (never the raw string) so lookalikes and userinfo tricks cannot
 * slip through.
 */

const EXACT_HOSTS = new Set([
  "fcm.googleapis.com",
  "android.googleapis.com",
  "updates.push.services.mozilla.com",
  "push.services.mozilla.com",
  "web.push.apple.com",
]);

// WNS uses per-region shards such as wns2-sg2p.notify.windows.com.
const SUFFIX_HOSTS = [".notify.windows.com"];

/**
 * WHATWG URL silently percent-decodes hosts (for example `%66cm...` becomes
 * `fcm...`), so reject any percent escape inside the raw authority before we
 * trust the parsed hostname.
 */
function hasPercentEncodedHost(raw: string): boolean {
  const authority = /^[a-z][a-z0-9+.-]*:\/\/([^/?#\\]*)/i.exec(raw)?.[1];
  if (authority === undefined) return false;
  const host = authority.slice(authority.lastIndexOf("@") + 1);
  return host.includes("%");
}

/**
 * WHATWG URL keeps IPv6 literals in brackets and canonicalises every IPv4
 * spelling (`127.1`, `0x7f.0.0.1`, ...) to dotted decimal, so these checks
 * cannot be bypassed with alternate numeric forms.
 */
function isIpLiteralHost(hostname: string): boolean {
  if (hostname.startsWith("[") && hostname.endsWith("]")) return true;
  return /^\d{1,3}(?:\.\d{1,3}){3}$/.test(hostname);
}

function isAllowedHostname(hostname: string): boolean {
  if (EXACT_HOSTS.has(hostname)) return true;
  return SUFFIX_HOSTS.some(
    (suffix) => hostname.length > suffix.length && hostname.endsWith(suffix),
  );
}

/** Returns the parsed endpoint when it is a permitted push URL, otherwise null. */
export function parsePushEndpoint(raw: string): URL | null {
  if (typeof raw !== "string") return null;
  const value = raw.trim();
  if (!value) return null;
  if (hasPercentEncodedHost(value)) return null;

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }

  if (url.protocol !== "https:") return null;
  if (url.username !== "" || url.password !== "") return null;

  const hostname = url.hostname;
  if (!hostname) return null;
  if (hostname === "localhost" || hostname.endsWith(".localhost")) return null;
  if (hostname === "local" || hostname.endsWith(".local")) return null;
  if (isIpLiteralHost(hostname)) return null;

  // `new URL` drops the default :443, so any remaining port is non-default.
  if (url.port !== "" && url.port !== "443") return null;
  if (!isAllowedHostname(hostname)) return null;

  return url;
}

/** True only for HTTPS URLs on an allowlisted Web Push service host. */
export function isAllowedPushEndpoint(raw: string): boolean {
  return parsePushEndpoint(raw) !== null;
}
