import type { CSSProperties } from "react";

/** Shared by the treatment editor (TherapyEditor) and the bulk edit dialog (TherapyBulkEdit). */
export const hintStyle: CSSProperties = { fontSize: 12, color: "var(--text-tertiary)", marginTop: 6 };
export const errorStyle: CSSProperties = { ...hintStyle, color: "#dc2626" };
export const selectStyle: CSSProperties = {
  width: "100%",
  height: 42,
  padding: "0 12px",
  borderRadius: "var(--radius)",
  border: "1px solid var(--hairline)",
  background: "var(--surface-1)",
  color: "var(--text-primary)",
  fontSize: 14,
  fontFamily: "inherit",
};
