/**
 * Pure hub logic: destinations per role, session-to-role resolution, palette
 * filtering, IST greetings and page names. No React, no DOM, no fetching —
 * this file is unit-tested directly from the node vitest environment.
 * The client components (HubHome, HubTopBar) feed it probe results.
 */

export type HubRole = "owner" | "manager" | "cashier" | "staff" | "anonymous";

export type HubIcon =
  | "admin"
  | "counter"
  | "products"
  | "inventory"
  | "reports"
  | "website"
  | "delivery"
  | "settings"
  | "holds";

export interface HubDestination {
  id: string;
  label: string;
  hint: string;
  href: string;
  keywords: string[];
  icon: HubIcon;
  /** Roles that may see this destination. */
  roles: HubRole[];
}

export const ROLE_LABELS: Record<HubRole, string> = {
  owner: "Owner",
  manager: "Manager",
  cashier: "Cashier",
  staff: "Staff",
  anonymous: "",
};

const STAFF_ROLES: HubRole[] = ["owner", "manager"];
/**
 * Delivery board tile/nav: staff only (D-023). Owner/manager reach it by
 * direct URL or via the Admin panel; hub staff need it daily.
 */
const DELIVERY_ROLES: HubRole[] = ["staff"];
/** Website preview (D-024): owner, manager and staff — never cashier/anonymous. */
const WEBSITE_ROLES: HubRole[] = ["owner", "manager", "staff"];
const EVERYONE: HubRole[] = ["owner", "manager", "cashier", "staff", "anonymous"];

/**
 * Every hub tile destination, in tile order (D-023 simplified hub). Role
 * filtering lives here so the tiles and the Ctrl+K palette can never disagree:
 *  - owner: Admin panel, Counter, Products, Inventory, Reports, Website,
 *    Settings (owner only) — no Delivery tile (direct URL/Admin instead)
 *  - manager: Admin panel, Counter, Products, Inventory, Reports, Website
 *    (never Settings, never the Delivery tile)
 *  - staff (hub phone+password sign-in): Counter, Website, Delivery only —
 *    never Admin, Settings, Products/Inventory/Reports or Holds
 *  - cashier: only Counter + Holds (and is redirected off /hub anyway)
 *  - anonymous: only Counter (the sign-in path; the hub gate shows login).
 * Removed tiles (D-023) stay one level down, reachable from Inventory screens
 * or by direct URL: Receive/Count are tabs on /inventory (?tab=receive /
 * ?tab=count), Reorder is /inventory/reorder, Medicines is the flag-gated
 * /inventory/medicines. Demo was removed earlier (D-020): demo pages stay
 * reachable by direct URL only, never as tiles/nav/palette entries.
 * Holds has no route of its own — held bills live inside the counter screen,
 * so both Counter and Holds land on /counter. Admin lives under /hub/admin
 * (D-016) and still needs the TOTP admin step-up there; the delivery board
 * lives under /hub/delivery and needs a staff session. Website is the plain
 * shop preview link /?via=hub (D-024); link rendering sets the
 * sessionStorage marker (in HubHome/HubNav/CommandPalette).
 */
