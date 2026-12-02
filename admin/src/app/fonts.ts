import localFont from "next/font/local";

// Vendored ADONIS chrome faces (Geist + Geist Mono) — identical to the main app
// so the platform console matches pixel-for-pixel with zero external requests.

export const body = localFont({
  src: "./fonts/geist-300-800-normal.woff2",
  weight: "300 800",
  display: "swap",
  variable: "--font-body",
});

export const mono = localFont({
  src: "./fonts/geist-mono-400-700-normal.woff2",
  weight: "400 700",
  display: "swap",
  variable: "--font-mono",
});
