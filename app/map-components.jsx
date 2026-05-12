// Shared wireframe primitives for the Australia weather map explorations.
// All components here read from window.AU_STATES / AU_STATIONS (data.jsx).

const { useState, useRef, useEffect, useMemo } = React;

// ── Sketchy rendering helpers ────────────────────────────────────────────
// Turn a path d-string into a slightly wobbly one by jittering each command.
// Lightweight — not a real rough.js; wireframe vibe only.
function jitterPath(d, amp = 1.4, seed = 1) {
  let s = seed;
  const rnd = () => {
    s = (s * 9301 + 49297) % 233280;
    return (s / 233280 - 0.5) * 2;
  };
  return d.replace(/(-?\d+\.?\d*)\s+(-?\d+\.?\d*)/g, (m, a, b) => {
    const x = parseFloat(a) + rnd() * amp;
    const y = parseFloat(b) + rnd() * amp;
    return `${x.toFixed(1)} ${y.toFixed(1)}`;
  });
}

// ── Scale for dot size from extremal index ─────────────────────────────
// Lower extremal index θ ∈ (0, 1] means more clustered extremes → bigger dot.
// We invert and map roughly to a pixel radius range.
// Continuous mapping θ ∈ [0,1] → radius. Lower θ (more clustering) → bigger dot.
// Pure linear, no clamps beyond the natural θ ∈ [0,1] domain.
function dotRadius(ei, { min = 3, max = 14 } = {}) {
  const theta = Math.max(0, Math.min(1, ei));
  return min + (1 - theta) * (max - min);
}

// Zoomed-in: same continuous mapping but with a wider radius range so
// clustering structure is more visible. Smooth, no kinks or plateaus.
function dotRadiusInverse(ei, { k = 8, thetaFloor = 0.2, rMax = 36 } = {}) {
  // Keep signature for back-compat; map onto the continuous form.
  // rMin derives from rMax and a curvature constant α so dots span a clear range.
  const theta = Math.max(0, Math.min(1, ei));
  const rMin = k; // small dot at θ = 1
  return rMin + (rMax - rMin) * (1 - theta);
}

// Cache for rainfall-based extremal index (fast path for map dot sizing).
// The full POT fit (seasonal threshold + GPD MLE) is computed lazily inside
// the panel; here we just need θ for visual encoding.
function getRainTheta(station) {
  return window.rainThetaFast(station);
}

// ── AusMap ─────────────────────────────────────────────────────────────
// Props:
//   fidelity: 'sketch' | 'clean' | 'editorial'
//   zoomState: stateId or null (pans/zooms into that state)
//   showDotsWhenZoomedOut: bool (default true; some variants hide)
//   selectedStation: id or null
//   onSelectState(id) / onSelectStation(station) / onSelectEmpty()
//   accent: css color for the accent (selected dot, highlight)
//   width/height of the SVG box (defaults from viewBox)
function AusMap({
  fidelity = "sketch",
  zoomState = null,
  showDotsWhenZoomedOut = true,
  selectedStation = null,
  onSelectState = () => {},
  onSelectStation = () => {},
  onSelectEmpty = () => {},
  accent = "#d1443a",
  style = {},
  compact = false,
  dataMode = "temperature",
}) {
  const states = window.AU_STATES;
  const stations = window.AU_STATIONS;

  // Compute viewBox based on zoomState
  const VB_W = 1000, VB_H = 820;
  const baseVb = useMemo(() => {
    if (!zoomState) return { x: 60, y: 110, w: 880, h: 720 };
    const s = states.find((x) => x.id === zoomState);
    if (!s) return { x: 60, y: 110, w: 880, h: 720 };
    // Find bbox from the "d" string
    const nums = s.d.match(/-?\d+\.?\d*/g).map(Number);
    const xs = nums.filter((_, i) => i % 2 === 0);
    const ys = nums.filter((_, i) => i % 2 === 1);
    const minX = Math.min(...xs), maxX = Math.max(...xs);
    const minY = Math.min(...ys), maxY = Math.max(...ys);
    const pad = Math.max(30, (maxX - minX) * 0.12);
    return {
      x: minX - pad,
      y: minY - pad,
      w: maxX - minX + pad * 2,
      h: maxY - minY + pad * 2,
    };
  }, [zoomState]);

  // Wheel-zoom + drag-pan over the base viewBox.
  // zoom: 1 = baseVb fits exactly. >1 zooms in (smaller effective viewBox). 0.4 zooms out.
  // pan: extra offset in svg-coordinate units applied to viewBox origin.
  const [zoom, setZoom] = React.useState(1);
  const [pan, setPan] = React.useState({ dx: 0, dy: 0 });
  React.useEffect(() => { setZoom(1); setPan({ dx: 0, dy: 0 }); }, [zoomState]);

  const svgRef = React.useRef(null);
  const dragRef = React.useRef(null);

  // Effective viewBox with zoom+pan applied, cursor-anchored on wheel.
  const effVb = useMemo(() => {
    const w = baseVb.w / zoom;
    const h = baseVb.h / zoom;
    // Centre the zoomed viewBox on baseVb's centre, then add pan
    const cx = baseVb.x + baseVb.w / 2;
    const cy = baseVb.y + baseVb.h / 2;
    return { x: cx - w / 2 + pan.dx, y: cy - h / 2 + pan.dy, w, h };
  }, [baseVb, zoom, pan]);

  // Convert a client (mouse) point to svg user-space coords using the current effVb.
  const clientToSvg = (clientX, clientY) => {
    const svg = svgRef.current;
    if (!svg) return null;
    const rect = svg.getBoundingClientRect();
    // preserveAspectRatio="xMidYMid meet" → pad whichever axis is shorter
    const vbAspect = effVb.w / effVb.h;
    const boxAspect = rect.width / rect.height;
    let svgVisibleW, svgVisibleH, offX, offY;
    if (boxAspect > vbAspect) {
      svgVisibleH = rect.height;
      svgVisibleW = rect.height * vbAspect;
      offX = (rect.width - svgVisibleW) / 2;
      offY = 0;
    } else {
      svgVisibleW = rect.width;
      svgVisibleH = rect.width / vbAspect;
      offX = 0;
      offY = (rect.height - svgVisibleH) / 2;
    }
    const px = clientX - rect.left - offX;
    const py = clientY - rect.top - offY;
    return {
      x: effVb.x + (px / svgVisibleW) * effVb.w,
      y: effVb.y + (py / svgVisibleH) * effVb.h,
    };
  };

  const onWheel = (e) => {
    if (!zoomState) return; // only zoomable when a state is selected
    e.preventDefault();
    const factor = Math.exp(-e.deltaY * 0.0018);
    const newZoom = Math.max(0.4, Math.min(8, zoom * factor));
    if (newZoom === zoom) return;
    // Keep the point under the cursor stationary in svg coords.
    const svgPt = clientToSvg(e.clientX, e.clientY);
    if (!svgPt) { setZoom(newZoom); return; }
    // After the zoom change, recompute the effective viewBox so that svgPt stays
    // under the cursor: solve for new pan.
    const newW = baseVb.w / newZoom;
    const newH = baseVb.h / newZoom;
    const cx = baseVb.x + baseVb.w / 2;
    const cy = baseVb.y + baseVb.h / 2;
    // pixel ratio of cursor within current effVb
    const fx = (svgPt.x - effVb.x) / effVb.w;
    const fy = (svgPt.y - effVb.y) / effVb.h;
    // We need: newEffVb.x + fx * newW = svgPt.x  (and same for y)
    const newOriginX = svgPt.x - fx * newW;
    const newOriginY = svgPt.y - fy * newH;
    const newDx = newOriginX - (cx - newW / 2);
    const newDy = newOriginY - (cy - newH / 2);
    setZoom(newZoom);
    setPan({ dx: newDx, dy: newDy });
  };

  const onPointerDown = (e) => {
    if (!zoomState) return; // pan available whenever a state is focused
    if (e.button !== 0) return;
    dragRef.current = { startX: e.clientX, startY: e.clientY, pan0: pan };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };
  const onPointerMove = (e) => {
    if (!dragRef.current) return;
    const svg = svgRef.current;
    const rect = svg.getBoundingClientRect();
    const vbAspect = effVb.w / effVb.h;
    const boxAspect = rect.width / rect.height;
    const svgVisibleW = boxAspect > vbAspect ? rect.height * vbAspect : rect.width;
    const svgVisibleH = boxAspect > vbAspect ? rect.height : rect.width / vbAspect;
    const dxPx = e.clientX - dragRef.current.startX;
    const dyPx = e.clientY - dragRef.current.startY;
    const dxSvg = -dxPx * (effVb.w / svgVisibleW);
    const dySvg = -dyPx * (effVb.h / svgVisibleH);
    setPan({ dx: dragRef.current.pan0.dx + dxSvg, dy: dragRef.current.pan0.dy + dySvg });
  };
  const onPointerUp = (e) => {
    if (!dragRef.current) return;
    dragRef.current = null;
    e.currentTarget.releasePointerCapture?.(e.pointerId);
  };

  const stroke = fidelity === "clean" ? "#8a8a8a" : "#1a1a1a";
  const stateFill = fidelity === "editorial" ? "#f6f1e7" : fidelity === "clean" ? "#ffffff" : "#fbfaf7";
  const stateFillHover = fidelity === "editorial" ? "#ecdec4" : "#f0ecdf";
  const mapFont = fidelity === "clean" ? "'Inter', system-ui, sans-serif" : "'Caveat', 'Patrick Hand', 'Kalam', cursive";

  return (
    <svg
      ref={svgRef}
      viewBox={`${effVb.x} ${effVb.y} ${effVb.w} ${effVb.h}`}
      preserveAspectRatio="xMidYMid meet"
      style={{
        width: "100%",
        height: "100%",
        display: "block",
        fontFamily: mapFont,
        transition: dragRef.current ? "none" : "all 600ms cubic-bezier(0.2, 0.9, 0.3, 1)",
        cursor: zoomState ? (dragRef.current ? "grabbing" : "grab") : "default",
        ...style,
      }}
      onClick={(e) => {
        // If user clicks the svg background (not a state or dot), no-op
        if (e.target === e.currentTarget) onSelectEmpty();
      }}
      onWheel={onWheel}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
    >
      <defs>
        {fidelity !== "clean" && (
          <filter id="pencil" x="-5%" y="-5%" width="110%" height="110%">
            <feTurbulence baseFrequency="0.85" numOctaves="2" seed="3" />
            <feDisplacementMap in="SourceGraphic" scale="1.2" />
          </filter>
        )}
      </defs>

      {/* States */}
      <g>
        {states.map((s, i) => {
          const isZoomTarget = zoomState === s.id;
          const isOtherZoom = zoomState && zoomState !== s.id;
          const d = fidelity === "clean" ? s.d : jitterPath(s.d, 1.6, i + 1);
          return (
            <g key={s.id} style={{ cursor: "pointer" }}>
              <path
                d={d}
                fill={isZoomTarget ? stateFillHover : stateFill}
                stroke={stroke}
                strokeWidth={fidelity === "clean" ? 1.2 : 1.6}
                strokeLinejoin="round"
                opacity={isOtherZoom ? 0.25 : 1}
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectState(s.id);
                }}
                onMouseEnter={(e) => { if (!isZoomTarget) e.currentTarget.setAttribute("fill", stateFillHover); }}
                onMouseLeave={(e) => { if (!isZoomTarget) e.currentTarget.setAttribute("fill", stateFill); }}
              >
                <title>{s.name} — click to zoom</title>
              </path>
              {!s.tiny && !isOtherZoom && (
                <text
                  x={s.labelX}
                  y={s.labelY}
                  textAnchor="middle"
                  fontSize={fidelity === "clean" ? 13 : 18}
                  fontWeight={fidelity === "clean" ? 500 : 400}
                  fill={fidelity === "clean" ? "#444" : "#333"}
                  style={{ pointerEvents: "none", letterSpacing: fidelity === "clean" ? 1.2 : 0 }}
                >
                  {fidelity === "clean" ? s.id : s.name.split(" ").slice(0, 2).join(" ")}
                </text>
              )}
              {s.tiny && !isOtherZoom && zoomState !== s.id && (
                <>
                  <line x1={s.labelX - 18} y1={s.labelY} x2={s.labelX - 2} y2={s.labelY} stroke={stroke} strokeWidth="1" />
                  <text x={s.labelX + 4} y={s.labelY + 4} fontSize="12" fill="#444">{s.id}</text>
                </>
              )}
            </g>
          );
        })}
      </g>

      {/* Stations — always show ALL stations, but scale sizing and labels
          according to whether they're in the focused state. */}
      <g>
        {stations.map((st) => {
              const theta = dataMode === "rainfall" ? getRainTheta(st) : st.ei;
              const inFocus = !zoomState || st.state === zoomState;
              const r = zoomState
                ? (inFocus
                    ? dotRadiusInverse(theta, { k: 7, thetaFloor: 0.2, rMax: 34 })
                    : dotRadius(theta, { min: 2, max: 6 }))
                : dotRadius(theta, compact ? { min: 2, max: 7 } : { min: 3, max: 9 });
              const isSelected = selectedStation === st.id;
              const dimOpacity = zoomState && !inFocus ? 0.35 : 1;
              return (
                <g key={st.id} opacity={dimOpacity}>
                  {isSelected && (
                    <circle cx={st.x} cy={st.y} r={r + 6} fill="none" stroke={accent} strokeWidth="1.2" strokeDasharray="2 3" opacity="0.9" />
                  )}
                  <circle
                    cx={st.x}
                    cy={st.y}
                    r={r}
                    fill={isSelected ? accent : (fidelity === "clean" ? "#2b2b2b" : "#1a1a1a")}
                    fillOpacity={isSelected ? 1 : 0.78}
                    stroke={fidelity === "clean" ? "none" : "#ffffff"}
                    strokeWidth={fidelity === "clean" ? 0 : 1}
                    style={{ cursor: "pointer", transition: "r 200ms ease" }}
                    onClick={(e) => {
                      e.stopPropagation();
                      onSelectStation(st);
                    }}
                  >
                    <title>{st.name} — θ = {st.ei.toFixed(2)}</title>
                  </circle>
                  {zoomState && (
                    <text
                      x={st.x + r + 4}
                      y={st.y + 3}
                      fontSize={fidelity === "clean" ? 10 : (inFocus ? 13 : 11)}
                      fill={inFocus ? "#333" : "#777"}
                      style={{ pointerEvents: "none" }}
                    >
                      {st.name.replace(/\s*\(.*\)$/, "")}
                    </text>
                  )}
                </g>
              );
            })}
        </g>
    </svg>
  );
}

