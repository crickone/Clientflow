interface Props {
  initials: string;
  size?: number;
  colour?: string;
}

export function Avatar({ initials, size = 36, colour }: Props) {
  const bg = colour ?? "var(--surface-2)";
  return (
    <div
      style={{
        width: size,
        height: size,
        borderRadius: "50%",
        background: bg,
        color: colour ? "#fff" : "var(--text-primary)",
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        fontFamily: "inherit",
        fontSize: Math.round(size * 0.36),
        fontWeight: 600,
        letterSpacing: "0.01em",
        flexShrink: 0,
        border: "1px solid var(--hairline)",
      }}
    >
      {initials}
    </div>
  );
}
