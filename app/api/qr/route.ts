import QRCode from "qrcode";

export const dynamic = "force-dynamic";

/** QR for the install page of this deployment. */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const configured = process.env.APP_DOWNLOAD_URL;
  const candidate =
    configured ?? url.searchParams.get("url") ?? `${url.origin}/download`;
  // Only allow QR targets on this deployment (or the explicitly configured download URL).
  let target: string;
  try {
    const parsed = new URL(candidate);
    const allowed =
      parsed.origin === url.origin ||
      (configured !== undefined && configured !== null && parsed.href === configured);
    if (!allowed) {
      return new Response("Invalid URL", { status: 400 });
    }
    target = parsed.href;
  } catch {
    return new Response("Invalid URL", { status: 400 });
  }
  const png = await QRCode.toBuffer(target, {
    width: 512,
    margin: 2,
    color: { dark: "#08090A", light: "#FFFFFF" },
    errorCorrectionLevel: "H",
  });
  return new Response(new Uint8Array(png), {
    headers: { "Content-Type": "image/png", "Cache-Control": "no-store" },
  });
}
