import type { Metadata } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";
import { startScheduler } from "@/lib/scheduler/ticker";
import "./globals.css";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-mono",
  display: "swap",
});

export const metadata: Metadata = {
  title: "RankPulse — Local & Organic Google Rank Tracker",
  description:
    "Internal agency SEO rank tracker for Google Organic Search and Google Local Pack / Maps rankings.",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  startScheduler();

  return (
    <html lang="en" className={`${inter.variable} ${jetbrainsMono.variable}`}>
      <body className="font-sans antialiased min-h-screen">{children}</body>
    </html>
  );
}
