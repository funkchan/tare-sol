import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Tare — Payouts in balance",
  description: "A precision workspace for Solana payout planning.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body>{children}</body></html>;
}
