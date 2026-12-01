"use client";

import { createContext, useContext, type ReactNode } from "react";

import type { ToolLabels } from "./toolLabels";

const ToolLabelsContext = createContext<ToolLabels>({});

/** The tools' step labels for the chat below it, computed on the server from the tool definitions. */
export function ToolLabelsProvider({ labels, children }: { labels: ToolLabels; children: ReactNode }) {
  return <ToolLabelsContext.Provider value={labels}>{children}</ToolLabelsContext.Provider>;
}

export function useToolLabels(): ToolLabels {
  return useContext(ToolLabelsContext);
}
