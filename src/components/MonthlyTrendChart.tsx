import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
} from "recharts";
import type { MonthlyTrendItem } from "../types";
import { formatRupiah } from "../utils/formatCurrency";

interface Props {
  data: MonthlyTrendItem[];
}

export function MonthlyTrendChart({ data }: Props) {
  if (!data || data.length === 0) {
    return (
      <p className="py-6 text-center text-sm text-ink-faint">
        Belum ada data perbandingan antar bulan.
      </p>
    );
  }

  return (
    <div className="h-52 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
          <XAxis
            dataKey="label"
            tick={{ fontSize: 11, fill: "#6b7280" }}
            axisLine={false}
            tickLine={false}
          />
          <YAxis
            tick={{ fontSize: 10, fill: "#6b7280" }}
            axisLine={false}
            tickLine={false}
            tickFormatter={(v: number) =>
              v >= 1_000_000 ? `${(v / 1_000_000).toFixed(1)}jt` : v >= 1000 ? `${Math.round(v / 1000)}rb` : String(v)
            }
          />
          <Tooltip
            formatter={(value: number, name: string) => [
              formatRupiah(Number(value)),
              name === "total_income" ? "Pemasukan" : "Pengeluaran",
            ]}
            contentStyle={{
              borderRadius: "10px",
              borderColor: "#e5d5d8",
              fontSize: "12px",
            }}
          />
          <Bar dataKey="total_income" name="total_income" fill="#059669" radius={[4, 4, 0, 0]} />
          <Bar dataKey="total_expense" name="total_expense" fill="#881337" radius={[4, 4, 0, 0]} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
