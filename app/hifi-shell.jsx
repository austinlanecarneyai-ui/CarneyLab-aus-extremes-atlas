// Hi-fi shell: top bar, filter strip, station rail, footer for the
// Australia Weather Stations product in scientific-institutional style.

const { useState: useStateS, useMemo: useMemoS } = React;

// Compact stat block used in the map header.
function Stat({ label, value, sub, accent }) {
  const T = window.SCI_TOKENS;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 64 }}>
      <div style={{ fontSize: 9, letterSpacing: 1.4, textTransform: "uppercase", color: T.inkSoft,
        fontFamily: T.mono, fontWeight: 500 }}>
        {label}
      </div>
      <div style={{ display: "flex", alignItems: "baseline", gap: 5 }}>
        {accent && <span style={{ width: 7, height: 7, borderRadius: "50%", background: accent,
          display: "inline-block", marginRight: 1 }} />}
        <span style={{ fontFamily: T.serif, fontSize: 20, fontWeight: 600, color: T.ink, lineHeight: 1,
          fontVariantNumeric: "tabular-nums" }}>{value}</span>
      </div>
      {sub && (
        <div style={{ fontFamily: T.mono, fontSize: 9, color: T.inkSoft, letterSpacing: 0.3 }}>
          {sub}
        </div>
      )}
    </div>
  );
}

