"use client";

import * as DialogPrimitive from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import * as React from "react";

export const Dialog = DialogPrimitive.Root;
export const DialogTrigger = DialogPrimitive.Trigger;
export const DialogClose = DialogPrimitive.Close;

export const DialogContent = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content> & {
    title?: string;
    description?: string;
    width?: number;
  }
>(({ children, title, description, width = 560, ...props }, ref) => (
  <DialogPrimitive.Portal>
    <DialogPrimitive.Overlay
      className="anim-overlay"
      style={{
        position: "fixed",
        inset: 0,
        background: "rgba(10,10,10,0.32)",
        backdropFilter: "blur(6px)",
        WebkitBackdropFilter: "blur(6px)",
        zIndex: 60,
      }}
    />
    <DialogPrimitive.Content
      ref={ref}
      className="anim-dialog"
      {...props}
      style={{
        position: "fixed",
        top: "50%",
        left: "50%",
        transform: "translate(-50%, -50%)",
        width: "min(94vw, " + width + "px)",
        maxHeight: "92vh",
        overflowY: "auto",
        background: "var(--surface-1)",
        border: "1px solid var(--hairline)",
        borderRadius: "var(--radius-lg)",
        boxShadow: "var(--shadow-3)",
        zIndex: 70,
        padding: 24,
      }}
    >
      {title && (
        <DialogPrimitive.Title
          style={{
            fontFamily: "var(--font-heading), sans-serif",
            fontSize: 18,
            fontWeight: 600,
            letterSpacing: "-0.015em",
            textTransform: "none",
            color: "var(--text-primary)",
            marginBottom: description ? 6 : 18,
          }}
        >
          {title}
        </DialogPrimitive.Title>
      )}
      {description && (
        <DialogPrimitive.Description
          style={{
            color: "var(--text-secondary)",
            fontSize: 14,
            marginBottom: 20,
          }}
        >
          {description}
        </DialogPrimitive.Description>
      )}
      {children}
      <DialogPrimitive.Close
        aria-label="Close"
        style={{
          position: "absolute",
          top: 16,
          right: 16,
          background: "transparent",
          border: "none",
          color: "var(--text-tertiary)",
          cursor: "pointer",
          padding: 6,
          borderRadius: "var(--radius)",
          display: "inline-flex",
        }}
      >
        <X size={16} />
      </DialogPrimitive.Close>
    </DialogPrimitive.Content>
  </DialogPrimitive.Portal>
));
DialogContent.displayName = "DialogContent";
