const nf = new Intl.NumberFormat("en-IN");
export const num = (n: number | null | undefined, digits = 0) =>
  n === null || n === undefined ? "—" : digits ? n.toFixed(digits) : nf.format(Math.round(n));
export const inr = (n: number) =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(n);
export const pct = (n: number | null | undefined, digits = 0) =>
  n === null || n === undefined ? "—" : `${(n * 100).toFixed(digits)}%`;
export const date = (s: string | null | undefined) =>
  s ? new Date(s).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—";
export const time = (s: string | null | undefined) =>
  s ? new Date(s).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", second: "2-digit" }) : "—";

export function ago(s: string | null | undefined, now = Date.now()) {
  if (!s) return "never";
  const sec = Math.max(0, Math.round((now - new Date(s).getTime()) / 1000));
  if (sec < 10) return "just now";
  if (sec < 60) return `${sec}s ago`;
  if (sec < 3600) return `${Math.floor(sec / 60)}m ago`;
  if (sec < 86400) return `${Math.floor(sec / 3600)}h ago`;
  return `${Math.floor(sec / 86400)}d ago`;
}

export const ROLE_LABEL: Record<string, string> = {
  network_admin: "Network Administrator",
  district_admin: "District Administrator",
  facility_manager: "Facility Manager",
  inventory_officer: "Inventory Officer / Pharmacist",
  procurement_officer: "Procurement Officer",
  viewer: "Viewer / Auditor",
};

export const EVENT_LABEL: Record<string, string> = {
  "inventory.updated": "Inventory updated",
  "alert.created": "Alert raised",
  "alert.resolved": "Alert resolved",
  "transfer.proposed": "Transfer proposed",
  "transfer.approved": "Transfer approved",
  "transfer.rejected": "Transfer rejected",
  "transfer.dispatched": "Transfer dispatched",
  "transfer.received": "Transfer received",
  "forecast.generated": "Forecast generated",
  "simulation.completed": "Simulation completed",
  "purchase_order.created": "Purchase order created",
  "purchase_order.approved": "Purchase order approved",
  "purchase_order.status_changed": "Purchase order updated",
  "facility.status_changed": "Facility updated",
  "settings.updated": "Settings updated",
};

export function eventText(e: { type: string; payload: Record<string, unknown> }) {
  const p = e.payload as Record<string, string | number | undefined>;
  if (e.type.startsWith("transfer.")) return `${p.quantity} × ${p.medicine}: ${p.from} → ${p.to}`;
  if (e.type === "inventory.updated") {
    const change = typeof p.change === "number" ? (p.change > 0 ? `+${p.change}` : `${p.change}`) : "";
    return [p.medicine, p.facility, p.kind, change].filter(Boolean).join(" · ");
  }
  if (e.type.startsWith("alert.") || e.type.startsWith("purchase_order"))
    return String(p.title ?? `${p.po_number ?? ""} ${p.status ?? ""}`);
  if (e.type === "forecast.generated") return `${p.medicine} (${p.scope})`;
  return String(p.name ?? p.medicine ?? "");
}
