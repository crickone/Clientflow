/** Under the business header: the tab content while it loads. */
export default function TenantTabLoading() {
  return (
    <div aria-busy="true" aria-label="Loading section" style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <div className="skel-card">
        <div className="skel skel-line" style={{ width: 150, height: 16 }} />
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 14, marginTop: 4 }}>
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="skel" style={{ height: 58, borderRadius: "var(--radius)" }} />
          ))}
        </div>
      </div>
      <div className="chart-grid-2">
        {[0, 1].map((i) => (
          <div key={i} className="skel-card">
            <div className="skel skel-line" style={{ width: 130, height: 16 }} />
            <div className="skel-rows">
              <div className="skel skel-line" style={{ width: "85%" }} />
              <div className="skel skel-line" style={{ width: "65%" }} />
              <div className="skel skel-line" style={{ width: "45%" }} />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
