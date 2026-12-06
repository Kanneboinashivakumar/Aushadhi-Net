"use client";

import { useQuery } from "@tanstack/react-query";
import {
  ArrowRightLeft,
  BarChart3,
  Bell,
  Boxes,
  Building2,
  ChevronDown,
  FileText,
  LayoutDashboard,
  LogOut,
  Menu,
  Radio,
  Search,
  Settings,
  ShoppingCart,
  Users,
  X,
  Zap,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { api, qs, type Me } from "@/lib/api";
import { ago, EVENT_LABEL, eventText, ROLE_LABEL } from "@/lib/format";
import { useLive, type ConnState } from "@/lib/live";
import { cx } from "./cx";
import { Logo } from "./Logo";

const NAV = [
  { href: "/app/dashboard", label: "Dashboard", icon: LayoutDashboard },
  { href: "/app/network", label: "Live Network", icon: Radio, live: true },
  { href: "/app/inventory", label: "Inventory", icon: Boxes },
  { href: "/app/predictions", label: "Predictions", icon: BarChart3 },
  { href: "/app/redistribution", label: "Redistribution", icon: ArrowRightLeft },
  { href: "/app/procurement", label: "Procurement", icon: ShoppingCart },
  { href: "/app/crisis", label: "Crisis Simulator", icon: Zap },
  { href: "/app/reports", label: "Reports", icon: FileText },
  { sep: true },
  { href: "/app/facilities", label: "Facilities", icon: Building2 },
  { href: "/app/users", label: "Users & Roles", icon: Users },
  { href: "/app/settings", label: "Settings", icon: Settings },
] as const;

const MeCtx = createContext<Me | null>(null);
export function useMe(): Me {
  const me = useContext(MeCtx);
  if (!me) throw new Error("useMe outside AppShell");
  return me;
}
export const useCan = () => {
  const me = useMe();
  return (perm: string) => me.permissions.includes(perm);
};

const connText: Record<ConnState, [string, string]> = {
  connected: ["bg-teal-accent", "Connected"],
  connecting: ["bg-warning", "Connecting"],
  reconnecting: ["bg-warning", "Reconnecting"],
  offline: ["bg-danger", "Offline"],
};

export function ConnBadge({ className }: { className?: string }) {
  const { state } = useLive();
  const [dot, label] = connText[state];
  return (
    <span
      className={cx("inline-flex items-center gap-1.5 text-xs font-medium", className)}
      role="status"
      aria-live="polite"
    >
      <span className={cx("size-2 rounded-full", dot, state === "connected" && "live-dot")} aria-hidden />
      {label}
    </span>
  );
}

function Sidebar({ open, onClose }: { open: boolean; onClose: () => void }) {
  const path = usePathname();
  const { state } = useLive();
  return (
    <>
      <div
        aria-hidden
        onClick={onClose}
        className={cx(
          "fixed inset-0 z-40 bg-navy/50 transition-opacity duration-200 lg:hidden",
          open ? "opacity-100" : "pointer-events-none opacity-0",
        )}
      />
      <aside
        className={cx(
          "fixed inset-y-0 left-0 z-50 flex w-64 flex-col bg-navy text-white transition-transform duration-250 ease-[cubic-bezier(.22,1,.36,1)] lg:translate-x-0",
          open ? "translate-x-0" : "-translate-x-full",
        )}
        aria-label="Primary"
      >
        <div className="flex items-center justify-between px-5 py-5">
          <Link href="/app/dashboard" onClick={onClose}>
            <Logo dark />
          </Link>
          <button
            onClick={onClose}
            className="rounded p-1 text-white/70 hover:bg-white/10 lg:hidden"
            aria-label="Close menu"
          >
            <X className="size-5" />
          </button>
        </div>
        <nav className="flex-1 space-y-0.5 overflow-y-auto px-3 pb-4">
          {NAV.map((n, i) =>
            "sep" in n ? (
              <hr key={i} className="mx-2 my-3 border-white/10" />
            ) : (
              <Link
                key={n.href}
                href={n.href}
                onClick={onClose}
                aria-current={path.startsWith(n.href) ? "page" : undefined}
                className={cx(
                  "group relative flex items-center gap-3 rounded-lg px-3 py-2.5 text-[14px] font-medium transition-colors duration-200",
                  path.startsWith(n.href) ? "bg-teal text-white" : "text-white/80 hover:bg-white/8 hover:text-white",
                )}
              >
                <n.icon className="size-[18px] transition-transform duration-200 group-hover:scale-110" aria-hidden />
                {n.label}
                {"live" in n && (
                  <span
                    className={cx(
                      "ml-auto rounded-md px-1.5 py-0.5 text-[10px] font-bold uppercase",
                      state === "connected" ? "bg-teal-accent/90 text-navy" : "bg-white/15 text-white/80",
                    )}
                  >
                    {state === "connected" ? "Live" : state === "offline" ? "Offline" : "…"}
                  </span>
                )}
              </Link>
            ),
          )}
        </nav>
        <div className="m-3 rounded-xl border border-white/10 bg-white/5 p-4 text-xs text-white/75">
          <p className="font-semibold text-white">Live demo network</p>
          <p className="mt-1">Synthetic data. Background events come from the local demo event simulator.</p>
        </div>
      </aside>
    </>
  );
}

interface SearchResult {
  medicines: { id: string; label: string; category: string }[];
  facilities: { id: string; label: string; district: string }[];
  batches: { id: string; label: string; facility_id: string; medicine_id: string }[];
}

function GlobalSearch() {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [debounced, setDebounced] = useState("");
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(q.trim()), 250);
    return () => clearTimeout(t);
  }, [q]);
  const { data, isFetching } = useQuery({
    queryKey: ["search", debounced],
    queryFn: ({ signal }) => api<SearchResult>(`/search${qs({ q: debounced })}`, { signal }),
    enabled: debounced.length >= 2,
  });
  useEffect(() => {
    const close = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const key = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        box.current?.querySelector("input")?.focus();
      }
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", key);
    };
  }, []);
  const go = (href: string) => {
    setOpen(false);
    setQ("");
    router.push(href);
  };
  const items = data
    ? [
        ...data.medicines.map((m) => ({
          k: `m${m.id}`,
          label: m.label,
          sub: `Medicine · ${m.category}`,
          href: `/app/inventory?medicine_id=${m.id}`,
        })),
        ...data.facilities.map((f) => ({
          k: `f${f.id}`,
          label: f.label,
          sub: `Facility · ${f.district}`,
          href: `/app/facilities?id=${f.id}`,
        })),
        ...data.batches.map((b) => ({
          k: `b${b.id}`,
          label: b.label,
          sub: "Batch",
          href: `/app/inventory?facility_id=${b.facility_id}&medicine_id=${b.medicine_id}&open=1`,
        })),
      ]
    : [];
  return (
    <div ref={box} className="relative w-full max-w-md">
      <label htmlFor="global-search" className="sr-only">
        Search medicines, facilities, batches
      </label>
      <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" aria-hidden />
      <input
        id="global-search"
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={(e) => e.key === "Escape" && setOpen(false)}
        placeholder="Search medicines, facilities, batches…"
        className="h-10 w-full rounded-lg border border-line bg-canvas pr-14 pl-9 text-sm transition-[border-color,box-shadow,background-color] outline-none focus:border-teal focus:bg-white focus:ring-2 focus:ring-teal/20"
        autoComplete="off"
        role="combobox"
        aria-expanded={open && debounced.length >= 2}
        aria-controls="search-results"
      />
      <kbd className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 rounded border border-line bg-white px-1.5 text-[10px] text-muted">
        Ctrl K
      </kbd>
      {open && debounced.length >= 2 && (
        <ul
          id="search-results"
          role="listbox"
          className="anim-fade absolute top-12 right-0 left-0 z-50 max-h-80 overflow-y-auto rounded-xl border border-line bg-white p-1.5 shadow-lg"
        >
          {isFetching && !data && <li className="px-3 py-2 text-sm text-muted">Searching…</li>}
          {data && items.length === 0 && <li className="px-3 py-2 text-sm text-muted">No matches for “{debounced}”</li>}
          {items.map((it) => (
            <li key={it.k} role="option" aria-selected={false}>
              <button
                onClick={() => go(it.href)}
                className="w-full rounded-lg px-3 py-2 text-left hover:bg-teal-soft/60 focus:bg-teal-soft/60 focus:outline-none"
              >
                <span className="block text-sm font-medium">{it.label}</span>
                <span className="block text-xs text-muted">{it.sub}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Notifications() {
  const { events } = useLive();
  const [open, setOpen] = useState(false);
  const [seenAt, setSeenAt] = useState(() => new Date().toISOString());
  const unread = events.filter((e) => e.occurred_at > seenAt).length;
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);
  return (
    <div ref={ref} className="relative">
      <button
        onClick={() => {
          setOpen((o) => !o);
          setSeenAt(new Date().toISOString());
        }}
        className="relative rounded-lg p-2 text-ink transition-colors hover:bg-slate-100"
        aria-label={`Notifications${unread ? `, ${unread} new` : ""}`}
        aria-expanded={open}
      >
        <Bell className="size-5" />
        {unread > 0 && (
          <span className="absolute top-1 right-1 grid min-w-4 place-items-center rounded-full bg-teal px-1 text-[10px] font-bold text-white">
            {unread > 9 ? "9+" : unread}
          </span>
        )}
      </button>
      {open && (
        <div className="anim-fade absolute top-12 right-0 z-50 w-[340px] rounded-xl border border-line bg-white shadow-lg">
          <div className="flex items-center justify-between border-b border-line px-4 py-2.5">
            <p className="text-sm font-semibold">Network activity (this session)</p>
            <ConnBadge />
          </div>
          <ul className="max-h-96 overflow-y-auto p-1.5">
            {events.length === 0 && (
              <li className="px-3 py-6 text-center text-sm text-muted">No events since you opened the app.</li>
            )}
            {events.slice(0, 20).map((e) => (
              <li key={e.id} className="rounded-lg px-3 py-2 hover:bg-canvas">
                <p className="text-[13px] font-medium">{EVENT_LABEL[e.type] ?? e.type}</p>
                <p className="truncate text-xs text-muted">{eventText(e)}</p>
                <p className="text-[11px] text-muted">
                  {ago(e.occurred_at)} · {e.source === "demo_simulator" ? "demo simulator" : e.source.replace("_", " ")}
                </p>
              </li>
            ))}
          </ul>
          <Link
            href="/app/network"
            onClick={() => setOpen(false)}
            className="block border-t border-line px-4 py-2.5 text-center text-sm font-semibold text-teal hover:bg-teal-soft/40"
          >
            Open Live Network
          </Link>
        </div>
      )}
    </div>
  );
}

function UserMenu({ me }: { me: Me }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);
  const initials = me.display_name
    .split(" ")
    .map((p) => p[0])
    .slice(0, 2)
    .join("");
  async function logout() {
    await api("/auth/logout", { method: "POST" }).catch(() => undefined);
    window.location.href = "/login";
  }
  return (
    <div ref={ref} className="relative">
      <button
        onClick={() => setOpen((o) => !o)}
        className="flex items-center gap-2.5 rounded-lg p-1 pr-2 hover:bg-slate-100"
        aria-expanded={open}
        aria-haspopup="menu"
      >
        <span className="grid size-9 place-items-center rounded-full bg-teal text-sm font-bold text-white">
          {initials}
        </span>
        <span className="hidden text-left md:block">
          <span className="block text-sm leading-tight font-semibold">{me.display_name}</span>
          <span className="block text-xs text-muted">{ROLE_LABEL[me.role]}</span>
        </span>
        <ChevronDown className="size-4 text-muted" aria-hidden />
      </button>
      {open && (
        <div
          role="menu"
          className="anim-fade absolute top-12 right-0 z-50 w-64 rounded-xl border border-line bg-white p-2 shadow-lg"
        >
          <div className="px-2 py-1.5 text-xs text-muted">
            <p className="font-medium text-ink">{me.email}</p>
            {me.facility && <p>Facility: {me.facility.name}</p>}
            {me.district_scope.length > 0 && <p>Districts: {me.district_scope.join(", ")}</p>}
            {me.is_demo && <p className="mt-1 text-teal">Demo account</p>}
          </div>
          <Link role="menuitem" href="/login?demo=1" className="block rounded-lg px-2 py-2 text-sm hover:bg-canvas">
            Switch demo role
          </Link>
          <button
            role="menuitem"
            onClick={logout}
            className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-sm text-danger hover:bg-danger-soft"
          >
            <LogOut className="size-4" aria-hidden /> Log out
          </button>
        </div>
      )}
    </div>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const [menu, setMenu] = useState(false);
  const me = useQuery({ queryKey: ["me"], queryFn: () => api<Me>("/auth/me"), staleTime: 5 * 60_000 });
  if (me.isPending)
    return (
      <div className="grid min-h-dvh place-items-center" role="status" aria-label="Loading workspace">
        <div className="size-8 animate-spin rounded-full border-2 border-teal border-t-transparent" />
      </div>
    );
  if (me.isError)
    return (
      <div className="grid min-h-dvh place-items-center p-6 text-center">
        <div>
          <p className="font-semibold">Could not load your session.</p>
          <p className="mt-1 text-sm text-muted">{me.error.message}</p>
          <Link href="/login" className="mt-4 inline-block font-semibold text-teal">
            Go to login
          </Link>
        </div>
      </div>
    );
  return (
    <MeCtx.Provider value={me.data}>
      <a
        href="#app-main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-4 focus:left-4 focus:z-[60] focus:rounded-lg focus:bg-white focus:px-3 focus:py-2"
      >
        Skip to content
      </a>
      <Sidebar open={menu} onClose={() => setMenu(false)} />
      <div className="lg:pl-64">
        <header className="sticky top-0 z-30 flex h-16 items-center gap-3 border-b border-line bg-white/95 px-4 backdrop-blur sm:px-6">
          <button
            onClick={() => setMenu(true)}
            className="rounded-lg p-2 hover:bg-slate-100 lg:hidden"
            aria-label="Open menu"
          >
            <Menu className="size-5" />
          </button>
          <GlobalSearch />
          <div className="ml-auto flex items-center gap-2 sm:gap-3">
            <ConnBadge className="hidden sm:inline-flex" />
            <Notifications />
            <UserMenu me={me.data} />
          </div>
        </header>
        <main id="app-main" className="mx-auto max-w-[1500px] p-4 sm:p-6">
          {children}
        </main>
      </div>
    </MeCtx.Provider>
  );
}
