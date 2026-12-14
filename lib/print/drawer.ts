/**
 * Cash-drawer kick helpers.
 *
 * Reality check (honest docs, see docs/counter/HARDWARE.md):
 * - Most receipt printers kick the drawer when they receive the ESC/POS
 *   drawer-kick command, but that command is normally sent by the *printer
 *   driver* (or a local print agent), not by a web page.
 * - Plain browser printing (`window.print()`) cannot send raw ESC/POS bytes
 *   to the printer. There is no standard Web API for it.
 * - This module therefore provides the pure byte sequence plus a best-effort
 *   helper: if a driver/local agent exposes a kick/raw-write function on the
 *   target window/document, we call it; otherwise we no-op safely and report
 *   `delivered: false`. We never write the BEL byte into the HTML document,
 *   because that would print a stray control character instead of kicking.
 *
 * The widely used single-byte kick for some ESC/POS-style drivers is BEL
 * (0x07). Full ESC/POS devices usually accept `ESC p` sequences instead;
 * those must be sent by the driver/agent, which is exactly the capable
 * target this helper delegates to.
 */

export const DRAWER_KICK_BYTE = 0x07;

/** Fresh copy each call so a caller/driver mutating it cannot poison others. */
export function buildDrawerKickSequence(): Uint8Array {
  return new Uint8Array([DRAWER_KICK_BYTE]);
}

const BASE64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/** Pure-JS base64 (no Buffer/btoa dependency, works in browser and Node). */
export function bytesToBase64(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i] ?? 0;
    const b1 = bytes[i + 1];
    const b2 = bytes[i + 2];
    out += BASE64_ALPHABET[b0 >> 2] ?? "";
    out += BASE64_ALPHABET[((b0 & 0x03) << 4) | ((b1 ?? 0) >> 4)] ?? "";
    out += b1 === undefined ? "=" : (BASE64_ALPHABET[((b1 & 0x0f) << 2) | ((b2 ?? 0) >> 6)] ?? "");
    out += b2 === undefined ? "=" : (BASE64_ALPHABET[b2 & 0x3f] ?? "");
  }
  return out;
}

/** Base64 variant of {@link buildDrawerKickSequence} (for driver/agent APIs). */
export function buildDrawerKickBase64(): string {
  return bytesToBase64(buildDrawerKickSequence());
}

export type DrawerKickMethod =
  | "kickDrawer"
  | "sendRaw"
  | "writeRaw"
  | "document.kickDrawer"
  | "document.sendRaw"
  | "document.writeRaw";

export type DrawerKickFn = (sequence: Uint8Array, base64: string) => void | Promise<void>;

/** Raw-capable hooks a printer driver / local print agent may expose. */
export interface DrawerKickCapable {
  kickDrawer?: DrawerKickFn;
  sendRaw?: DrawerKickFn;
  writeRaw?: DrawerKickFn;
}

/**
 * Target that may be able to kick the drawer: typically a popup `Window`
 * (whose `document` may carry the driver hooks) or a `Document`. All hooks
 * are optional; a plain browser window/document simply has none of them.
 */
export interface DrawerKickTarget extends DrawerKickCapable {
  document?: DrawerKickCapable | null;
}

export interface DrawerKickResult {
  /** True when a capable driver/agent function was found and invoked. */
  attempted: boolean;
  /** True only when that function completed without throwing. */
  delivered: boolean;
  method: DrawerKickMethod | null;
  sequence: Uint8Array;
  base64: string;
  error: string | null;
}

function pickKick(
  target: DrawerKickTarget
): { method: DrawerKickMethod; fn: DrawerKickFn } | null {
  if (typeof target.kickDrawer === "function") return { method: "kickDrawer", fn: target.kickDrawer };
  if (typeof target.sendRaw === "function") return { method: "sendRaw", fn: target.sendRaw };
  if (typeof target.writeRaw === "function") return { method: "writeRaw", fn: target.writeRaw };
  const doc = target.document;
  if (doc) {
    if (typeof doc.kickDrawer === "function") return { method: "document.kickDrawer", fn: doc.kickDrawer };
    if (typeof doc.sendRaw === "function") return { method: "document.sendRaw", fn: doc.sendRaw };
    if (typeof doc.writeRaw === "function") return { method: "document.writeRaw", fn: doc.writeRaw };
  }
  return null;
}

/**
 * Best-effort drawer kick. Never throws and never touches the document's
 * HTML: without a capable driver/agent hook this is a safe no-op, and the
 * drawer must be opened by the printer's "kick on print" driver setting or
 * manually (key/button). See docs/counter/HARDWARE.md.
 */
export async function printWithDrawerKick(
  target: DrawerKickTarget | null | undefined
): Promise<DrawerKickResult> {
  const sequence = buildDrawerKickSequence();
  const base64 = buildDrawerKickBase64();
  if (!target || typeof target !== "object") {
    return { attempted: false, delivered: false, method: null, sequence, base64, error: null };
  }
  const picked = pickKick(target);
  if (!picked) {
    return { attempted: false, delivered: false, method: null, sequence, base64, error: null };
  }
  try {
    await picked.fn(new Uint8Array(sequence), base64);
    return { attempted: true, delivered: true, method: picked.method, sequence, base64, error: null };
  } catch (err) {
    return {
      attempted: true,
      delivered: false,
      method: picked.method,
      sequence,
      base64,
      error: err instanceof Error ? err.message : "Drawer kick failed.",
    };
  }
}
