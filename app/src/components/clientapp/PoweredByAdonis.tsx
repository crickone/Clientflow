import { AdonisMark } from "@/components/ui/AdonisMark";

/**
 * Tasteful, low-contrast attribution colophon shown on the client app login
 * and profile footers so every tenant app wears its own brand while keeping
 * subtle ADONIS product attribution.
 */
export function PoweredByAdonis({ compact = false }: { compact?: boolean }) {
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        gap: 6,
        padding: compact ? "10px 0 4px" : "18px 0 8px",
        color: "var(--text-tertiary)",
        fontSize: 11.5,
        letterSpacing: "0.02em",
      }}
    >
      <AdonisMark size={13} />
      <span>
        Powered by <strong style={{ fontWeight: 600, color: "var(--text-secondary)" }}>ADONIS</strong>
      </span>
    </div>
  );
}
