"use client";

import { useId } from "react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

export interface ChartConfig {
  type: "bar" | "line" | "pie";
  title: string;
  xKey: string;
  yKeys: string[];
  data: Array<Record<string, string | number | null>>;
}

const CHART_COLORS = [
  "#1E40AF", // Primary Brand Blue
  "#3B82F6", // Secondary Interactive Blue
  "#6366F1", // AI Indigo Accent
  "#F59E0B", // Amber Highlight
  "#22C55E", // Profit Green
  "#0EA5E9", // Sky Blue
  "#EF4444", // Loss Red
  "#8B5CF6", // Violet
];

export function formatCompactNumber(val: number): string {
  const abs = Math.abs(val);
  if (abs >= 1_000_000_000) return `${(val / 1_000_000_000).toFixed(1)}B`;
  if (abs >= 1_000_000) return `${(val / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `${(val / 1_000).toFixed(1)}K`;
  return String(val);
}

export function formatMetricValue(value: unknown, keyName?: string): string {
  const num = typeof value === "number" ? value : Number(value);
  if (Number.isNaN(num)) return String(value ?? "");

  const lowerKey = (keyName || "").toLowerCase();
  if (
    lowerKey.includes("rate") ||
    lowerKey.includes("margin") ||
    lowerKey.includes("pct") ||
    lowerKey.includes("percent")
  ) {
    return `${num.toLocaleString("vi-VN", { maximumFractionDigits: 2 })}%`;
  }
  if (
    lowerKey.includes("revenue") ||
    lowerKey.includes("profit") ||
    lowerKey.includes("cost") ||
    lowerKey.includes("aov") ||
    lowerKey.includes("price") ||
    lowerKey.includes("discount") ||
    lowerKey.includes("doanh_thu") ||
    lowerKey.includes("loi_nhuan")
  ) {
    return `${num.toLocaleString("vi-VN", { maximumFractionDigits: 0 })} đ`;
  }
  return num.toLocaleString("vi-VN", { maximumFractionDigits: 2 });
}

export function DynamicChart({
  config,
  height = 300,
  frameless = false,
}: {
  config: ChartConfig;
  height?: number;
  frameless?: boolean;
}) {
  const uid = useId().replace(/:/g, "");

  if (!config || !Array.isArray(config.data) || config.data.length === 0) {
    return null;
  }

  const yKeys = config.yKeys.length > 0 ? config.yKeys : [];
  if (yKeys.length === 0) return null;

  const chartBody = (
    <div style={{ height }} className="w-full">
      <ResponsiveContainer width="100%" height="100%">
        {config.type === "line" ? (
          <AreaChart
            data={config.data}
            margin={{ top: 10, right: 20, left: 6, bottom: 6 }}
          >
            <defs>
              {yKeys.map((key, idx) => {
                const color = CHART_COLORS[idx % CHART_COLORS.length];
                return (
                  <linearGradient
                    key={key}
                    id={`grad-${uid}-${idx}`}
                    x1="0"
                    y1="0"
                    x2="0"
                    y2="1"
                  >
                    <stop offset="5%" stopColor={color} stopOpacity={0.22} />
                    <stop offset="95%" stopColor={color} stopOpacity={0.01} />
                  </linearGradient>
                );
              })}
            </defs>
            <CartesianGrid
              strokeDasharray="3 3"
              vertical={false}
              stroke="#E2E8F0"
            />
            <XAxis
              dataKey={config.xKey}
              tick={{
                fontSize: 11,
                fill: "#475569",
                fontFamily: "var(--font-fira-code), monospace",
              }}
              axisLine={{ stroke: "#E2E8F0" }}
              tickLine={false}
            />
            <YAxis
              tickFormatter={(v) => formatCompactNumber(Number(v))}
              tick={{
                fontSize: 11,
                fill: "#475569",
                fontFamily: "var(--font-fira-code), monospace",
              }}
              axisLine={false}
              tickLine={false}
              width={60}
            />
            <Tooltip
              formatter={(val, name) => [
                formatMetricValue(val, String(name)),
                String(name),
              ]}
              contentStyle={{
                borderRadius: "10px",
                borderColor: "#E2E8F0",
                backgroundColor: "#FFFFFF",
                boxShadow: "0 4px 14px rgba(15, 23, 42, 0.08)",
                fontSize: "12px",
                color: "#0F172A",
              }}
            />
            <Legend
              wrapperStyle={{ fontSize: "12px", paddingTop: "8px" }}
              iconType="circle"
            />
            {yKeys.map((key, idx) => {
              const color = CHART_COLORS[idx % CHART_COLORS.length];
              return (
                <Area
                  key={key}
                  type="monotone"
                  dataKey={key}
                  stroke={color}
                  fill={`url(#grad-${uid}-${idx})`}
                  strokeWidth={2.4}
                  dot={{ r: 3, fill: color, strokeWidth: 0 }}
                  activeDot={{ r: 5, strokeWidth: 2, stroke: "#FFFFFF" }}
                />
              );
            })}
          </AreaChart>
        ) : config.type === "pie" ? (
          <PieChart>
            <Pie
              data={config.data}
              dataKey={yKeys[0]}
              nameKey={config.xKey}
              cx="50%"
              cy="50%"
              outerRadius={Math.min(108, Math.floor(height * 0.36))}
              innerRadius={Math.min(50, Math.floor(height * 0.17))}
              paddingAngle={2.5}
              label={({ name, percent }) =>
                `${String(name).slice(0, 16)} (${((percent ?? 0) * 100).toFixed(1)}%)`
              }
              labelLine={false}
            >
              {config.data.map((_, idx) => (
                <Cell
                  key={`cell-${idx}`}
                  fill={CHART_COLORS[idx % CHART_COLORS.length]}
                />
              ))}
            </Pie>
            <Tooltip
              formatter={(val, name) => [
                formatMetricValue(val, yKeys[0]),
                String(name),
              ]}
              contentStyle={{
                borderRadius: "10px",
                borderColor: "#E2E8F0",
                backgroundColor: "#FFFFFF",
                boxShadow: "0 4px 14px rgba(15, 23, 42, 0.08)",
                fontSize: "12px",
              }}
            />
            <Legend
              wrapperStyle={{ fontSize: "12px", paddingTop: "8px" }}
              iconType="circle"
            />
          </PieChart>
        ) : (
          <BarChart
            data={config.data}
            margin={{ top: 10, right: 20, left: 6, bottom: 6 }}
          >
            <CartesianGrid
              strokeDasharray="3 3"
              vertical={false}
              stroke="#E2E8F0"
            />
            <XAxis
              dataKey={config.xKey}
              tick={{
                fontSize: 11,
                fill: "#475569",
                fontFamily: "var(--font-fira-code), monospace",
              }}
              axisLine={{ stroke: "#E2E8F0" }}
              tickLine={false}
            />
            <YAxis
              tickFormatter={(v) => formatCompactNumber(Number(v))}
              tick={{
                fontSize: 11,
                fill: "#475569",
                fontFamily: "var(--font-fira-code), monospace",
              }}
              axisLine={false}
              tickLine={false}
              width={60}
            />
            <Tooltip
              formatter={(val, name) => [
                formatMetricValue(val, String(name)),
                String(name),
              ]}
              cursor={{ fill: "#F1F5F9" }}
              contentStyle={{
                borderRadius: "10px",
                borderColor: "#E2E8F0",
                backgroundColor: "#FFFFFF",
                boxShadow: "0 4px 14px rgba(15, 23, 42, 0.08)",
                fontSize: "12px",
              }}
            />
            <Legend
              wrapperStyle={{ fontSize: "12px", paddingTop: "8px" }}
              iconType="circle"
            />
            {yKeys.map((key, idx) => (
              <Bar
                key={key}
                dataKey={key}
                fill={CHART_COLORS[idx % CHART_COLORS.length]}
                radius={[6, 6, 0, 0]}
                maxBarSize={44}
              />
            ))}
          </BarChart>
        )}
      </ResponsiveContainer>
    </div>
  );

  if (frameless) {
    return chartBody;
  }

  return (
    <div className="my-2 rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-sm font-semibold text-[#0F172A]">{config.title}</h4>
        <span className="rounded-md border border-slate-200 bg-[#F8FAFC] px-2 py-0.5 font-mono text-[10px] font-medium uppercase text-slate-600">
          {config.type} · {config.data.length} điểm
        </span>
      </div>
      {chartBody}
    </div>
  );
}