// ── Station Panel with tabs ─────────────────────────────────────────────
function StationPanel({ station, onClose, fidelity = "sketch", compact = false, accent = "#d1443a", tab: controlledTab, onTabChange }) {
  const [localTab, setLocalTab] = useState("history");
  const tab = controlledTab !== undefined ? controlledTab : localTab;
  const setTab = (t) => {
    setLocalTab(t);
    if (onTabChange) onTabChange(t);
  };
  if (!station) {
    return (
      <EmptyPanel fidelity={fidelity} />
    );
  }
  const history = window.tempHistoryFor(station);
  const gev = window.gevFit(station);
  const headingFont = fidelity === "clean" ? "'Inter', system-ui, sans-serif" : "'Caveat', 'Kalam', cursive";

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", fontFamily: "'Inter', system-ui, sans-serif", color: "#1a1a1a" }}>
      <div style={{ padding: compact ? "14px 18px" : "18px 22px", borderBottom: `1px ${fidelity === "clean" ? "solid" : "dashed"} #1a1a1a` }}>
        <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12 }}>
          <div>
            <div style={{ fontSize: 11, letterSpacing: 1.4, textTransform: "uppercase", color: "#666", marginBottom: 4 }}>
              {station.state} · Station #{station.id}
            </div>
            <div style={{ fontFamily: headingFont, fontSize: compact ? 22 : 28, lineHeight: 1.1, fontWeight: 600 }}>
              {station.name}
            </div>
          </div>
          {onClose && (
            <button
              onClick={onClose}
              aria-label="Close"
              style={{
                background: "transparent",
                border: `1px ${fidelity === "clean" ? "solid" : "dashed"} #1a1a1a`,
                width: 28, height: 28, borderRadius: fidelity === "clean" ? 4 : "50%",
                cursor: "pointer", fontSize: 14, lineHeight: "1",
              }}
            >×</button>
          )}
        </div>
        <div style={{ display: "flex", gap: 18, marginTop: 12, fontSize: 12, color: "#444" }}>
          <span>{station.lat}, {station.lon}</span>
          <span>elev {station.elev} m</span>
          <span>since {station.since}</span>
        </div>
      </div>

      {/* Tab bar */}
      <div style={{ display: "flex", borderBottom: `1px ${fidelity === "clean" ? "solid" : "dashed"} #d0d0d0`, padding: "0 14px" }}>
        <Tab active={tab === "history"} onClick={() => setTab("history")} fidelity={fidelity} accent={accent}>Temperature history</Tab>
        <Tab active={tab === "rain"} onClick={() => setTab("rain")} fidelity={fidelity} accent={accent}>Rainfall</Tab>
        <Tab active={tab === "meta"} onClick={() => setTab("meta")} fidelity={fidelity} accent={accent}>Station metadata</Tab>
      </div>

      {/* Body */}
      <div style={{ flex: 1, overflow: "auto", padding: compact ? "14px 18px" : "18px 22px" }}>
        {tab === "history" && (
          <HistoryTab station={station} history={history} gev={gev} fidelity={fidelity} accent={accent} />
        )}
        {tab === "rain" && (
          <RainfallTab station={station} fidelity={fidelity} accent={accent} />
        )}
        {tab === "meta" && (
          <MetaTab station={station} gev={gev} fidelity={fidelity} />
        )}
      </div>
    </div>
  );
}

