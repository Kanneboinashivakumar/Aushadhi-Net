"use client";

import dynamic from "next/dynamic";

// Recharts is large: split it out so page shells and data tables render first.
const loading = () => <div className="skeleton h-[220px] w-full" role="status" aria-label="Loading chart" />;
export const Donut = dynamic(() => import("./Charts").then((m) => m.Donut), {
  ssr: false,
  loading: () => <div className="skeleton size-44 rounded-full" />,
});
export const TrendArea = dynamic(() => import("./Charts").then((m) => m.TrendArea), { ssr: false, loading });
export const ForecastChart = dynamic(() => import("./Charts").then((m) => m.ForecastChart), { ssr: false, loading });
export const GroupedBars = dynamic(() => import("./Charts").then((m) => m.GroupedBars), { ssr: false, loading });
export const MultiLine = dynamic(() => import("./Charts").then((m) => m.MultiLine), { ssr: false, loading });
export type { ForecastPoint } from "./Charts";
