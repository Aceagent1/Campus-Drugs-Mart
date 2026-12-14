import { NextResponse } from "next/server";
import { getRepositories } from "@/lib/adapters";
import { requireAuth } from "@/lib/auth/guard";
import { omit } from "@/lib/omit";
import { ORDER_STATUSES, type Order, type OrderStatus } from "@/types";

export const dynamic = "force-dynamic";

const DEFAULT_PAGE_SIZE = 50;
const MAX_PAGE_SIZE = 200;

function positiveInt(raw: string | null, fallback: number, max: number): number {
  const parsed = Number.parseInt(raw ?? "", 10);
  if (!Number.isFinite(parsed) || parsed < 1) return fallback;
  return Math.min(parsed, max);
}

function matchesSearch(order: Order, needle: string): boolean {
  if (!needle) return true;
  const haystack = [
    order.ref,
    order.customerName,
    order.customerPhone,
    order.hostelId,
    order.employeeId ?? "",
    order.status,
    order.paymentStatus,
    order.cancelReason ?? "",
    ...order.items.map((item) => item.name),
  ]
    .join(" ")
    .toLowerCase();
  return haystack.includes(needle);
}

export async function GET(request: Request) {
  const guard = await requireAuth("admin");
  if (guard.error) return guard.error;
  const url = new URL(request.url);
  const raw = url.searchParams.get("status");
  if (raw && !(ORDER_STATUSES as readonly string[]).includes(raw)) {
    return NextResponse.json(
      { ok: false, error: { code: "invalid_status", message: "Choose a valid order status." } },
      { status: 400 },
    );
  }
  const status = raw ? (raw as OrderStatus) : undefined;
  const query = (url.searchParams.get("q") ?? "").trim().toLowerCase();
  const requestedPage = positiveInt(url.searchParams.get("page"), 1, Number.MAX_SAFE_INTEGER);
  const pageSize = positiveInt(url.searchParams.get("pageSize"), DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE);

  // Filter/search/paginate after loading the full set. The adapter caps only
  // when a limit is supplied, so this route must never pass one: a silent cap
  // makes old orders disappear from search and from the totals.
  const rows = await getRepositories().listOrders({ status });
  const filtered = query ? rows.filter((order) => matchesSearch(order, query)) : rows;
  const total = filtered.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(requestedPage, totalPages);
  const start = (page - 1) * pageSize;
  const orders = filtered.slice(start, start + pageSize).map((order) =>
    omit(order, ["otpHash", "otpSealed", "trackingTokenHash", "idempotencyKey"]),
  );

  return NextResponse.json({
    ok: true,
    data: { orders, total, page, pageSize, totalPages },
  });
}
