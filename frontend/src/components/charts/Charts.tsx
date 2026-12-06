"use client";

import {
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Legend,
  Line,
  Pie,
  PieChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

const reduce = typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const anim = { isAnimationActive: !reduce, animationDuration: 700 };
const axis = { stroke: "#8a9aa1", fontSize: 11, tickLine: false, axisLine: false } as const;
const shortDate = (d: string) => new Date(d).toLocaleDateString("en-IN", { day: "numeric", month: "short" });

export function Donut({
  data,
  center,
  sub,
}: {
  data: { name: string; value: number; color: string }[];
  center: string;
  sub: string;
}) {
  return (
    <div className="relative h-44 w-44 shrink-0">
      <ResponsiveContainer>
        <PieChart>
          <Pie
            data={data}
            dataKey="value"
            nameKey="name"
            innerRadius="68%"
            outerRadius="100%"
            stroke="none"
            startAngle={90}
            endAngle={-270}
            {...anim}
          >
            {data.map((d) => (
              <Cell key={d.name} fill={d.color} />
            ))}
          </Pie>
        </PieChart>
      </ResponsiveContainer>
      <div className="pointer-events-none absolute inset-0 grid place-items-center text-center">
        <div>
          <div className="text-2xl font-bold tabular-nums">{center}</div>
          <div className="text-xs text-muted">{sub}</div>
        </div>
      </div>
    </div>
  );
}

export function TrendArea({
  data,
  x,
  y,
  unit,
}: {
  data: Record<string, unknown>[];
  x: string;
  y: string;
  unit: string;
}) {
  return (
    <ResponsiveContainer width="100%" height={220}>
      <ComposedChart data={data} margin={{ top: 8, right: 8, left: -8, bottom: 0 }}>
        <defs>
          <linearGradient id="ta" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#087f78" stopOpacity={0.22} />
            <stop offset="100%" stopColor="#087f78" stopOpacity={0} />
          </linearGradient>
        </defs>
        <CartesianGrid stroke="#eef2f3" vertical={false} />
        <XAxis dataKey={x} tickFormatter={shortDate} {...axis} minTickGap={24} />
        <YAxis {...axis} width={48} />
        <Tooltip
          labelFormatter={(l) => shortDate(String(l))}
          formatter={(v) => [`${Number(v).toLocaleString("en-IN")} ${unit}`, "Consumption"]}
        />
        <Area type="monotone" dataKey={y} stroke="#087f78" strokeWidth={2} fill="url(#ta)" {...anim} />
      </ComposedChart>
    </ResponsiveContainer>
  );
}

export interface ForecastPoint {
  date: string;
  actual?: number;
  mean?: number;
  band?: [number, number];
}

export function ForecastChart({
  data,
  boundary,
  height = 280,
}: {
  data: ForecastPoint[];
  boundary: string;
  height?: number;
}) {
  return (
    <ResponsiveContainer width="100%" height={height}>
      <ComposedChart data={data} margin={{ top: 16, right: 12, left: -8, bottom: 0 }}>
        <CartesianGrid stroke="#eef2f3" vertical={false} />
        <XAxis dataKey="date" tickFormatter={shortDate} {...axis} minTickGap={28} />
        <YAxis {...axis} width={48} />
        <Tooltip
          labelFormatter={(l) => shortDate(String(l))}
          formatter={(v, name) =>
            Array.isArray(v)
              ? [`${Math.round(Number(v[0]))}–${Math.round(Number(v[1]))} units`, String(name)]
              : [`${Math.round(Number(v))} units`, String(name)]
          }
        />
        <Legend wrapperStyle={{ fontSize: 12 }} />
        <Area dataKey="band" name="Approx. 80% interval" stroke="none" fill="#18b6a3" fillOpacity={0.18} {...anim} />
        <Line dataKey="actual" name="Actual consumption" stroke="#0b2634" strokeWidth={2} dot={false} {...anim} />
        <Line
          dataKey="mean"
          name="Forecast"
          stroke="#087f78"
          strokeWidth={2}
          strokeDasharray="6 5"
          dot={false}
          {...anim}
        />
        <ReferenceLine
          x={boundary}
          stroke="#8a9aa1"
          strokeDasharray="3 3"
          label={{ value: "Forecast →", position: "insideTopLeft", fontSize: 11, fill: "#52646d" }}
        />
      </ComposedChart>
    </ResponsiveContainer>
  );
}

export function GroupedBars({
  data,
  x,
  series,
  height = 240,
  unit = "",
}: {
  data: Record<string, unknown>[];
  x: string;
  series: { key: string; name: string; color: string }[];
  height?: number;
  unit?: string;
}) {
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart data={data} margin={{ top: 8, right: 8, left: -8, bottom: 0 }}>
        <CartesianGrid stroke="#eef2f3" vertical={false} />
        <XAxis dataKey={x} {...axis} interval={0} tick={{ fontSize: 11 }} />
        <YAxis {...axis} width={48} />
        <Tooltip formatter={(v, n) => [`${Math.round(Number(v) * 100) / 100}${unit}`, String(n)]} />
        <Legend wrapperStyle={{ fontSize: 12 }} />
        {series.map((s) => (
          <Bar
            key={s.key}
            dataKey={s.key}
            name={s.name}
            fill={s.color}
            radius={[4, 4, 0, 0]}
            maxBarSize={34}
            {...anim}
          />
        ))}
      </BarChart>
    </ResponsiveContainer>
  );
}

export function MultiLine({
  data,
  series,
  height = 260,
  xLabel,
}: {
  data: Record<string, unknown>[];
  series: { key: string; name: string; color: string; dashed?: boolean }[];
  height?: number;
  xLabel: string;
}) {
  return (
    <ResponsiveContainer width="100%" height={height}>
      <ComposedChart data={data} margin={{ top: 8, right: 12, left: -4, bottom: 0 }}>
        <CartesianGrid stroke="#eef2f3" vertical={false} />
        <XAxis
          dataKey="x"
          {...axis}
          label={{ value: xLabel, position: "insideBottomRight", offset: -2, fontSize: 11 }}
        />
        <YAxis {...axis} width={56} />
        <Tooltip
          formatter={(v, n) => [Math.round(Number(v)).toLocaleString("en-IN"), String(n)]}
          labelFormatter={(l) => `${xLabel} ${l}`}
        />
        <Legend wrapperStyle={{ fontSize: 12 }} />
        {series.map((s) => (
          <Line
            key={s.key}
            dataKey={s.key}
            name={s.name}
            stroke={s.color}
            strokeWidth={2}
            dot={false}
            strokeDasharray={s.dashed ? "6 5" : undefined}
            {...anim}
          />
        ))}
      </ComposedChart>
    </ResponsiveContainer>
  );
}
