/**
 * Product-image validation ONLY - no storage writes anywhere in this file.
 *
 * Mirrors the project's existing magic-byte validators
 * (app/api/admin/uploads/product-image/route.ts:14-19 sniff + 5 MB cap,
 * app/api/prescriptions/route.ts:13-34) and extends them with SVG sniffing
 * plus script rejection, because the products admin screen previews images
 * before anything is uploaded. The declared MIME type and the file-name
 * extension are never trusted: the sniffed kind must agree with both when
 * they name a specific image type.
 *
 * Note: the existing upload endpoint currently accepts JPEG/PNG/WebP only
 * (route.ts:47-50), so a validated-clean SVG previews here but is refused
 * by that endpoint until it learns SVG - the UI surfaces the server's
 * message instead of hiding it.
 */

export const MAX_PRODUCT_IMAGE_BYTES = 5 * 1024 * 1024;

export type ProductImageKind = "jpeg" | "png" | "webp" | "svg";

export interface SniffedProductImage {
  kind: ProductImageKind;
  mime: string;
  /** Canonical stored extension (jpeg -> "jpg", matching the upload route). */
  ext: string;
}

export interface ProductImageInput {
  bytes: Uint8Array | ArrayBuffer;
  fileName?: string;
  /** Browser-reported MIME type; verified against the sniffed kind when specific. */
  declaredMime?: string;
}

export type ProductImageErrorCode =
  | "empty_file"
  | "too_large"
  | "unsupported_type"
  | "mime_mismatch"
  | "svg_script";

export type ProductImageValidation =
  | {
      ok: true;
      kind: ProductImageKind;
      mime: string;
      ext: string;
      sizeBytes: number;
      sanitizedFileName: string;
    }
  | { ok: false; code: ProductImageErrorCode; message: string };

const JPEG_MIME = "image/jpeg";
const PNG_MIME = "image/png";
const WEBP_MIME = "image/webp";
const SVG_MIME = "image/svg+xml";

const MIME_BY_KIND: Record<ProductImageKind, string> = {
  jpeg: JPEG_MIME,
  png: PNG_MIME,
  webp: WEBP_MIME,
  svg: SVG_MIME,
};

/** Filename extensions per kind (jpg/jpeg interchangeable). */
const EXTS_BY_KIND: Record<ProductImageKind, readonly string[]> = {
  jpeg: ["jpg", "jpeg"],
  png: ["png"],
  webp: ["webp"],
  svg: ["svg"],
};

function toUint8Array(bytes: Uint8Array | ArrayBuffer): Uint8Array {
  return bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
}

function asciiAt(bytes: Uint8Array, start: number, length: number): string {
  return String.fromCharCode(...bytes.subarray(start, start + length));
}

/** Detect an SVG prolog: optional BOM, whitespace, XML/comment/doctype, then <svg. */
function looksLikeSvg(bytes: Uint8Array): boolean {
  const head = new TextDecoder("utf-8", { fatal: false }).decode(bytes.subarray(0, 4096));
  let text = head.replace(/^\uFEFF/, "").trimStart();
  // Skip XML prolog / comments / doctype / processing instructions.
  for (let i = 0; i < 8; i += 1) {
    if (text.startsWith("<?")) {
      const end = text.indexOf("?>");
      if (end === -1) return false;
      text = text.slice(end + 2).trimStart();
    } else if (text.startsWith("<!--")) {
      const end = text.indexOf("-->");
      if (end === -1) return false;
      text = text.slice(end + 3).trimStart();
    } else if (/^<!doctype/i.test(text)) {
      const end = text.indexOf(">");
      if (end === -1) return false;
      text = text.slice(end + 1).trimStart();
    } else {
      break;
    }
  }
  return /^<svg[\s>]/i.test(text);
}

/**
 * Script-bearing SVG detection (case-insensitive): <script, event-handler
 * attributes (on* =), javascript: URLs, and <foreignObject> (HTML smuggling
 * into SVG). Control characters are stripped for a second pass so payloads
 * like "java\0script:" cannot slip past the literal checks.
 */
export function svgHasScript(text: string): boolean {
  const patterns: RegExp[] = [
    /<script[\s>]/i,
    /<foreignObject[\s>]/i,
    /\bon[a-z]+\s*=/i,
    /javascript\s*:/i,
  ];
  if (patterns.some((pattern) => pattern.test(text))) return true;
  const stripped = text.replace(/[\u0000-\u0020\u007F]/g, "");
  return /javascript:/i.test(stripped) || /<script/i.test(stripped);
}

