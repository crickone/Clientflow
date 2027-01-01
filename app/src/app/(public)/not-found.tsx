export default function PublicNotFound() {
  return (
    <main
      style={{
        minHeight: "100vh",
        display: "grid",
        placeItems: "center",
        padding: "32px 20px",
        background: "#fafaf8",
        color: "#141413",
        fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
      }}
    >
      <div style={{ maxWidth: 420, textAlign: "center" }}>
        <p style={{ margin: "0 0 10px", fontSize: 12, letterSpacing: "0.18em", textTransform: "uppercase", opacity: 0.55 }}>
          404
        </p>
        <h1 style={{ margin: "0 0 10px", fontSize: 26, fontWeight: 600, letterSpacing: "-0.02em" }}>
          Page not found
        </h1>
        <p style={{ margin: "0 0 24px", fontSize: 15, lineHeight: 1.6, opacity: 0.7 }}>
          The link may be outdated or the page may have moved.
        </p>
        <a
          href="/"
          style={{
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            minHeight: 42,
            padding: "0 20px",
            borderRadius: 999,
            background: "#141413",
            color: "#fafaf8",
            textDecoration: "none",
            fontSize: 14,
            fontWeight: 500,
          }}
        >
          Go to homepage
        </a>
      </div>
    </main>
  );
}
