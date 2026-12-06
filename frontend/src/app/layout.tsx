import type { Metadata, Viewport } from "next";
import { Inter } from "next/font/google";
import "./globals.css";

const inter = Inter({ subsets: ["latin"], variable: "--font-inter", display: "swap" });

export const metadata: Metadata = {
  title: { default: "AUSHADHI NET — Healthcare Supply Intelligence Network", template: "%s · AUSHADHI NET" },
  description:
    "Predict medicine shortages, verify inventory, redistribute surplus and plan procurement across healthcare facilities.",
};

export const viewport: Viewport = { themeColor: "#0b2634" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={inter.variable}>
      <body className="min-h-dvh font-sans">{children}</body>
    </html>
  );
}
