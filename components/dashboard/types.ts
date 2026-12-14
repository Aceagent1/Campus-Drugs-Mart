/**
 * Wire types for GET /api/counter/owner/dashboard.
 * Mirrors lib/reports SalesSummary / ItemSalesAggregate shapes; money is
 * integer paise throughout, missing values are null (never invented).
 */

export interface DashboardSalesSummary {
  billCount: number;
  grossSalesPaise: number;
  returnsPaise: number;
  netSalesPaise: number;
  cashSalesPaise: number;
  upiSalesPaise: number;
  averageBillPaise: number;
  lineDiscountPaise: number;
  billDiscountPaise: number;
  discountPaise: number;
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  roundOffPaise: number;
}

export interface DashboardDaySales {
  day: string;
  billCount: number;
  grossSalesPaise: number;
  returnsPaise: number;
  netSalesPaise: number;
}

export interface DashboardItemRank {
  itemId: string;
  name: string;
  quantity: number;
  revenuePaise: number;
  billCount: number;
}

export interface DashboardLowStockItem {
  itemId: string;
  name: string;
  available: number;
  reorderLevel: number;
  unverified: boolean;
}

export interface DashboardExpiryAlert {
  batchId: string;
  itemId: string;
  name: string;
  batchNo: string;
  expiryDate: string;
  remainingQty: number;
  valuePaise: number;
  daysUntilExpiry: number;
  status: "expired" | "expiring_soon";
}

export interface DashboardCashSession {
  id: string;
  deviceId: string;
  cashierId: string;
  openedAt: string;
  openingCashPaise: number;
  cashSalesPaise: number;
  upiSalesPaise: number;
  cashRefundsPaise: number;
  expectedCashPaise: number;
}

export interface DashboardTopSuggestion {
  itemId: string;
  name: string;
  urgency: string;
  suggestedQty: number;
  estimatedCostPaise: number;
  daysLeft: number | null;
}

export interface DashboardData {
  days: number;
  range: { from: string; to: string };
  today: string;
  generatedAt: string;
  todaySales: DashboardSalesSummary;
  rangeSales: DashboardSalesSummary;
  salesByDay: DashboardDaySales[];
  ordersToday: { billsToday: number; heldOpenCount: number; total: number };
  ordersTodayCount: number;
  heldOpenCount: number;
  stock: {
    valuePaise: number;
    totalAvailableUnits: number;
    lowStockCount: number;
    lowStockItems: DashboardLowStockItem[];
  };
  stockValuePaise: number;
  lowStockCount: number;
  cash: {
    expectedCashPaise: number | null;
    hasOpenSession: boolean;
    openSessions: DashboardCashSession[];
  };
  expectedCashTodayPaise: number | null;
  topItems: DashboardItemRank[];
  slowItems: DashboardItemRank[];
  expiry: {
    medicineModule: boolean;
    expiredCount: number;
    expiringSoonCount: number;
    nearExpiryCount: number;
    alerts: DashboardExpiryAlert[];
  };
  nearExpiryCount: number;
  automation: {
    enabled: boolean;
    suggestionsCount: number | null;
    criticalCount: number | null;
    highCount: number | null;
    estimatedCostPaise: number | null;
    topSuggestions: DashboardTopSuggestion[];
  };
  recentAuditFailures: Array<{
    id: string;
    createdAt: string;
    action: string;
    summary: string;
    actorId: string;
    entityType: string;
    entityId: string;
  }>;
  notes: string[];
}
