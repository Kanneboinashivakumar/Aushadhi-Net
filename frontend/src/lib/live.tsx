"use client";

import { useQueryClient } from "@tanstack/react-query";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { api, ApiError, WS_URL, type NetEvent } from "./api";

export type ConnState = "connecting" | "connected" | "reconnecting" | "offline";

interface Live {
  state: ConnState;
  events: NetEvent[];
  lastEventAt: string | null;
  lastMessageAt: number | null;
}

const LiveCtx = createContext<Live>({ state: "connecting", events: [], lastEventAt: null, lastMessageAt: null });
export const useLive = () => useContext(LiveCtx);

const SKIP_INVALIDATE = new Set(["forecast", "simulation", "simulations", "me", "roles", "scenarios"]);

/**
 * One WebSocket per tab. Reconnects with exponential backoff, replays missed events via the
 * `since` cursor, de-duplicates by event id and refetches authoritative server state on every
 * change (throttled) — the browser never mutates stock locally.
 */
export function LiveProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const [state, setState] = useState<ConnState>("connecting");
  const [events, setEvents] = useState<NetEvent[]>([]);
  const [lastMessageAt, setLastMessageAt] = useState<number | null>(null);
  const seen = useRef(new Set<string>());
  const cursor = useRef<string | null>(null);

  useEffect(() => {
    let ws: WebSocket | null = null;
    let attempt = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let invalidateTimer: ReturnType<typeof setTimeout> | undefined;
    let closed = false;

    const invalidate = () => {
      if (invalidateTimer) return;
      invalidateTimer = setTimeout(() => {
        invalidateTimer = undefined;
        qc.invalidateQueries({ predicate: (q) => !SKIP_INVALIDATE.has(String(q.queryKey[0])) });
      }, 800);
    };

    const retry = () => {
      setState(navigator.onLine ? "reconnecting" : "offline");
      attempt += 1;
      timer = setTimeout(connect, Math.min(30_000, 1000 * 2 ** Math.min(attempt, 5)));
    };

    const connect = async () => {
      if (!navigator.onLine) {
        setState("offline");
        return;
      }
      // WebSockets can't go through the same-origin proxy, so authenticate with a 2-minute stream token.
      let token: string;
      try {
        token = (await api<{ token: string }>("/auth/ws-token")).token;
      } catch (e) {
        if (!closed && !(e instanceof ApiError && e.status === 401)) retry();
        return; // 401 -> api() already redirects to /login
      }
      if (closed) return;
      const params = new URLSearchParams({ token });
      if (cursor.current) params.set("since", cursor.current);
      ws = new WebSocket(`${WS_URL}?${params}`);
      ws.onopen = () => {
        if (attempt > 0) invalidate(); // refetch authoritative state after a gap
        attempt = 0;
        setState("connected");
      };
      ws.onmessage = (m) => {
        setLastMessageAt(Date.now());
        const ev = JSON.parse(m.data) as NetEvent & { type: string };
        if (ev.type === "hello" || ev.type === "heartbeat") return;
        if (seen.current.has(ev.id)) return;
        seen.current.add(ev.id);
        cursor.current = ev.occurred_at;
        setEvents((prev) => [ev, ...prev].slice(0, 60));
        invalidate();
      };
      ws.onclose = (e) => {
        if (closed) return;
        if (e.code === 4401) {
          window.location.href = "/login";
          return;
        }
        retry();
      };
    };

    const goOnline = () => {
      clearTimeout(timer);
      attempt = Math.max(attempt, 1);
      connect();
    };
    const goOffline = () => setState("offline");
    window.addEventListener("online", goOnline);
    window.addEventListener("offline", goOffline);
    cursor.current = new Date().toISOString();
    connect();
    return () => {
      closed = true;
      clearTimeout(timer);
      clearTimeout(invalidateTimer);
      window.removeEventListener("online", goOnline);
      window.removeEventListener("offline", goOffline);
      ws?.close();
    };
  }, [qc]);

  return (
    <LiveCtx.Provider value={{ state, events, lastEventAt: events[0]?.occurred_at ?? null, lastMessageAt }}>
      {children}
    </LiveCtx.Provider>
  );
}
