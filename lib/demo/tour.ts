/**
 * Guided-tour definitions for demo mode (owner: B9 DEMO).
 *
 * Pure, JSON-compatible data: steps can be serialised to the client and the
 * task `check` is just a small predicate key over demo state (see
 * `DemoTourState` below), never code. All routes stay inside `/demo` so the
 * tour never sends a demo visitor into a real screen that reads the real
 * repository. `highlight` is a selector hint for the element the step refers
 * to on the demo page (the `data-demo` attributes in DemoShell).
 */

/** Predicate keys evaluated against demo tour state. */
export type DemoCheckKey =
  | "saleCompleted"
  | "billHeld"
  | "returnDone"
  | "cashClosed"
  | "stockReceived"
  | "countDone"
  | "lowStockViewed"
  | "reorderApproved"
  | "reportOpened";

export const DEMO_CHECK_KEYS: readonly DemoCheckKey[] = [
  "saleCompleted",
  "billHeld",
  "returnDone",
  "cashClosed",
  "stockReceived",
  "countDone",
  "lowStockViewed",
  "reorderApproved",
  "reportOpened",
];

/** A "Try it" task attached to a tour step. `check` is a DemoCheckKey. */
export interface DemoTourTask {
  id: string;
  label: string;
  check: DemoCheckKey;
}

export interface DemoTourStep {
  id: string;
  title: string;
  body: string;
  route: string;
  /** Selector hint (e.g. `[data-demo="try-sell"]`) for the element to look at. */
  highlight?: string;
  task?: DemoTourTask;
}

/**
 * Counters describing what the visitor has done *in this demo session*
 * (deltas from actions they took, not the seeded history). The seeded
 * dataset already contains sales and a held bill; those must not satisfy
 * tour tasks, so DemoShell only increments these fields from Try-it actions.
 */
export interface DemoTourState {
  /** Number of sales completed via Try-it. */
  salesCompleted: number;
  /** Total units sold via Try-it (the sell task needs 3 items). */
  itemsSold: number;
  /** Held bills created via Try-it. */
  heldBills: number;
  /** Returns (credit notes) processed via Try-it. */
  returnsDone: number;
  /** The demo cash drawer has been closed via Try-it. */
  cashClosed: boolean;
  /** Goods-received movements recorded via Try-it. */
  stockReceived: number;
  /** Stock-count movements recorded via Try-it. */
  countsDone: number;
  /** The low-stock list has been opened via Try-it. */
  lowStockViewed: boolean;
  /** A reorder suggestion has been approved and a supplier message shown. */
  reorderApproved: boolean;
  /** A demo report has been opened via Try-it. */
  reportOpened: boolean;
}

export function emptyDemoTourState(): DemoTourState {
  return {
    salesCompleted: 0,
    itemsSold: 0,
    heldBills: 0,
    returnsDone: 0,
    cashClosed: false,
    stockReceived: 0,
    countsDone: 0,
    lowStockViewed: false,
    reorderApproved: false,
    reportOpened: false,
  };
}

/**
 * Evaluate a task predicate key over demo state. Unknown keys are false
 * (fail closed) rather than throwing, so a typo in a step definition can
 * never mark a task complete.
 */
export function evaluateDemoCheck(check: string, state: DemoTourState): boolean {
  switch (check) {
    case "saleCompleted":
      // The sell task is "sell 3 items": one Try-it sale of 3 units counts.
      return state.itemsSold >= 3;
    case "billHeld":
      return state.heldBills >= 1;
    case "returnDone":
      return state.returnsDone >= 1;
    case "cashClosed":
      return state.cashClosed;
    case "stockReceived":
      return state.stockReceived >= 1;
    case "countDone":
      return state.countsDone >= 1;
    case "lowStockViewed":
      return state.lowStockViewed;
    case "reorderApproved":
      return state.reorderApproved;
    case "reportOpened":
      return state.reportOpened;
    default:
      return false;
  }
}

