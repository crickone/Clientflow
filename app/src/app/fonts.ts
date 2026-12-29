import localFont from "next/font/local";

// The 2 vendored ADONIS chrome faces (Geist + Geist Mono) — loaded globally via
// CHROME_FONT_VARS in layout.tsx. All files live under ./fonts/google so builds
// never hit Google Fonts over the network. Content Studio design fonts are scoped
// separately in ./studioFonts.ts so everyday routes ship 2 faces (~52 KB total).

export const geist = localFont({
  src: "./fonts/google/geist-300-800-normal.woff2",
  weight: "300 800",
  display: "swap",
  variable: "--font-geist",
});

export const mono = localFont({
  src: "./fonts/google/geist-mono-400-700-normal.woff2",
  weight: "400 700",
  display: "swap",
  variable: "--font-mono",
});

/** Geometric display face scoped exclusively to the `/app` member shell. */
export const memberDisplay = localFont({
  src: "./fonts/ClashDisplay-Variable.ttf",
  weight: "500 700",
  display: "swap",
  variable: "--font-member-display",
});

export const CHROME_FONT_VARS = `${geist.variable} ${mono.variable}`;
export const MEMBER_FONT_VARS = memberDisplay.variable;
