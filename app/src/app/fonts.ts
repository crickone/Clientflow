import localFont from "next/font/local";

// The 3 vendored ADONIS chrome faces — loaded globally via CHROME_FONT_VARS in
// layout.tsx. All files live under ./fonts/google so builds never hit Google
// Fonts over the network. Content Studio design fonts are scoped separately in
// ./studioFonts.ts so everyday routes ship 3 faces instead of 14.

export const inter = localFont({
  src: "./fonts/google/inter-400-700-normal.woff2",
  weight: "400 700",
  display: "swap",
  variable: "--font-inter",
});

export const interTight = localFont({
  src: "./fonts/google/inter-tight-400-700-normal.woff2",
  weight: "400 700",
  display: "swap",
  variable: "--font-inter-tight",
});

export const mono = localFont({
  src: [
    { path: "./fonts/google/space-mono-400-normal.woff2", weight: "400", style: "normal" },
    { path: "./fonts/google/space-mono-700-normal.woff2", weight: "700", style: "normal" },
  ],
  display: "swap",
  variable: "--font-mono",
});

export const CHROME_FONT_VARS = `${inter.variable} ${interTight.variable} ${mono.variable}`;