export const HUB_DESTINATIONS: HubDestination[] = [
  {
    id: "admin",
    label: "Admin panel",
    hint: "Shop admin and orders",
    href: "/hub/admin",
    keywords: ["admin", "dashboard", "orders", "console", "shop admin", "overview"],
    icon: "admin",
    roles: STAFF_ROLES,
  },
  {
    id: "counter",
    label: "Counter",
    hint: "Bill a customer",
    href: "/counter",
    keywords: ["billing", "bill", "sale", "checkout", "cashier", "pin", "scan", "hold", "held bills"],
    icon: "counter",
    roles: EVERYONE,
  },
  {
    id: "products",
    label: "Products",
    hint: "Add, edit names, prices & photos",
    href: "/inventory/products",
    keywords: ["products", "catalogue", "catalog", "add product", "edit product", "prices", "photos"],
    icon: "products",
    roles: STAFF_ROLES,
  },
  {
    id: "inventory",
    label: "Inventory & stock",
    hint: "Stock levels, receive & count",
    href: "/inventory",
    keywords: ["inventory", "items", "stock", "levels", "receive", "count", "low stock", "adjust"],
    icon: "inventory",
    roles: STAFF_ROLES,
  },
  {
    id: "reports",
    label: "Reports",
    hint: "Sales, GST and cash",
    href: "/inventory/reports",
    keywords: ["reports", "sales", "gst", "cash", "reconciliation", "exports", "profit"],
    icon: "reports",
    roles: STAFF_ROLES,
  },
  {
    id: "website",
    label: "Website",
    hint: "See the shop as customers do",
    href: "/?via=hub",
    keywords: ["website", "shop", "storefront", "customer view", "preview", "see as customer"],
    icon: "website",
    roles: WEBSITE_ROLES,
  },
  {
    id: "delivery",
    label: "Delivery",
    hint: "Rider board and handover",
    href: "/hub/delivery",
    keywords: ["delivery", "rider", "driver", "handover", "otp", "out for delivery"],
    icon: "delivery",
    roles: DELIVERY_ROLES,
  },
  {
    id: "settings",
    label: "Settings",
    hint: "Team & shop settings",
    href: "/team",
    keywords: ["team", "settings", "staff", "roles", "people", "owner"],
    icon: "settings",
    roles: ["owner"],
  },
  {
    id: "holds",
    label: "Holds",
    hint: "Resume a held bill",
    href: "/counter",
    keywords: ["held", "hold", "resume", "parked bill", "waiting customer"],
    icon: "holds",
    roles: ["cashier"],
  },
];

export interface HubDestinationOptions {
  medicineModule: boolean;
}

/**
 * Tiles for a role. The medicineModule option is kept for signature
 * compatibility with existing callers: Medicines is no longer a hub tile
 * (D-023, flag-gated page reachable from Inventory), so it no longer filters
 * anything here.
 */
export function destinationsForRole(role: HubRole, options: HubDestinationOptions): HubDestination[] {
  void options;
  return HUB_DESTINATIONS.filter((destination) => destination.roles.includes(role));
}

/**
 * Primary hub-home tiles per role (D-027): an explicit, ordered subset of
 * `destinationsForRole` — NOT a replacement for it. The Ctrl+K palette and
 * nav keep using the full role-filtered list, so Inventory (and for staff,
 * Delivery) stay findable there even when they are not primary tiles.
 *  - owner: Admin, Counter, Products, Reports, Website, Settings (6) —
 *    Inventory leaves the home grid only (nav + Ctrl+K still reach it)
 *  - manager: the owner six minus Settings (5)
 *  - staff: Counter, Website, Delivery (3) — same ids/order as the full list
 *  - cashier / anonymous: unchanged semantics (Counter+Holds / Counter)
 */
export const PRIMARY_TILE_IDS: Record<HubRole, readonly string[]> = {
  owner: ["admin", "counter", "products", "reports", "website", "settings"],
  manager: ["admin", "counter", "products", "reports", "website"],
  staff: ["counter", "website", "delivery"],
  cashier: ["counter", "holds"],
  anonymous: ["counter"],
};

/**
 * Primary tiles for a role, in PRIMARY_TILE_IDS order. The medicineModule
 * option mirrors destinationsForRole's signature (it filters nothing, D-023)
 * and is optional for callers that do not carry the flag.
 */
export function primaryDestinationsForRole(
  role: HubRole,
  options?: HubDestinationOptions,
): HubDestination[] {
  void options;
  const byId = new Map(HUB_DESTINATIONS.map((destination) => [destination.id, destination]));
  return PRIMARY_TILE_IDS[role]
    .map((id) => byId.get(id))
    .filter((destination): destination is HubDestination => destination !== undefined);
}

// ---------------------------------------------------------------------------
// Persistent navigation (desktop rail + phone bottom bar, components/hub/HubNav)
// Same role rules as the tiles above (D-023 simplified hub).
//  - owner: Hub, Admin, Counter, Products, Inventory, Reports, Website,
//    Settings, Help (no Delivery nav item; direct URL/Admin instead)
//  - manager: the owner list except Settings
//  - staff: Hub, Counter, Delivery, Website, Help only
//  - cashier: Counter + Holds only, whatever the flags — never Help/Settings
//  - anonymous: Counter (sign-in path) + Help
// Removed nav items (D-023) remain at direct URLs reachable from Inventory
// screens: Reorder (/inventory/reorder, incl. its #suppliers section), GST
// (reports ?type=gst), Automation (/inventory/automation), Integrations
// (/inventory/integrations) and the flag-gated Medicines
// (/inventory/medicines). Dashboard and Orders are merged into the single
// Admin item at /hub/admin (D-016, still behind the TOTP admin step-up);
// Delivery lives at /hub/delivery (behind a staff session, staff only here).
// Website is /?via=hub (D-024), rendered distinctly in the rail/bar.
// ---------------------------------------------------------------------------