function Tab({ children, active, onClick, fidelity, accent }) {
  return (
    <button
      onClick={onClick}
      style={{
        padding: "12px 14px",
        background: "transparent",
        border: "none",
        borderBottom: active ? `2px solid ${accent}` : "2px solid transparent",
        fontWeight: active ? 600 : 500,
        color: active ? "#1a1a1a" : "#666",
        cursor: "pointer",
        fontFamily: "inherit",
        fontSize: 13,
        letterSpacing: 0.2,
      }}
    >{children}</button>
  );
}

// ── History tab wrapper: sub-toggle between Annual maxima (GEV) and POT (GPD) ─
function HistoryTab({ station, history, gev, fidelity, accent }) {
  const [view, setView] = useState("annual");
  const subBtn = (id, label) => (
    <button
      onClick={() => setView(id)}
      style={{
        flex: 1,
        padding: "7px 10px",
        background: view === id ? "#1a1a1a" : "transparent",
        color: view === id ? "#fff" : "#555",
        border: "1px solid #d0d0d0",
        borderRight: id === "annual" ? "none" : "1px solid #d0d0d0",
        fontSize: 11,
        letterSpacing: 0.4,
        fontWeight: 600,
        cursor: "pointer",
        fontFamily: "inherit",
      }}
    >{label}</button>
  );
  return (
    <div>
      <div style={{ display: "flex", marginBottom: 16 }}>
        {subBtn("annual", "Annual maxima · GEV")}
        {subBtn("pot", "Peaks over threshold · GPD")}
      </div>
      {view === "annual"
        ? <AnnualMaximaView station={station} history={history} gev={gev} fidelity={fidelity} accent={accent} />
        : <PotTab station={station} fidelity={fidelity} accent={accent} />}
    </div>
  );
}

// ── Annual maxima / GEV view (formerly the whole HistoryTab body) ──────
function AnnualMaximaView({ station, history, gev, fidelity, accent }) {
  // Per-year N34 covariate (memoised once for the chart and slider range)
  const ninoByYear = history.map((h) => ({ year: h.year, c: window.nino34Annual(h.year) }));
  const [refN34, setRefN34] = useState(0);
  if (!history.length) return <div style={{ color: "#999", fontStyle: "italic", fontSize: 12, padding: "12px 0" }}>No data available</div>;
  const W = 520, H = 150;
  const minY = Math.min(...history.map((h) => h.tmax)) - 1;
  const maxY = Math.max(...history.map((h) => h.tmax)) + 1;
  const minX = history[0].year, maxX = history[history.length - 1].year;
  const x = (y) => ((y - minX) / (maxX - minX)) * (W - 40) + 30;
  const y = (v) => H - 20 - ((v - minY) / (maxY - minY)) * (H - 30);
  const lineStroke = fidelity === "clean" ? "#333" : "#1a1a1a";

  const yearRef = gev.ns?.yearRef ?? Math.floor((minX + maxX) / 2);
  // μ trajectory: temp uses centred year as μ-covariate; rain uses N34.
  const muTraj = ninoByYear.map(({ year, c }) => {
    if (!gev.ns) return { year, mu: gev.mu };
    const muCov = gev.ns.covName === "Niño 3.4" ? c : (year - yearRef);
    return { year, mu: gev.ns.muAt(muCov) };
  });

  const densW = 520, densH = 140;
  const xs = [];
  const n = 80;
  const lo = gev.mu - 4 * gev.sigma, hi = gev.mu + 6 * gev.sigma;
  for (let i = 0; i <= n; i++) xs.push(lo + (i / n) * (hi - lo));
  const density = (t) => {
    const z = (t - gev.mu) / gev.sigma;
    let base;
    if (Math.abs(gev.xi) < 1e-6) {
      base = Math.exp(-z - Math.exp(-z));
    } else {
      const y = 1 + gev.xi * z;
      if (y <= 0) return 0;
      base = Math.pow(y, -1 - 1 / gev.xi) * Math.exp(-Math.pow(y, -1 / gev.xi));
    }
    return base / gev.sigma;
  };
  const densYs = xs.map(density);
  const maxD = Math.max(...densYs);
  const dX = (t) => ((t - lo) / (hi - lo)) * (densW - 40) + 30;
  const dY = (d) => densH - 20 - (d / maxD) * (densH - 30);

  return (
    <div>
      <div style={{ fontSize: 11, letterSpacing: 1.4, textTransform: "uppercase", color: "#666", marginBottom: 8 }}>
        Annual maximum temperature · °C
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} style={{ width: "100%", height: "auto", border: `1px ${fidelity === "clean" ? "solid" : "dashed"} #ccc`, background: fidelity === "editorial" ? "#fcfaf4" : "transparent" }}>
        {[0.25, 0.5, 0.75].map((p, i) => (
          <line key={i} x1={30} x2={W - 10} y1={20 + p * (H - 40)} y2={20 + p * (H - 40)} stroke="#eee" />
        ))}
        <polyline
          points={history.map((h) => `${x(h.year)},${y(h.tmax)}`).join(" ")}
          fill="none"
          stroke={lineStroke}
          strokeWidth="1.3"
          strokeLinejoin="round"
        />
        <rect x={x(2014)} y={15} width={x(2024) - x(2014)} height={H - 30} fill={accent} opacity="0.08" />
        {gev.ns && (
          <polyline
            points={muTraj.map((p) => `${x(p.year)},${y(p.mu)}`).join(" ")}
            fill="none" stroke={accent} strokeWidth="1.6" strokeDasharray="4 3"
          />
        )}
        <text x={30} y={H - 4} fontSize="10" fill="#666">{minX}</text>
        <text x={W - 10} y={H - 4} fontSize="10" fill="#666" textAnchor="end">{maxX}</text>
        <text x={4} y={24} fontSize="10" fill="#666">{maxY.toFixed(0)}</text>
        <text x={4} y={H - 22} fontSize="10" fill="#666">{minY.toFixed(0)}</text>
      </svg>

      <div style={{ marginTop: 12, padding: "10px 12px", background: fidelity === "clean" ? "#f6f6f6" : "#f0ece4", border: `1px ${fidelity === "clean" ? "solid" : "dashed"} #d8d3c7`, fontSize: 11.5, color: "#444", lineHeight: 1.55 }}>
        <div style={{ fontSize: 10, letterSpacing: 1.2, textTransform: "uppercase", color: "#666", marginBottom: 6 }}>How the GEV model is built</div>
        We treat each year's <b>annual maximum temperature</b> (the hottest day of that year) as the random variable, and fit a <b>Generalised Extreme Value</b> distribution to the series. Three parameters describe the shape: location <b>μ</b>, scale <b>σ</b>, and shape <b>ξ</b> (tail heaviness — ξ &gt; 0 unbounded, ξ &lt; 0 bounded).
        {gev.model === "stationary" && (
          <div style={{ marginTop: 8 }}>
            Selected: <b>stationary GEV</b> — μ, σ, ξ all constant; cascade did not reject stationarity.
          </div>
        )}
        {gev.model === "loc-trend" && (
          <div style={{ marginTop: 8 }}>
            Selected: <b>μ-trend in time</b>. μ(year) = μ₀ + μ₁·(year − {yearRef}); σ, ξ constant. Trend is in <b>time</b>, not N34 — the temperature cascade tests time first, then N34 only as the σ covariate.
          </div>
        )}
        {gev.model === "loc-trend+scale-n34" && (
          <div style={{ marginTop: 8 }}>
            Selected: <b>μ-trend(time) + log σ(N34)</b>:
            <ul style={{ margin: "4px 0 0 18px", padding: 0 }}>
              <li><b>μ(year) = μ₀ + μ₁·(year − {yearRef})</b> — secular trend in the location.</li>
              <li><b>log σ(N) = s₀ + s₁·N</b> — variance modulated by Niño 3.4.</li>
              <li><b>ξ</b> held constant.</li>
            </ul>
          </div>
        )}
        <window.CascadeChip cascade={gev.cascade} chosen={gev.model} />
        <div style={{ marginTop: 8, color: "#666", fontStyle: "italic" }}>
          {gev.diag && (gev.diag.ks.p < 0.05 || gev.diag.ad.p < 0.05) && (
            <span style={{ color: "#c62828", fontWeight: 600 }}>GoF: FAIL (KS p={gev.diag.ks.p.toFixed(3)}, AD p={gev.diag.ad.p.toFixed(3)}). </span>
          )}
          {gev.model === "stationary"
            ? <>μ = {gev.mu.toFixed(2)}°C, σ = {gev.sigma.toFixed(2)}°C, ξ = {(gev.xi >= 0 ? "+" : "") + gev.xi.toFixed(3)}.</>
            : (gev.ns?.s0 != null
                ? <>μ₀ = {gev.ns.mu0.toFixed(2)}°C, μ₁ = {gev.ns.mu1.toFixed(3)}°C/yr, s₀ = {gev.ns.s0.toFixed(3)}, s₁ = {gev.ns.s1.toFixed(3)}, σ(N=0) = {gev.sigma.toFixed(2)}°C, ξ = {(gev.xi >= 0 ? "+" : "") + gev.xi.toFixed(3)}.</>
                : <>μ₀ = {gev.ns.mu0.toFixed(2)}°C, μ₁ = {gev.ns.mu1.toFixed(3)}°C/yr, σ = {gev.sigma.toFixed(2)}°C, ξ = {(gev.xi >= 0 ? "+" : "") + gev.xi.toFixed(3)}.</>)}
        </div>
      </div>

      <div style={{ fontSize: 11, letterSpacing: 1.4, textTransform: "uppercase", color: "#666", margin: "18px 0 8px" }}>
        Fitted GEV distribution · density
      </div>
      <svg viewBox={`0 0 ${densW} ${densH}`} style={{ width: "100%", height: "auto", border: `1px ${fidelity === "clean" ? "solid" : "dashed"} #ccc`, background: fidelity === "editorial" ? "#fcfaf4" : "transparent" }}>
        <polyline
          points={xs.map((t, i) => `${dX(t)},${dY(densYs[i])}`).join(" ")}
          fill={accent}
          fillOpacity="0.16"
          stroke={accent}
          strokeWidth="1.6"
        />
        {(() => {
          const bins = 18;
          const counts = new Array(bins).fill(0);
          const lo2 = Math.min(...history.map((h) => h.tmax));
          const hi2 = Math.max(...history.map((h) => h.tmax));
          history.forEach((h) => {
            const idx = Math.min(bins - 1, Math.max(0, Math.floor(((h.tmax - lo2) / (hi2 - lo2)) * bins)));
            counts[idx]++;
          });
          const maxC = Math.max(...counts);
          return counts.map((c, i) => {
            const t0 = lo2 + (i / bins) * (hi2 - lo2);
            const t1 = lo2 + ((i + 1) / bins) * (hi2 - lo2);
            const h = (c / maxC) * (densH - 40);
            return (
              <rect key={i}
                x={dX(t0) + 1}
                y={densH - 20 - h}
                width={Math.max(2, dX(t1) - dX(t0) - 2)}
                height={h}
                fill="#1a1a1a"
                fillOpacity="0.18"
              />
            );
          });
        })()}
        {gev.returnLevels.map((r) => (
          <g key={r.T}>
            <line x1={dX(r.rl)} x2={dX(r.rl)} y1={20} y2={densH - 20} stroke="#1a1a1a" strokeDasharray="2 3" opacity="0.5" />
            <text x={dX(r.rl)} y={16} fontSize="9" textAnchor="middle" fill="#333">{r.T}y</text>
          </g>
        ))}
        <text x={30} y={densH - 4} fontSize="10" fill="#666">{lo.toFixed(0)}°C</text>
        <text x={densW - 10} y={densH - 4} fontSize="10" fill="#666" textAnchor="end">{hi.toFixed(0)}°C</text>
      </svg>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 10, marginTop: 14 }}>
        <Stat label="location μ" value={gev.mu.toFixed(2)} />
        <Stat label="scale σ" value={gev.sigma.toFixed(2)} />
        <Stat label="shape ξ" value={(gev.xi >= 0 ? "+" : "") + gev.xi.toFixed(3)} />
        <Stat label="extremal θ" value={gev.theta.toFixed(2)} accent={accent} />
      </div>

      <div style={{ marginTop: 14, fontSize: 12, color: "#555", lineHeight: 1.5 }}>
        Return levels: {gev.returnLevels.map((r) => (
          <span key={r.T} style={{ marginRight: 12 }}>
            <b>{r.T}y</b> {r.rl.toFixed(1)}°C
          </span>
        ))}
      </div>
      {(gev.ns || gev.diag) && (
        <div style={{ marginTop: 16, display: "grid", gridTemplateColumns: "1fr", gap: 16 }}>
          {gev.ns && (
            <window.ReturnLevelCurve
              ns={{ ...gev.ns }}
              covValues={gev.ns.covName === "Niño 3.4"
                ? ninoByYear.map((p) => p.c)
                : ninoByYear.map((p) => p.year - yearRef)}
              refValue={refN34}
              onRefChange={setRefN34}
              covLabel={gev.ns.covName === "Niño 3.4" ? "Niño 3.4 anomaly (°C)" : `Year (centred at ${yearRef})`}
              accent={accent}
              fidelity={fidelity}
            />
          )}
          {gev.diag && (
            <window.QQGof
              uValues={gev.diag.u}
              ks={gev.diag.ks}
              ad={gev.diag.ad}
              accent={accent}
              fidelity={fidelity}
              label={`GEV ${gev.model}`}
            />
          )}
        </div>
      )}
    </div>
  );
}


