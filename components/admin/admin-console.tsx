"use client";

import { useRef, useState } from "react";
import { AdminShell, type AdminTab } from "./admin-shell";
import { ThemesPage } from "./themes-page";
import { ProductEditModal } from "./product-edit-modal";
import { OverviewCharts } from "./overview-charts";
import { SettingsWorkspace } from "./settings-workspace";
import { AdminAccount } from "./admin-account";
import { AdminSecurity } from "./admin-security";
import { PushToggle } from "@/components/pwa/push-toggle";
import { useApi, apiRequest } from "@/hooks/useApi";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/states";
import { formatPaise } from "@/lib/money";
import { STATUS_LABELS } from "@/lib/domain/order-state";
import type {
  AuditLog,
  BlockedPhone,
  Category,
  Hostel,
  Order,
  OrderStatus,
  Product,
  PublicEmployee,
  Referral,
  ReferralUse,
} from "@/types";

type Overview = {
  todayOrders: number; todayRevenuePaise: number; deliveredOrders: number;
  cashCollectedPaise: number; pendingOrders: number; pendingPayments: number; activeOrders: number;
  pendingPrescriptions: number; lateOrders: number; employees: number;
  lateOrderList: { id: string; ref: string; hostelId: string; status: string; etaDueAt: string; minutesLate: number }[];
  failedNotifications: number; orderingOpen: boolean;
  lowStock?: { id: string; slug: string; name: string; stockQty: number }[];
  codCashSummary?: {
    expectedPaise: number; countedPaise: number; variancePaise: number; deliveredCodCount: number;
    byEmployee: { employeeId: string | null; name: string; expectedPaise: number; countedPaise: number; variancePaise: number; deliveredCount: number }[];
  };
  recentOrders: { id: string; ref: string; status: string; total: number; hostelId: string; createdAt: string }[];
};
type RxRow = {
  id: string; status: string; ref: string | null; customerName: string | null;
  hostelId: string | null; total: number | null; createdAt: string; reviewNotes: string | null;
  minutesWaiting: number; overdue: boolean; minutesOverdue: number; dueAt: string | null;
};
type RxData = { prescriptions: RxRow[]; slaMinutes: number; overdueCount: number };
type OrdersData = {
  orders: Order[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
};
type Report = {
  days: number; totalOrders: number; grossPaise: number; cashCollectedPaise: number;
  delivered: number; cancelled: number; byHostel: Record<string, number>;
  byDay: [string, { orders: number; revenue: number }][];
  topProducts: { name: string; qty: number; revenue: number }[];
  notificationFailures: number;
};

const input = "h-11 rounded-lg border border-line bg-surface2 px-2.5 text-[13px] outline-none focus:border-accent sm:px-2 sm:text-sm";

/**
 * Double-submit guard (F4-3): while one console mutation is in flight,
 * further mutation calls from the same tab are dropped. Buttons may stay
 * visually enabled; the second request never fires.
 */
function useMutationGuard() {
  const busyRef = useRef(false);
  const run = async (fn: () => Promise<void>) => {
    if (busyRef.current) return;
    busyRef.current = true;
    try {
      await fn();
    } finally {
      busyRef.current = false;
    }
  };
  return run;
}

function Panel({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section className="overflow-hidden rounded-xl border border-line bg-surface shadow-[0_1px_0_0_rgb(255_255_255/0.03)_inset] sm:rounded-2xl">
      <div className="border-b border-line/70 px-3 py-2.5 sm:px-4 sm:py-3">
        <h2 className="font-display text-sm font-semibold tracking-tight sm:text-base">{title}</h2>
        {hint ? <p className="mt-0.5 text-[10px] leading-snug text-muted sm:text-[11px]">{hint}</p> : null}
      </div>
      <div className="p-3 sm:p-4">{children}</div>
    </section>
  );
}

function Notice({ message }: { message: string | null }) {
  if (!message) return null;
  return <p className="mb-2.5 rounded-lg border border-accent/40 bg-accent/10 px-2.5 py-1.5 text-[12px] text-accent sm:mb-3 sm:px-3 sm:py-2 sm:text-sm">{message}</p>;
}

export function AdminConsole({ name }: { name: string }) {
  const [tab, setTab] = useState<AdminTab>("overview");
  return (
    <AdminShell name={name} tab={tab} onTab={setTab}>
      <div key={tab} className="admin-fade-in flex flex-col gap-2.5 sm:gap-4">
        {tab === "overview" ? <OverviewTab /> : null}
        {tab === "products" ? <ProductsTab /> : null}
        {tab === "categories" ? <CategoriesTab /> : null}
        {tab === "orders" ? <OrdersTab /> : null}
        {tab === "prescriptions" ? <PrescriptionsTab /> : null}
        {tab === "employees" ? <EmployeesTab /> : null}
        {tab === "hostels" ? <HostelsTab /> : null}
        {tab === "settings" ? <SettingsWorkspace onOpenThemes={() => setTab("themes")} /> : null}
        {tab === "themes" ? <ThemesPage /> : null}
        {tab === "reports" ? <ReportsTab /> : null}
        {tab === "blocked" ? <BlockedTab /> : null}
        {tab === "referrals" ? <ReferralsTab /> : null}
        {tab === "push" ? <PushTab /> : null}
        {tab === "audit" ? <AuditTab /> : null}
        {tab === "account" ? <AdminAccount /> : null}
        {tab === "security" ? <AdminSecurity /> : null}
      </div>
    </AdminShell>
  );
}

// --------------------------------------------------------------- overview ---
function OverviewTab() {
  const { data, loading, error, reload } = useApi<Overview>("/api/admin/overview");
  const report = useApi<Report>("/api/admin/reports?days=7");
  if (loading && !data) return <Skeleton className="h-64 w-full" />;
  if (error) return <ErrorState body={error} onRetry={() => void reload()} />;
  if (!data) return null;

  const lowStock = data.lowStock ?? [];
  const cash = data.codCashSummary;
  const varianceLabel = (paise: number) =>
    paise === 0 ? "matches expected" : paise < 0 ? `${formatPaise(-paise)} short` : `${formatPaise(paise)} over`;

  return (
    <div className="flex flex-col gap-2.5 sm:gap-4">
      <OverviewCharts overview={data} report={report.data} />
      {lowStock.length > 0 ? (
        <Panel title={`Running low (${lowStock.length})`} hint="Products at 5 or fewer units, excluding archived items.">
          <ul className="flex flex-col gap-1.5">
            {lowStock.map((product) => (
              <li key={product.id} className="flex items-center justify-between gap-2 rounded-lg border border-line bg-surface2/40 px-2.5 py-1.5 text-[12px] sm:text-[13px]">
                <span className="min-w-0 truncate font-medium">{product.name}</span>
                <Badge tone={product.stockQty === 0 ? "coral" : "neutral"}>{product.stockQty} left</Badge>
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}
      {cash ? (
        <Panel
          title="COD cash-up"
          hint="Delivered cash orders: order totals expected in the till vs cash counted as collected."
        >
          <div className="flex flex-col gap-2 text-[12px] sm:text-[13px]">
            <p>
              Expected <span className="font-mono font-semibold">{formatPaise(cash.expectedPaise)}</span>
              {" · "}counted <span className="font-mono font-semibold">{formatPaise(cash.countedPaise)}</span>
              {" · "}variance <span className="font-mono font-semibold">{varianceLabel(cash.variancePaise)}</span>
              <span className="text-muted"> ({cash.deliveredCodCount} delivered COD orders)</span>
            </p>
            {cash.byEmployee.length > 1 ? (
              <ul className="flex flex-col gap-1">
                {cash.byEmployee.map((row) => (
                  <li key={row.employeeId ?? "shop"} className="flex flex-wrap items-center gap-1.5 rounded-lg border border-line bg-surface2/40 px-2.5 py-1.5">
                    <span className="font-medium">{row.name}</span>
                    <span className="font-mono text-muted">expected {formatPaise(row.expectedPaise)}</span>
                    <span className="font-mono text-muted">counted {formatPaise(row.countedPaise)}</span>
                    <Badge tone={row.variancePaise === 0 ? "mint" : "coral"}>{varianceLabel(row.variancePaise)}</Badge>
                    <span className="text-muted">({row.deliveredCount})</span>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        </Panel>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------- products ---
type Catalog = { products: Product[]; categories: { id: string; name: string }[] };

function ProductsTab() {
  const { data, loading, error, reload } = useApi<Catalog>("/api/admin/products");
  const [message, setMessage] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<Product | null>(null);
  const [group, setGroup] = useState("all");
  const [search, setSearch] = useState("");

  if (loading && !data) return <Skeleton className="h-64 w-full" />;
  if (error) return <ErrorState body={error} onRetry={() => void reload()} />;
  if (!data) return null;

  const visible = data.products.filter((product) => {
    if (group !== "all" && product.categoryId !== group) return false;
    if (!search.trim()) return true;
    const needle = search.trim().toLowerCase();
    const category = data.categories.find((item) => item.id === product.categoryId)?.name ?? "";
    return `${product.name} ${category} ${product.unit}`.toLowerCase().includes(needle);
  });
  const countFor = (id: string) =>
    id === "all" ? data.products.length : data.products.filter((p) => p.categoryId === id).length;

  return (
    <div className="flex flex-col gap-2.5 sm:gap-4">
      <Notice message={message} />
      <div className="flex justify-end"><Button size="sm" onClick={() => setAdding((v) => !v)}>{adding ? "Close form" : "Add product"}</Button></div>
      {adding ? (
        <AddProduct categories={data.categories} onDone={(text) => { setMessage(text); setAdding(false); void reload(); }} />
      ) : null}

      <StockPasteImport
        products={data.products}
        onDone={(text) => { setMessage(text); void reload(); }}
      />

      <div className="no-scrollbar flex gap-1.5 overflow-x-auto pb-1 sm:gap-2">
        <button
          type="button"
          onClick={() => setGroup("all")}
          className={`shrink-0 inline-flex min-h-11 items-center rounded-full border px-2.5 py-1 text-[11px] font-medium sm:px-3 sm:py-1.5 sm:text-xs ${group === "all" ? "border-text bg-text text-bg" : "border-line bg-surface text-muted"}`}
        >
          All ({countFor("all")})
        </button>
        {data.categories.map((category) => (
          <button
            key={category.id}
            type="button"
            onClick={() => setGroup(category.id)}
            className={`shrink-0 inline-flex min-h-11 items-center rounded-full border px-2.5 py-1 text-[11px] font-medium sm:px-3 sm:py-1.5 sm:text-xs ${group === category.id ? "border-text bg-text text-bg" : "border-line bg-surface text-muted"}`}
          >
            {category.name} ({countFor(category.id)})
          </button>
        ))}
      </div>

      <input
        value={search}
        onChange={(event) => setSearch(event.target.value)}
        placeholder="Search a product to edit…"
        aria-label="Search products to edit"
        className={input}
      />

      <Panel title={`Products (${visible.length})`} hint="Click any product to open a focused editor for price, MRP, stock, photo and availability.">
        <div className="flex flex-col gap-2">
          {visible.map((product) => (
            <ProductRow key={product.id} product={product} onEdit={() => setEditing(product)} />
          ))}
          {visible.length === 0 ? <p className="py-6 text-center text-sm text-muted">No products in this group.</p> : null}
        </div>
      </Panel>

      {editing ? (
        <ProductEditModal
          product={editing}
          categories={data.categories}
          onClose={() => setEditing(null)}
          onSaved={(text) => {
            setMessage(text);
            void reload();
          }}
        />
      ) : null}
    </div>
  );
}

function StockPasteImport({ products, onDone }: { products: Product[]; onDone: (text: string) => void }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<string[]>([]);

  const apply = async () => {
    const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    if (lines.length === 0) return;
    setBusy(true);
    const outcomes: string[] = [];
    let saved = 0;
    for (const line of lines) {
      const [rawKey, rawQty] = line.split(",").map((part) => part?.trim() ?? "");
      const qty = Number(rawQty);
      const product =
        products.find((item) => item.id === rawKey) ??
        products.find((item) => item.slug.toLowerCase() === rawKey.toLowerCase());
      if (!product) {
        outcomes.push(`Failed: ${line} — no product with that id or slug.`);
        continue;
      }
      if (!rawQty || !Number.isInteger(qty) || qty < 0) {
        outcomes.push(`Failed: ${line} — quantity must be a whole number of 0 or more.`);
        continue;
      }
      const result = await apiRequest(`/api/admin/products/${product.id}`, "PATCH", { stockQty: qty });
      if (result.ok) {
        saved += 1;
        outcomes.push(`Updated ${product.name} to ${qty}.`);
      } else {
        outcomes.push(`Failed: ${line} — ${result.message}`);
      }
    }
    setResults(outcomes);
    setBusy(false);
    onDone(saved > 0 ? `Stock import: ${saved} of ${lines.length} lines saved.` : "Stock import saved no lines. See per-line results below.");
  };

  return (
    <details className="overflow-hidden rounded-xl border border-line bg-surface shadow-[0_1px_0_0_rgb(255_255_255/0.03)_inset] sm:rounded-2xl">
      <summary className="cursor-pointer px-3 py-2.5 font-display text-sm font-semibold tracking-tight sm:px-4 sm:py-3 sm:text-base">
        Advanced: paste stock counts — one per line as product-id,quantity (or slug,quantity)
      </summary>
      <div className="border-t border-line/70 p-3 sm:p-4">
        <p className="mb-2 text-[10px] leading-snug text-muted sm:text-[11px]">
          One product per line as product-id,quantity or slug,quantity (e.g. product-slug,12). Each line is saved on its own.
        </p>
        <div className="flex flex-col gap-2">
          <textarea
            value={text}
            onChange={(event) => setText(event.target.value)}
            placeholder={"product-id,25\nanother-slug,0"}
            aria-label="Stock counts, one id or slug and quantity per line"
            rows={4}
            className="w-full rounded-lg border border-line bg-surface2 px-2.5 py-2 font-mono text-[12px] outline-none focus:border-accent sm:text-[13px]"
          />
          <div>
            <Button size="sm" disabled={busy || !text.trim()} onClick={() => void apply()}>
              {busy ? "Saving…" : "Save stock counts"}
            </Button>
          </div>
          {results.length > 0 ? (
            <ul className="flex flex-col gap-0.5 text-[11px] sm:text-xs" aria-live="polite">
              {results.map((line, index) => (
                <li key={index} className={line.startsWith("Failed") ? "text-coral" : "text-muted"}>{line}</li>
              ))}
            </ul>
          ) : null}
        </div>
      </div>
    </details>
  );
}

type UploadPayload = {
  ok?: boolean;
  data?: { url?: string };
  error?: { message?: string };
};

function AddProduct({ categories, onDone }: { categories: { id: string; name: string }[]; onDone: (msg: string) => void }) {
  const [form, setForm] = useState({
    name: "", categoryId: categories[0]?.id ?? "", description: "", price: "", mrp: "",
    unit: "", stockQty: "10", inStock: true, rxRequired: false, isBestseller: false,
  });
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (!form.categoryId) {
      onDone("Choose a category before saving the product.");
      return;
    }
    // No silent blank->0 coercion (F4-4): every numeric field must be typed.
    if (!form.name.trim()) {
      onDone("Enter the product name.");
      return;
    }
    if (!form.price.trim() || Number.isNaN(Number(form.price))) {
      onDone("Enter the selling price.");
      return;
    }
    if (!form.mrp.trim() || Number.isNaN(Number(form.mrp))) {
      onDone("Enter the MRP.");
      return;
    }
    if (!form.stockQty.trim() || Number.isNaN(Number(form.stockQty)) || Number(form.stockQty) < 0) {
      onDone("Enter the starting stock quantity (0 only if you truly have none).");
      return;
    }
    setBusy(true);
    const result = await apiRequest<{ product: Product }>("/api/admin/products", "POST", {
      ...form,
      price: Math.round(Number(form.price) * 100),
      mrp: Math.round(Number(form.mrp) * 100),
      stockQty: Number(form.stockQty),
    });
    if (!result.ok) {
      setBusy(false);
      onDone(result.message);
      return;
    }

    const product = result.data.product;
    let message = `Added ${product.name}.`;
    if (imageFile) {
      try {
        const body = new FormData();
        body.append("file", imageFile);
        body.append("slug", product.slug);
        const response = await fetch("/api/admin/uploads/product-image", { method: "POST", body });
        let payload: UploadPayload | null = null;
        try {
          payload = (await response.json()) as UploadPayload;
        } catch {
          payload = null;
        }
        if (!response.ok || !payload?.ok || !payload.data?.url) {
          throw new Error(payload?.error?.message ?? "The photo could not be uploaded.");
        }
        const patched = await apiRequest<{ product: Product }>(
          `/api/admin/products/${product.id}`,
          "PATCH",
          { imageUrl: payload.data.url },
        );
        if (!patched.ok) throw new Error(patched.message);
        message = `Added ${product.name} with its photo.`;
      } catch (caught) {
        const reason = caught instanceof Error ? caught.message : "The photo could not be uploaded.";
        message = `Added ${product.name}, but its photo was not saved: ${reason} Open the product to try again.`;
      }
    }
    setBusy(false);
    onDone(message);
  };

  const set = (key: keyof typeof form, value: string | boolean) => setForm((current) => ({ ...current, [key]: value }));

  return (
    <div className="grid gap-2 rounded-xl border border-line bg-surface p-2.5 sm:grid-cols-2 sm:p-3">
      <input className={input} placeholder="Product name" value={form.name} onChange={(e) => set("name", e.target.value)} />
      <select className={input} value={form.categoryId} onChange={(e) => set("categoryId", e.target.value)} disabled={categories.length === 0}>
        {categories.length === 0 ? <option value="">Add a category first</option> : null}
        {categories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}
      </select>
      <input className={input} placeholder="Description" value={form.description} onChange={(e) => set("description", e.target.value)} />
      <input className={input} placeholder="Unit (e.g. strip of 10)" value={form.unit} onChange={(e) => set("unit", e.target.value)} />
      <input className={input} type="number" step="0.01" placeholder="Price ₹" value={form.price} onChange={(e) => set("price", e.target.value)} />
      <input className={input} type="number" step="0.01" placeholder="MRP ₹" value={form.mrp} onChange={(e) => set("mrp", e.target.value)} />
      <input className={input} type="number" placeholder="Stock" value={form.stockQty} onChange={(e) => set("stockQty", e.target.value)} />
      <label className="flex items-center gap-2 text-[11px] sm:text-xs">
        <input type="checkbox" checked={form.inStock} onChange={(e) => set("inStock", e.target.checked)} /> In stock
      </label>
      <label className="flex items-center gap-2 text-[11px] sm:text-xs">
        <input type="checkbox" checked={form.rxRequired} onChange={(e) => set("rxRequired", e.target.checked)} /> Prescription required
      </label>
      <label className="flex items-center gap-2 text-[11px] sm:text-xs">
        <input type="checkbox" checked={form.isBestseller} onChange={(e) => set("isBestseller", e.target.checked)} /> Bestseller
      </label>
      <label className="text-[11px] sm:col-span-2 sm:text-xs">
        Photo (optional)
        <input
          type="file"
          accept="image/jpeg,image/png,image/webp"
          disabled={busy}
          onChange={(event) => setImageFile(event.target.files?.[0] ?? null)}
          className="mt-1 block w-full text-[11px] text-muted file:mr-2 file:rounded-md file:border file:border-line file:bg-surface2 file:px-2 file:py-1 file:text-[11px] file:text-text"
        />
        {imageFile ? <span className="mt-1 block truncate text-[10px] text-muted">{imageFile.name}</span> : null}
      </label>
      <Button
        size="sm"
        disabled={busy || !form.name || !form.price || !form.mrp || !form.categoryId}
        onClick={() => void submit()}
      >
        {busy ? "Saving…" : "Save product"}
      </Button>
    </div>
  );
}

function ProductRow({ product, onEdit }: { product: Product; onEdit: () => void }) {
  const discount = product.mrp > product.price ? Math.round(((product.mrp - product.price) / product.mrp) * 100) : 0;
  return (
    <div
      role="button"
      tabIndex={0}
      aria-label={`Edit ${product.name}`}
      onClick={onEdit}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onEdit();
        }
      }}
      className="group flex cursor-pointer flex-wrap items-center gap-2 rounded-lg border border-line bg-surface2/40 p-2 transition hover:border-accent/35 hover:bg-surface2 focus-visible:border-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/20 sm:rounded-xl"
    >
      {product.imageUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={product.imageUrl}
          alt=""
          className="h-9 w-9 shrink-0 rounded-md border border-line object-contain sm:h-11 sm:w-11 sm:rounded-lg"
        />
      ) : (
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-md border border-line bg-surface text-[9px] text-muted sm:h-11 sm:w-11 sm:rounded-lg sm:text-[10px]">No photo</span>
      )}
      <div className="min-w-0 flex-1 sm:min-w-[140px]">
        <p className="truncate text-[13px] font-semibold sm:text-sm">{product.name}</p>
        <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10px] text-muted sm:text-[11px]">
          <span className="font-mono font-medium text-text">{formatPaise(product.price)}</span>
          {discount > 0 ? (
            <span className="line-through">{formatPaise(product.mrp)}</span>
          ) : null}
          <span>· {product.unit}</span>
          <span>· {product.inStock && product.stockQty > 0 ? `${product.stockQty} in stock` : "Out of stock"}</span>
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-1 sm:gap-1.5">
        {discount > 0 ? <Badge tone="coral">{discount}% off</Badge> : null}
        {product.isBestseller ? <Badge tone="mint">Bestseller</Badge> : null}
        {product.rxRequired ? <Badge tone="pine">Rx</Badge> : null}
        {product.archived ? <Badge tone="neutral">Archived</Badge> : null}
        {!product.inStock || product.stockQty === 0 ? <Badge tone="coral">Out of stock</Badge> : null}
      </div>
      <Button size="sm" variant="outline" onClick={onEdit} className="ml-auto px-2.5 text-[12px] sm:px-3 sm:text-sm">
        Edit
      </Button>
    </div>
  );
}

// ------------------------------------------------------------------ orders ---
const ADMIN_NEXT_STEP: Partial<Record<OrderStatus, { action: string; label: string }>> = {
  placed: { action: "accept", label: "Accept" },
  accepted: { action: "packing", label: "Start packing" },
  packing: { action: "out_for_delivery", label: "Out for delivery" },
  out_for_delivery: { action: "arrived", label: "Arrived" },
  arrived: { action: "delivered", label: "Mark delivered" },
};

function AdminAdvanceButton({
  order,
  onAdvance,
}: {
  order: Order;
  onAdvance: (id: string, action: string, label: string, cashCollectedPaise?: number) => void;
}) {
  const [countedRupees, setCountedRupees] = useState("");
  const step = ADMIN_NEXT_STEP[order.status];
  if (!step) return null;
  // A COD delivery needs the cash actually counted into the till, typed in
  // explicitly — never silently defaulted to the order total from this UI.
  const needsCashCount =
    step.action === "delivered" && order.paymentMode === "cod" && order.paymentStatus === "cod_due";
  const countedPaise = Math.round(Number(countedRupees) * 100);
  const cashValid =
    countedRupees.trim() !== "" && Number.isFinite(countedPaise) && countedPaise >= 0 &&
    Math.abs(Number(countedRupees) * 100 - countedPaise) < 0.001;
  return (
    <div className="flex flex-col gap-1.5">
      {needsCashCount ? (
        <input
          className={`${input} w-44`}
          type="number"
          inputMode="decimal"
          min="0"
          step="0.01"
          placeholder={`Counted cash ₹ (order ${formatPaise(order.total)})`}
          aria-label={`Counted cash in rupees for order ${order.ref}`}
          value={countedRupees}
          onChange={(event) => setCountedRupees(event.target.value)}
        />
      ) : null}
      <Button
        size="sm"
        disabled={needsCashCount && !cashValid}
        onClick={() => onAdvance(order.id, step.action, step.label, needsCashCount ? countedPaise : undefined)}
      >
        {step.label}
      </Button>
    </div>
  );
}

function phoneKey(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  return digits.length >= 10 ? digits.slice(-10) : digits;
}

/** Derived from the orders already loaded on this page; no extra collection. */
function phoneFlags(orders: Order[], order: Order): { firstTime: boolean; priorCancelled: number } {
  const key = phoneKey(order.customerPhone);
  const at = Date.parse(order.createdAt);
  const earlier = orders.filter(
    (other) =>
      other.id !== order.id &&
      phoneKey(other.customerPhone) === key &&
      Date.parse(other.createdAt) < at,
  );
  return {
    firstTime: earlier.length === 0,
    priorCancelled: earlier.filter((item) => item.status === "cancelled" || item.status === "rejected").length,
  };
}

function PhoneFlagBadges({ firstTime, priorCancelled }: { firstTime: boolean; priorCancelled: number }) {
  return (
    <span className="flex flex-wrap gap-1">
      {firstTime ? <Badge tone="neutral">New number</Badge> : null}
      {priorCancelled > 0 ? (
        <Badge tone="coral">{priorCancelled} prior cancelled</Badge>
      ) : null}
    </span>
  );
}

function OrderCancelControl({
  expanded,
  reasonValue,
  onExpand,
  onClose,
  onReasonChange,
  onConfirm,
}: {
  expanded: boolean;
  reasonValue: string;
  onExpand: () => void;
  onClose: () => void;
  onReasonChange: (value: string) => void;
  onConfirm: () => void;
}) {
  if (!expanded) {
    return (
      <button
        type="button"
        onClick={onExpand}
        className="inline-flex min-h-11 items-center px-2 text-[11px] font-medium text-muted underline underline-offset-2 hover:text-coral sm:text-xs"
      >
        Cancel order
      </button>
    );
  }
  return (
    <div className="flex w-full flex-wrap gap-1.5">
      <input
        className={`${input} min-w-0 flex-1`}
        placeholder="Cancellation reason"
        aria-label="Cancellation reason"
        value={reasonValue}
        onChange={(e) => onReasonChange(e.target.value)}
      />
      <Button size="sm" variant="outline" disabled={reasonValue.length < 3} onClick={onConfirm}>
        Confirm
      </Button>
      <Button size="sm" variant="ghost" onClick={onClose}>
        Cancel
      </Button>
    </div>
  );
}

function OrdersTab() {
  const [status, setStatus] = useState("");
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const params = new URLSearchParams({ page: String(page) });
  if (status) params.set("status", status);
  if (query) params.set("q", query);
  const { data, loading, error, reload } = useApi<OrdersData>(`/api/admin/orders?${params.toString()}`);
  const [reason, setReason] = useState<Record<string, string>>({});
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [overrideNotes, setOverrideNotes] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string | null>(null);
  const runMutation = useMutationGuard();

  const applySearch = () => {
    setQuery(search.trim());
    setPage(1);
  };

  const cancel = async (id: string) =>
    runMutation(async () => {
      const result = await apiRequest(`/api/admin/orders/${id}/cancel`, "POST", { reason: reason[id] });
      setMessage(result.ok ? "Order cancelled." : result.message);
      void reload();
    });

  const advance = async (id: string, action: string, label: string, cashCollectedPaise?: number) =>
    runMutation(async () => {
      const result = await apiRequest(`/api/admin/orders/${id}/status`, "POST", {
        action,
        ...(cashCollectedPaise !== undefined ? { cashCollectedPaise } : {}),
      });
      setMessage(result.ok ? `Order marked ${label.toLowerCase()}.` : result.message);
      void reload();
    });

  const overrideCode = async (id: string) =>
    runMutation(async () => {
      const result = await apiRequest(`/api/admin/orders/${id}/override`, "POST", {
        reason: overrideNotes[id],
      });
      setMessage(result.ok ? "Code override recorded; staff can now deliver." : result.message);
      void reload();
    });

  return (
    <div className="flex flex-col gap-2.5 sm:gap-4">
      <Notice message={message} />
      <div className="flex flex-col gap-2 sm:flex-row">
        <select
          className={`${input} sm:w-56`}
          value={status}
          onChange={(e) => {
            setStatus(e.target.value);
            setPage(1);
          }}
        >
          <option value="">All statuses</option>
          {Object.entries(STATUS_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
        <div className="flex min-w-0 flex-1 gap-2">
          <input
            className={`${input} min-w-0 flex-1`}
            placeholder="Search ref, customer, phone, hostel or item…"
            aria-label="Search orders"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") applySearch();
            }}
          />
          <Button size="sm" variant="outline" onClick={applySearch}>Search</Button>
        </div>
      </div>
      <Panel
        title={`Orders (${data?.total ?? 0})`}
        hint="Move orders through delivery here, and add a reason if you cancel one."
      >
        {loading && !data ? <Skeleton className="h-32 w-full" /> : error ? <ErrorState body={error} /> :
          !data || data.orders.length === 0 ? <EmptyState title="No orders" body="No orders match this filter." /> : (
            <>
              <div className="hidden overflow-x-auto md:block">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-line text-[9px] uppercase tracking-wide text-muted">
                      <th className="px-2 py-2 font-medium">Order</th>
                      <th className="px-2 py-2 font-medium">Customer</th>
                      <th className="px-2 py-2 font-medium">Hostel</th>
                      <th className="px-2 py-2 font-medium">Status</th>
                      <th className="px-2 py-2 font-medium">Payment</th>
                      <th className="px-2 py-2 text-right font-medium">Total</th>
                      <th className="px-2 py-2 font-medium">Items</th>
                      <th className="px-2 py-2 font-medium">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.orders.map((order) => (
                      <tr key={order.id} className="border-b border-line/70 last:border-0 hover:bg-surface2/50">
                        <td className="whitespace-nowrap px-2 py-2 font-mono font-medium">{order.ref}</td>
                        <td className="px-2 py-2">
                          <span className="block font-medium text-text">{order.customerName}</span>
                          <span className="block font-mono text-muted">{order.customerPhone}</span>
                          <PhoneFlagBadges {...phoneFlags(data.orders, order)} />
                        </td>
                        <td className="px-2 py-2 text-muted">{order.hostelId}</td>
                        <td className="px-2 py-2"><Badge tone="neutral">{STATUS_LABELS[order.status]}</Badge></td>
                        <td className="px-2 py-2">
                          <Badge tone={order.paymentStatus === "paid" ? "mint" : "neutral"}>
                            {order.paymentStatus === "paid"
                              ? "Cash collected"
                              : order.paymentStatus === "refunded"
                                ? "Refunded"
                                : "COD"}
                          </Badge>
                        </td>
                        <td className="whitespace-nowrap px-2 py-2 text-right font-mono">{formatPaise(order.total)}</td>
                        <td className="px-2 py-2 text-muted">
                          <span
                            className="block max-w-[16rem] truncate"
                            title={order.items.map((item) => `${item.qty}× ${item.name}`).join(", ")}
                          >
                            {order.items.map((item) => `${item.qty}× ${item.name}`).join(", ")}
                          </span>
                        </td>
                        <td className="px-2 py-2">
                          <div className="flex min-w-[13rem] flex-col items-start gap-1.5">
                            <AdminAdvanceButton order={order} onAdvance={advance} />
                            {order.status === "arrived" ? (
                              <div className="flex w-full flex-wrap gap-1.5 rounded-lg bg-surface2 p-1.5">
                                <input className={`${input} min-w-[10rem] flex-1`} placeholder="Reason for code override" value={overrideNotes[order.id] ?? ""} onChange={(e) => setOverrideNotes((n) => ({ ...n, [order.id]: e.target.value }))} />
                                <Button size="sm" variant="outline" disabled={(overrideNotes[order.id] ?? "").length < 3} onClick={() => void overrideCode(order.id)}>
                                  Override code
                                </Button>
                              </div>
                            ) : null}
                            {!["delivered", "cancelled", "rejected"].includes(order.status) ? (
                              <OrderCancelControl
                                expanded={cancellingId === order.id}
                                reasonValue={reason[order.id] ?? ""}
                                onExpand={() => setCancellingId(order.id)}
                                onClose={() => setCancellingId(null)}
                                onReasonChange={(value) => setReason((r) => ({ ...r, [order.id]: value }))}
                                onConfirm={() => {
                                  void cancel(order.id);
                                  setCancellingId(null);
                                }}
                              />
                            ) : null}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="flex flex-col gap-2 md:hidden">
                {data.orders.map((order) => (
                  <div key={order.id} className="flex flex-col gap-1.5 rounded-lg border border-line p-2.5">
                    <div className="flex flex-wrap items-center gap-1.5 text-[13px]">
                      <span className="font-mono font-semibold">{order.ref}</span>
                      <span className="text-muted">{order.hostelId}</span>
                      <Badge tone="neutral">{STATUS_LABELS[order.status]}</Badge>
                      <Badge tone={order.paymentStatus === "paid" ? "mint" : "neutral"}>
                        {order.paymentStatus === "paid"
                          ? "Cash collected"
                          : order.paymentStatus === "refunded"
                            ? "Refunded"
                            : "COD"}
                      </Badge>
                      <span className="ml-auto font-mono">{formatPaise(order.total)}</span>
                    </div>
                    <p className="text-[11px]">
                      <span className="font-medium">{order.customerName}</span>
                      <span className="ml-2 font-mono text-muted">{order.customerPhone}</span>
                    </p>
                    <PhoneFlagBadges {...phoneFlags(data.orders, order)} />
                    <p className="text-[11px] text-muted">{order.items.map((item) => `${item.qty}× ${item.name}`).join(", ")}</p>
                    <div className="flex flex-wrap gap-1.5">
                      <AdminAdvanceButton order={order} onAdvance={advance} />
                    </div>
                    {order.status === "arrived" ? (
                      <div className="flex flex-wrap gap-1.5 rounded-lg bg-surface2 p-2">
                        <input className={`${input} min-w-0 flex-1`} placeholder="Reason for code override" value={overrideNotes[order.id] ?? ""} onChange={(e) => setOverrideNotes((n) => ({ ...n, [order.id]: e.target.value }))} />
                        <Button size="sm" variant="outline" disabled={(overrideNotes[order.id] ?? "").length < 3} onClick={() => void overrideCode(order.id)}>
                          Override code
                        </Button>
                      </div>
                    ) : null}
                    {!["delivered", "cancelled", "rejected"].includes(order.status) ? (
                      <OrderCancelControl
                        expanded={cancellingId === order.id}
                        reasonValue={reason[order.id] ?? ""}
                        onExpand={() => setCancellingId(order.id)}
                        onClose={() => setCancellingId(null)}
                        onReasonChange={(value) => setReason((r) => ({ ...r, [order.id]: value }))}
                        onConfirm={() => {
                          void cancel(order.id);
                          setCancellingId(null);
                        }}
                      />
                    ) : null}
                  </div>
                ))}
              </div>
            </>
          )}
      </Panel>
    </div>
  );
}

// -------------------------------------------------------------- categories ---
function CategoriesTab() {
  const { data, loading, error, reload } = useApi<{ categories: Category[] }>("/api/admin/categories");
  const [message, setMessage] = useState<string | null>(null);
  const [name, setName] = useState("");
  const runMutation = useMutationGuard();

  const add = async () =>
    runMutation(async () => {
      const result = await apiRequest("/api/admin/categories", "POST", { name });
      setMessage(result.ok ? "Category added." : result.message);
      if (result.ok) { setName(""); void reload(); }
    });

  const save = async (id: string, patch: Partial<Category>) =>
    runMutation(async () => {
      const result = await apiRequest(`/api/admin/categories/${id}`, "PATCH", patch);
      setMessage(result.ok ? "Category saved." : result.message);
      if (result.ok) void reload();
    });

  const destroy = async (id: string, categoryName: string) => {
    if (!window.confirm(`Delete “${categoryName}”? Products must be moved first.`)) return;
    await runMutation(async () => {
      const result = await apiRequest(`/api/admin/categories/${id}`, "DELETE");
      setMessage(result.ok ? "Category deleted." : result.message);
      if (result.ok) void reload();
    });
  };

  return (
    <div className="flex flex-col gap-2.5 sm:gap-4">
      <Notice message={message} />
      <Panel title="Add a category" hint="Categories are the tabs customers browse on the shop sidebar.">
        <div className="flex flex-wrap gap-2">
          <input className={input} placeholder="Category name" value={name} onChange={(e) => setName(e.target.value)} />
          <Button size="sm" disabled={name.trim().length < 2} onClick={() => void add()}>Add</Button>
        </div>
      </Panel>
      <Panel title="Categories">
        {loading && !data ? <Skeleton className="h-32 w-full" /> : error ? <ErrorState body={error} /> : (
          <div className="flex flex-col gap-2">
            {data?.categories.map((category) => (
              <CategoryRow key={category.id} category={category} onSave={save} onDelete={destroy} />
            ))}
          </div>
        )}
      </Panel>
    </div>
  );
}

function CategoryRow({
  category,
  onSave,
  onDelete,
}: {
  category: Category;
  onSave: (id: string, patch: Partial<Category>) => void;
  onDelete: (id: string, name: string) => void;
}) {
  const [draft, setDraft] = useState(category);
  return (
    <div className="grid gap-2 rounded-lg border border-line p-2.5 sm:grid-cols-4 sm:p-3">
      <label className="text-xs sm:col-span-2">Name<input className={input} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} /></label>
      <label className="text-xs sm:col-span-2">Blurb<input className={input} value={draft.blurb} onChange={(e) => setDraft({ ...draft, blurb: e.target.value })} /></label>
      <label className="text-xs">Order<input className={input} type="number" value={draft.sortOrder} onChange={(e) => setDraft({ ...draft, sortOrder: Number(e.target.value) })} /></label>
      <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={draft.active} onChange={(e) => setDraft({ ...draft, active: e.target.checked })} /> Active</label>
      <div className="flex gap-2 sm:col-span-2">
        <Button size="sm" variant="outline" onClick={() => onSave(category.id, { name: draft.name, blurb: draft.blurb, sortOrder: draft.sortOrder, active: draft.active })}>Save</Button>
        <Button size="sm" variant="ghost" onClick={() => onDelete(category.id, category.name)}>Delete</Button>
      </div>
    </div>
  );
}

// ----------------------------------------------------------- prescriptions ---
function PrescriptionsTab() {
  const { data, loading, error, reload } = useApi<RxData>("/api/admin/prescriptions");
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string | null>(null);
  const runMutation = useMutationGuard();

  const review = async (id: string, status: "approved" | "rejected") =>
    runMutation(async () => {
      const result = await apiRequest(`/api/admin/prescriptions/${id}/review`, "POST", { status, notes: notes[id] });
      setMessage(result.ok ? `Prescription ${status}.` : result.message);
      void reload();
    });

  return (
    <div className="flex flex-col gap-2.5 sm:gap-4">
      <Notice message={message} />
      <Panel
        title="Prescription review"
        hint={`Approving moves the order into the staff queue; rejecting rejects the order. Review target: ${data?.slaMinutes ?? 15} minutes.`}
      >
        {data && data.overdueCount > 0 ? (
          <div className="mb-2 rounded-lg border border-coral/30 bg-coral/10 px-2.5 py-2 text-[11px] font-semibold text-coral sm:text-xs">
            {data.overdueCount} prescription{data.overdueCount === 1 ? "" : "s"} past the {data.slaMinutes}-minute review target.
          </div>
        ) : null}
        {loading && !data ? <Skeleton className="h-32 w-full" /> : error ? <ErrorState body={error} /> :
          !data || data.prescriptions.length === 0 ? <EmptyState title="Nothing to review" body="Prescription uploads will appear here." /> : (
            <div className="flex flex-col gap-2">
              {data.prescriptions.map((rx) => (
                <div key={rx.id} className="flex flex-col gap-2 rounded-lg border border-line p-2.5 sm:p-3">
                  <div className="flex flex-wrap items-center gap-1.5 text-[13px] sm:gap-2 sm:text-sm">
                    <span className="font-mono font-semibold">{rx.ref ?? "No order"}</span>
                    <span>{rx.customerName}</span>
                    <Badge tone={rx.status === "approved" ? "mint" : rx.status === "rejected" ? "coral" : "neutral"}>{rx.status}</Badge>
                    {rx.overdue ? <Badge tone="coral">{rx.minutesOverdue}m overdue</Badge> : null}
                    <span className="text-[11px] text-muted">{rx.minutesWaiting}m waiting</span>
                    <a
                      href={`/api/admin/prescriptions/${rx.id}/file`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[11px] font-semibold text-accent underline underline-offset-2 sm:text-xs"
                    >
                      View file
                    </a>
                    <span className="ml-auto text-[11px] text-muted sm:text-xs">{rx.hostelId ?? "—"}</span>
                  </div>
                  {rx.status === "pending" ? (
                    <div className="flex flex-wrap gap-1.5 sm:gap-2">
                      <input className={`${input} min-w-0 flex-1 sm:flex-none`} placeholder="Review note (optional)" value={notes[rx.id] ?? ""} onChange={(e) => setNotes((n) => ({ ...n, [rx.id]: e.target.value }))} />
                      <Button size="sm" onClick={() => void review(rx.id, "approved")}>Approve</Button>
                      <Button size="sm" variant="outline" onClick={() => void review(rx.id, "rejected")}>Reject</Button>
                    </div>
                  ) : <p className="text-[11px] text-muted sm:text-xs">{rx.reviewNotes ?? "Reviewed"}</p>}
                </div>
              ))}
            </div>
          )}
      </Panel>
    </div>
  );
}

// ---------------------------------------------------------------- employees ---
function EmployeesTab() {
  const { data, loading, error, reload } = useApi<{ employees: PublicEmployee[] }>("/api/admin/employees");
  const [form, setForm] = useState({ name: "", phone: "", whatsappNumber: "", pin: "" });
  const [message, setMessage] = useState<string | null>(null);
  const runMutation = useMutationGuard();

  const add = async () =>
    runMutation(async () => {
      const result = await apiRequest("/api/admin/employees", "POST", form);
      setMessage(result.ok ? "Staff account created." : result.message);
      if (result.ok) { setForm({ name: "", phone: "", whatsappNumber: "", pin: "" }); void reload(); }
    });

  const update = async (id: string, patch: { active?: boolean; pin?: string }) =>
    runMutation(async () => {
      const result = await apiRequest(`/api/admin/employees/${id}`, "PATCH", patch);
      setMessage(result.ok ? "Staff account updated." : result.message);
      void reload();
    });

  return (
    <div className="flex flex-col gap-2.5 sm:gap-4">
      <Notice message={message} />
      <Panel title="Add a delivery employee" hint="They sign in with this phone number and a 6-digit PIN.">
        <div className="grid gap-2 sm:grid-cols-2">
          <input className={input} placeholder="Name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          <input className={input} placeholder="10-digit phone" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value.replace(/\D/g, "").slice(0, 10) })} />
          <input className={input} placeholder="WhatsApp number with country code" value={form.whatsappNumber} onChange={(e) => setForm({ ...form, whatsappNumber: e.target.value.replace(/\D/g, "") })} />
          <input className={input} placeholder="6-digit PIN" value={form.pin} onChange={(e) => setForm({ ...form, pin: e.target.value.replace(/\D/g, "").slice(0, 6) })} />
          <Button size="sm" disabled={form.phone.length !== 10 || form.pin.length !== 6 || form.name.length < 2 || !form.whatsappNumber} onClick={() => void add()}>Create account</Button>
        </div>
      </Panel>
      <Panel title="Staff accounts">
        {loading && !data ? <Skeleton className="h-24 w-full" /> : error ? <ErrorState body={error} /> : (
          <div className="flex flex-col gap-2">
            {data?.employees.map((employee) => <EmployeeRow key={employee.id} employee={employee} onUpdate={update} />)}
          </div>
        )}
      </Panel>
    </div>
  );
}

function EmployeeRow({ employee, onUpdate }: { employee: PublicEmployee; onUpdate: (id: string, patch: { active?: boolean; pin?: string }) => void }) {
  const [pin, setPin] = useState("");
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg border border-line p-2.5 text-[13px] sm:p-3 sm:text-sm">
      <div className="min-w-[120px] flex-1">
        <p className="font-medium">{employee.name}</p>
        <p className="font-mono text-[11px] text-muted sm:text-xs">{employee.phone}</p>
      </div>
      <Badge tone={employee.active ? "mint" : "neutral"}>{employee.active ? "Active" : "Disabled"}</Badge>
      <input className={`${input} w-24 sm:w-28`} placeholder="New PIN" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 6))} />
      <Button size="sm" variant="outline" disabled={pin.length !== 6} onClick={() => { onUpdate(employee.id, { pin }); setPin(""); }}>Reset PIN</Button>
      <Button size="sm" variant="ghost" onClick={() => onUpdate(employee.id, { active: !employee.active })}>
        {employee.active ? "Disable" : "Enable"}
      </Button>
    </div>
  );
}

// ------------------------------------------------------------------ hostels ---
type NewHostelFormInput = {
  id: string;
  name: string;
  gender: Hostel["gender"];
  floors: number;
  roomMin: number;
  roomMax: number;
  roomDeliveryEnabled: boolean;
};

const EMPTY_HOSTEL_FORM: NewHostelFormInput = {
  id: "",
  name: "",
  gender: "boys",
  floors: 5,
  roomMin: 101,
  roomMax: 520,
  roomDeliveryEnabled: true,
};

function HostelsTab() {
  const { data, loading, error, reload } = useApi<{ hostels: Hostel[] }>("/api/admin/hostels");
  const [message, setMessage] = useState<string | null>(null);
  const runMutation = useMutationGuard();

  const save = async (id: string, patch: Partial<Hostel>) =>
    runMutation(async () => {
      const result = await apiRequest(`/api/admin/hostels/${id}`, "PATCH", patch);
      setMessage(result.ok ? "Hostel updated." : result.message);
      void reload();
    });

  const add = async (input: NewHostelFormInput): Promise<boolean> => {
    const result = await apiRequest<{ hostel: Hostel }>("/api/admin/hostels", "POST", input);
    setMessage(result.ok ? `Hostel ${result.data.hostel.id} added.` : result.message);
    if (result.ok) void reload();
    return result.ok;
  };

  const remove = async (id: string) =>
    runMutation(async () => {
      const result = await apiRequest<{ deleted: boolean }>(`/api/admin/hostels/${id}`, "DELETE");
      setMessage(result.ok ? `Hostel ${id} deleted.` : result.message);
      void reload();
    });

  const count = data?.hostels.length ?? 0;
  return (
    <div className="flex flex-col gap-2.5 sm:gap-4">
      <Notice message={message} />
      <Panel
        title="Delivery hostels"
        hint={`${count} hostel${count === 1 ? "" : "s"} configured. Room delivery follows each hostel's own rule.`}
      >
        <AddHostelForm onAdd={add} />
        {loading && !data ? <Skeleton className="h-40 w-full" /> : error ? <ErrorState body={error} /> : (
          <div className="flex max-h-[28rem] flex-col gap-2 overflow-y-auto overflow-x-hidden overscroll-contain pr-1">
            {data?.hostels.map((hostel) => (
              <HostelRow key={hostel.id} hostel={hostel} onSave={save} onDelete={remove} />
            ))}
            {data?.hostels.length === 0 ? <p className="text-sm text-muted">No hostels yet. Add one above.</p> : null}
          </div>
        )}
      </Panel>
    </div>
  );
}

function AddHostelForm({ onAdd }: { onAdd: (input: NewHostelFormInput) => Promise<boolean> }) {
  const [form, setForm] = useState<NewHostelFormInput>(EMPTY_HOSTEL_FORM);
  const [busy, setBusy] = useState(false);

  const valid =
    /^[A-Za-z0-9-]{1,12}$/.test(form.id.trim()) &&
    form.name.trim().length >= 2 &&
    form.name.trim().length <= 80 &&
    Number.isInteger(form.floors) &&
    form.floors >= 1 &&
    form.floors <= 12 &&
    Number.isInteger(form.roomMin) &&
    form.roomMin >= 1 &&
    form.roomMin <= 9999 &&
    Number.isInteger(form.roomMax) &&
    form.roomMax >= 1 &&
    form.roomMax <= 9999 &&
    form.roomMin <= form.roomMax;

  const submit = async () => {
    if (!valid || busy) return;
    setBusy(true);
    const added = await onAdd({ ...form, id: form.id.trim(), name: form.name.trim() });
    if (added) setForm(EMPTY_HOSTEL_FORM);
    setBusy(false);
  };

  return (
    <div className="mb-3 rounded-lg border border-line bg-surface2/40 p-2.5 sm:p-3">
      <p className="mb-2 text-[10px] font-semibold uppercase tracking-[0.16em] text-muted sm:text-[11px]">Add hostel</p>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-12">
        <label className="col-span-2 flex min-w-0 flex-col gap-1 text-[10px] text-muted sm:col-span-2 sm:text-[11px]">
          Short code
          <input className={`${input} w-full min-w-0`} placeholder="B5" maxLength={12} value={form.id} onChange={(e) => setForm({ ...form, id: e.target.value })} />
        </label>
        <label className="col-span-2 flex min-w-0 flex-col gap-1 text-[10px] text-muted sm:col-span-4 sm:text-[11px]">
          Name
          <input className={`${input} w-full min-w-0`} placeholder="Boys Hostel B5" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </label>
        <label className="col-span-1 flex min-w-0 flex-col gap-1 text-[10px] text-muted sm:col-span-2 sm:text-[11px]">
          Gender
          <select className={`${input} w-full min-w-0`} value={form.gender} onChange={(e) => setForm({ ...form, gender: e.target.value as Hostel["gender"] })}>
            <option value="boys">Boys</option>
            <option value="girls">Girls</option>
          </select>
        </label>
        <label className="col-span-1 flex min-w-0 flex-col gap-1 text-[10px] text-muted sm:col-span-2 sm:text-[11px]">
          Floors
          <input className={`${input} w-full min-w-0`} type="number" min={1} max={12} value={form.floors} onChange={(e) => setForm({ ...form, floors: Number(e.target.value) })} />
        </label>
        <label className="col-span-2 flex min-w-0 flex-col gap-1 text-[10px] text-muted sm:col-span-2 sm:text-[11px]">
          Rooms
          <span className="flex min-w-0 items-center gap-1">
            <input className={`${input} w-full min-w-0`} type="number" min={1} max={9999} aria-label="Minimum room" value={form.roomMin} onChange={(e) => setForm({ ...form, roomMin: Number(e.target.value) })} />
            <span aria-hidden="true">–</span>
            <input className={`${input} w-full min-w-0`} type="number" min={1} max={9999} aria-label="Maximum room" value={form.roomMax} onChange={(e) => setForm({ ...form, roomMax: Number(e.target.value) })} />
          </span>
        </label>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-1.5 text-[11px] sm:text-xs">
          <input type="checkbox" checked={form.roomDeliveryEnabled} onChange={(e) => setForm({ ...form, roomDeliveryEnabled: e.target.checked })} />
          Room delivery
        </label>
        <Button size="sm" className="ml-auto" disabled={!valid || busy} onClick={() => void submit()}>
          {busy ? "Adding…" : "Add hostel"}
        </Button>
      </div>
    </div>
  );
}

function HostelRow({
  hostel,
  onSave,
  onDelete,
}: {
  hostel: Hostel;
  onSave: (id: string, patch: Partial<Hostel>) => void;
  onDelete: (id: string) => Promise<void>;
}) {
  const [draft, setDraft] = useState(hostel);
  const set = (patch: Partial<Hostel>) => setDraft((current) => ({ ...current, ...patch }));
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2 rounded-lg border border-line p-2.5 text-[13px] sm:p-3 sm:text-sm">
      <div className="flex min-w-0 items-baseline gap-2">
        <span className="shrink-0 font-mono font-semibold">{hostel.id}</span>
        <span className="min-w-0 truncate text-[11px] text-muted sm:text-xs">{hostel.name}</span>
      </div>
      <label className="flex items-center gap-1 text-[11px] sm:text-xs"><input type="checkbox" checked={draft.roomDeliveryEnabled} onChange={(e) => set({ roomDeliveryEnabled: e.target.checked, defaultHandoff: e.target.checked ? "room" : "gate" })} /> Room door</label>
      <label className="flex items-center gap-1 text-[11px] sm:text-xs"><input type="checkbox" checked={draft.active} onChange={(e) => set({ active: e.target.checked })} /> Active</label>
      <label className="flex items-center gap-1 text-[11px] text-muted sm:text-xs">Floors<input className={`${input} w-12 sm:w-14`} type="number" value={draft.floors} onChange={(e) => set({ floors: Number(e.target.value) })} /></label>
      <label className="flex items-center gap-1 text-[11px] text-muted sm:text-xs">Rooms<input className={`${input} w-12 sm:w-16`} type="number" value={draft.roomMin} onChange={(e) => set({ roomMin: Number(e.target.value) })} />-<input className={`${input} w-12 sm:w-16`} type="number" value={draft.roomMax} onChange={(e) => set({ roomMax: Number(e.target.value) })} /></label>
      <div className="ml-auto flex flex-wrap items-center gap-1.5">
        <Button size="sm" variant="outline" onClick={() => onSave(hostel.id, { roomDeliveryEnabled: draft.roomDeliveryEnabled, defaultHandoff: draft.defaultHandoff, active: draft.active, floors: draft.floors, roomMin: draft.roomMin, roomMax: draft.roomMax })}>Save</Button>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            if (window.confirm(`Delete hostel ${hostel.id}? This cannot be undone. Hostels with orders are kept for order history.`)) {
              void onDelete(hostel.id);
            }
          }}
        >
          Delete
        </Button>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ reports ---
function ReportsTab() {
  const [days, setDays] = useState(30);
  const { data, loading, error, reload } = useApi<Report>(`/api/admin/reports?days=${days}`);
  if (loading && !data) return <Skeleton className="h-64 w-full" />;
  if (error) return <ErrorState body={error} onRetry={() => void reload()} />;
  if (!data) return null;

  const maxRevenue = Math.max(1, ...data.byDay.map(([, bucket]) => bucket.revenue));
  const hostelEntries = Object.entries(data.byHostel).sort((a, b) => b[1] - a[1]);
  const maxHostel = Math.max(1, ...hostelEntries.map(([, count]) => count));
  const maxProduct = Math.max(1, ...data.topProducts.map((item) => item.qty));
  const stats = [
    ["Orders", String(data.totalOrders), "mint"],
    ["Gross", formatPaise(data.grossPaise), "sky"],
    ["Delivered", String(data.delivered), "violet"],
    ["Cancelled", String(data.cancelled), "coral"],
    ["Cash collected", formatPaise(data.cashCollectedPaise), "mint"],
  ] as const;

  return (
    <div className="flex flex-col gap-2.5 sm:gap-4">
      <div className="flex flex-wrap items-end justify-between gap-2 rounded-xl border border-line bg-surface px-3 py-2.5 sm:gap-3 sm:rounded-2xl sm:px-4 sm:py-3">
        <div className="min-w-0">
          <p className="text-[9px] font-semibold uppercase tracking-[0.18em] text-muted sm:text-[10px]">Reporting period</p>
          <p className="mt-0.5 text-[12px] sm:text-sm">
            Last <strong>{data.days} days</strong> · {data.totalOrders} orders · {formatPaise(data.grossPaise)} gross
          </p>
        </div>
        <select className={`${input} w-auto`} value={days} onChange={(e) => setDays(Number(e.target.value))}>
          <option value={7}>Last 7 days</option>
          <option value={30}>Last 30 days</option>
          <option value={90}>Last 90 days</option>
        </select>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 sm:gap-3 xl:grid-cols-5">
        {stats.map(([label, value, tint]) => (
          <div key={label} className="relative overflow-hidden rounded-xl border border-line bg-surface p-2.5 sm:p-3">
            <span
              className="absolute inset-x-0 top-0 h-0.5"
              style={{ background: `var(--${tint === "sky" ? "sky" : tint})` }}
              aria-hidden="true"
            />
            <p className="text-[10px] text-muted sm:text-[11px]">{label}</p>
            <p className="mt-0.5 font-mono text-base font-semibold sm:mt-1 sm:text-lg">{value}</p>
          </div>
        ))}
      </div>

      <Panel title="Revenue by day" hint="Grey days have no recorded revenue. Hover a bar for the exact amount.">
        <div className="flex h-32 items-end gap-1 rounded-xl border border-line bg-surface2/40 px-2 pb-6 pt-4 sm:h-36 sm:gap-1.5">
          {data.byDay.map(([day, bucket]) => (
            <div key={day} className="group relative flex h-full flex-1 items-end justify-center" title={`${day}: ${formatPaise(bucket.revenue)} · ${bucket.orders} orders`}>
              <div
                className="w-full max-w-8 rounded-t-md bg-gradient-to-t from-mint/25 to-mint transition group-hover:brightness-125"
                style={{ height: `${Math.max(3, (bucket.revenue / maxRevenue) * 100)}%` }}
              />
              <span className="absolute -bottom-5 text-[9px] text-muted">{day.slice(8)}</span>
            </div>
          ))}
          {data.byDay.length === 0 ? <p className="m-auto text-sm text-muted">No orders in this period.</p> : null}
        </div>
      </Panel>

      <div className="grid gap-4 xl:grid-cols-2">
        <Panel title="Top products" hint="Ranked by units sold in this period.">
          {data.topProducts.length === 0 ? (
            <EmptyState title="No sales yet" body="Paid product sales will appear here." />
          ) : (
            <ol className="flex flex-col gap-3">
              {data.topProducts.slice(0, 8).map((item, index) => (
                <li key={item.name} className="text-xs">
                  <div className="mb-1 flex items-center gap-2">
                    <span className="grid h-4 w-4 place-items-center rounded bg-surface2 font-mono text-[9px] text-muted">{index + 1}</span>
                    <span className="min-w-0 flex-1 truncate font-medium">{item.name}</span>
                    <span className="text-muted">{item.qty} sold</span>
                    <span className="font-mono font-medium">{formatPaise(item.revenue)}</span>
                  </div>
                  <div className="h-1.5 overflow-hidden rounded-full bg-surface2">
                    <div className="h-full rounded-full bg-violet/80" style={{ width: `${Math.max(4, (item.qty / maxProduct) * 100)}%` }} />
                  </div>
                </li>
              ))}
            </ol>
          )}
        </Panel>

        <Panel title="Orders by hostel" hint="Grouped by hostel for the selected period.">
          {hostelEntries.length === 0 ? (
            <EmptyState title="No hostel activity" body="Orders will be grouped by hostel here." />
          ) : (
            <div className="flex flex-col gap-3">
              {hostelEntries.map(([hostel, count]) => (
                <div key={hostel} className="text-xs">
                  <div className="mb-1 flex items-center justify-between">
                    <span className="font-medium">{hostel}</span>
                    <span className="font-mono text-muted">{count} order{count === 1 ? "" : "s"}</span>
                  </div>
                  <div className="h-1.5 overflow-hidden rounded-full bg-surface2">
                    <div className="h-full rounded-full bg-sky/80" style={{ width: `${Math.max(4, (count / maxHostel) * 100)}%` }} />
                  </div>
                </div>
              ))}
            </div>
          )}
        </Panel>
      </div>

      {data.notificationFailures > 0 ? (
        <p className="rounded-xl border border-line bg-surface2 px-3 py-2 text-xs text-muted">
          {data.notificationFailures} notification failure{data.notificationFailures === 1 ? "" : "s"} in this period.
        </p>
      ) : null}
    </div>
  );
}

// ------------------------------------------------------------------ blocked ---
function BlockedTab() {
  const { data, loading, error, reload } = useApi<{ phones: BlockedPhone[] }>("/api/admin/blocked");
  const [phone, setPhone] = useState("");
  const [reason, setReason] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const runMutation = useMutationGuard();

  const submit = async (blocked: boolean) =>
    runMutation(async () => {
      const result = await apiRequest("/api/admin/blocked", "POST", { phone, blocked, reason });
      setMessage(result.ok ? (blocked ? "Number blocked." : "Number unblocked.") : result.message);
      if (result.ok) { setPhone(""); setReason(""); void reload(); }
    });

  return (
    <div className="flex flex-col gap-2.5 sm:gap-4">
      <Notice message={message} />
      <Panel title="Blocked mobile numbers" hint="Blocked numbers cannot place orders. No other customer data is stored.">
        <div className="mb-2.5 flex flex-wrap gap-2 sm:mb-3">
          <input className={`${input} w-full sm:w-auto`} placeholder="10-digit number" value={phone} onChange={(e) => setPhone(e.target.value.replace(/\D/g, "").slice(0, 10))} />
          <input className={`${input} w-full sm:w-auto`} placeholder="Reason" value={reason} onChange={(e) => setReason(e.target.value)} />
          <Button size="sm" disabled={phone.length !== 10} onClick={() => void submit(true)}>Block</Button>
          <Button size="sm" variant="outline" disabled={phone.length !== 10} onClick={() => void submit(false)}>Unblock</Button>
        </div>
        {loading && !data ? <Skeleton className="h-20 w-full" /> : error ? <ErrorState body={error} /> : (
          <ul className="flex flex-col gap-1 text-sm">
            {data?.phones.map((entry) => (
              <li key={entry.phone} className="flex justify-between rounded-lg bg-surface2 px-3 py-2">
                <span className="font-mono">{entry.phone}</span><span className="text-xs text-muted">{entry.reason}</span>
              </li>
            ))}
            {data?.phones.length === 0 ? <li className="text-muted">No blocked numbers.</li> : null}
          </ul>
        )}
      </Panel>
    </div>
  );
}

// ---------------------------------------------------------------- referrals ---
type ReferralData = {
  referrals: Referral[];
  uses: ReferralUse[];
  totalCreditPaise: number;
  totalDiscountPaise: number;
};

function ReferralsTab() {
  const { data, loading, error, reload } = useApi<ReferralData>("/api/admin/referrals");
  return (
    <div className="flex flex-col gap-2.5 sm:gap-4">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 sm:gap-3">
        {[
          ["Codes issued", String(data?.referrals.length ?? 0)],
          ["Successful referrals", String(data?.uses.length ?? 0)],
          ["Credit outstanding", formatPaise(data?.totalCreditPaise ?? 0)],
          ["Discount given", formatPaise(data?.totalDiscountPaise ?? 0)],
        ].map(([label, value]) => (
          <div key={label} className="rounded-xl border border-line bg-surface p-2.5 sm:p-3">
            <p className="text-[10px] text-muted sm:text-xs">{label}</p>
            <p className="mt-0.5 font-mono text-base font-semibold sm:mt-1 sm:text-lg">{value}</p>
          </div>
        ))}
      </div>
      <Panel title="Referral codes" hint="Codes are created on a customer's first order. Credit is earned when a friend's order is delivered.">
        {loading && !data ? <Skeleton className="h-40 w-full" /> : error ? <ErrorState body={error} onRetry={() => void reload()} /> : (
          <div className="flex flex-col gap-1 text-[11px] sm:text-xs">
            {data?.referrals.map((item) => (
              <div key={item.code} className="flex flex-wrap items-center gap-2 border-b border-line py-2">
                <span className="font-mono font-semibold">{item.code}</span>
                <span className="text-muted">{item.ownerPhone}</span>
                <span className="ml-auto">Uses {item.uses}</span>
                <span className="font-mono">{formatPaise(item.creditPaise)} credit</span>
              </div>
            ))}
            {data?.referrals.length === 0 ? <p className="text-muted">No referral codes yet.</p> : null}
          </div>
        )}
      </Panel>
      <Panel title="Completed referrals" hint="One credit per delivered friend order.">
        <div className="flex flex-col gap-1 text-[11px] sm:text-xs">
          {data?.uses.map((use) => (
            <div key={use.id} className="flex flex-wrap gap-2 border-b border-line py-2">
              <span className="font-mono">{use.code}</span>
              <span className="text-muted">{use.friendPhone}</span>
              <span className="ml-auto font-mono">{formatPaise(use.discountPaise)} off</span>
              <span className="font-mono">{formatPaise(use.creditPaise)} earned</span>
            </div>
          ))}
          {data?.uses.length === 0 ? <p className="text-muted">No completed referrals yet.</p> : null}
        </div>
      </Panel>
    </div>
  );
}

// --------------------------------------------------------------------- push ---
type PushData = {
  configured: boolean;
  total: number;
  orderSubscribers: number;
  adminSubscribers: number;
  recent: { dedupeKey: string; status: string; payload: string; lastError: string | null; createdAt: string }[];
};

function PushTab() {
  const { data } = useApi<PushData>("/api/admin/push");

  return (
    <div className="flex flex-col gap-2.5 sm:gap-4">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 sm:gap-3">
        {[
          ["VAPID keys", data?.configured ? "Ready" : "Missing"],
          ["Devices", String(data?.total ?? 0)],
          ["Order alerts", String(data?.orderSubscribers ?? 0)],
          ["Admin alerts", String(data?.adminSubscribers ?? 0)],
        ].map(([label, value]) => (
          <div key={label} className="rounded-xl border border-line bg-surface p-2.5 sm:p-3">
            <p className="text-[10px] text-muted sm:text-xs">{label}</p>
            <p className="mt-0.5 font-mono text-base font-semibold sm:mt-1 sm:text-lg">{value}</p>
          </div>
        ))}
      </div>
      <Panel
        title="Admin alerts"
        hint="Late-order alerts go only to devices opted in here. They are never sent to customer order subscribers."
      >
        <PushToggle topics={["admin"]} label="Enable admin alerts" />
      </Panel>
      <Panel title="Recent deliveries">
        <div className="flex flex-col gap-1 text-[11px] sm:text-xs">
          {data?.recent.map((log) => (
            <div key={log.dedupeKey} className="flex flex-wrap gap-2 border-b border-line py-1.5">
              <span className="font-medium">{log.status}</span>
              <span className="text-muted">{log.createdAt.slice(11, 19)}</span>
              <span className="truncate text-muted">{log.lastError ?? log.payload.slice(0, 90)}</span>
            </div>
          ))}
          {data?.recent.length === 0 ? <p className="text-muted">No notifications sent yet.</p> : null}
        </div>
      </Panel>
    </div>
  );
}

// -------------------------------------------------------------------- audit ---
function AuditTab() {
  const { data, loading, error, reload } = useApi<{ logs: AuditLog[] }>("/api/admin/audit");
  return (
    <Panel title="Audit log" hint="Last 200 staff and admin actions.">
      {loading && !data ? <Skeleton className="h-40 w-full" /> : error ? <ErrorState body={error} onRetry={() => void reload()} /> : (
        <div className="flex flex-col gap-1 text-[11px] sm:text-xs">
          {data?.logs.map((log) => (
            <div key={log.id} className="flex flex-wrap gap-2 border-b border-line py-1.5">
              <span className="font-mono text-muted">{log.createdAt.slice(11, 19)}</span>
              <span>{log.actorRole}</span>
              <span className="font-medium">{log.action}</span>
              <span className="text-muted">{log.targetId ?? ""} {log.detail}</span>
            </div>
          ))}
          {data?.logs.length === 0 ? <p className="text-muted">No actions recorded yet.</p> : null}
        </div>
      )}
    </Panel>
  );
}
