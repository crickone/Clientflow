import type { ReactNode } from "react";
import "./globals.css";
import { body, heading, mono } from "./fonts";
import { Toaster } from "@/components/ui/Toaster";

export const metadata = { title: "ADONIS Platform" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html
      lang="en"
      className={`${body.variable} ${heading.variable} ${mono.variable}`}
    >
      <body>
        {children}
        <Toaster />
      </body>
    </html>
  );
}
