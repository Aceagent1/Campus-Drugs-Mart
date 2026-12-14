/**
 * Data-retention housekeeping. Orders, prescriptions and their logs are legal
 * and clinical records, so they are kept for years rather than weeks: clear
 * of the ~72-month GST record window, Schedule H1 registers (3 years) and
 * Schedule X registers (2 years). Override only with legal advice.
 *
 * Runs at most once per day (guarded by `lastRetentionRun` in the DB, shared
 * by the staff dashboard and the `npm run retention` job — see
 * scripts/retention.ts). Pruning a prescription row also deletes its uploaded
 * file, and a conservative orphan sweep removes prescription files that have
 * no DB row left and whose mtime is older than the retention cutoff.
 */
import { promises as fs } from "node:fs";
import path from "node:path";
import { mutateDb, readDb } from "@/lib/adapters/mock/store";
import type { MockDb } from "@/data/seed";
import {
  deletePrescriptionFile,
  PRESCRIPTION_FILE_PATTERN,
  prescriptionDir,
  resolvePrescriptionFile,
} from "@/lib/storage/prescriptions";

const DEFAULT_RETENTION_DAYS = 8 * 365;

function retentionMs(): number {
  const configured = Number(process.env.ORDER_RETENTION_DAYS);
  const days =
    Number.isFinite(configured) && configured >= 365 ? configured : DEFAULT_RETENTION_DAYS;
  return days * 24 * 60 * 60 * 1000;
}

export interface RetentionResult {
  dryRun: boolean;
  /** True when a real run was skipped because retention already ran today. */
  skippedAlreadyRanToday: boolean;
  cutoff: string;
  rowsDeleted: {
    orders: number;
    prescriptions: number;
    orderEvents: number;
    notificationLogs: number;
  };
  /** Files deleted for prescription rows that were pruned (real runs only). */
  filesDeleted: number;
  /** Prescription files for pruned rows that were already missing (real runs). */
  filesMissing: number;
  /** DB-less files swept by the orphan sweep (real runs) / candidates (dry). */
  orphansSwept: number;
}

interface PrunePlan {
  staleOrderIds: Set<string>;
  prescriptionIdsToPrune: Set<string>;
  removedPrescriptionPaths: string[];
  counts: RetentionResult["rowsDeleted"];
}

function planPrune(db: MockDb, cutoffMs: number): PrunePlan {
  const staleOrderIds = new Set(
    db.orders.filter((order) => new Date(order.createdAt).getTime() < cutoffMs).map((order) => order.id),
  );
  // Prescriptions tied to a stale order go with it. Prescriptions with no (or a
  // surviving) order also go once the row itself is older than the cutoff —
  // by then it is years past any clinical/legal need.
  const toPrune = db.prescriptions.filter(
    (item) =>
      (item.orderId !== null && staleOrderIds.has(item.orderId)) ||
      new Date(item.createdAt).getTime() < cutoffMs,
  );
  const prescriptionIdsToPrune = new Set(toPrune.map((item) => item.id));
  const orderEventsDeleted =
    db.orderEvents.length -
    db.orderEvents.filter((event) => !staleOrderIds.has(event.orderId)).length;
  const notificationLogsDeleted =
    db.notificationLogs.length -
    db.notificationLogs.filter((log) => !log.orderId || !staleOrderIds.has(log.orderId)).length;
  return {
    staleOrderIds,
    prescriptionIdsToPrune,
    removedPrescriptionPaths: toPrune.map((item) => item.storagePath),
    counts: {
      orders: staleOrderIds.size,
      prescriptions: toPrune.length,
      orderEvents: orderEventsDeleted,
      notificationLogs: notificationLogsDeleted,
    },
  };
}

function applyPrune(db: MockDb, plan: PrunePlan): void {
  if (plan.staleOrderIds.size > 0) {
    db.orders = db.orders.filter((order) => !plan.staleOrderIds.has(order.id));
    db.orderEvents = db.orderEvents.filter((event) => !plan.staleOrderIds.has(event.orderId));
    db.notificationLogs = db.notificationLogs.filter(
      (log) => !log.orderId || !plan.staleOrderIds.has(log.orderId),
    );
  }
  db.prescriptions = db.prescriptions.filter((item) => !plan.prescriptionIdsToPrune.has(item.id));
}

/** Absolute paths of files still referenced by the given prescription rows. */
function liveFilePaths(rows: MockDb["prescriptions"]): Set<string> {
  const live = new Set<string>();
  for (const row of rows) {
    const resolved = resolvePrescriptionFile(row.storagePath);
    if (resolved) live.add(resolved);
  }
  return live;
}

/**
 * Prescription files in the uploads directory whose prescription row is gone
 * (not in `live`) and whose mtime is older than the cutoff. The mtime condition
 * is the safety margin: a file uploaded moments ago (row write still in
 * flight) is never swept, because its mtime is far newer than the cutoff.
 */
