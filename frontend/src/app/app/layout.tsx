"use client";

import { AppShell } from "@/components/AppShell";
import { LiveProvider } from "@/lib/live";
import Providers from "./providers";

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <Providers>
      <LiveProvider>
        <AppShell>{children}</AppShell>
      </LiveProvider>
    </Providers>
  );
}
