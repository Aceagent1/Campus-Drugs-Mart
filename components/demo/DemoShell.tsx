"use client";

/**
 * Demo shell (owner: B9 DEMO).
 *
 * Renders the guided tour + Try-it tasks over a *client-side* demo
 * repository: a `MemoryInventoryRepository` instance created in the browser
 * and seeded with the synthetic dataset (`makeDemoRepository`). No real
 * repository, API route or database is ever touched from this component —
 * the demo repo lives only in this page's memory and disappears on reload.
 * Reset re-seeds it from scratch.
 *
 * The memory repository is loaded with a dynamic import so the demo chunk
 * stays out of the initial bundle; if it ever fails to load, actions report
 * the error in the log instead of touching anything real.
 */

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { formatPaise } from "@/lib/billing/money";
import {
  buildDemoDataset,
  makeDemoRepository,
  type DemoDataset,
} from "@/lib/demo/dataset";
import type { InventoryRepository, SaleContext } from "@/lib/inventory/repository";
import type { Sale } from "@/lib/inventory/types";
import {
  DEMO_TOUR_STORAGE_KEY,
  completeStepsForState,
  currentStep,
  dismissTour,
  emptyTourProgress,
  isComplete,
  loadTourProgress,
  markStepComplete,
  resumeTour,
  saveTourProgress,
  type DemoTourProgress,
} from "@/lib/demo/store";
import {
  DEMO_TOUR_STEPS,
  emptyDemoTourState,
  evaluateDemoCheck,
  type DemoTourState,
} from "@/lib/demo/tour";
import { DemoBanner } from "./DemoBanner";

const DEMO_OPENING_CASH = 100_000;

/** Static Try-it button metadata (handlers are dispatched by key on click). */
const TRY_IT_BUTTONS: Array<{ key: string; label: string; check: string }> = [
  { key: "try-sell", label: "Try it: sell 3 items", check: "saleCompleted" },
  { key: "try-hold", label: "Try it: hold a bill", check: "billHeld" },
  { key: "try-return", label: "Try it: process a return", check: "returnDone" },
  { key: "try-close-cash", label: "Try it: close the cash drawer", check: "cashClosed" },
  { key: "try-receive", label: "Try it: receive stock", check: "stockReceived" },
  { key: "try-count", label: "Try it: run a stock count", check: "countDone" },
  { key: "try-low-stock", label: "Try it: read the low-stock list", check: "lowStockViewed" },
  { key: "try-reorder", label: "Try it: approve a reorder", check: "reorderApproved" },
  { key: "try-report", label: "Try it: open a report", check: "reportOpened" },
];

function saveProgress(progress: DemoTourProgress): void {
  try {
    window.localStorage.setItem(DEMO_TOUR_STORAGE_KEY, saveTourProgress(progress));
  } catch {
    // Storage unavailable (private mode etc.) — the tour still works in-memory.
  }
}

