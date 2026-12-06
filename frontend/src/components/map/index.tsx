"use client";

import dynamic from "next/dynamic";

// Leaflet touches `window`; load it client-side only and keep it out of the initial bundle.
export const LeafletMap = dynamic(() => import("./LeafletMap"), {
  ssr: false,
  loading: () => (
    <div className="skeleton grid h-full w-full place-items-center rounded-none text-sm text-muted" role="status">
      Loading map…
    </div>
  ),
});
export type { MapLine, MapPoint } from "./LeafletMap";