export type HubNavIcon =
  | "hub"
  | "admin"
  | "counter"
  | "holds"
  | "products"
  | "inventory"
  | "reports"
  | "delivery"
  | "website"
  | "settings"
  | "help";

export interface HubNavDestination {
  id: string;
  label: string;
  hint: string;
  href: string;
  keywords: string[];
  icon: HubNavIcon;
  /** Roles that may see this destination. */
  roles: HubRole[];
}

export const HUB_NAV_DESTINATIONS: HubNavDestination[] = [
  {
    id: "hub",
    label: "Hub",
    hint: "Hub home",
    href: "/hub",
    keywords: ["hub", "hub home", "home", "start"],
    icon: "hub",
    roles: WEBSITE_ROLES,
  },
  {
    id: "admin",
    label: "Admin",
    hint: "Shop admin and orders",
    href: "/hub/admin",
    keywords: ["admin", "dashboard", "orders", "overview", "console", "fulfilment"],
    icon: "admin",
    roles: STAFF_ROLES,
  },
  {
    id: "counter",
    label: "Counter",
    hint: "Bill a customer",
    href: "/counter",
    keywords: ["counter", "billing", "bill", "sale", "checkout", "scan"],
    icon: "counter",
    roles: EVERYONE,
  },
  {
    id: "holds",
    label: "Holds",
    hint: "Resume a held bill",
    href: "/counter",
    keywords: ["holds", "held", "hold", "resume", "parked bill"],
    icon: "holds",
    roles: ["cashier"],
  },
  {
    id: "products",
    label: "Products",
    hint: "Add, edit names, prices & photos",
    href: "/inventory/products",
    keywords: ["products", "catalogue", "catalog", "bulk", "prices", "photos"],
    icon: "products",
    roles: STAFF_ROLES,
  },
  {
    id: "inventory",
    label: "Inventory",
    hint: "Items & stock levels",
    href: "/inventory",
    keywords: ["inventory", "items", "stock", "levels"],
    icon: "inventory",
    roles: STAFF_ROLES,
  },
  {
    id: "reports",
    label: "Reports",
    hint: "Sales, cash and exports",
    href: "/inventory/reports",
    keywords: ["reports", "sales", "cash", "reconciliation", "exports"],
    icon: "reports",
    roles: STAFF_ROLES,
  },
  {
    id: "delivery",
    label: "Delivery",
    hint: "Rider board and handover",
    href: "/hub/delivery",
    keywords: ["delivery", "rider", "driver", "handover", "out for delivery"],
    icon: "delivery",
    roles: DELIVERY_ROLES,
  },
  {
    id: "website",
    label: "Website",
    hint: "See the shop as customers do",
    href: "/?via=hub",
    keywords: ["website", "shop", "storefront", "customer view", "preview"],
    icon: "website",
    roles: WEBSITE_ROLES,
  },
  {
    id: "settings",
    label: "Settings",
    hint: "Team & shop settings (incl. theme)",
    href: "/team",
    keywords: ["settings", "team", "roles", "people", "theme"],
    icon: "settings",
    roles: ["owner"],
  },
  {
    id: "help",
    label: "Help",
    hint: "Guides & how-tos",
    href: "/help",
    keywords: ["help", "guide", "how to", "support"],
    icon: "help",
    roles: ["owner", "manager", "staff", "anonymous"],
  },
];

/**
 * Nav destinations for a role. The medicineModule option is kept for
 * signature compatibility: Medicines is no longer a nav item (D-023,
 * flag-gated page reachable from Inventory), so it filters nothing here.
 */
export function navDestinationsForRole(
  role: HubRole,
  options: HubDestinationOptions,
): HubNavDestination[] {
  void options;
  return HUB_NAV_DESTINATIONS.filter((destination) => destination.roles.includes(role));
}

