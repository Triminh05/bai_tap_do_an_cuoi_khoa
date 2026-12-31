import type { ChartConfig } from "@/components/chat/DynamicChart";

export interface DashboardSummary {
  gross_revenue: number;
  net_revenue: number;
  gross_profit: number | null;
  gross_margin: number | null;
  order_count: number;
  total_orders: number;
  completed_orders: number;
  processing_orders: number;
  cancelled_orders: number;
  returned_orders: number;
  aov: number;
  cancel_rate: number;
  return_rate: number;
  available_stock: number;
  low_stock_skus: number;
  total_inventory_rows: number;
  net_revenue_mom_pct: number | null;
  order_count_mom_pct: number | null;
  latest_month: string | null;
  prev_month: string | null;
}

export interface TopProductRow {
  sku: string;
  product_name: string;
  category: string;
  net_revenue: number;
  units_sold: number;
}

export interface LowStockRow {
  sku: string;
  product_name: string;
  category: string;
  warehouse: string;
  stock_on_hand: number;
  reserved_qty: number;
  available_stock: number;
  reorder_point: number;
}

export interface RegionRow {
  region: string;
  net_revenue: number;
  order_count: number;
  active_customers: number;
}

export interface ChannelRow {
  channel: string;
  net_revenue: number;
  order_count: number;
}

export interface KpiDefinitionItem {
  code: string;
  name: string;
  unit: string;
  allowed_roles: string[];
  source_tables: string[];
  business_rule: string;
  sql_formula: string;
}

export interface DashboardKpisResponse {
  ready: boolean;
  error: string | null;
  error_type: string | null;
  queried_at: string;
  execution_ms?: number;
  tenant_name: string;
  role: "manager" | "analyst";
  source_tables?: string[];
  kpi_definitions?: KpiDefinitionItem[];
  filters: {
    months: number;
    channel: string;
    start_date?: string | null;
    end_date?: string | null;
  };
  summary: DashboardSummary | null;
  charts: {
    monthly_trend: ChartConfig;
    by_category: ChartConfig;
    by_channel: ChartConfig;
    by_region: ChartConfig;
  } | null;
  monthly_trend: Array<Record<string, unknown>>;
  by_category: Array<Record<string, unknown>>;
  by_channel: ChannelRow[];
  by_region: RegionRow[];
  top_products: TopProductRow[];
  low_stock_items: LowStockRow[];
}

export interface SavedQueryItem {
  id: string;
  tenant_id: string;
  user_id: string;
  title: string;
  question: string;
  sql_query: string | null;
  filters_applied: string[];
  chart_config: ChartConfig | null;
  columns: string[];
  rows_preview: Array<Record<string, unknown>>;
  row_count: number | null;
  tags: string[];
  is_pinned: boolean;
  last_run_at: string | null;
  created_at: string;
  updated_at: string;
}