export function DemoShell({ dataset }: { dataset: DemoDataset | null }) {
  const [localDataset, setLocalDataset] = useState<DemoDataset | null>(dataset);
  const [progress, setProgress] = useState<DemoTourProgress>(emptyTourProgress);
  const [tourState, setTourState] = useState<DemoTourState>(emptyDemoTourState);
  const [seeded, setSeeded] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [log, setLog] = useState<string[]>([]);
  const [supplierMessage, setSupplierMessage] = useState<string | null>(null);
  const [reportText, setReportText] = useState<string | null>(null);
  const [lowStockText, setLowStockText] = useState<string | null>(null);

  const repoBootRef = useRef<Promise<InventoryRepository> | null>(null);
  const lastSaleRef = useRef<Sale | null>(null);
  const tourCashTotalRef = useRef(0);
  const tourSaleSeqRef = useRef(0);

  // The page normally passes a server-built dataset. If it could not, build
  // the fallback dataset here after mount (pure function, no repo access).
  useEffect(() => {
    if (!localDataset) {
      setLocalDataset(buildDemoDataset(new Date().toISOString()));
    }
  }, [localDataset]);

  // Restore tour progress from localStorage (component-owned persistence).
  useEffect(() => {
    try {
      setProgress(loadTourProgress(window.localStorage.getItem(DEMO_TOUR_STORAGE_KEY)));
    } catch {
      setProgress(emptyTourProgress());
    }
  }, []);

  const ensureRepo = useCallback((): Promise<InventoryRepository> => {
    if (!repoBootRef.current) {
      if (!localDataset) return Promise.reject(new Error("Demo data is not ready yet."));
      repoBootRef.current = (async () => {
        const { MemoryInventoryRepository } = await import(
          "@/lib/inventory/memory-repository"
        );
        return makeDemoRepository(new MemoryInventoryRepository(), localDataset);
      })();
    }
    return repoBootRef.current;
  }, [localDataset]);

  useEffect(() => {
    if (!localDataset) return;
    let cancelled = false;
    ensureRepo()
      .then(() => {
        if (!cancelled) setSeeded(true);
      })
      .catch(() => {
        if (!cancelled) setSeeded(false);
      });
    return () => {
      cancelled = true;
    };
  }, [ensureRepo, localDataset]);

  const appendLog = useCallback((message: string) => {
    setLog((prev) => [message, ...prev].slice(0, 8));
  }, []);

  const applyTourState = useCallback((next: DemoTourState) => {
    setTourState(next);
    setProgress((prev) => {
      const synced = completeStepsForState(prev, next, new Date().toISOString());
      saveProgress(synced);
      return synced;
    });
  }, []);

  const ctx: SaleContext = {
    actorId: localDataset?.ownerId ?? "demo-owner",
    actorRole: "owner",
    deviceId: localDataset?.deviceId ?? "demo-device-1",
  };

  async function runAction(key: string, action: () => Promise<void>): Promise<void> {
    setBusy(key);
    try {
      await action();
    } catch (err) {
      appendLog(`Demo action failed: ${err instanceof Error ? err.message : "unknown error"}`);
    } finally {
      setBusy(null);
    }
  }

  async function trySell(): Promise<void> {
    const repo = await ensureRepo();
    const deviceId = ctx.deviceId;
    if (!(await repo.getOpenCashSession(deviceId))) {
      await repo.openCashSession({
        deviceId,
        cashierId: localDataset?.cashierId ?? "demo-cashier",
        openingCashPaise: DEMO_OPENING_CASH,
      });
    }
    const items = await repo.listItems({ activeOnly: true });
    const picked: Array<{ itemId: string; quantity: number }> = [];
    for (const item of items) {
      if (picked.length >= 3) break;
      const stock = await repo.getStock(item.id);
      if (stock.available > 0) picked.push({ itemId: item.id, quantity: 1 });
    }
    if (picked.length === 0) {
      appendLog("No demo items with stock left to sell — press Reset demo.");
      return;
    }
    const sale = await repo.completeSale(
      {
        clientUuid: `demo-tour-${++tourSaleSeqRef.current}`,
        deviceId,
        cashierId: ctx.actorId,
        lines: picked,
        paymentMode: "cash",
        cashReceivedPaise: 500_000,
        customerName: null,
        customerPhone: null,
      },
      ctx
    );
    lastSaleRef.current = sale;
    if (sale.paymentMode === "cash") tourCashTotalRef.current += sale.totalPaise;
    appendLog(`Sold ${picked.length} item(s) — demo invoice ${sale.invoiceNumber}, ${formatPaise(sale.totalPaise)}.`);
    applyTourState({ ...tourState, salesCompleted: tourState.salesCompleted + 1, itemsSold: tourState.itemsSold + picked.length });
  }

  async function tryHold(): Promise<void> {
    const repo = await ensureRepo();
    const items = await repo.listItems({ activeOnly: true });
    const first = items[0];
    if (!first) return;
    await repo.holdBill({
      deviceId: ctx.deviceId,
      label: "Demo held bill (Try it)",
      lines: [{ itemId: first.id, quantity: 1 }],
      customerName: null,
      customerPhone: null,
    });
    appendLog("Held a demo bill on this (fictional) device.");
    applyTourState({ ...tourState, heldBills: tourState.heldBills + 1 });
  }

  async function tryReturn(): Promise<void> {
    const repo = await ensureRepo();
    const sale = lastSaleRef.current ?? (await repo.listSales()).at(-1) ?? null;
    const line = sale?.lines[0];
    if (!sale || !line) {
      appendLog("No demo sale to return yet — sell something first.");
      return;
    }
    const note = await repo.createCreditNote(
      sale.id,
      [{ itemId: line.itemId, quantity: 1 }],
      "Demo return",
      ctx
    );
    appendLog(`Return processed — demo credit note ${note.creditNoteNumber}, ${formatPaise(note.amountPaise)} refunded to the (fictional) customer.`);
    applyTourState({ ...tourState, returnsDone: tourState.returnsDone + 1 });
  }

  async function tryCloseCash(): Promise<void> {
    const repo = await ensureRepo();
    const session = await repo.getOpenCashSession(ctx.deviceId);
    if (!session) {
      appendLog("The demo drawer is already closed.");
      applyTourState({ ...tourState, cashClosed: true });
      return;
    }
    const counted = session.openingCashPaise + tourCashTotalRef.current;
    const closed = await repo.closeCashSession({
      sessionId: session.id,
      countedCashPaise: counted,
      actorId: ctx.actorId,
    });
    appendLog(
      `Demo drawer closed. Expected ${formatPaise(closed.expectedCashPaise ?? 0)}, counted ${formatPaise(closed.countedCashPaise ?? 0)}, variance ${formatPaise(closed.variancePaise ?? 0)}.`
    );
    applyTourState({ ...tourState, cashClosed: true });
  }

  async function tryReceive(): Promise<void> {
    const repo = await ensureRepo();
    const items = await repo.listItems({ activeOnly: true });
    const first = items[0];
    if (!first) return;
    await repo.applyMovement({
      itemId: first.id,
      type: "goods_received",
      quantityDelta: 10,
      refType: "demo_delivery",
      actorId: ctx.actorId,
    });
    appendLog(`Received 10 units of ${first.name} into demo stock.`);
    applyTourState({ ...tourState, stockReceived: tourState.stockReceived + 1 });
  }

  async function tryCount(): Promise<void> {
    const repo = await ensureRepo();
    const items = await repo.listItems({ activeOnly: true });
    const first = items[0];
    if (!first) return;
    await repo.applyMovement({
      itemId: first.id,
      type: "stock_count",
      quantityDelta: 1,
      reason: "Demo stock count — found 1 extra unit",
      actorId: ctx.actorId,
    });
    appendLog(`Stock count recorded for ${first.name} (+1 found).`);
    applyTourState({ ...tourState, countsDone: tourState.countsDone + 1 });
  }

  async function tryLowStock(): Promise<void> {
    const repo = await ensureRepo();
    const low = await repo.listItems({ lowStockOnly: true });
    const names: string[] = [];
    for (const item of low.slice(0, 8)) {
      const stock = await repo.getStock(item.id);
      names.push(`${item.name} — ${stock.available} left (reorder at ${item.reorderLevel})`);
    }
    setLowStockText(names.length > 0 ? names.join("\n") : "Nothing is low right now.");
    appendLog(`Low-stock list opened: ${low.length} demo item(s) at or below reorder level.`);
    applyTourState({ ...tourState, lowStockViewed: true });
  }

  async function tryReorder(): Promise<void> {
    const repo = await ensureRepo();
    const low = await repo.listItems({ lowStockOnly: true });
    const source = low.length > 0 ? low : (await repo.listItems({ activeOnly: true })).slice(0, 3);
    const chosen = source.slice(0, 3);
    if (chosen.length === 0) return;
    const lines = chosen.map((item) => ({
      itemId: item.id,
      nameSnapshot: item.name,
      quantity: 25,
      unitCostPaise: item.costPaise,
    }));
    const po = await repo.savePurchaseOrder({
      supplierId: chosen[0]?.supplierId ?? "demo-supplier-1",
      status: "approved",
      lines,
      totalCostPaise: lines.reduce((sum, l) => sum + l.quantity * l.unitCostPaise, 0),
      createdBy: ctx.actorId,
      approvedBy: ctx.actorId,
      notes: "Demo approved PO — fictional supplier, do not send.",
    });
    const message =
      `Demo supplier message (NOT sent):\nHello, please supply for ${po.poNumber}:\n` +
      lines.map((l) => `- ${l.nameSnapshot} x ${l.quantity}`).join("\n") +
      `\nTotal ${formatPaise(po.totalCostPaise)} (demo figure).`;
    setSupplierMessage(message);
    appendLog(`Approved demo reorder ${po.poNumber} — supplier message prepared below (not sent).`);
    applyTourState({ ...tourState, reorderApproved: true });
  }

  async function tryReport(): Promise<void> {
    const repo = await ensureRepo();
    const sales = await repo.listSales();
    const finalized = sales.filter((s) => s.status === "finalized");
    const total = finalized.reduce((sum, s) => sum + s.totalPaise, 0);
    const low = await repo.listItems({ lowStockOnly: true });
    const text =
      `Demo shift report\nSales: ${finalized.length} bill(s), ${formatPaise(total)} total\n` +
      `Items on the demo shelf: ${(await repo.listItems({ activeOnly: true })).length}\n` +
      `Low-stock items: ${low.length}\n(This report is over fictional demo sales only.)`;
    setReportText(text);
    appendLog("Demo report opened below.");
    applyTourState({ ...tourState, reportOpened: true });
  }

  function handleReset(): void {
    repoBootRef.current = null;
    lastSaleRef.current = null;
    tourCashTotalRef.current = 0;
    tourSaleSeqRef.current = 0;
    setSeeded(false);
    setTourState(emptyDemoTourState());
    setSupplierMessage(null);
    setReportText(null);
    setLowStockText(null);
    setLog(["Demo reset — re-seeding the fictional shop."]);
    const fresh = emptyTourProgress();
    setProgress(fresh);
    try {
      window.localStorage.removeItem(DEMO_TOUR_STORAGE_KEY);
    } catch {
      // Storage unavailable — in-memory reset above still applies.
    }
    void ensureRepo()
      .then(() => setSeeded(true))
      .catch(() => setSeeded(false));
  }

  function handleSkipResume(): void {
    setProgress((prev) => {
      const next = prev.dismissed
        ? resumeTour(prev, new Date().toISOString())
        : dismissTour(prev, new Date().toISOString());
      saveProgress(next);
      return next;
    });
  }

  function handleStartStep(): void {
    const step = currentStep(progress);
    if (!step) return;
    setProgress((prev) => {
      const next = markStepComplete(prev, step.id, new Date().toISOString());
      saveProgress(next);
      return next;
    });
  }

  const step = currentStep(progress);
  const done = isComplete(progress);

  async function handleTry(key: string): Promise<void> {
    switch (key) {
      case "try-sell":
        return trySell();
      case "try-hold":
        return tryHold();
      case "try-return":
        return tryReturn();
      case "try-close-cash":
        return tryCloseCash();
      case "try-receive":
        return tryReceive();
      case "try-count":
        return tryCount();
      case "try-low-stock":
        return tryLowStock();
      case "try-reorder":
        return tryReorder();
      case "try-report":
        return tryReport();
      default:
        return;
    }
  }

  return (
    <div>
      <DemoBanner />
      <main className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 py-6">
        <header className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="font-display text-2xl font-extrabold text-text">Demo counter tour</h1>
            <p className="mt-1 text-sm text-text-muted">
              A five-minute, hands-on tour over fictional data in this browser tab.{" "}
              <Link href="/demo/guide" className="font-semibold text-text underline">
                Open the 5-minute checklist
              </Link>
            </p>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              data-demo="tour-skip"
              onClick={handleSkipResume}
              className="h-10 rounded-xl border border-border bg-surface-elevated px-3 text-sm font-semibold text-text"
            >
              {progress.dismissed ? "Resume tour" : "Skip tour"}
            </button>
            <button
              type="button"
              data-demo="reset"
              onClick={handleReset}
              className="h-10 rounded-xl bg-text px-3 text-sm font-semibold text-surface-elevated"
            >
              Reset demo
            </button>
          </div>
        </header>

        {localDataset ? (
          <section aria-label="Demo data summary" className="rounded-2xl border border-border bg-surface-elevated p-4 text-sm text-text">
            <p>
              <strong>{localDataset.stats.itemCount} demo items</strong> ·{" "}
              <strong>{localDataset.stats.saleCount} seeded sales</strong> over{" "}
              {localDataset.days[0]} to {localDataset.days[localDataset.days.length - 1]} ·{" "}
              {localDataset.lowStockItemIds.length} low on stock · 1 batch near expiry (
              {localDataset.nearExpiryBatch.expiryDate}) · 1 draft purchase order · 1 held bill.
            </p>
            <p className="mt-1 text-text-muted">
              {seeded ? "Demo shop seeded in this tab." : "Seeding the demo shop in this tab…"}
            </p>
          </section>
        ) : null}

        {!progress.dismissed ? (
          <section
            data-demo="tour"
            aria-label="Guided tour"
            className="rounded-2xl border border-border bg-surface-elevated p-4"
          >
            {done || !step ? (
              <p className="text-sm font-semibold text-text">
                Tour complete — nice work. Press Reset demo any time to start again.
              </p>
            ) : (
              <>
                <p className="text-xs font-semibold uppercase tracking-wide text-text-muted">
                  Step {DEMO_TOUR_STEPS.indexOf(step) + 1} of {DEMO_TOUR_STEPS.length}
                </p>
                <h2 className="mt-1 font-display text-lg font-bold text-text">{step.title}</h2>
                <p className="mt-1 text-sm leading-relaxed text-text-muted">{step.body}</p>
                {!step.task ? (
                  <button
                    type="button"
                    data-demo="tour-start"
                    onClick={handleStartStep}
                    className="mt-3 h-10 rounded-xl bg-text px-4 text-sm font-semibold text-surface-elevated"
                  >
                    Start the tour
                  </button>
                ) : null}
              </>
            )}
            <ol className="mt-4 space-y-1 text-sm">
              {DEMO_TOUR_STEPS.map((s) => {
                const complete = progress.completedStepIds.includes(s.id);
                const active = step?.id === s.id;
                return (
                  <li
                    key={s.id}
                    className={
                      complete
                        ? "text-text-muted line-through"
                        : active
                          ? "font-semibold text-text"
                          : "text-text-muted"
                    }
                  >
                    {complete ? "✓ " : active ? "▸ " : "• "}
                    {s.title}
                    {s.task ? ` — ${s.task.label}` : ""}
                  </li>
                );
              })}
            </ol>
          </section>
        ) : null}

        <section aria-label="Try it tasks" className="rounded-2xl border border-border bg-surface-elevated p-4">
          <h2 className="font-display text-lg font-bold text-text">Try it yourself</h2>
          <p className="mt-1 text-sm text-text-muted">
            Each button performs the real action on the in-browser demo repository — the same code paths
            the counter uses, over fictional data.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            {TRY_IT_BUTTONS.map((button) => {
              const complete = evaluateDemoCheck(button.check, tourState);
              const isCurrent = step?.task?.check === button.check;
              return (
                <button
                  key={button.key}
                  type="button"
                  data-demo={button.key}
                  disabled={busy !== null}
                  onClick={() => void runAction(button.key, () => handleTry(button.key))}
                  className={
                    isCurrent
                      ? "h-10 rounded-xl bg-text px-3 text-sm font-semibold text-surface-elevated ring-2 ring-amber-400 ring-offset-2 disabled:opacity-50"
                      : "h-10 rounded-xl border border-border px-3 text-sm font-semibold text-text disabled:opacity-50"
                  }
                >
                  {complete ? "✓ " : ""}
                  {busy === button.key ? "Working…" : button.label}
                </button>
              );
            })}
          </div>
          {lowStockText ? (
            <pre className="mt-3 overflow-x-auto rounded-xl bg-surface-subtle p-3 text-xs leading-relaxed text-text">{lowStockText}</pre>
          ) : null}
          {supplierMessage ? (
            <pre className="mt-3 overflow-x-auto rounded-xl bg-surface-subtle p-3 text-xs leading-relaxed text-text">{supplierMessage}</pre>
          ) : null}
          {reportText ? (
            <pre className="mt-3 overflow-x-auto rounded-xl bg-surface-subtle p-3 text-xs leading-relaxed text-text">{reportText}</pre>
          ) : null}
        </section>

        {log.length > 0 ? (
          <section aria-label="Demo activity" className="rounded-2xl border border-border bg-surface-elevated p-4">
            <h2 className="font-display text-lg font-bold text-text">Demo activity</h2>
            <ul aria-live="polite" className="mt-2 space-y-1 text-sm text-text-muted">
              {log.map((entry, index) => (
                <li key={`${index}-${entry.slice(0, 24)}`}>{entry}</li>
              ))}
            </ul>
          </section>
        ) : null}
      </main>
    </div>
  );
}