export interface NavActiveInput {
  pathname: string;
  /** Query string, with or without a leading "?". */
  search?: string;
  /** Fragment, with or without a leading "#". */
  hash?: string | null;
}

/**
 * The single active nav destination for a URL, or null. Longest path wins
 * (Products over Inventory, Admin/Delivery over Hub), a matching query/hash
 * beats its plain sibling, and remaining ties go to the first destination —
 * so /counter highlights Counter over Holds. Website (/?via=hub) only
 * activates on "/" with ?via=hub present. There are no query/hash siblings
 * left in the simplified nav (D-023); the logic is kept unchanged.
 */
export function activeNavDestinationId(
  destinations: HubNavDestination[],
  input: NavActiveInput,
): string | null {
  const rawPath = input.pathname || "/";
  const path = rawPath.length > 1 && rawPath.endsWith("/") ? rawPath.slice(0, -1) : rawPath;
  const params = new URLSearchParams(input.search ?? "");
  const hash = (input.hash ?? "").replace(/^#/, "");

  const hrefParts = (href: string) => {
    const url = new URL(href, "http://hub.local");
    return {
      path: url.pathname,
      query: [...url.searchParams.entries()] as Array<[string, string]>,
      hash: url.hash.replace(/^#/, ""),
    };
  };
  const pathMatches = (destPath: string) => path === destPath || path.startsWith(`${destPath}/`);
  const queryMatches = (query: Array<[string, string]>) =>
    query.every(([key, value]) => params.get(key) === value);
  const hashMatches = (destHash: string) => !destHash || destHash === hash;

  let best: { id: string; score: number; order: number } | null = null;
  for (const [order, destination] of destinations.entries()) {
    const parts = hrefParts(destination.href);
    if (!pathMatches(parts.path) || !queryMatches(parts.query) || !hashMatches(parts.hash)) continue;
    // A plain destination yields to a query-specific sibling on the same path.
    if (parts.query.length === 0) {
      const siblingActive = destinations.some((other) => {
        if (other === destination) return false;
        const otherParts = hrefParts(other.href);
        if (otherParts.path !== parts.path || otherParts.query.length === 0) return false;
        return (
          pathMatches(otherParts.path) &&
          queryMatches(otherParts.query) &&
          hashMatches(otherParts.hash)
        );
      });
      if (siblingActive) continue;
    }
    const score = parts.path.length + (parts.query.length > 0 ? 100 : 0) + (parts.hash ? 100 : 0);
    if (!best || score > best.score) best = { id: destination.id, score, order };
  }
  return best?.id ?? null;
}

/**
 * Where /hub sends this role, if anywhere. A cashier belongs at the counter
 * and only ever sees Counter + Holds, so the hub bounces them straight there.
 */
export function hubRedirectForRole(role: HubRole): string | null {
  return role === "cashier" ? "/counter" : null;
}

/** One hub-session probe result (GET /api/hub/session, flat or under `data`). */
export interface HubSessionProbe {
  authenticated?: unknown;
  role?: unknown;
  name?: unknown;
  /** True when no hub-owner credential exists yet (first-time setup needed). */
  setupRequired?: unknown;
}

export interface HubIdentityInput {
  /** Role from GET /api/counter/session when authenticated, else null/unknown. */
  counterRole?: unknown;
  /** Display name from the real project session (GET /api/admin/session). */
  adminName?: string | null;
  /** Display name from the real project session (GET /api/staff/session). */
  staffName?: string | null;
  /**
   * Hub session (GET /api/hub/session): phone+password sign-in. Either the
   * flat fields below or the nested `hub`/`hubSession` probe is accepted.
   * An explicitly unauthenticated hub probe (`hubAuthenticated: false` or
   * `authenticated: false`) never grants a role.
   */
  hubRole?: unknown;
  hubName?: string | null;
  hubAuthenticated?: boolean;
  hub?: HubSessionProbe | null;
  hubSession?: HubSessionProbe | null;
  /** True when a real, TOTP-verified admin session exists (GET /api/admin/session). */
  adminVerified?: boolean;
  /** True when a real staff (delivery) session exists (GET /api/staff/session). */
  staffVerified?: boolean;
}

export interface HubIdentity {
  role: HubRole;
  /** Best known display name: hub first, then admin, then staff. Null when unknown. */
  name: string | null;
}

function isHubRole(value: unknown): value is Exclude<HubRole, "anonymous"> {
  return value === "owner" || value === "manager" || value === "cashier" || value === "staff";
}

function trimName(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/**
 * Fold every session probe into one hub identity, highest priority first:
 *  1. hub session (phone+password) — owner or staff (manager/cashier are
 *     also accepted if the hub endpoint ever mints them);
 *  2. a real admin session (owner, and only when admin-verified — an
 *     explicit `adminVerified: false` blocks this branch);
 *  3. the counter session — owner, manager or cashier;
 *  4. a storefront staff (delivery) session — the hub "staff" role;
 *  5. anonymous (the /hub gate renders the hub sign-in form).
 * A hub session alone never satisfies `adminVerified`/`staffVerified` —
 * those stay independent step-up flags the tiles hint at (D-017).
 */
export function resolveHubIdentity(input: HubIdentityInput): HubIdentity {
  const nested = input.hub ?? input.hubSession ?? null;
  const hubName = trimName(input.hubName) ?? trimName(nested?.name);
  const adminName = trimName(input.adminName);
  const staffName = trimName(input.staffName);
  const name = hubName ?? adminName ?? staffName;

  const hubRole = input.hubRole ?? nested?.role;
  const hubAuthenticated =
    input.hubAuthenticated ?? (nested ? nested.authenticated !== false : undefined);
  if (hubAuthenticated !== false && isHubRole(hubRole)) return { role: hubRole, name };

  if (input.adminVerified === true || (adminName && input.adminVerified !== false)) {
    return { role: "owner", name };
  }
  if (isHubRole(input.counterRole)) return { role: input.counterRole, name };
  if (staffName || input.staffVerified === true) return { role: "staff", name };
  return { role: "anonymous", name };
}

/** Case-insensitive substring match over label, hint, keywords and href. */
export function filterDestinations(destinations: HubDestination[], query: string): HubDestination[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return destinations;
  return destinations.filter((destination) => {
    const haystack = [destination.label, destination.hint, destination.href, ...destination.keywords]
      .join(" ")
      .toLowerCase();
    return haystack.includes(needle);
  });
}

export function greetingForIstHour(hour: number): string {
  const h = ((Math.floor(hour) % 24) + 24) % 24;
  if (h >= 5 && h < 12) return "Good morning";
  if (h >= 12 && h < 17) return "Good afternoon";
  if (h >= 17 && h < 22) return "Good evening";
  return "Good night";
}

/** Hour of day (0-23) in Asia/Kolkata, with a fixed-offset fallback. */
export function istHour(date: Date): number {
  try {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Kolkata",
      hour: "numeric",
      hourCycle: "h23",
    }).formatToParts(date);
    const raw = Number(parts.find((part) => part.type === "hour")?.value);
    if (Number.isFinite(raw)) return raw % 24;
  } catch {
    // fall through to the fixed +05:30 offset below
  }
  const ist = new Date(date.getTime() + 5.5 * 60 * 60 * 1000);
  return ist.getUTCHours();
}

export function greetingForDate(date: Date): string {
  return greetingForIstHour(istHour(date));
}

/** Human page name for the slim top bar, derived from the pathname (+ ?tab=). */
export function pageNameForPath(pathname: string, tab?: string | null): string {
  const path = pathname.length > 1 && pathname.endsWith("/") ? pathname.slice(0, -1) : pathname;
  switch (path) {
    case "/counter":
      return "Counter";
    case "/inventory/reorder":
      return "Reorder";
    case "/inventory/reports":
      return "Reports";
    case "/inventory/medicines":
      return "Medicines";
    case "/inventory/products":
      return "Products";
    case "/inventory/integrations":
      return "Integrations";
    case "/inventory/automation":
      return "Automation";
    case "/admin":
    case "/hub/admin":
      return "Admin panel";
    case "/hub/delivery":
      return "Delivery";
    case "/help":
      return "Help";
    case "/inventory":
      if (tab === "receive") return "Receive stock";
      if (tab === "count") return "Stock count";
      if (tab === "adjust") return "Adjust stock";
      return "Inventory & stock";
    case "/team":
      return "Settings";
    case "/hub":
      return "Hub";
    default:
      return path.startsWith("/demo") ? "Demo & help" : "Hub";
  }
}