/** Sniff the real image kind from magic bytes. Never trusts the file name. */
export function sniffProductImage(bytesInput: Uint8Array | ArrayBuffer): SniffedProductImage | null {
  const bytes = toUint8Array(bytesInput);
  if (
    bytes.length >= 3 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff
  ) {
    return { kind: "jpeg", mime: JPEG_MIME, ext: "jpg" };
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return { kind: "png", mime: PNG_MIME, ext: "png" };
  }
  if (
    bytes.length >= 12 &&
    asciiAt(bytes, 0, 4) === "RIFF" &&
    asciiAt(bytes, 8, 4) === "WEBP"
  ) {
    return { kind: "webp", mime: WEBP_MIME, ext: "webp" };
  }
  if (bytes.length > 0 && looksLikeSvg(bytes)) {
    return { kind: "svg", mime: SVG_MIME, ext: "svg" };
  }
  return null;
}

/**
 * Make a file name safe to store/serve: basename only, no leading dots or
 * path separators, unsafe characters collapsed to "-", max 80 chars, and
 * the extension replaced with the sniffed canonical one when provided.
 */
export function sanitizeImageFileName(fileName: string, ext?: string): string {
  const base = fileName
    .replace(/\\/g, "/")
    .split("/")
    .pop()
    ?.trim()
    .replace(/^\.+/, "") ?? "";
  const dot = base.lastIndexOf(".");
  const stemRaw = dot > 0 ? base.slice(0, dot) : base;
  const stem = stemRaw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 72)
    .replace(/-+$/g, "");
  const extension = (ext ?? (dot > 0 ? base.slice(dot + 1) : "")).toLowerCase().replace(/[^a-z0-9]/g, "");
  const safeStem = stem || "product-image";
  return extension ? `${safeStem}.${extension}` : safeStem;
}

function extensionOf(fileName: string | undefined): string {
  if (!fileName) return "";
  const base = fileName.replace(/\\/g, "/").split("/").pop() ?? "";
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(dot + 1).toLowerCase().replace(/[^a-z0-9]/g, "") : "";
}

function normalizeMime(declared: string | undefined): string {
  return (declared ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
}

/** Validate image bytes (size, magic bytes, MIME/extension agreement, SVG scripts). */
export function validateProductImage(input: ProductImageInput): ProductImageValidation {
  const bytes = toUint8Array(input.bytes);
  const sizeBytes = bytes.byteLength;

  if (sizeBytes === 0) {
    return { ok: false, code: "empty_file", message: "The image file is empty." };
  }
  if (sizeBytes > MAX_PRODUCT_IMAGE_BYTES) {
    return {
      ok: false,
      code: "too_large",
      message: `Image must be at most 5 MB (got ${(sizeBytes / (1024 * 1024)).toFixed(1)} MB).`,
    };
  }

  const sniffed = sniffProductImage(bytes);
  if (!sniffed) {
    return {
      ok: false,
      code: "unsupported_type",
      message: "Upload a JPG, PNG, WebP or clean SVG image.",
    };
  }

  const declaredMime = normalizeMime(input.declaredMime);
  const specificMime = declaredMime.startsWith("image/") ? declaredMime : "";
  const mimeAliasOk =
    sniffed.kind === "jpeg" && (specificMime === "image/jpg" || specificMime === "image/jpeg");
  if (specificMime && !mimeAliasOk && specificMime !== sniffed.mime) {
    return {
      ok: false,
      code: "mime_mismatch",
      message: `File contents are ${sniffed.mime}, not ${specificMime}.`,
    };
  }

  const fileExt = extensionOf(input.fileName);
  if (fileExt && !(EXTS_BY_KIND[sniffed.kind] as readonly string[]).includes(fileExt)) {
    return {
      ok: false,
      code: "mime_mismatch",
      message: `File name ends ".${fileExt}" but the contents are ${sniffed.mime}.`,
    };
  }

  if (sniffed.kind === "svg") {
    const text = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
    if (svgHasScript(text)) {
      return {
        ok: false,
        code: "svg_script",
        message: "SVG contains script or event handlers and was rejected.",
      };
    }
  }

  return {
    ok: true,
    kind: sniffed.kind,
    mime: sniffed.mime,
    ext: sniffed.ext,
    sizeBytes,
    sanitizedFileName: sanitizeImageFileName(input.fileName ?? "", sniffed.ext),
  };
}

/** Browser convenience: validate a picked File (reads its bytes, writes nothing). */
export async function validateProductImageFile(file: File): Promise<ProductImageValidation> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  return validateProductImage({ bytes, fileName: file.name, declaredMime: file.type });
}

export { MIME_BY_KIND as PRODUCT_IMAGE_MIME_BY_KIND };
