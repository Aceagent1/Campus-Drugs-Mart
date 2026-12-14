/**
 * Counter roles and permissions.
 *
 * owner   – full access (existing admin login + TOTP upstream).
 * manager – can discount, void, return, adjust stock, close cash session.
 * cashier – billing only: no discounts, no price overrides, no voids,
 *           no returns, no stock adjustments.
 *
 * The API routes and the UI both call `can()`; the repository re-checks
 * the critical ones (defence in depth).
 */

export type CounterRole = "owner" | "manager" | "cashier";

export type Permission =
  | "counter:bill"
  | "counter:discount"
  | "counter:price_override"
  | "counter:void_sale"
  | "counter:return"
  | "counter:stock_adjust"
  | "counter:cash_open"
  | "counter:cash_close"
  | "counter:hold"
  | "counter:import"
  | "counter:item_create"
  | "counter:settings"
  | "counter:reports"
  | "counter:reorder_approve"
  | "counter:device_enroll"
  | "counter:audit_read";

const ROLE_PERMISSIONS: Record<CounterRole, ReadonlySet<Permission>> = {
  owner: new Set<Permission>([
    "counter:bill",
    "counter:discount",
    "counter:price_override",
    "counter:void_sale",
    "counter:return",
    "counter:stock_adjust",
    "counter:cash_open",
    "counter:cash_close",
    "counter:hold",
    "counter:import",
    "counter:item_create",
    "counter:settings",
    "counter:reports",
    "counter:reorder_approve",
    "counter:device_enroll",
    "counter:audit_read",
  ]),
  manager: new Set<Permission>([
    "counter:bill",
    "counter:discount",
    "counter:price_override",
    "counter:void_sale",
    "counter:return",
    "counter:stock_adjust",
    "counter:cash_open",
    "counter:cash_close",
    "counter:hold",
    "counter:item_create",
    "counter:reports",
    "counter:reorder_approve",
    "counter:audit_read",
  ]),
  cashier: new Set<Permission>(["counter:bill", "counter:hold"]),
};

export function isCounterRole(value: unknown): value is CounterRole {
  return value === "owner" || value === "manager" || value === "cashier";
}

export function can(role: CounterRole, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role].has(permission);
}

export function assertPermission(role: CounterRole, permission: Permission): void {
  if (!can(role, permission)) {
    const err = new Error(`Role "${role}" is not allowed to ${permission}.`) as Error & {
      code?: string;
      statusCode?: number;
    };
    err.code = "PERMISSION_DENIED";
    err.statusCode = 403;
    throw err;
  }
}
