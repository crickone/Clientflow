"use client";

import * as TabsPrimitive from "@radix-ui/react-tabs";
import * as React from "react";
import { cn } from "@/lib/utils";

export const Tabs = TabsPrimitive.Root;

export const TabsList = React.forwardRef<
  React.ElementRef<typeof TabsPrimitive.List>,
  React.ComponentPropsWithoutRef<typeof TabsPrimitive.List>
>(({ className, style, ...props }, ref) => (
  <TabsPrimitive.List
    ref={ref}
    className={cn(className)}
    style={{
      display: "flex",
      alignItems: "center",
      gap: 4,
      paddingBottom: 12,
      borderBottom: "1px solid var(--hairline)",
      // Tab strips (e.g. the 8-tab client profile) scroll horizontally instead of
      // overflowing the page on mobile.
      overflowX: "auto",
      scrollbarWidth: "none",
      ...style,
    }}
    {...props}
  />
));
TabsList.displayName = "TabsList";

export const TabsTrigger = React.forwardRef<
  React.ElementRef<typeof TabsPrimitive.Trigger>,
  React.ComponentPropsWithoutRef<typeof TabsPrimitive.Trigger>
>(({ className, style, ...props }, ref) => (
  <TabsPrimitive.Trigger
    ref={ref}
    className={cn("tab-trigger", className)}
    style={{
      display: "inline-flex",
      alignItems: "center",
      gap: 7,
      height: 32,
      padding: "0 12px",
      cursor: "pointer",
      font: "inherit",
      fontSize: 14.5,
      fontWeight: 500,
      background: "transparent",
      border: "1px solid transparent",
      borderRadius: 8,
      whiteSpace: "nowrap",
      flexShrink: 0,
      transition: "color 0.14s var(--ease), background-color 0.14s var(--ease), border-color 0.14s var(--ease)",
      ...style,
    }}
    {...props}
  />
));
TabsTrigger.displayName = "TabsTrigger";

export const TabsContent = React.forwardRef<
  React.ElementRef<typeof TabsPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof TabsPrimitive.Content>
>(({ className, style, ...props }, ref) => (
  <TabsPrimitive.Content
    ref={ref}
    className={cn(className)}
    style={{ paddingTop: 20, ...style }}
    {...props}
  />
));
TabsContent.displayName = "TabsContent";
