import { NextResponse, type NextRequest } from "next/server";
import { buildContentSecurityPolicy, createCspNonce } from "@/lib/security/csp";
import { shouldForceHttps } from "@/lib/security/launch-config";

/**
 * Global request guard:
 *  - forces HTTPS when a trusted proxy reports the original request was HTTP
 *  - adds a per-request CSP nonce to page requests and responses
 *  - adds HSTS once the request actually arrived over HTTPS
 *  - blocks cross-origin state-changing API requests (CSRF defence)
 *
 * The CSP lives here, not in next.config, because the nonce must be generated
 * for every request before Next renders the document.
 */
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
const HSTS = "max-age=63072000; includeSubDomains";

function forwardedProto(request: NextRequest): string {
  return (
    request.headers
      .get("x-forwarded-proto")
      ?.split(",")[0]
      ?.trim()
      .toLowerCase() ?? ""
  );
}

function finish(response: NextResponse, request: NextRequest, csp?: string): NextResponse {
  if (csp) response.headers.set("Content-Security-Policy", csp);
  // HSTS is only meaningful (and only safe) once the browser reached us over
  // HTTPS. The proxy terminates TLS, so trust its forwarded protocol here.
  if (forwardedProto(request) === "https") {
    response.headers.set("Strict-Transport-Security", HSTS);
  }
  return response;
}

export function proxy(request: NextRequest) {
  if (
    shouldForceHttps({
      nodeEnv: process.env.NODE_ENV,
      forwardedProto: forwardedProto(request),
      host: request.headers.get("host"),
    })
  ) {
    const url = request.nextUrl.clone();
    url.protocol = "https:";
    return NextResponse.redirect(url, 308);
  }

  const isApi = request.nextUrl.pathname.startsWith("/api");

  // API responses are not documents; only page requests need a nonce and CSP.
  if (isApi) {
    if (SAFE_METHODS.has(request.method)) return finish(NextResponse.next(), request);

    const deny = () =>
      NextResponse.json(
        { ok: false, error: { code: "forbidden", message: "This request is not allowed." } },
        { status: 403 },
      );

    const origin = request.headers.get("origin");
    if (origin) {
      let originHost: string | null = null;
      try {
        originHost = new URL(origin).host;
      } catch {
        originHost = null;
      }
      if (!originHost || originHost !== request.headers.get("host")) {
        return finish(deny(), request);
      }
    }

    const fetchSite = request.headers.get("sec-fetch-site");
    if (fetchSite && fetchSite !== "same-origin" && fetchSite !== "none") {
      return finish(deny(), request);
    }

    return finish(NextResponse.next(), request);
  }

  const nonce = createCspNonce();
  const csp = buildContentSecurityPolicy(nonce, process.env.NODE_ENV === "development");
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", csp);

  return finish(
    NextResponse.next({
      request: { headers: requestHeaders },
    }),
    request,
    csp,
  );
}

export const config = {
  // Everything except Next's build assets and static files. API routes, pages,
  // the manifest and sitemap all pass through the HTTPS/CSRF logic.
  matcher: ["/((?!_next/static|_next/image|.*\\.(?:png|jpg|jpeg|svg|webp|ico|woff2?)$).*)"],
};
