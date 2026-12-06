import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

type WeeklyChartPoint = { day: string; value: number };

export default function WeeklyChart({ data }: { data: WeeklyChartPoint[] }) {
  return (
    <div className="chart-wrap">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 3, bottom: 0, left: -21 }}>
          <CartesianGrid vertical={false} stroke="#edf0e9" strokeDasharray="3 5" />
          <XAxis dataKey="day" axisLine={false} tickLine={false} tick={{ fill: "#98a095", fontSize: 11 }} dy={8} />
          <YAxis
            domain={[0, 100]}
            axisLine={false}
            tickLine={false}
            tick={{ fill: "#98a095", fontSize: 10 }}
            tickFormatter={(value: number) => `${value}%`}
          />
          <Tooltip cursor={{ fill: "#f3f5ef" }} formatter={(value) => [`${value ?? 0}%`, "Hoàn thành"]} />
          <Bar dataKey="value" fill="#6d9c79" radius={[6, 6, 2, 2]} maxBarSize={27} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