function Stat({ label, value, accent }) {
  return (
    <div style={{ border: "1px dashed #d0d0d0", padding: "8px 10px" }}>
      <div style={{ fontSize: 10, letterSpacing: 1.2, textTransform: "uppercase", color: "#666" }}>{label}</div>
      <div style={{ fontSize: 18, fontWeight: 600, color: accent || "#1a1a1a", fontVariantNumeric: "tabular-nums" }}>{value}</div>
    </div>
  );
}

// ── CascadeChip: one row per cascade step with LRT p (df = 1 each step) ──
// Surfaces the decision path that led to the chosen model. Unlike a
// rejected-alternative chip, every step UP TO AND INCLUDING the chosen one
// is shown, so the reader sees both why the smaller model was rejected and
// (when applicable) why the larger one wasn't worth taking.
function CascadeChip({ cascade, chosen }) {
  if (!cascade || !cascade.length) return null;
  return (
    <div style={{ marginTop: 10, padding: "6px 8px", background: "#fafaf6", border: "1px dashed #d8d3c7", fontSize: 11 }}>
      <div style={{ fontSize: 9.5, letterSpacing: 1.2, textTransform: "uppercase", color: "#666", marginBottom: 4 }}>
        cascade · LRT df = 1 per step
      </div>
      <table style={{ width: "100%", borderCollapse: "collapse", fontVariantNumeric: "tabular-nums", fontSize: 11 }}>
        <thead>
          <tr style={{ color: "#888", textAlign: "left" }}>
            <th style={{ fontWeight: 500, padding: "1px 6px 1px 0" }}>step</th>
            <th style={{ fontWeight: 500, padding: "1px 6px", textAlign: "right" }}>k</th>
            <th style={{ fontWeight: 500, padding: "1px 6px", textAlign: "right" }}>ll</th>
            <th style={{ fontWeight: 500, padding: "1px 0 1px 6px", textAlign: "right" }}>LRT p</th>
          </tr>
        </thead>
        <tbody>
          {cascade.map((s, i) => {
            const isChosen = (i === cascade.length - 1 && chosen && chosen !== "stationary")
              ? false : false;
            return (
              <tr key={i}>
                <td style={{ padding: "1px 6px 1px 0" }}>{s.name}</td>
                <td style={{ padding: "1px 6px", textAlign: "right" }}>{s.k}</td>
                <td style={{ padding: "1px 6px", textAlign: "right" }}>{s.ll != null ? s.ll.toFixed(2) : "—"}</td>
                <td style={{ padding: "1px 0 1px 6px", textAlign: "right", color: s.lrtP != null ? (s.lrtP < 0.05 ? "#15803d" : "#a16207") : "#888" }}>
                  {s.lrtP != null ? s.lrtP.toFixed(3) : "—"}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div style={{ fontSize: 10, color: "#888", marginTop: 3 }}>
        chosen model: <b>{chosen}</b>
      </div>
    </div>
  );
}
window.CascadeChip = CascadeChip;


// ── Metadata tab ────────────────────────────────────────────────────────
function MetaTab({ station, gev, fidelity }) {
  const rows = [
    ["Station ID", station.id],
    ["Name", station.name],
    ["State / Territory", station.state],
    ["Latitude", station.lat],
    ["Longitude", station.lon],
    ["Elevation", `${station.elev} m`],
    ["Records since", station.since],
    ["Years of data", (2024 - Math.max(1960, station.since) + 1) + " yr"],
    ["Extremal index θ", gev.theta.toFixed(2)],
    ["GEV μ, σ, ξ", `${gev.mu.toFixed(2)}, ${gev.sigma.toFixed(2)}, ${gev.xi.toFixed(3)}`],
    ["Instrument", "Platinum RTD (placeholder)"],
    ["Reporting agency", "BoM (placeholder)"],
  ];
  return (
    <div>
      <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
        <tbody>
          {rows.map(([k, v]) => (
            <tr key={k} style={{ borderBottom: `1px ${fidelity === "clean" ? "solid" : "dashed"} #eee` }}>
              <td style={{ padding: "10px 0", color: "#666", width: "45%" }}>{k}</td>
              <td style={{ padding: "10px 0", fontWeight: 500, fontVariantNumeric: "tabular-nums" }}>{v}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ── Peaks-over-Threshold tab ────────────────────────────────────────────
function PotTab({ station, fidelity, accent }) {
  const pot = useMemo(() => window.potFit(station), [station.id]);
  const strokeCol = fidelity === "clean" ? "#333" : "#1a1a1a";
  const panelBg = fidelity === "editorial" ? "#fcfaf4" : "transparent";
  const borderStyle = fidelity === "clean" ? "solid" : "dashed";

  const W = 520, H = 170;
  const daily = pot.daily;
  if (!daily.length) return <div style={{ color: "#999", fontStyle: "italic", fontSize: 12, padding: "12px 0" }}>No data available</div>;
  const step = 7;
  const series = [];
  for (let i = 0; i < daily.length; i += step) series.push(daily[i]);
  const minT = Math.min(...series.map((d) => d.tmax)) - 1;
  const maxT = Math.max(...series.map((d) => d.tmax)) + 1;
  const minYr = daily[0].year, maxYr = daily[daily.length - 1].year;
  const xScale = (year, doy) => (((year - minYr) * 365 + doy) / ((maxYr - minYr + 1) * 365)) * (W - 40) + 30;
  const yScale = (v) => H - 22 - ((v - minT) / (maxT - minT)) * (H - 34);

  const densW = 520, densH = 140;
  const excesses = pot.exceedances.map((e) => e.excess);
  const exLo = 0, exHi = Math.max(...excesses, 1) + 1;
  const gpdDensity = (x) => {
    if (x < 0) return 0;
    if (Math.abs(pot.xi) < 1e-6) return Math.exp(-x / pot.sigma) / pot.sigma;
    const base = 1 + (pot.xi * x) / pot.sigma;
    if (base <= 0) return 0;
    return Math.pow(base, -1 - 1 / pot.xi) / pot.sigma;
  };
  const n = 80;
  const densXs = [];
  for (let i = 0; i <= n; i++) densXs.push(exLo + (i / n) * (exHi - exLo));
  const densYs = densXs.map(gpdDensity);
  const densMax = Math.max(...densYs);
  const dX = (v) => ((v - exLo) / (exHi - exLo)) * (densW - 40) + 30;
  const dY = (d) => densH - 20 - (d / densMax) * (densH - 30);

  const harmonicLabel = (hs) => {
    if (!hs || !hs.length) return "k = 1 (annual)";
    const names = { 1: "1 (annual)", 2: "2 (semi-annual)", 3: "3 (4-monthly)", 4: "4 (3-monthly)", 5: "5 (≈73 d)", 6: "6 (≈61 d)" };
    return hs.map((k) => names[k] || String(k)).join(" + ");
  };

  return (
    <div>
      <div style={{ fontSize: 11, letterSpacing: 1.4, textTransform: "uppercase", color: "#666", marginBottom: 8 }}>
        Daily maxima with time-varying threshold
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} style={{ width: "100%", height: "auto", border: `1px ${borderStyle} #ccc`, background: panelBg }}>
        <polyline
          points={series.map((d) => `${xScale(d.year, d.doy)},${yScale(d.tmax)}`).join(" ")}
          fill="none"
          stroke={strokeCol}
          strokeWidth="0.6"
          opacity="0.45"
        />
        {(() => {
          if (!pot.thresholdFit) return null;
          const pts = [];
          for (const d of series) {
            const u = pot.thresholdFit.eval(d.doy, d.year);
            pts.push(`${xScale(d.year, d.doy)},${yScale(u)}`);
          }
          return <polyline points={pts.join(" ")} fill="none" stroke={accent} strokeWidth="1.4" strokeDasharray="5 3" />;
        })()}
        <text x={W - 14} y={20} fontSize="10" fill={accent} textAnchor="end">u(d, t) seasonal + linear time · τ = 0.99</text>
        {pot.exceedances.map((e, i) => (
          <circle key={i} cx={xScale(e.year, e.doy)} cy={yScale(e.tmax)} r="1.6" fill={accent} opacity="0.85" />
        ))}
        <text x={30} y={H - 4} fontSize="10" fill="#666">{minYr}</text>
        <text x={W - 10} y={H - 4} fontSize="10" fill="#666" textAnchor="end">{maxYr}</text>
      </svg>

      <div style={{ marginTop: 12, padding: "10px 12px", background: fidelity === "clean" ? "#f6f6f6" : "#f0ece4", border: `1px ${borderStyle} #d8d3c7`, fontSize: 11.5, color: "#444", lineHeight: 1.55 }}>
        <div style={{ fontSize: 10, letterSpacing: 1.2, textTransform: "uppercase", color: "#666", marginBottom: 6 }}>How the threshold is built</div>
        Each day's threshold u(d, t) is fit by quantile regression at <b>τ = 0.99</b> against day-of-year (Fourier basis) plus a linear time trend, so the exceedance rate stays ≈1% across the seasonal cycle and across the secular trend.
        <div style={{ marginTop: 6 }}>
          Seasonal harmonics chosen from the FFT spectrum of the doy-collapsed series: <b>{harmonicLabel(pot.harmonics)}</b>. Linear covariate: <b>time</b> (centred at year {pot.thresholdFit?.yearRef ?? "—"}).
        </div>
        <div style={{ marginTop: 6, fontFamily: "ui-monospace, SFMono-Regular, monospace", fontSize: 10.5, color: "#555" }}>
          u(d, t) = β₀ + Σ<sub>k</sub> [a<sub>k</sub> cos(kφ) + b<sub>k</sub> sin(kφ)] + γ·(year − yearRef)
        </div>
      </div>

      <div style={{ marginTop: 14, padding: "10px 12px", background: fidelity === "clean" ? "#f6f6f6" : "#f0ece4", border: `1px ${borderStyle} #d8d3c7`, fontSize: 11.5, color: "#444", lineHeight: 1.55 }}>
        <div style={{ fontSize: 10, letterSpacing: 1.2, textTransform: "uppercase", color: "#666", marginBottom: 6 }}>Declustering and GPD</div>
        Daily-Tmax exceedances cluster (heat waves), so we decluster <b>before</b> the GPD fit using the Ferro–Segers intervals estimator on raw exceedances. Cluster boundaries are the K largest inter-exceedance times, with K = ⌈θ̂·n⌉.
        <div style={{ marginTop: 6 }}>
          Ferro–Segers intervals declustering, K = ⌈θ̂·n⌉ = <b>{pot.K}</b> clusters from <b>{pot.nExceed}</b> exceedances (θ̂ = {pot.thetaFS.toFixed(2)}). The GPD is fit on the K cluster maxima.
        </div>
        <window.CascadeChip cascade={pot.cascade} chosen={pot.model} />
        <div style={{ marginTop: 8, color: "#666", fontStyle: "italic" }}>
          {pot.diag && (pot.diag.ks.p < 0.05 || pot.diag.ad.p < 0.05) && (
            <span style={{ color: "#c62828", fontWeight: 600 }}>GoF: FAIL (KS p={pot.diag.ks.p.toFixed(3)}, AD p={pot.diag.ad.p.toFixed(3)}). </span>
          )}
          {pot.ns?.isNS
            ? <>σ(N=0) = {pot.sigma.toFixed(2)}°C, s₁ = {pot.ns.s1.toFixed(3)}, ξ = {(pot.xi >= 0 ? "+" : "") + pot.xi.toFixed(3)}, ζ_decl = {(pot.zeta * 100).toFixed(2)}%.</>
            : <>σ = {pot.sigma.toFixed(2)}°C, ξ = {(pot.xi >= 0 ? "+" : "") + pot.xi.toFixed(3)}, ζ_decl = {(pot.zeta * 100).toFixed(2)}%.</>}
          {pot.xi < 0 ? ` Implied upper bound ≈ ${(pot.threshold - pot.sigma / pot.xi).toFixed(1)}°C.` : pot.xi > 0.05 ? " Heavy unbounded tail." : " Near-exponential tail."}
        </div>
      </div>

      <div style={{ fontSize: 11, letterSpacing: 1.4, textTransform: "uppercase", color: "#666", margin: "18px 0 8px" }}>
        GPD fit · density of excesses X − u | X {">"} u
      </div>
      <svg viewBox={`0 0 ${densW} ${densH}`} style={{ width: "100%", height: "auto", border: `1px ${borderStyle} #ccc`, background: panelBg }}>
        {(() => {
          const bins = 18;
          const counts = new Array(bins).fill(0);
          excesses.forEach((x) => {
            const idx = Math.min(bins - 1, Math.max(0, Math.floor((x / exHi) * bins)));
            counts[idx]++;
          });
          const binW = exHi / bins;
          const total = excesses.length || 1;
          const maxC = Math.max(...counts) / (total * binW);
          return counts.map((c, i) => {
            const dens = c / (total * binW);
            const h = (dens / Math.max(maxC, densMax)) * (densH - 40);
            return (
              <rect key={i}
                x={dX(i * binW) + 1}
                y={densH - 20 - h}
                width={Math.max(2, dX(binW) - dX(0) - 2)}
                height={h}
                fill="#1a1a1a"
                fillOpacity="0.18"
              />
            );
          });
        })()}
        {(() => {
          const baseY = densH - 20;
          const curve = densXs.map((v, i) => `${dX(v)},${dY(densYs[i])}`).join(" L ");
          const x0 = dX(densXs[0]);
          const xN = dX(densXs[densXs.length - 1]);
          const path = `M ${x0},${baseY} L ${curve} L ${xN},${baseY} Z`;
          return (
            <>
              <path d={path} fill={accent} fillOpacity="0.16" stroke="none" />
              <polyline points={densXs.map((v, i) => `${dX(v)},${dY(densYs[i])}`).join(" ")} fill="none" stroke={accent} strokeWidth="1.6" />
            </>
          );
        })()}
        <text x={30} y={densH - 4} fontSize="10" fill="#666">0°</text>
        <text x={densW - 10} y={densH - 4} fontSize="10" fill="#666" textAnchor="end">+{exHi.toFixed(1)}°</text>
      </svg>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 10, marginTop: 14 }}>
        <Stat label="threshold u" value={`${pot.threshold}°`} />
        <Stat label="clusters K = ⌈θ̂·n⌉" value={`${pot.K} ← ${pot.nExceed}`} />
        <Stat label={pot.ns?.isNS ? "scale σ(N=0)" : "scale σ"} value={pot.sigma.toFixed(2)} />
        <Stat label="shape ξ" value={(pot.xi >= 0 ? "+" : "") + pot.xi.toFixed(3)} />
      </div>

      <div style={{ marginTop: 12, fontSize: 12, color: "#555", lineHeight: 1.5 }}>
        Return levels (daily): {pot.returnLevels.map((r) => (
          <span key={r.T} style={{ marginRight: 12 }}>
            <b>{r.T}y</b> {r.rl.toFixed(1)}°C
          </span>
        ))}
      </div>

      <div style={{ marginTop: 14, padding: "10px 12px", border: `1px ${borderStyle} #d0d0d0`, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <div>
          <div style={{ fontSize: 10, letterSpacing: 1.2, textTransform: "uppercase", color: "#666" }}>Ferro–Segers θ̂ (intervals)</div>
          <div style={{ fontSize: 11, color: "#888", marginTop: 2 }}>used to set K = ⌈θ̂·n⌉ for the pre-fit declustering</div>
        </div>
        <div style={{ fontSize: 24, fontWeight: 600, color: accent, fontVariantNumeric: "tabular-nums" }}>
          {pot.thetaFS.toFixed(2)}
        </div>
      </div>
      {pot.diag && (
        <div style={{ marginTop: 16 }}>
          <window.QQGof
            uValues={pot.diag.u}
            ks={pot.diag.ks}
            ad={pot.diag.ad}
            accent={accent}
            fidelity={fidelity}
            label={`GPD on cluster maxima (${pot.model})`}
          />
        </div>
      )}
    </div>
  );
}


// ── Rainfall tab — annual maxima (GEV) + POT (GPD), twin of HistoryTab ──
function RainfallTab({ station, fidelity, accent }) {
  const [view, setView] = useState("annual");
  const subBtn = (id, label) => (
    <button
      onClick={() => setView(id)}
      style={{
        flex: 1,
        padding: "7px 10px",
        background: view === id ? "#1a1a1a" : "transparent",
        color: view === id ? "#fff" : "#555",
        border: "1px solid #d0d0d0",
        borderRight: id === "annual" ? "none" : "1px solid #d0d0d0",
        fontSize: 11,
        letterSpacing: 0.4,
        fontWeight: 600,
        cursor: "pointer",
        fontFamily: "inherit",
      }}
    >{label}</button>
  );
  return (
    <div>
      <div style={{ display: "flex", marginBottom: 16 }}>
        {subBtn("annual", "Annual maxima · GEV")}
        {subBtn("pot", "Peaks over threshold · GPD")}
      </div>
      {view === "annual"
        ? <RainAnnualMaximaView station={station} fidelity={fidelity} accent={accent} />
        : <RainPotView station={station} fidelity={fidelity} accent={accent} />}
    </div>
  );
}

function RainAnnualMaximaView({ station, fidelity, accent }) {
  const history = useMemo(() => window.rainAnnualMaxHistoryFor(station), [station.id]);
  const gev = useMemo(() => window.rainGevFit(station), [station.id]);
  const [refSoi, setRefSoi] = useState(0);
  if (!history.length) return <div style={{ color: "#999", fontStyle: "italic", fontSize: 12, padding: "12px 0" }}>No data available</div>;
  const W = 520, H = 150;
  const minY = 0;
  const maxY = Math.max(...history.map((h) => h.rmax)) + 5;
  const minX = history[0].year, maxX = history[history.length - 1].year;
  const x = (y) => ((y - minX) / (maxX - minX)) * (W - 40) + 30;
  const y = (v) => H - 20 - ((v - minY) / (maxY - minY)) * (H - 30);
  const stroke = fidelity === "clean" ? "#333" : "#1a1a1a";
  const border = fidelity === "clean" ? "solid" : "dashed";
  const panelBg = fidelity === "editorial" ? "#fcfaf4" : "transparent";

  const densW = 520, densH = 140;
  const lo = 0, hi = gev.mu + 5 * gev.sigma;
  const n = 80;
  const xs = [];
  for (let i = 0; i <= n; i++) xs.push(lo + (i / n) * (hi - lo));
  const density = (t) => {
    const z = (t - gev.mu) / gev.sigma;
    let base;
    if (Math.abs(gev.xi) < 1e-6) base = Math.exp(-z - Math.exp(-z));
    else {
      const yy = 1 + gev.xi * z;
      if (yy <= 0) return 0;
      base = Math.pow(yy, -1 - 1 / gev.xi) * Math.exp(-Math.pow(yy, -1 / gev.xi));
    }
    return base / gev.sigma;
  };
  const densYs = xs.map(density);
  const maxD = Math.max(...densYs);
  const dX = (t) => ((t - lo) / (hi - lo)) * (densW - 40) + 30;
  const dY = (d) => densH - 20 - (d / maxD) * (densH - 30);

  return (
    <div>
      <div style={{ fontSize: 11, letterSpacing: 1.4, textTransform: "uppercase", color: "#666", marginBottom: 8 }}>
        Annual maximum daily rainfall · mm
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} style={{ width: "100%", height: "auto", border: `1px ${border} #ccc`, background: panelBg }}>
        {[0.25, 0.5, 0.75].map((p, i) => (
          <line key={i} x1={30} x2={W - 10} y1={20 + p * (H - 40)} y2={20 + p * (H - 40)} stroke="#eee" />
        ))}
        {history.map((h, i) => (
          <rect
            key={h.year}
            x={x(h.year) - 2}
            y={y(h.rmax)}
            width={Math.max(2, (W - 40) / history.length - 1)}
            height={H - 20 - y(h.rmax)}
            fill={stroke}
            fillOpacity="0.7"
          />
        ))}
        <rect x={x(2014)} y={15} width={x(2024) - x(2014)} height={H - 30} fill={accent} opacity="0.08" />
        <text x={30} y={H - 4} fontSize="10" fill="#666">{minX}</text>
        <text x={W - 10} y={H - 4} fontSize="10" fill="#666" textAnchor="end">{maxX}</text>
        <text x={4} y={24} fontSize="10" fill="#666">{maxY.toFixed(0)} mm</text>
        <text x={4} y={H - 22} fontSize="10" fill="#666">0</text>
      </svg>

      <div style={{ marginTop: 12, padding: "10px 12px", background: fidelity === "clean" ? "#f6f6f6" : "#f0ece4", border: `1px ${border} #d8d3c7`, fontSize: 11.5, color: "#444", lineHeight: 1.55 }}>
        <div style={{ fontSize: 10, letterSpacing: 1.2, textTransform: "uppercase", color: "#666", marginBottom: 6 }}>How the GEV model is built</div>
        Each year's <b>annual maximum daily rainfall</b> (the wettest day of that year) is fit with a <b>Generalised Extreme Value</b> distribution: location <b>μ</b>, scale <b>σ</b>, shape <b>ξ</b>.
        {gev.model === "stationary" && (
          <div style={{ marginTop: 8 }}>
            Selected: <b>stationary GEV</b> — μ, σ, ξ all constant; no Niño 3.4 covariate.
          </div>
        )}
        {gev.model === "loc-n34" && (
          <div style={{ marginTop: 8 }}>
            Selected: <b>μ(N34)</b> — μ(N) = μ₀ + μ₁·N; σ, ξ constant.
          </div>
        )}
        {gev.model === "loc-n34+scale-n34" && (
          <div style={{ marginTop: 8 }}>
            Selected: <b>μ(N34) + log σ(N34)</b>:
            <ul style={{ margin: "4px 0 0 18px", padding: 0 }}>
              <li><b>μ(N) = μ₀ + μ₁·N</b> — wet-day location shifts with ENSO.</li>
              <li><b>log σ(N) = s₀ + s₁·N</b> — variance modulated by ENSO.</li>
              <li><b>ξ</b> held constant.</li>
            </ul>
          </div>
        )}
        <window.CascadeChip cascade={gev.cascade} chosen={gev.model} />
        <div style={{ marginTop: 8, color: "#666", fontStyle: "italic" }}>
          {gev.diag && (gev.diag.ks.p < 0.05 || gev.diag.ad.p < 0.05) && (
            <span style={{ color: "#c62828", fontWeight: 600 }}>GoF: FAIL (KS p={gev.diag.ks.p.toFixed(3)}, AD p={gev.diag.ad.p.toFixed(3)}). </span>
          )}
          {gev.model === "stationary"
            ? <>μ = {gev.mu.toFixed(1)} mm, σ = {gev.sigma.toFixed(2)} mm, ξ = {(gev.xi >= 0 ? "+" : "") + gev.xi.toFixed(3)}.</>
            : (gev.ns?.s0 != null
                ? <>μ₀ = {gev.ns.mu0.toFixed(1)} mm, μ₁ = {gev.ns.mu1.toFixed(2)} mm/N34, s₀ = {gev.ns.s0.toFixed(3)}, s₁ = {gev.ns.s1.toFixed(3)}, σ(N=0) = {gev.sigma.toFixed(2)} mm, ξ = {(gev.xi >= 0 ? "+" : "") + gev.xi.toFixed(3)}.</>
                : <>μ₀ = {gev.ns.mu0.toFixed(1)} mm, μ₁ = {gev.ns.mu1.toFixed(2)} mm/N34, σ = {gev.sigma.toFixed(2)} mm, ξ = {(gev.xi >= 0 ? "+" : "") + gev.xi.toFixed(3)}.</>)}
        </div>
      </div>

      <div style={{ fontSize: 11, letterSpacing: 1.4, textTransform: "uppercase", color: "#666", margin: "18px 0 8px" }}>
        Fitted GEV distribution · density
      </div>
      <svg viewBox={`0 0 ${densW} ${densH}`} style={{ width: "100%", height: "auto", border: `1px ${border} #ccc`, background: panelBg }}>
        <polyline points={xs.map((t, i) => `${dX(t)},${dY(densYs[i])}`).join(" ")} fill={accent} fillOpacity="0.16" stroke={accent} strokeWidth="1.6" />
        {(() => {
          const bins = 18;
          const counts = new Array(bins).fill(0);
          const lo2 = 0;
          const hi2 = Math.max(...history.map((h) => h.rmax));
          history.forEach((h) => {
            const idx = Math.min(bins - 1, Math.max(0, Math.floor(((h.rmax - lo2) / (hi2 - lo2)) * bins)));
            counts[idx]++;
          });
          const maxC = Math.max(...counts);
          return counts.map((c, i) => {
            const t0 = lo2 + (i / bins) * (hi2 - lo2);
            const t1 = lo2 + ((i + 1) / bins) * (hi2 - lo2);
            const h = (c / maxC) * (densH - 40);
            return (
              <rect key={i}
                x={dX(t0) + 1}
                y={densH - 20 - h}
                width={Math.max(2, dX(t1) - dX(t0) - 2)}
                height={h}
                fill="#1a1a1a"
                fillOpacity="0.18"
              />
            );
          });
        })()}
        {gev.returnLevels.map((r) => (
          <g key={r.T}>
            <line x1={dX(r.rl)} x2={dX(r.rl)} y1={20} y2={densH - 20} stroke="#1a1a1a" strokeDasharray="2 3" opacity="0.5" />
            <text x={dX(r.rl)} y={16} fontSize="9" textAnchor="middle" fill="#333">{r.T}y</text>
          </g>
        ))}
        <text x={30} y={densH - 4} fontSize="10" fill="#666">0 mm</text>
        <text x={densW - 10} y={densH - 4} fontSize="10" fill="#666" textAnchor="end">{hi.toFixed(0)} mm</text>
      </svg>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 10, marginTop: 14 }}>
        <Stat label="location μ" value={gev.mu.toFixed(1)} />
        <Stat label="scale σ" value={gev.sigma.toFixed(2)} />
        <Stat label="shape ξ" value={(gev.xi >= 0 ? "+" : "") + gev.xi.toFixed(3)} />
        <Stat label="extremal θ" value={gev.theta.toFixed(2)} accent={accent} />
      </div>

      <div style={{ marginTop: 14, fontSize: 12, color: "#555", lineHeight: 1.5 }}>
        Return levels: {gev.returnLevels.map((r) => (
          <span key={r.T} style={{ marginRight: 12 }}>
            <b>{r.T}y</b> {r.rl.toFixed(0)} mm
          </span>
        ))}
      </div>
      {gev.diag && (
        <div style={{ marginTop: 16, display: "grid", gridTemplateColumns: "1fr", gap: 16 }}>
          {gev.ns && (
            <window.ReturnLevelCurve
              ns={gev.ns}
              covValues={gev.diag.data.map((d) => d.muCov ?? d.cov)}
              refValue={refSoi}
              onRefChange={setRefSoi}
              covLabel="Niño 3.4 anomaly (°C)"
              accent={accent}
              fidelity={fidelity}
            />
          )}
          <window.QQGof
            uValues={gev.diag.u}
            ks={gev.diag.ks}
            ad={gev.diag.ad}
            accent={accent}
            fidelity={fidelity}
            label={`GEV ${gev.model}`}
          />
        </div>
      )}
    </div>
  );
}


function RainPotView({ station, fidelity, accent }) {
  const pot = useMemo(() => window.rainPotFit(station), [station.id]);
  const stroke = fidelity === "clean" ? "#333" : "#1a1a1a";
  const border = fidelity === "clean" ? "solid" : "dashed";
  const panelBg = fidelity === "editorial" ? "#fcfaf4" : "transparent";

  const W = 520, H = 170;
  const daily = pot.daily;
  if (!daily.length) return <div style={{ color: "#999", fontStyle: "italic", fontSize: 12, padding: "12px 0" }}>No data available</div>;
  const minYr = daily[0].year, maxYr = daily[daily.length - 1].year;
  const maxR = Math.max(...daily.map((d) => d.rain), 1);
  const xScale = (year, doy) => (((year - minYr) * 365 + doy) / ((maxYr - minYr + 1) * 365)) * (W - 40) + 30;
  const yScale = (v) => H - 22 - (v / maxR) * (H - 34);

  const densW = 520, densH = 140;
  const excesses = pot.exceedances.map((e) => e.excess);
  const exLo = 0, exHi = Math.max(...excesses, 1) + 5;
  const gpdDensity = (x) => {
    if (x < 0) return 0;
    if (Math.abs(pot.xi) < 1e-6) return Math.exp(-x / pot.sigma) / pot.sigma;
    const base = 1 + (pot.xi * x) / pot.sigma;
    if (base <= 0) return 0;
    return Math.pow(base, -1 - 1 / pot.xi) / pot.sigma;
  };
  const n = 80;
  const densXs = [];
  for (let i = 0; i <= n; i++) densXs.push(exLo + (i / n) * (exHi - exLo));
  const densYs = densXs.map(gpdDensity);
  const densMax = Math.max(...densYs);
  const dX = (v) => ((v - exLo) / (exHi - exLo)) * (densW - 40) + 30;
  const dY = (d) => densH - 20 - (d / densMax) * (densH - 30);

  const harmonicLabel = (hs) => {
    if (!hs || !hs.length) return "k = 1 (annual)";
    const names = { 1: "1 (annual)", 2: "2 (semi-annual)", 3: "3 (4-monthly)", 4: "4 (3-monthly)", 5: "5 (≈73 d)", 6: "6 (≈61 d)" };
    return hs.map((k) => names[k] || String(k)).join(" + ");
  };

  return (
    <div>
      <div style={{ fontSize: 11, letterSpacing: 1.4, textTransform: "uppercase", color: "#666", marginBottom: 8 }}>
        Daily rainfall with seasonal + ENSO threshold
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} style={{ width: "100%", height: "auto", border: `1px ${border} #ccc`, background: panelBg }}>
        {daily.filter((_, i) => i % 3 === 0 && _.rain > 0).map((d, i) => (
          <line key={i}
            x1={xScale(d.year, d.doy)} x2={xScale(d.year, d.doy)}
            y1={H - 22} y2={yScale(d.rain)}
            stroke={stroke} strokeWidth="0.5" opacity="0.35" />
        ))}
        {(() => {
          const pts = [];
          for (let yi = minYr; yi <= maxYr; yi++) {
            const c = pot.ninoByYear?.[yi] ?? 0;
            const daysInYear = ((yi % 4 === 0 && yi % 100 !== 0) || yi % 400 === 0) ? 366 : 365;
            for (let d = 0; d < daysInYear; d += 5) {
              const u = pot.thresholdFit.eval(d, c);
              pts.push(`${xScale(yi, d)},${yScale(u)}`);
            }
          }
          return <polyline points={pts.join(" ")} fill="none" stroke={accent} strokeWidth="1.4" strokeDasharray="4 3" />;
        })()}
        <text x={W - 14} y={20} fontSize="10" fill={accent} textAnchor="end">u(d, N) seasonal + linear N34 · τ = 0.95</text>
        {pot.exceedances.map((e, i) => (
          <circle key={i} cx={xScale(e.year, e.doy)} cy={yScale(e.rain)} r="1.8" fill={accent} opacity="0.85" />
        ))}
        <text x={30} y={H - 4} fontSize="10" fill="#666">{minYr}</text>
        <text x={W - 10} y={H - 4} fontSize="10" fill="#666" textAnchor="end">{maxYr}</text>
      </svg>

      <div style={{ marginTop: 12, padding: "10px 12px", background: fidelity === "clean" ? "#f6f6f6" : "#f0ece4", border: `1px ${border} #d8d3c7`, fontSize: 11.5, color: "#444", lineHeight: 1.55 }}>
        <div style={{ fontSize: 10, letterSpacing: 1.2, textTransform: "uppercase", color: "#666", marginBottom: 6 }}>How the threshold is built</div>
        Heavy-rainfall thresholds track both the seasonal cycle and the prevailing ENSO state — La Niña years (cool tropical Pacific, negative Niño 3.4) shift Australian rainfall regimes. The threshold is fit by quantile regression at <b>τ = 0.95</b> on wet days against day-of-year (Fourier basis) plus a linear N34 term.
        <div style={{ marginTop: 6 }}>
          Seasonal harmonics chosen from the FFT spectrum of the doy-collapsed series: <b>{harmonicLabel(pot.harmonics)}</b>. Linear covariate: <b>N34</b> (annual-mean Niño 3.4 anomaly).
        </div>
        <div style={{ marginTop: 6, fontFamily: "ui-monospace, SFMono-Regular, monospace", fontSize: 10.5, color: "#555" }}>
          u(d, N) = β₀ + Σ<sub>k</sub> [a<sub>k</sub> cos(kφ) + b<sub>k</sub> sin(kφ)] + γ·N
        </div>
      </div>

      <div style={{ marginTop: 14, padding: "10px 12px", background: fidelity === "clean" ? "#f6f6f6" : "#f0ece4", border: `1px ${border} #d8d3c7`, fontSize: 11.5, color: "#444", lineHeight: 1.55 }}>
        <div style={{ fontSize: 10, letterSpacing: 1.2, textTransform: "uppercase", color: "#666", marginBottom: 6 }}>Declustering and GPD</div>
        Wet events span several days (fronts, monsoonal bursts, cyclones), so we decluster <b>before</b> the GPD fit using the Ferro–Segers intervals estimator on raw exceedances.
        <div style={{ marginTop: 6 }}>
          Ferro–Segers intervals declustering, K = ⌈θ̂·n⌉ = <b>{pot.K}</b> clusters from <b>{pot.nExceed}</b> exceedances (θ̂ = {pot.thetaFS.toFixed(2)}). The GPD is fit on the K cluster maxima.
        </div>
        <window.CascadeChip cascade={pot.cascade} chosen={pot.model} />
        <div style={{ marginTop: 8, color: "#666", fontStyle: "italic" }}>
          {pot.diag && (pot.diag.ks.p < 0.05 || pot.diag.ad.p < 0.05) && (
            <span style={{ color: "#c62828", fontWeight: 600 }}>GoF: FAIL (KS p={pot.diag.ks.p.toFixed(3)}, AD p={pot.diag.ad.p.toFixed(3)}). </span>
          )}
          {pot.ns?.isNS
            ? <>σ(N=0) = {pot.sigma.toFixed(2)} mm, s₁ = {pot.ns.s1.toFixed(3)}, ξ = {(pot.xi >= 0 ? "+" : "") + pot.xi.toFixed(3)}, ζ_decl = {(pot.zeta * 100).toFixed(2)}%.</>
            : <>σ = {pot.sigma.toFixed(2)} mm, ξ = {(pot.xi >= 0 ? "+" : "") + pot.xi.toFixed(3)}, ζ_decl = {(pot.zeta * 100).toFixed(2)}%.</>}
          {pot.xi < 0 ? " Bounded tail." : pot.xi > 0.05 ? " Heavy unbounded tail." : " Near-exponential tail."}
        </div>
      </div>

      <div style={{ fontSize: 11, letterSpacing: 1.4, textTransform: "uppercase", color: "#666", margin: "18px 0 8px" }}>
        GPD fit · density of excesses X − u | X {">"} u
      </div>
      <svg viewBox={`0 0 ${densW} ${densH}`} style={{ width: "100%", height: "auto", border: `1px ${border} #ccc`, background: panelBg }}>
        {(() => {
          const bins = 18;
          const counts = new Array(bins).fill(0);
          excesses.forEach((x) => {
            const idx = Math.min(bins - 1, Math.max(0, Math.floor((x / exHi) * bins)));
            counts[idx]++;
          });
          const binW = exHi / bins;
          const total = excesses.length || 1;
          const maxC = Math.max(...counts) / (total * binW);
          return counts.map((c, i) => {
            const dens = c / (total * binW);
            const h = (dens / Math.max(maxC, densMax)) * (densH - 40);
            return (
              <rect key={i}
                x={dX(i * binW) + 1}
                y={densH - 20 - h}
                width={Math.max(2, dX(binW) - dX(0) - 2)}
                height={h}
                fill="#1a1a1a"
                fillOpacity="0.18"
              />
            );
          });
        })()}
        {(() => {
          const baseY = densH - 20;
          const curve = densXs.map((v, i) => `${dX(v)},${dY(densYs[i])}`).join(" L ");
          const x0 = dX(densXs[0]);
          const xN = dX(densXs[densXs.length - 1]);
          const path = `M ${x0},${baseY} L ${curve} L ${xN},${baseY} Z`;
          return (
            <>
              <path d={path} fill={accent} fillOpacity="0.16" stroke="none" />
              <polyline points={densXs.map((v, i) => `${dX(v)},${dY(densYs[i])}`).join(" ")} fill="none" stroke={accent} strokeWidth="1.6" />
            </>
          );
        })()}
        <text x={30} y={densH - 4} fontSize="10" fill="#666">0 mm</text>
        <text x={densW - 10} y={densH - 4} fontSize="10" fill="#666" textAnchor="end">+{exHi.toFixed(0)} mm</text>
      </svg>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 10, marginTop: 14 }}>
        <Stat label="threshold u" value={`${pot.threshold} mm`} />
        <Stat label="clusters K = ⌈θ̂·n⌉" value={`${pot.K} ← ${pot.nExceed}`} />
        <Stat label={pot.ns?.isNS ? "scale σ(N=0)" : "scale σ"} value={pot.sigma.toFixed(2)} />
        <Stat label="shape ξ" value={(pot.xi >= 0 ? "+" : "") + pot.xi.toFixed(3)} />
      </div>

      <div style={{ marginTop: 12, fontSize: 12, color: "#555", lineHeight: 1.5 }}>
        Return levels (daily): {pot.returnLevels.map((r) => (
          <span key={r.T} style={{ marginRight: 12 }}>
            <b>{r.T}y</b> {r.rl.toFixed(0)} mm
          </span>
        ))}
      </div>

      <div style={{ marginTop: 14, padding: "10px 12px", border: `1px ${border} #d0d0d0`, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <div>
          <div style={{ fontSize: 10, letterSpacing: 1.2, textTransform: "uppercase", color: "#666" }}>Ferro–Segers θ̂ (intervals)</div>
          <div style={{ fontSize: 11, color: "#888", marginTop: 2 }}>used to set K = ⌈θ̂·n⌉ for the pre-fit declustering</div>
        </div>
        <div style={{ fontSize: 24, fontWeight: 600, color: accent, fontVariantNumeric: "tabular-nums" }}>
          {pot.thetaFS.toFixed(2)}
        </div>
      </div>
      {pot.diag && (
        <div style={{ marginTop: 16 }}>
          <window.QQGof
            uValues={pot.diag.u}
            ks={pot.diag.ks}
            ad={pot.diag.ad}
            accent={accent}
            fidelity={fidelity}
            label={`GPD on cluster maxima (${pot.model})`}
          />
        </div>
      )}
    </div>
  );
}


function EmptyPanel({ fidelity }) {
  const font = fidelity === "clean" ? "'Inter', system-ui, sans-serif" : "'Caveat', cursive";
  return (
    <div style={{ height: "100%", display: "flex", alignItems: "center", justifyContent: "center", color: "#999", padding: 24, textAlign: "center", fontFamily: font, fontSize: 18 }}>
      <div>
        <div style={{ fontSize: 42, marginBottom: 8, opacity: 0.3 }}>◎</div>
        Select a station to see<br />its temperature history
      </div>
    </div>
  );
}

// ── Legend: extremal index → dot size ───────────────────────────────────
function DotLegend({ fidelity = "sketch", compact = false }) {
  const items = [0.9, 0.6, 0.3];
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 14, fontSize: compact ? 10 : 12, color: "#555", fontFamily: "'Inter', sans-serif" }}>
      <span style={{ textTransform: "uppercase", letterSpacing: 1.2, fontSize: compact ? 9 : 10 }}>extremal index θ</span>
      {items.map((ei) => {
        const r = dotRadius(ei, { min: 3, max: 12 });
        return (
          <span key={ei} style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
            <svg width={28} height={24} style={{ overflow: "visible" }}>
              <circle cx={14} cy={12} r={r} fill="#1a1a1a" fillOpacity="0.78" />
            </svg>
            <span style={{ fontVariantNumeric: "tabular-nums" }}>{ei.toFixed(1)}</span>
          </span>
        );
      })}
      <span style={{ color: "#888", fontStyle: "italic" }}>smaller θ = more clustered extremes</span>
    </div>
  );
}

Object.assign(window, {
  AusMap,
  StationPanel,
  DotLegend,
  dotRadius,
  dotRadiusInverse,
  AnnualMaximaView,
  PotTab,
  RainAnnualMaximaView,
  RainPotView,
});
