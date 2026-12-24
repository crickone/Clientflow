"use client";

import { useTheme } from "./ThemeProvider";

interface WalsheLogoProps {
  variant?: "lockup" | "symbol";
  forcePolarity?: "light" | "dark";
  className?: string;
}

/**
 * Renders the official Walshe & Co. vector master SVG.
 * Automatically swaps to the irradiation-compensated dark master
 * (`*-dark.svg`) on Obsidian Dark surfaces per DESIGN.md.
 */
export function WalsheLogo({
  variant = "lockup",
  forcePolarity,
  className = "h-6 w-auto",
}: WalsheLogoProps) {
  const { theme } = useTheme();
  const polarity = forcePolarity ?? theme;

  const src =
    variant === "symbol"
      ? polarity === "dark"
        ? "/brand/walshe-symbol-dark.svg"
        : "/brand/walshe-symbol-color.svg"
      : polarity === "dark"
        ? "/brand/walshe-lockup-horizontal-dark.svg"
        : "/brand/walshe-lockup-horizontal-color.svg";

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt="Walshe & Co."
      className={`block select-none ${className}`}
    />
  );
}