async function findOrphanFiles(live: Set<string>, cutoffMs: number): Promise<string[]> {
  const directory = prescriptionDir();
  let entries: string[];
  try {
    entries = await fs.readdir(/* turbopackIgnore: true */ directory);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  const orphans: string[] = [];
  for (const name of entries) {
    if (!PRESCRIPTION_FILE_PATTERN.test(name)) continue;
    const fullPath = path.join(directory, name);
    const relative = path.relative(directory, fullPath);
    if (relative.startsWith("..") || path.isAbsolute(relative)) continue;
    if (live.has(fullPath)) continue;
    const stat = await fs.stat(/* turbopackIgnore: true */ fullPath).catch(() => null);
    if (stat && stat.isFile() && stat.mtimeMs < cutoffMs) orphans.push(fullPath);
  }
  return orphans;
}

async function unlinkGuarded(fullPath: string): Promise<boolean> {
  const directory = prescriptionDir();
  const relative = path.relative(directory, fullPath);
  if (relative.startsWith("..") || path.isAbsolute(relative)) return false;
  try {
    await fs.unlink(/* turbopackIgnore: true */ fullPath);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

const ZERO_COUNTS: RetentionResult["rowsDeleted"] = {
  orders: 0,
  prescriptions: 0,
  orderEvents: 0,
  notificationLogs: 0,
};

/**
 * Run the retention job once.
 *
 * - `dryRun`: computes and returns the counts that *would* be deleted,
 *   including orphan candidates, without mutating the DB, deleting files, or
 *   setting `lastRetentionRun`. The once-per-day guard is ignored for
 *   reporting (the rows are still there to count only if it has not run).
 * - real run: respects the once-per-day `lastRetentionRun` guard shared with
 *   {@link pruneOldData}. Files for pruned prescription rows are deleted only
 *   after the DB mutation has persisted; failures to unlink a file are logged,
 *   not thrown — the next day's orphan sweep (row gone + mtime older than the
 *   cutoff) is the safety net that removes it.
 */
export async function runRetentionJob(options?: { dryRun?: boolean }): Promise<RetentionResult> {
  const dryRun = options?.dryRun === true;
  const cutoffMs = Date.now() - retentionMs();
  const cutoff = new Date(cutoffMs).toISOString();

  if (dryRun) {
    const plan = await readDb((db) => planPrune(db, cutoffMs));
    // Orphans are files with no row *now*; files of rows about to be pruned are
    // reported via the prescription count, not double-counted as orphans.
    const liveNow = await readDb((db) => liveFilePaths(db.prescriptions));
    const orphans = await findOrphanFiles(liveNow, cutoffMs);
    return {
      dryRun: true,
      skippedAlreadyRanToday: false,
      cutoff,
      rowsDeleted: plan.counts,
      filesDeleted: 0,
      filesMissing: 0,
      orphansSwept: orphans.length,
    };
  }

  let removedPaths: string[] = [];
  let counts: RetentionResult["rowsDeleted"] = ZERO_COUNTS;
  let skipped = false;
  await mutateDb((db) => {
    const today = new Date().toISOString().slice(0, 10);
    if (db.lastRetentionRun === today) {
      skipped = true;
      return;
    }
    db.lastRetentionRun = today;
    const plan = planPrune(db, cutoffMs);
    applyPrune(db, plan);
    removedPaths = plan.removedPrescriptionPaths;
    counts = plan.counts;
  });

  if (skipped) {
    return {
      dryRun: false,
      skippedAlreadyRanToday: true,
      cutoff,
      rowsDeleted: ZERO_COUNTS,
      filesDeleted: 0,
      filesMissing: 0,
      orphansSwept: 0,
    };
  }

  // DB rows are persisted at this point, so deleting their files is safe.
  let filesDeleted = 0;
  let filesMissing = 0;
  for (const storagePath of removedPaths) {
    try {
      if (await deletePrescriptionFile(storagePath)) filesDeleted += 1;
      else if (resolvePrescriptionFile(storagePath)) filesMissing += 1;
    } catch (error) {
      console.warn(`[retention] could not delete prescription file for a pruned row: ${String(error)}`);
    }
  }

  const live = await readDb((db) => liveFilePaths(db.prescriptions));
  const orphans = await findOrphanFiles(live, cutoffMs);
  let orphansSwept = 0;
  for (const orphan of orphans) {
    try {
      if (await unlinkGuarded(orphan)) orphansSwept += 1;
    } catch (error) {
      console.warn(`[retention] could not sweep orphan prescription file: ${String(error)}`);
    }
  }

  return {
    dryRun: false,
    skippedAlreadyRanToday: false,
    cutoff,
    rowsDeleted: counts,
    filesDeleted,
    filesMissing,
    orphansSwept,
  };
}

/**
 * Staff-dashboard entry point. Kept signature-compatible: resolves to the
 * number of orders pruned (0 when the once-per-day guard skips the run).
 */
export async function pruneOldData(): Promise<number> {
  const result = await runRetentionJob({ dryRun: false });
  return result.rowsDeleted.orders;
}
