import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  images: {
    formats: ["image/avif", "image/webp"],
  },
  poweredByHeader: false,
  async redirects() {
    return [
      { source: "/products", destination: "/shop", permanent: false },
      { source: "/shop/bestsellers", destination: "/bestsellers", permanent: false },
      { source: "/shop/cart", destination: "/cart", permanent: false },
      { source: "/shop/checkout", destination: "/checkout", permanent: false },
      { source: "/shop/orders", destination: "/orders", permanent: false },
      { source: "/shop/saved", destination: "/saved", permanent: false },
      { source: "/shop/refer", destination: "/refer", permanent: false },
      { source: "/shop/offers", destination: "/offers", permanent: false },
      { source: "/shop/download", destination: "/download", permanent: false },
      { source: "/shop/install", destination: "/install", permanent: false },
      { source: "/shop/track/:token", destination: "/track/:token", permanent: false },
      { source: "/shop/product/:slug", destination: "/product/:slug", permanent: false },
      { source: "/shop/category/:slug", destination: "/category/:slug", permanent: false },
    ];
  },
  async headers() {
    const immutable = [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }];
    const securityHeaders = [
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "X-Frame-Options", value: "DENY" },
      { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
      // We never rely on prefetching third-party hosts; keep DNS lookups quiet.
      { key: "X-DNS-Prefetch-Control", value: "off" },
      // Isolates this browsing context from cross-origin openers.
      { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
      {
        key: "Permissions-Policy",
        value: 'camera=(), microphone=(), geolocation=(self), payment=()',
      },
      // Content-Security-Policy is generated per request in proxy.ts so every
      // document can carry a fresh script nonce. Do not add a static CSP here.
    ];
    // HSTS is added per request by proxy.ts only when the request actually
    // arrived over HTTPS (via the trusted proxy), so local plain-HTTP access
    // never pins a browser to HTTPS.
    return [
      // Security headers for every route.
      {
        source: "/(.*)",
        headers: securityHeaders,
      },
      // Product photo filenames include a content hash and never change in place.
      { source: "/products/:path*", headers: immutable },
      // Brand assets live under a versioned directory (brand/v4, brand/v5...),
      // so an icon update gets a new URL and can never be served stale.
      { source: "/brand/:path*", headers: immutable },
      // The service worker must be revalidated so updates roll out.
      { source: "/sw.js", headers: [{ key: "Cache-Control", value: "no-cache" }] },
    ];
  },
};

export default nextConfig;