function HifiShell({ tweaks, setTweak }) {
  const T = window.SCI_TOKENS;
  const stations = window.AU_STATIONS;
  const stateRows = window.AU_STATES;

  // App state
  const [zoomState, setZoomState] = useStateS(null);
  const [station, setStation] = useStateS(null);
  const [query, setQuery] = useStateS("");
  const [sortBy, setSortBy] = useStateS("name"); // name | theta | since

  const dataMode = tweaks.dataMode || "temperature";
  const thetaFilter = tweaks.thetaFilter || "all";

  // Filter list
  const filtered = useMemoS(() => {
    const q = query.trim().toLowerCase();
    let xs = stations.filter((s) => {
      if (zoomState && s.state !== zoomState) return false;
      if (q && !(s.name.toLowerCase().includes(q) || s.id.toLowerCase().includes(q))) return false;
      const theta = dataMode === "rainfall" ? window.rainThetaFast(s) : s.ei;
      if (thetaFilter === "lt" && theta >= 0.5) return false;
      if (thetaFilter === "ge" && theta < 0.5) return false;
      return true;
    });
    xs = [...xs].sort((a, b) => {
      if (sortBy === "theta") {
        const ta = dataMode === "rainfall" ? window.rainThetaFast(a) : a.ei;
        const tb = dataMode === "rainfall" ? window.rainThetaFast(b) : b.ei;
        return ta - tb;
      }
      if (sortBy === "since") return a.since - b.since;
      return a.name.localeCompare(b.name);
    });
    return xs;
  }, [query, zoomState, sortBy, dataMode, thetaFilter]);

  return (
    <div style={{
      width: "100%", height: "100%", background: T.bgCanvas, color: T.ink,
      fontFamily: T.sans, fontSize: 13, display: "flex", flexDirection: "column", overflow: "hidden",
    }}>
      {/* Top bar */}
      <header style={{ height: 60, display: "flex", borderBottom: `1px solid ${T.rule}`,
        background: T.bgPanel, flexShrink: 0, alignItems: "stretch" }}>
        <div style={{ width: 268, padding: "0 20px", display: "flex", alignItems: "center",
          gap: 12, borderRight: `1px solid ${T.rule}` }}>
          {/* Logo mark — concentric rings on a navy disc, evokes a weather radar / contour */}
          <svg width="32" height="32" viewBox="0 0 32 32" style={{ flexShrink: 0 }}>
            <circle cx="16" cy="16" r="15" fill={T.ink} />
            <circle cx="16" cy="16" r="11" fill="none" stroke={T.bgPanel} strokeWidth="0.8" opacity="0.4" />
            <circle cx="16" cy="16" r="7"  fill="none" stroke={T.bgPanel} strokeWidth="0.8" opacity="0.55" />
            <circle cx="16" cy="16" r="3.2" fill={T.hot} />
            <line x1="16" y1="2" x2="16" y2="30" stroke={T.bgPanel} strokeWidth="0.5" opacity="0.25" />
            <line x1="2" y1="16" x2="30" y2="16" stroke={T.bgPanel} strokeWidth="0.5" opacity="0.25" />
          </svg>
          <div style={{ display: "flex", flexDirection: "column", justifyContent: "center", minWidth: 0 }}>
            <div style={{ fontFamily: T.serif, fontSize: 16, fontWeight: 600, lineHeight: 1.05, color: T.ink }}>
              Extremes <span style={{ fontStyle: "italic", color: T.inkMid, fontWeight: 400 }}>Atlas</span>
            </div>
            <div style={{ fontSize: 10, letterSpacing: 1.4, textTransform: "uppercase",
              color: T.inkSoft, marginTop: 2, fontFamily: T.mono }}>
              Carney Lab · AU
            </div>
          </div>
        </div>
        <nav style={{ flex: 1, display: "flex", alignItems: "center", padding: "0 24px", gap: 4, fontSize: 13 }}>
          {[
            ["Stations", true], /* ["Regions", false], ["Indices", false],
            ["Methods", false], ["Data", false], */
          ].map(([label, active]) => (
            <span key={label} style={{
              padding: "8px 14px",
              fontWeight: active ? 600 : 500,
              color: active ? T.ink : T.inkMid,
              borderRadius: 6,
              background: active ? T.bgCanvas : "transparent",
              cursor: active ? "default" : "pointer",
              position: "relative",
            }}>
              {label}
              {active && (
                <span style={{
                  position: "absolute", left: 14, right: 14, bottom: -1, height: 2,
                  background: T.hot, borderRadius: 1,
                }} />
              )}
            </span>
          ))}
        </nav>
        <div style={{ display: "flex", alignItems: "center", padding: "0 16px", gap: 14 }}>
          {/* Live status pill */}
          <div style={{
            display: "flex", alignItems: "center", gap: 7,
            padding: "5px 10px 5px 8px",
            background: T.liveSoft, border: `1px solid rgba(47,158,98,0.35)`,
            borderRadius: 999, fontFamily: T.mono, fontSize: 10, letterSpacing: 0.5,
            color: "#1f6e44", fontWeight: 600,
          }}>
            <span style={{
              width: 7, height: 7, borderRadius: "50%", background: T.live,
              boxShadow: `0 0 0 3px ${T.liveSoft}`,
              animation: "atlas-pulse 1.6s ease-in-out infinite",
            }} />
            <span>LIVE · UPDATED 2 MIN AGO</span>
          </div>
          {/* Search */}
          <div style={{ position: "relative" }}>
            <svg width="14" height="14" viewBox="0 0 16 16" style={{
              position: "absolute", left: 10, top: "50%", transform: "translateY(-50%)",
              opacity: 0.5,
            }}>
              <circle cx="7" cy="7" r="5" fill="none" stroke={T.ink} strokeWidth="1.4" />
              <line x1="11" y1="11" x2="14" y2="14" stroke={T.ink} strokeWidth="1.4" strokeLinecap="round" />
            </svg>
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search stations, IDs, places…"
              style={{
                padding: "7px 12px 7px 30px", fontSize: 12, color: T.ink,
                border: `1px solid ${T.rule}`, background: T.bgCanvas, borderRadius: 6,
                fontFamily: T.sans, width: 256, outline: "none",
                boxShadow: T.shadowSm,
              }}
            />
          </div>
          {/* User avatar */}
          <div style={{
            width: 32, height: 32, borderRadius: "50%", background: T.bgCanvas,
            border: `1px solid ${T.rule}`, display: "flex", alignItems: "center", justifyContent: "center",
            fontFamily: T.serif, fontSize: 12, fontWeight: 600, color: T.ink, cursor: "pointer",
          }}>EM</div>
        </div>
      </header>

      {/* Filter strip */}
      <div style={{ display: "flex", alignItems: "center", height: 44, padding: "0 20px", gap: 16,
        borderBottom: `1px solid ${T.rule}`, background: T.bgCanvas, flexShrink: 0 }}>
        <div style={{ fontSize: 10, letterSpacing: 1.6, textTransform: "uppercase", color: T.inkSoft }}>Crumb</div>
        <span style={{ fontFamily: T.serif, fontStyle: "italic", color: T.inkMid }}>
          <span onClick={() => { setZoomState(null); setStation(null); }} style={{ cursor: "pointer", color: zoomState ? T.hot : T.inkMid, textDecoration: zoomState ? "underline" : "none" }}>
            Australia
          </span>
          {zoomState && (
            <>
              <span style={{ color: T.inkSoft, margin: "0 6px" }}>›</span>
              <span style={{ color: T.ink, fontStyle: "normal" }}>
                {stateRows.find((s) => s.id === zoomState)?.name}
              </span>
            </>
          )}
        </span>

        <div style={{ width: 1, height: 18, background: T.rule }} />

        <div style={{ fontSize: 10, letterSpacing: 1.6, textTransform: "uppercase", color: T.inkSoft }}>State</div>
        <div style={{ display: "flex", fontFamily: T.mono, fontSize: 11, letterSpacing: 0.6 }}>
          {stateRows.map((s, i) => {
            const active = zoomState === s.id;
            return (
              <span key={s.id}
                onClick={() => setZoomState(active ? null : s.id)}
                style={{
                  padding: "5px 9px",
                  borderTop: `1px solid ${active ? T.ink : T.rule}`,
                  borderBottom: `1px solid ${active ? T.ink : T.rule}`,
                  borderLeft: `1px solid ${active ? T.ink : T.rule}`,
                  borderRight: i === stateRows.length - 1 ? `1px solid ${active ? T.ink : T.rule}` : "none",
                  background: active ? T.ink : "transparent",
                  color: active ? T.bgPanel : T.inkMid,
                  fontWeight: active ? 600 : 400,
                  cursor: "pointer",
                }}>{s.id}</span>
            );
          })}
        </div>

        <div style={{ width: 1, height: 18, background: T.rule }} />

        <div style={{ fontSize: 10, letterSpacing: 1.6, textTransform: "uppercase", color: T.inkSoft }}>Quantity</div>
        <div style={{ display: "inline-flex", fontSize: 12 }}>
          {[["temperature", "Temperature"], ["rainfall", "Rainfall"]].map(([id, label], i) => {
            const active = dataMode === id;
            return (
              <span key={id}
                onClick={() => setTweak("dataMode", id)}
                style={{
                  padding: "5px 12px",
                  borderTop: `1px solid ${active ? T.ink : T.rule}`,
                  borderBottom: `1px solid ${active ? T.ink : T.rule}`,
                  borderLeft: `1px solid ${active ? T.ink : T.rule}`,
                  borderRight: i === 0 && !active ? "none" : (i === 0 ? `1px solid ${T.ink}` : `1px solid ${active ? T.ink : T.rule}`),
                  background: active ? T.ink : "transparent",
                  color: active ? T.bgPanel : T.inkMid,
                  fontWeight: active ? 500 : 400,
                  cursor: "pointer",
                }}>{label}</span>
            );
          })}
        </div>

        <div style={{ width: 1, height: 18, background: T.rule }} />

        <div style={{ fontSize: 10, letterSpacing: 1.6, textTransform: "uppercase", color: T.inkSoft }}>θ</div>
        <div style={{ display: "inline-flex", fontSize: 11, fontFamily: T.mono }}>
          {[["all", "All"], ["lt", "< 0.5"], ["ge", "≥ 0.5"]].map(([id, label], i, arr) => {
            const active = thetaFilter === id;
            return (
              <span key={id}
                onClick={() => setTweak("thetaFilter", id)}
                style={{
                  padding: "5px 10px",
                  borderTop: `1px solid ${active ? T.ink : T.rule}`,
                  borderBottom: `1px solid ${active ? T.ink : T.rule}`,
                  borderLeft: `1px solid ${active ? T.ink : T.rule}`,
                  borderRight: i === arr.length - 1 ? `1px solid ${active ? T.ink : T.rule}` : "none",
                  background: active ? T.ink : "transparent",
                  color: active ? T.bgPanel : T.inkMid,
                  cursor: "pointer",
                }}>{label}</span>
            );
          })}
        </div>

        <div style={{ flex: 1 }} />

        <div style={{ fontFamily: T.mono, fontSize: 11, color: T.inkSoft }}>
          n = {filtered.length} of {stations.length} stations · 1910–2024
        </div>
      </div>

      {/* Body — 3 columns, responsive. Detail panel narrower when empty. */}
      <div style={{
        flex: 1, display: "grid",
        gridTemplateColumns: station
          ? "minmax(200px, 220px) minmax(0, 1fr) minmax(360px, 400px)"
          : "minmax(200px, 220px) minmax(0, 1fr) minmax(180px, 200px)",
        minHeight: 0,
        transition: "grid-template-columns 280ms ease",
      }}>
        {/* Rail */}
        <aside style={{ borderRight: `1px solid ${T.rule}`, background: T.bgPanel,
          display: "flex", flexDirection: "column", minHeight: 0, overflow: "hidden" }}>
          <div style={{ padding: "14px 18px 10px", borderBottom: `1px solid ${T.rule}` }}>
            <div style={{ fontFamily: T.serif, fontSize: 14, fontWeight: 600, color: T.ink }}>
              {zoomState ? `Stations in ${zoomState}` : "All stations"}
            </div>
            <div style={{ fontSize: 11, color: T.inkSoft, marginTop: 2 }}>
              {filtered.length} · sorted by{" "}
              {[["name", "name"], ["theta", "θ"], ["since", "record length"]].map(([id, label], i, arr) => (
                <React.Fragment key={id}>
                  <span onClick={() => setSortBy(id)}
                    style={{ cursor: "pointer", color: sortBy === id ? T.hot : T.inkMid,
                      textDecoration: sortBy === id ? "underline" : "none" }}>
                    {label}
                  </span>
                  {i < arr.length - 1 && <span style={{ color: T.inkSoft }}> · </span>}
                </React.Fragment>
              ))}
            </div>
          </div>
          <div style={{ flex: 1, overflow: "auto", minHeight: 0 }}>
            {filtered.map((s) => {
              const active = station?.id === s.id;
              const theta = dataMode === "rainfall" ? window.rainThetaFast(s) : s.ei;
              const chipColor = window.thetaColor(theta);
              const recordYears = 2024 - s.since;
              return (
                <div key={s.id}
                  onClick={() => { setStation(s); if (!zoomState) setZoomState(s.state); }}
                  style={{
                    padding: "11px 18px 11px 16px",
                    borderBottom: `1px solid ${T.ruleSoft}`,
                    borderLeft: active ? `2px solid ${T.hot}` : "2px solid transparent",
                    background: active ? T.bgPanelAlt : "transparent",
                    cursor: "pointer",
                    display: "grid", gridTemplateColumns: "auto 1fr auto", alignItems: "center", gap: 10,
                  }}>
                  {/* θ chip */}
                  <div style={{
                    width: 10, height: 10, borderRadius: "50%",
                    background: chipColor, border: `1.5px solid #fff`,
                    boxShadow: `0 0 0 1px ${T.rule}`,
                  }} />
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 13, fontWeight: active ? 600 : 500, color: T.ink, lineHeight: 1.2,
                      whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                      {s.name}
                    </div>
                    <div style={{ fontFamily: T.mono, fontSize: 10, color: T.inkSoft, marginTop: 2,
                      letterSpacing: 0.3, display: "flex", gap: 6 }}>
                      <span>{s.state}</span>
                      <span style={{ color: T.inkFaint }}>·</span>
                      <span>θ {theta.toFixed(2)}</span>
                      <span style={{ color: T.inkFaint }}>·</span>
                      <span>{recordYears}y</span>
                    </div>
                  </div>
                  {recordYears >= 60 && (
                    <div title={`${recordYears}-year record`} style={{
                      fontFamily: T.mono, fontSize: 9, color: T.ok, fontWeight: 600,
                      letterSpacing: 0.3,
                      padding: "2px 5px", border: `1px solid ${T.okSoft}`, borderRadius: 3,
                      background: "#f0f7f2",
                    }}>✓</div>
                  )}
                </div>
              );
            })}
            {filtered.length === 0 && (
              <div style={{ padding: 24, fontFamily: T.serif, fontStyle: "italic", color: T.inkSoft, textAlign: "center", fontSize: 12 }}>
                No stations match these filters.
              </div>
            )}
          </div>
        </aside>

        {/* Map */}
        <main style={{ background: T.bgCanvas, position: "relative", overflow: "hidden",
          display: "flex", flexDirection: "column", minHeight: 0 }}>
          <div style={{ display: "flex", alignItems: "baseline", padding: "16px 24px 6px", flexShrink: 0,
            gap: 16, flexWrap: "wrap" }}>
            <div style={{ minWidth: 0, flex: "1 1 240px" }}>
              <div style={{ fontSize: 10, letterSpacing: 1.6, textTransform: "uppercase", color: T.inkSoft,
                whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", fontFamily: T.mono,
                display: "flex", alignItems: "center", gap: 8 }}>
                <span>{dataMode === "rainfall" ? "Daily rainfall maxima" : "Daily temperature maxima"}</span>
                <span style={{ color: T.inkFaint }}>/</span>
                <span>1910 – 2024</span>
                <span style={{ color: T.inkFaint }}>/</span>
                <span>{filtered.length} of {stations.length} stations</span>
              </div>
              <div style={{ fontFamily: T.serif, fontSize: 24, fontWeight: 600, marginTop: 4, lineHeight: 1.1, color: T.ink }}>
                {zoomState ? stateRows.find((s) => s.id === zoomState)?.name : "Australia"}
                <span style={{ fontStyle: "italic", color: T.inkMid, fontWeight: 400, fontSize: 18 }}>
                  {" "}— extremal index <span style={{ fontStyle: "italic" }}>θ</span>
                </span>
              </div>
            </div>
            <div style={{ display: "flex", gap: 22, alignItems: "stretch" }}>
              {(() => {
                const subset = zoomState ? filtered : stations;
                const thetas = subset.map((s) => dataMode === "rainfall" ? window.rainThetaFast(s) : s.ei);
                const mean = thetas.length ? thetas.reduce((a, b) => a + b, 0) / thetas.length : 0;
                const clustered = thetas.filter((t) => t < 0.5).length;
                const longRecord = subset.filter((s) => 2024 - s.since >= 60).length;
                return (
                  <>
                    <Stat label="Mean θ" value={mean.toFixed(2)} accent={window.thetaColor(mean)} />
                    <Stat label="Clustered" value={`${clustered}/${subset.length}`} sub="θ < 0.5" />
                    <Stat label="60y+ record" value={longRecord} sub="stations" />
                  </>
                );
              })()}
            </div>
          </div>

          <div style={{ flex: 1, padding: "0 24px 16px", position: "relative", minHeight: 0 }}>
            <div style={{ width: "100%", height: "100%", border: `1px solid ${T.rule}`, background: T.bgPanel }}>
              <window.HifiAusMap
                zoomState={zoomState}
                selectedStation={station?.id}
                onSelectState={(id) => setZoomState(id)}
                onSelectStation={(s) => setStation(s)}
                onSelectEmpty={() => setStation(null)}
                dataMode={dataMode}
                thetaFilter={thetaFilter}
                hot={T.hot} ink={T.ink} inkMid={T.inkMid} inkSoft={T.inkSoft}
                paper={T.bgCanvas} panel={T.bgPanel} rule={T.rule} ruleSoft={T.ruleSoft}
              />
            </div>

            {/* Legend overlay */}
            <div style={{
              position: "absolute", left: 36, bottom: 22,
              background: T.bgPanel, border: `1px solid ${T.rule}`,
              padding: "12px 14px 11px", fontSize: 11, width: 280,
              borderRadius: 8, boxShadow: T.shadowMd,
              pointerEvents: "none",
            }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: 8 }}>
                <div style={{ fontFamily: T.serif, fontWeight: 600, fontSize: 12, color: T.ink }}>
                  Extremal index <span style={{ fontStyle: "italic" }}>θ</span>
                </div>
                <div style={{ fontFamily: T.mono, fontSize: 9, letterSpacing: 0.5, color: T.inkSoft }}>
                  FERRO–SEGERS
                </div>
              </div>
              {/* Gradient ramp */}
              <div style={{
                height: 10, borderRadius: 2,
                background: `linear-gradient(to right,
                  ${T.theta.s00} 0%,
                  ${T.theta.s20} 20%,
                  ${T.theta.s40} 38%,
                  ${T.theta.s60} 56%,
                  ${T.theta.s80} 78%,
                  ${T.theta.s100} 100%)`,
                border: `0.5px solid ${T.rule}`,
              }} />
              {/* Tick labels */}
              <div style={{ display: "flex", justifyContent: "space-between",
                fontFamily: T.mono, fontSize: 9, color: T.inkMid, marginTop: 4, letterSpacing: 0.3 }}>
                <span>0.0</span><span>0.25</span><span>0.50</span><span>0.75</span><span>1.0</span>
              </div>
              {/* Endpoints */}
              <div style={{ display: "flex", justifyContent: "space-between",
                fontFamily: T.serif, fontStyle: "italic", fontSize: 10, color: T.inkSoft, marginTop: 5 }}>
                <span>clustered extremes</span>
                <span>independent</span>
              </div>
            </div>

            {/* Source caption top-right */}
            <div style={{
              position: "absolute", right: 36, top: 14,
              fontFamily: T.mono, fontSize: 9, letterSpacing: 0.5, color: T.inkSoft,
              textAlign: "right", lineHeight: 1.5,
              pointerEvents: "none", textTransform: "uppercase",
            }}>
              <div>EPSG:4326 · WGS-84</div>
              <div>GEV / GPD MLE · Ferro–Segers θ</div>
            </div>
          </div>
        </main>

        {/* Detail panel */}
        <window.HifiStationPanel
          station={station}
          dataMode={dataMode}
          onClose={() => setStation(null)}
        />
      </div>

      {/* Footer */}
      <footer style={{
        borderTop: `1px solid ${T.rule}`, background: T.bgPanel,
        padding: "9px 20px", display: "flex", alignItems: "center", justifyContent: "space-between",
        flexShrink: 0, fontSize: 11,
      }}>
        <div style={{ display: "flex", gap: 18, alignItems: "center" }}>
          <div style={{ fontFamily: T.mono, fontSize: 10, letterSpacing: 0.4, color: T.inkMid, fontWeight: 500 }}>
            EXTREMES ATLAS · v0.4.2
          </div>
          <div style={{ width: 1, height: 14, background: T.rule }} />
          <div style={{ display: "flex", alignItems: "center", gap: 6,
            fontFamily: T.mono, fontSize: 10, color: T.inkSoft, letterSpacing: 0.3 }}>
            <span style={{ width: 6, height: 6, borderRadius: "50%", background: T.live }} />
            <span>All systems operational</span>
          </div>
          <div style={{ width: 1, height: 14, background: T.rule }} />
          <div style={{ fontFamily: T.serif, fontStyle: "italic", fontSize: 11, color: T.inkSoft }}>
            Synthetic demo data; methodology mirrors operational pipeline.
          </div>
        </div>
        <div style={{ display: "flex", gap: 18, alignItems: "center",
          fontFamily: T.mono, fontSize: 10, color: T.inkSoft, letterSpacing: 0.3 }}>
          <span style={{ cursor: "pointer" }}>Docs</span>
          <span style={{ cursor: "pointer" }}>API</span>
          <span style={{ cursor: "pointer" }}>Methodology</span>
          <div style={{ width: 1, height: 14, background: T.rule }} />
          <span>UTC+10 · °C · mm</span>
        </div>
      </footer>
    </div>
  );
}

window.HifiShell = HifiShell;
