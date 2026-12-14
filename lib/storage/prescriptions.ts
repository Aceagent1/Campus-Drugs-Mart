import { promises as fs } from "node:fs";
import path from "node:path";

const FILE_PATTERN = /^[a-f0-9]{24}\.(jpg|jpeg|png|webp|pdf)$/;

/** Bare prescription file names accepted by {@link resolvePrescriptionFile}. */
export const PRESCRIPTION_FILE_PATTERN = FILE_PATTERN;

/** Directory used for private prescription uploads (never inside `public/`). */
export function prescriptionDir(): string {
  const configured = process.env.UPLOAD_DIR?.trim();
  return configured
    ? path.join(configured, "prescriptions")
    : path.join(process.cwd(), ".data", "prescriptions");
}

/**
 * Resolve a stored `local:<filename>` path to an absolute file path.
 * Returns null for remote/Supabase paths, malformed names, and traversal attempts.
 */
export function resolvePrescriptionFile(storagePath: string): string | null {
  if (!storagePath.startsWith("local:")) return null;
  const fileName = storagePath.slice("local:".length);
  if (!FILE_PATTERN.test(fileName)) return null;

  const directory = prescriptionDir();
  const fullPath = path.join(directory, fileName);
  const relative = path.relative(directory, fullPath);
  if (relative.startsWith("..") || path.isAbsolute(relative)) return null;
  return fullPath;
}

/**
 * Delete the local file behind a stored `local:<filename>` path.
 * Only ever touches files {@link resolvePrescriptionFile} approved (i.e. inside
 * the prescription uploads directory). Missing files are not an error and
 * return false; other unlink failures throw so callers can log them.
 */
export async function deletePrescriptionFile(storagePath: string): Promise<boolean> {
  const fullPath = resolvePrescriptionFile(storagePath);
  if (!fullPath) return false;
  try {
    await fs.unlink(/* turbopackIgnore: true */ fullPath);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}