export const DEMO_TOUR_STEPS: DemoTourStep[] = [
  {
    id: "welcome",
    title: "Welcome to the demo counter",
    body:
      "Everything on this page is fictional demo data in your browser — no real stock, money or customers. " +
      "The seeded shop has 40 items and 14 days of sales, a few low-stock items, one batch near expiry, " +
      "a draft purchase order and a held bill, so every screen has something realistic to show. Use Try it on each step.",
    route: "/demo",
    highlight: "[data-demo=\"tour\"]",
  },
  {
    id: "sell",
    title: "Sell 3 items",
    body:
      "At the real counter (/counter) you scan each item, or type a name and tap the search result, type the cash received, and give change. Try it here to complete one demo sale with 3 items — GST is split CGST/SGST exactly like the real bill.",
    route: "/demo",
    highlight: "[data-demo=\"try-sell\"]",
    task: { id: "sell-3-items", label: "Sell 3 items", check: "saleCompleted" },
  },
  {
    id: "hold",
    title: "Hold a bill",
    body:
      "Customers sometimes walk away mid-bill. Hold parks the bill on this device so the next customer can be served; resume brings it back. The seeded held bill is waiting in the demo data — Try it adds your own.",
    route: "/demo",
    highlight: "[data-demo=\"try-hold\"]",
    task: { id: "hold-a-bill", label: "Hold a bill", check: "billHeld" },
  },
  {
    id: "return",
    title: "Process a return",
    body:
      "Returns never edit the original bill: the system issues a credit note and puts the stock back, so the audit trail stays intact. Try it to return 1 unit from a demo sale.",
    route: "/demo",
    highlight: "[data-demo=\"try-return\"]",
    task: { id: "process-a-return", label: "Process a return", check: "returnDone" },
  },
  {
    id: "close-cash",
    title: "Close the cash drawer",
    body:
      "At shift end you count the cash and close the drawer. The system compares the count with opening cash + cash sales − refunds and shows any variance. Try it to close the demo drawer.",
    route: "/demo",
    highlight: "[data-demo=\"try-close-cash\"]",
    task: { id: "close-the-drawer", label: "Close the cash drawer", check: "cashClosed" },
  },
  {
    id: "receive-stock",
    title: "Receive stock",
    body:
      "When a supplier delivery arrives, the real screen (/inventory → Receive stock) takes the barcode and units received, and the stock ledger gains a goods-received movement. Try it to receive 10 units of the first demo item.",
    route: "/demo",
    highlight: "[data-demo=\"try-receive\"]",
    task: { id: "receive-stock", label: "Receive stock", check: "stockReceived" },
  },
  {
    id: "stock-count",
    title: "Run a stock count",
    body:
      "Counts correct the ledger when the shelf and the system disagree — at /inventory (Stock count) you type the counted quantity and the difference is posted, always with a reason, never by editing history. A count also clears an imported item's Unverified mark. Try it records a one-unit count correction on the first demo item.",
    route: "/demo",
    highlight: "[data-demo=\"try-count\"]",
    task: { id: "run-a-stock-count", label: "Run a stock count", check: "countDone" },
  },
  {
    id: "low-stock",
    title: "Read the low-stock list",
    body:
      "Items at or below their reorder level are flagged in /inventory (low-stock filter) so nothing runs out silently. The seeded data deliberately leaves a few items low — Try it lists them from the demo ledger.",
    route: "/demo",
    highlight: "[data-demo=\"try-low-stock\"]",
    task: { id: "read-low-stock", label: "Read the low-stock list", check: "lowStockViewed" },
  },
  {
    id: "reorder",
    title: "Approve a reorder suggestion",
    body:
      "The real buy list (/inventory/reorder) turns sales history into ranked suggestions with plain explanations (sells about X a day, Y days left) — suggestions only, nothing is ordered automatically. Approving a suggestion drafts a purchase order and prepares the supplier message. Try it approves a demo reorder and shows the message — it is never sent anywhere.",
    route: "/demo",
    highlight: "[data-demo=\"try-reorder\"]",
    task: { id: "approve-a-reorder", label: "Approve a reorder suggestion", check: "reorderApproved" },
  },
  {
    id: "report",
    title: "Open a report",
    body:
      "Real reports live at /inventory/reports (sales, GST, cash, stock), with a quick overview on /dashboard. Try it opens the demo shift summary built from the seeded sales plus anything you sold above.",
    route: "/demo",
    highlight: "[data-demo=\"try-report\"]",
    task: { id: "open-a-report", label: "Open a report", check: "reportOpened" },
  },
];
