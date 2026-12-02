import localFont from "next/font/local";

// Vendored ADONIS chrome faces — identical to the main app so the platform
// console matches pixel-for-pixel and builds never depend on Google Fonts.

export const body = localFont({
  src: "./fonts/inter-400-700-normal.woff2",
  weight: "400 700",
  display: "swap",
  variable: "--font-body",
});

export const heading = localFont({
  src: "./fonts/inter-tight-400-700-normal.woff2",
  weight: "400 700",
  display: "swap",
  variable: "--font-heading",
});

export const mono = localFont({
  src: [
    { path: "./fonts/space-mono-400-normal.woff2", weight: "400", style: "normal" },
    { path: "./fonts/space-mono-700-normal.woff2", weight: "700", style: "normal" },
  ],
  display: "swap",
  variable: "--font-mono",
});
