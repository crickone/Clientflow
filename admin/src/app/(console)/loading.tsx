/**
 * Shown the instant a console page is requested, before its data has come
 * back from the main app. The shell (sidebar) is above this boundary, so it
 * stays put; only the page area swaps.
 */
export default function ConsoleLoading() {
  return (
    <div aria-busy="true" aria-label="Loading" style={{ display: "flex", flexDirection: "column", gap: 22 }}>
      <div style={{ display: "flex", flexDirection: "column", gap: 10, paddingBottom: 20, borderBottom: "1px solid var(--hairline)" }}>
        <div className="skel skel-title" />
        <div className="skel skel-line" style={{ width: 280 }} />
      </div>
      {[0, 1, 2].map((i) => (
        <div key={i} className="skel-card">
          <div className="skel skel-line" style={{ width: 160, height: 15 }} />
          <div className="skel-rows">
            <div className="skel skel-line" style={{ width: "92%" }} />
            <div className="skel skel-line" style={{ width: "74%" }} />
            <div className="skel skel-line" style={{ width: "82%" }} />
          </div>
        </div>
      ))}
    </div>
  );
}
