"use client";

import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { useEffect, useMemo } from "react";
import { MapContainer, Marker, Polyline, TileLayer, Tooltip, useMap } from "react-leaflet";

export interface MapPoint {
  id: string;
  lat: number;
  lng: number;
  color: string;
  label: string; // 1-2 chars inside marker
  title: string; // accessible name / tooltip
  size?: number;
}
export interface MapLine {
  id: string;
  from: [number, number];
  to: [number, number];
  color: string;
  dashed?: boolean;
  title: string;
}

const TILE = process.env.NEXT_PUBLIC_MAP_TILE_URL ?? "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png";

/** Re-fit only when the set of coordinates changes, not on every re-render (live updates re-create the array). */
function FitBounds({ points }: { points: MapPoint[] }) {
  const map = useMap();
  const coords = points
    .map((p) => `${p.lat},${p.lng}`)
    .sort()
    .join(";");
  useEffect(() => {
    if (!coords) return;
    const latLngs = coords.split(";").map((c) => c.split(",").map(Number) as [number, number]);
    map.fitBounds(L.latLngBounds(latLngs), { padding: [36, 36], maxZoom: 9 });
  }, [coords, map]);
  return null;
}

function icon(p: MapPoint, selected: boolean) {
  const s = p.size ?? 28;
  return L.divIcon({
    className: "",
    iconSize: [s, s],
    iconAnchor: [s / 2, s / 2],
    html: `<div class="facility-marker${selected ? " is-selected" : ""}" style="width:${s}px;height:${s}px;background:${p.color}">${p.label}</div>`,
  });
}

export default function LeafletMap({
  points,
  lines = [],
  selectedId,
  onSelect,
  className = "h-full w-full",
}: {
  points: MapPoint[];
  lines?: MapLine[];
  selectedId?: string | null;
  onSelect?: (id: string) => void;
  className?: string;
}) {
  const icons = useMemo(() => new Map(points.map((p) => [p.id, icon(p, p.id === selectedId)])), [points, selectedId]);
  return (
    <MapContainer center={[17.6, 78.6]} zoom={8} scrollWheelZoom className={className} keyboard>
      <TileLayer
        url={TILE}
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
        maxZoom={18}
      />
      <FitBounds points={points} />
      {lines.map((l) => (
        <Polyline
          key={l.id}
          positions={[l.from, l.to]}
          pathOptions={{ color: l.color, weight: 3, opacity: 0.85, dashArray: l.dashed ? "8 7" : undefined }}
        >
          <Tooltip sticky>{l.title}</Tooltip>
        </Polyline>
      ))}
      {points.map((p) => (
        <Marker
          key={p.id}
          position={[p.lat, p.lng]}
          icon={icons.get(p.id)!}
          title={p.title}
          alt={p.title}
          keyboard
          eventHandlers={{
            click: () => onSelect?.(p.id),
            keypress: (e) => (e.originalEvent as KeyboardEvent).key === "Enter" && onSelect?.(p.id),
          }}
        >
          <Tooltip direction="top" offset={[0, -14]}>
            {p.title}
          </Tooltip>
        </Marker>
      ))}
    </MapContainer>
  );
}
