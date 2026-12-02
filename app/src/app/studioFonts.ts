import localFont from "next/font/local";

// Scoped design faces for Content Studio previews (ImageDesigner, PreviewStage)
// and the Content Studio font picker in /settings/branding. Kept out of root
// layout.tsx so everyday operational routes load only the 2 Geist chrome faces.

export const inter = localFont({
  src: "./fonts/google/inter-400-700-normal.woff2",
  weight: "400 700",
  display: "swap",
  variable: "--font-inter",
});

export const hanken = localFont({
  src: "./fonts/google/hanken-grotesk-300-700-normal.woff2",
  weight: "300 700",
  display: "swap",
  variable: "--font-hanken",
});

export const familjen = localFont({
  src: "./fonts/google/familjen-grotesk-400-700-normal.woff2",
  weight: "400 700",
  display: "swap",
  variable: "--font-familjen",
});

export const nebula = localFont({
  src: "./fonts/Nebula-Regular.otf",
  display: "swap",
  variable: "--font-nebula",
});

export const nebulaHollow = localFont({
  src: "./fonts/Nebula-Hollow.otf",
  display: "swap",
  variable: "--font-heading-hollow",
});

export const preon = localFont({
  src: "./fonts/Preon.otf",
  display: "swap",
  variable: "--font-preon",
  declarations: [{ prop: "unicode-range", value: "U+0020, U+0041-005A, U+0061-007A" }],
  adjustFontFallback: false,
});

export const clashDisplay = localFont({
  src: "./fonts/ClashDisplay-Variable.ttf",
  display: "swap",
  variable: "--font-clash",
  weight: "200 700",
});

export const manrope = localFont({
  src: "./fonts/google/manrope-400-700-normal.woff2",
  weight: "400 700",
  display: "swap",
  variable: "--font-manrope",
});

export const spaceGrotesk = localFont({
  src: "./fonts/google/space-grotesk-400-700-normal.woff2",
  weight: "400 700",
  display: "swap",
  variable: "--font-space-grotesk",
});

export const playfairDisplay = localFont({
  src: "./fonts/google/playfair-display-400-700-normal.woff2",
  weight: "400 700",
  display: "swap",
  variable: "--font-playfair",
});

export const bebasNeue = localFont({
  src: "./fonts/google/bebas-neue-400-normal.woff2",
  weight: "400",
  display: "swap",
  variable: "--font-bebas",
});

export const STUDIO_FONT_VARS = `${inter.variable} ${hanken.variable} ${familjen.variable} ${nebula.variable} ${nebulaHollow.variable} ${preon.variable} ${clashDisplay.variable} ${manrope.variable} ${spaceGrotesk.variable} ${playfairDisplay.variable} ${bebasNeue.variable}`;
