// Hi-fi map for the Australia weather product.
// Real Australian state geometry (public-domain GeoJSON, hand-simplified)
// projected from WGS84 lon/lat into the map's viewBox. Stations are
// re-projected to match using the same transform.
//
// Color treatment: ocean fill, fine graticule, choropleth tint per state
// driven by mean station θ, station dots colored on the diverging ramp.
// Hover shows a soft glowing border with a single travelling bead.

const { useMemo: useMemoMap, useRef: useRefMap, useState: useStateMap, useEffect: useEffectMap } = React;

// ── Projection ────────────────────────────────────────────────────────
const VB_W = 1000;
const VB_H = 820;
const VB_PAD = 40;
const AU_BBOX = { minLon: 112.5, maxLon: 154.0, minLat: -43.8, maxLat: -10.5 };

function makeProjection() {
  const w = VB_W - VB_PAD * 2;
  const h = VB_H - VB_PAD * 2;
  const lonRange = AU_BBOX.maxLon - AU_BBOX.minLon;
  const latRange = AU_BBOX.maxLat - AU_BBOX.minLat;
  const sx = w / lonRange;
  const sy = h / latRange;
  const s = Math.min(sx, sy);
  const drawnW = lonRange * s;
  const drawnH = latRange * s;
  const ox = VB_PAD + (w - drawnW) / 2;
  const oy = VB_PAD + (h - drawnH) / 2;
  return {
    project: (lon, lat) => [
      ox + (lon - AU_BBOX.minLon) * s,
      oy + (AU_BBOX.maxLat - lat) * s,
    ],
    scale: s,
  };
}
const PROJ = makeProjection();

function featureToPath(feature) {
  const geom = feature.geometry;
  const rings = geom.type === "Polygon" ? [geom.coordinates] : geom.coordinates;
  const parts = [];
  for (const polygon of rings) {
    for (const ring of polygon) {
      const pts = ring.map(([lon, lat]) => PROJ.project(lon, lat));
      parts.push("M " + pts.map((p) => `${p[0].toFixed(2)} ${p[1].toFixed(2)}`).join(" L ") + " Z");
    }
  }
  return parts.join(" ");
}

function featureCentroid(feature) {
  const geom = feature.geometry;
  const ring = geom.type === "Polygon" ? geom.coordinates[0] : geom.coordinates[0][0];
  let sx = 0, sy = 0;
  for (const [lon, lat] of ring) {
    const [x, y] = PROJ.project(lon, lat);
    sx += x; sy += y;
  }
  return [sx / ring.length, sy / ring.length];
}

function featureBBox(feature) {
  const geom = feature.geometry;
  const rings = geom.type === "Polygon" ? [geom.coordinates] : geom.coordinates;
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const polygon of rings) {
    for (const ring of polygon) {
      for (const [lon, lat] of ring) {
        const [x, y] = PROJ.project(lon, lat);
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
      }
    }
  }
  return { minX, maxX, minY, maxY };
}

function buildGeo() {
  const fc = window.AU_STATES_GEOJSON;
  if (!fc) return null;

  const labelOverrides = {
    ACT: { dx: 22, dy: 0, anchor: "start" },
    TAS: { dx: 0, dy: 4 },
    NT:  { dx: 0, dy: -10 },
  };

  const states = fc.features.map((f) => {
    const id = f.properties.STATE_CODE;
    const name = f.properties.STATE_NAME;
    const d = featureToPath(f);
    const [cx, cy] = featureCentroid(f);
    const bbox = featureBBox(f);
    const o = labelOverrides[id] || {};
    return {
      id, name, d,
      labelX: cx + (o.dx || 0),
      labelY: cy + (o.dy || 0),
      labelAnchor: o.anchor || "middle",
      bbox,
      tiny: id === "ACT",
    };
  });

  const stations = window.AU_STATIONS.map((st) => {
    const lon = +st.lon;
    const lat = +st.lat;
    const [x, y] = PROJ.project(lon, lat);
    return { ...st, x, y };
  });

  return { states, stations };
}

// ── Map component ─────────────────────────────────────────────────────
function HifiAusMap({
  zoomState, selectedStation,
  onSelectState, onSelectStation, onSelectEmpty,
  dataMode = "temperature",
  thetaFilter = "all",
  hot, ink, inkMid, inkSoft, paper, panel, rule, ruleSoft,
}) {
  const T = window.SCI_TOKENS;

  const geo = useMemoMap(() => buildGeo(), []);
  if (!geo) return null;
  const { states, stations } = geo;

  // Mean θ per state — drives the choropleth tint.
  const stateMeanTheta = useMemoMap(() => {
    const map = {};
    states.forEach((s) => {
      const xs = stations.filter((st) => st.state === s.id);
      if (!xs.length) { map[s.id] = 0.5; return; }
      const sum = xs.reduce((a, st) => a + (dataMode === "rainfall" ? window.rainThetaFast(st) : st.ei), 0);
      map[s.id] = sum / xs.length;
    });
    return map;
  }, [states, stations, dataMode]);

  const baseVb = useMemoMap(() => {
    if (!zoomState) return { x: 0, y: 0, w: VB_W, h: VB_H };
    const s = states.find((x) => x.id === zoomState);
    if (!s) return { x: 0, y: 0, w: VB_W, h: VB_H };
    const b = s.bbox;
    const w = b.maxX - b.minX;
    const h = b.maxY - b.minY;
    const pad = Math.max(40, Math.max(w, h) * 0.15);
    return { x: b.minX - pad, y: b.minY - pad, w: w + pad * 2, h: h + pad * 2 };
  }, [zoomState, states]);

  const [zoom, setZoom] = useStateMap(1);
  const [pan, setPan] = useStateMap({ dx: 0, dy: 0 });
  const [hoverState, setHoverState] = useStateMap(null);
  useEffectMap(() => { setZoom(1); setPan({ dx: 0, dy: 0 }); }, [zoomState]);

  const svgRef = useRefMap(null);
  const dragRef = useRefMap(null);
  const justDraggedRef = useRefMap(false);

  const effVb = useMemoMap(() => {
    const w = baseVb.w / zoom;
    const h = baseVb.h / zoom;
    const cx = baseVb.x + baseVb.w / 2;
    const cy = baseVb.y + baseVb.h / 2;
    return { x: cx - w / 2 + pan.dx, y: cy - h / 2 + pan.dy, w, h };
  }, [baseVb, zoom, pan]);

  const onWheel = (e) => {
    if (!zoomState) return;
    e.preventDefault();
    const factor = Math.exp(-e.deltaY * 0.0018);
    const newZoom = Math.max(0.5, Math.min(6, zoom * factor));
    setZoom(newZoom);
  };
  const onPointerDown = (e) => {
    if (!zoomState || e.button !== 0) return;
    justDraggedRef.current = false;
    dragRef.current = {
      sx: e.clientX, sy: e.clientY, p: pan,
      moved: false, captured: false, pid: e.pointerId,
    };
    // Note: pointer capture is deferred to onPointerMove (only when movement
    // crosses the drag threshold). Capturing on pointerdown redirects the
    // synthesized click event to the SVG element itself in some browsers,
    // which breaks click-to-select on state paths and station dots.
  };
  const onPointerMove = (e) => {
    if (!dragRef.current) return;
    const rect = svgRef.current.getBoundingClientRect();
    const dx = (e.clientX - dragRef.current.sx) * (effVb.w / rect.width);
    const dy = (e.clientY - dragRef.current.sy) * (effVb.h / rect.height);
    if (!dragRef.current.moved &&
        Math.abs(e.clientX - dragRef.current.sx) + Math.abs(e.clientY - dragRef.current.sy) > 3) {
      dragRef.current.moved = true;
      try {
        e.currentTarget.setPointerCapture?.(dragRef.current.pid);
        dragRef.current.captured = true;
      } catch (err) {}
    }
    if (dragRef.current.moved) {
      setPan({ dx: dragRef.current.p.dx - dx, dy: dragRef.current.p.dy - dy });
    }
  };
  const onPointerUp = (e) => {
    if (dragRef.current && dragRef.current.moved) {
      justDraggedRef.current = true;
      setTimeout(() => { justDraggedRef.current = false; }, 0);
    }
    if (dragRef.current && dragRef.current.captured) {
      try { e.currentTarget.releasePointerCapture?.(dragRef.current.pid); } catch (err) {}
    }
    dragRef.current = null;
  };

  const passesTheta = (theta) => {
    if (thetaFilter === "lt") return theta < 0.5;
    if (thetaFilter === "ge") return theta >= 0.5;
    return true;
  };
  const getTheta = (st) => dataMode === "rainfall" ? window.rainThetaFast(st) : st.ei;

  // Dot radius by θ — smaller variation, color does the heavy lifting now.
  const dotR = (theta, focus) => {
    const t = Math.max(0, Math.min(1, theta));
    if (zoomState) return focus ? 4.5 + (1 - t) * 10 : 2 + (1 - t) * 3;
    return 3 + (1 - t) * 4.5;
  };

  // Choropleth fill — convert mean θ to a translucent tint over the paper.
  // Low θ states (clustered extremes) read warm; high θ states cool.
  const choroplethFill = (stateId) => {
    const theta = stateMeanTheta[stateId] ?? 0.5;
    const c = window.thetaColor(theta);
    return c;
  };

  const glow = T.hot;

  // Oversized ocean extent so the gradient covers the full SVG element
  // even when xMidYMid meet letterboxes the viewBox.
  const oceanX = effVb.x - effVb.w;
  const oceanY = effVb.y - effVb.h;
  const oceanW = effVb.w * 3;
  const oceanH = effVb.h * 3;

  return (
    <svg
      ref={svgRef}
      viewBox={`${effVb.x} ${effVb.y} ${effVb.w} ${effVb.h}`}
      preserveAspectRatio="xMidYMid meet"
      style={{
        width: "100%", height: "100%", display: "block",
        cursor: zoomState ? (dragRef.current ? "grabbing" : "grab") : "default",
        transition: dragRef.current ? "none" : "all 500ms cubic-bezier(0.2, 0.9, 0.3, 1)",
        background: T.bgOcean,
        userSelect: "none",
        WebkitUserSelect: "none",
        MozUserSelect: "none",
        msUserSelect: "none",
        touchAction: zoomState ? "none" : "auto",
      }}
      onClick={(e) => { if (e.target === e.currentTarget && !justDraggedRef.current) onSelectEmpty(); }}
      onWheel={onWheel}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
    >
      <defs>
        {/* Ocean gradient — cool wash from northwest to southeast */}
        <linearGradient id="ocean-grad" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor={T.bgOcean} />
          <stop offset="100%" stopColor={T.bgOceanDeep} />
        </linearGradient>

        {/* Land paper — subtle warm gradient */}
        <linearGradient id="land-grad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#f8f1df" />
          <stop offset="100%" stopColor="#efe6cf" />
        </linearGradient>

        {/* Graticule — ocean only */}
        <pattern id="grat-ocean" width="80" height="80" patternUnits="userSpaceOnUse">
          <path d="M 80 0 L 0 0 0 80" fill="none" stroke="#a8b9c2" strokeWidth="0.4" opacity="0.55" />
        </pattern>
        <pattern id="grat-ocean-fine" width="20" height="20" patternUnits="userSpaceOnUse">
          <path d="M 20 0 L 0 0 0 20" fill="none" stroke="#a8b9c2" strokeWidth="0.25" opacity="0.35" />
        </pattern>

        {/* Hatched non-focus pattern for zoomed state */}
        <pattern id="hatch-other" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <line x1="0" y1="0" x2="0" y2="6" stroke="#bdb39a" strokeWidth="0.7" opacity="0.5" />
        </pattern>

        {/* Soft drop shadow for landmass */}
        <filter id="land-shadow" x="-5%" y="-5%" width="110%" height="115%">
          <feGaussianBlur in="SourceAlpha" stdDeviation="2.5" />
          <feOffset dx="0" dy="2" result="offsetblur" />
          <feComponentTransfer><feFuncA type="linear" slope="0.18" /></feComponentTransfer>
          <feMerge>
            <feMergeNode />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>

        {/* Glow filter for hover halo */}
        <filter id="border-glow" x="-50%" y="-50%" width="200%" height="200%">
          <feGaussianBlur stdDeviation="2.6" result="blur" />
          <feMerge>
            <feMergeNode in="blur" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>

        {/* Halo behind hovered state border */}
        <filter id="border-halo" x="-20%" y="-20%" width="140%" height="140%">
          <feGaussianBlur stdDeviation="3.6" />
        </filter>

        {/* Station dot ring shadow */}
        <filter id="dot-shadow" x="-50%" y="-50%" width="200%" height="200%">
          <feGaussianBlur in="SourceAlpha" stdDeviation="0.6" />
          <feOffset dx="0" dy="0.4" result="offsetblur" />
          <feComponentTransfer><feFuncA type="linear" slope="0.5" /></feComponentTransfer>
          <feMerge>
            <feMergeNode />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>

        <style>{`
          @keyframes hifi-halo-breathe {
            0%, 100% { opacity: 0.45; }
            50%      { opacity: 0.78; }
          }
          @keyframes hifi-dot-pulse-ring {
            0%   { r: 4;  opacity: 0.7; }
            100% { r: 14; opacity: 0;   }
          }
          .hifi-state-path { transition: filter 220ms ease, opacity 220ms ease, fill-opacity 220ms ease; }
          .hifi-halo { animation: hifi-halo-breathe 2.4s ease-in-out infinite; }
          .hifi-selected-pulse { animation: hifi-dot-pulse-ring 1.8s ease-out infinite; }
        `}</style>
      </defs>

      {/* Ocean — sized 3× the viewBox so it covers the full SVG element under any aspect ratio */}
      <rect
        x={oceanX} y={oceanY} width={oceanW} height={oceanH}
        fill="url(#ocean-grad)"
        onClick={(e) => { if (!justDraggedRef.current) { e.stopPropagation(); onSelectEmpty(); } }}
      />
      <rect
        x={oceanX} y={oceanY} width={oceanW} height={oceanH}
        fill="url(#grat-ocean-fine)"
        style={{ pointerEvents: "none" }}
      />
      <rect
        x={oceanX} y={oceanY} width={oceanW} height={oceanH}
        fill="url(#grat-ocean)"
        style={{ pointerEvents: "none" }}
      />

      {/* Landmass shadow — render once, behind everything else */}
      <g filter="url(#land-shadow)">
        {states.map((s) => (
          <path key={"shadow-" + s.id} d={s.d} fill="#000" opacity="0.001" />
        ))}
      </g>

      {/* States — base land fill (cream) so choropleth reads as a wash */}
      <g>
        {states.map((s) => (
          <path key={"base-" + s.id} d={s.d} fill="url(#land-grad)" />
        ))}
      </g>

      {/* States — choropleth tint */}
      <g>
        {states.map((s) => {
          const isZoomTarget = zoomState === s.id;
          const isOther = zoomState && !isZoomTarget;
          const isHover = hoverState === s.id && !isZoomTarget;
          const fill = choroplethFill(s.id);
          const tintOpacity = isOther ? 0.10 : (isHover ? 0.40 : (isZoomTarget ? 0.18 : 0.28));
          return (
            <path
              key={"tint-" + s.id}
              d={s.d}
              fill={fill}
              fillOpacity={tintOpacity}
              className="hifi-state-path"
              style={{ pointerEvents: "none" }}
            />
          );
        })}
      </g>

      {/* States — hatched overlay for non-focus when zoomed */}
      {zoomState && (
        <g>
          {states.filter((s) => s.id !== zoomState).map((s) => (
            <path key={"hatch-" + s.id} d={s.d} fill="url(#hatch-other)" style={{ pointerEvents: "none" }} />
          ))}
        </g>
      )}

      {/* States — interactive paths, borders, labels */}
      <g>
        {states.map((s) => {
          const isZoomTarget = zoomState === s.id;
          const isOther = zoomState && !isZoomTarget;
          const isHover = hoverState === s.id && !isZoomTarget;
          return (
            <g key={s.id} style={{ cursor: "pointer" }}
              onMouseEnter={() => setHoverState(s.id)}
              onMouseLeave={() => setHoverState((h) => h === s.id ? null : h)}>
              {isHover && (
                <path
                  d={s.d}
                  className="hifi-halo"
                  fill="none"
                  stroke={glow}
                  strokeWidth="3"
                  strokeLinejoin="round"
                  filter="url(#border-halo)"
                  style={{ pointerEvents: "none" }}
                />
              )}
              <path
                d={s.d}
                className="hifi-state-path"
                fill="transparent"
                stroke={isHover ? glow : (isZoomTarget ? T.ink : (isOther ? T.inkSoft : T.inkMid))}
                strokeWidth={isHover ? 1.5 : (isZoomTarget ? 1.4 : 0.9)}
                strokeLinejoin="round"
                opacity={isOther ? 0.7 : 1}
                onClick={(e) => {
                  if (justDraggedRef.current) return;
                  e.stopPropagation();
                  onSelectState(s.id);
                }}
              >
                <title>{s.name} — click to focus</title>
              </path>
              {!s.tiny && !isOther && (
                <text
                  x={s.labelX} y={s.labelY}
                  textAnchor={s.labelAnchor || "middle"}
                  fontSize={isZoomTarget ? 10 : 11}
                  fontFamily={T.mono}
                  letterSpacing={1.6}
                  fontWeight={500}
                  fill={isHover ? glow : (isZoomTarget ? T.inkMid : T.inkSoft)}
                  style={{ pointerEvents: "none", textTransform: "uppercase" }}
                >
                  {s.id}
                </text>
              )}
            </g>
          );
        })}
      </g>

      {/* Single travelling bead on hovered state */}
      {hoverState && hoverState !== zoomState && (() => {
        const s = states.find((x) => x.id === hoverState);
        if (!s) return null;
        return <BorderBubbles pathD={s.d} color={glow} />;
      })()}

      {/* Stations */}
      <g>
        {stations.map((st) => {
          const theta = getTheta(st);
          const inFocus = !zoomState || st.state === zoomState;
          const passes = passesTheta(theta);
          const isSelected = selectedStation === st.id;
          const r = dotR(theta, inFocus);
          const opacity = (zoomState && !inFocus) ? 0.22 : (passes ? 1 : 0.16);
          const dotColor = window.thetaColor(theta);
          return (
            <g key={st.id} opacity={opacity}
              style={{ cursor: "pointer" }}
              onClick={(e) => {
                if (justDraggedRef.current) return;
                e.stopPropagation();
                onSelectStation(st);
              }}>
              <circle cx={st.x} cy={st.y} r={Math.max(r + 4, 9)}
                fill="transparent" stroke="none" />
              {isSelected && (
                <>
                  <circle cx={st.x} cy={st.y} r={r + 4}
                    fill="none" stroke={dotColor} strokeWidth="1.2" opacity="0.55"
                    className="hifi-selected-pulse"
                    style={{ pointerEvents: "none" }} />
                  <circle cx={st.x} cy={st.y} r={r + 6}
                    fill="none" stroke={T.ink} strokeWidth="0.8" strokeDasharray="1.5 2" opacity="0.7"
                    style={{ pointerEvents: "none" }} />
                </>
              )}
              <circle
                cx={st.x} cy={st.y} r={r}
                fill={dotColor}
                fillOpacity={1}
                stroke="#fff"
                strokeWidth={isSelected ? 1.4 : 1}
                filter="url(#dot-shadow)"
                style={{ pointerEvents: "none", transition: "r 200ms ease" }}
              >
                <title>{st.name} — θ = {theta.toFixed(2)}</title>
              </circle>
              {(zoomState && inFocus) && (
                <text
                  x={st.x + r + 4} y={st.y + 3.5}
                  fontSize="10"
                  fontFamily={T.serif}
                  fontStyle={isSelected ? "normal" : "italic"}
                  fontWeight={isSelected ? 600 : 400}
                  fill={isSelected ? T.ink : T.inkMid}
                  style={{ pointerEvents: "none" }}
                >
                  {st.name.replace(/\s*\(.*\)$/, "")}
                </text>
              )}
            </g>
          );
        })}
      </g>

      {/* Compass + scale */}
      <g transform={`translate(${effVb.x + effVb.w - 50}, ${effVb.y + effVb.h - 40})`}>
        <line x1="0" y1="0" x2="0" y2="-26" stroke={T.ink} strokeWidth="0.8" />
        <polygon points="0,-26 -3,-19 3,-19" fill={T.ink} />
        <text x="0" y="-30" fontSize="9" fontFamily={T.serif} fontStyle="italic" fill={T.ink} textAnchor="middle">N</text>
      </g>
      <g transform={`translate(${effVb.x + 24}, ${effVb.y + effVb.h - 24})`}>
        <line x1="0" y1="0" x2="100" y2="0" stroke={T.ink} strokeWidth="1" />
        <line x1="0" y1="-3" x2="0" y2="3" stroke={T.ink} strokeWidth="1" />
        <line x1="50" y1="-2" x2="50" y2="2" stroke={T.ink} strokeWidth="0.8" />
        <line x1="100" y1="-3" x2="100" y2="3" stroke={T.ink} strokeWidth="1" />
        <text x="0" y="14" fontSize="9" fontFamily={T.mono} fill={T.inkMid}>0</text>
        <text x="100" y="14" fontSize="9" fontFamily={T.mono} fill={T.inkMid} textAnchor="end">500 km</text>
      </g>
    </svg>
  );
}

// ── Travelling bead on hovered border ────────────────────────────────
function BorderBubbles({ pathD, color }) {
  const pathId = useMemoMap(() => "bubble-path-" + Math.random().toString(36).slice(2, 8), [pathD]);
  const measureRef = useRefMap(null);
  const [len, setLen] = useStateMap(800);
  useEffectMap(() => {
    if (measureRef.current) {
      try { setLen(measureRef.current.getTotalLength()); } catch (e) {}
    }
  }, [pathD]);
  const dur = Math.max(8, Math.min(22, len / 90));
  const beads = [0, 0.5];

  return (
    <g style={{ pointerEvents: "none" }} filter="url(#border-glow)">
      <path ref={measureRef} id={pathId} d={pathD} fill="none" stroke="none" />
      {beads.map((offset, i) => (
        <g key={i}>
          <circle r="3.2" fill={color} fillOpacity="0.9">
            <animateMotion
              dur={`${dur}s`}
              begin={offset ? `-${(dur * offset).toFixed(1)}s` : "0s"}
              repeatCount="indefinite"
              rotate="auto"
              keyPoints="0;1"
              keyTimes="0;1"
              calcMode="linear"
            >
              <mpath href={`#${pathId}`} />
            </animateMotion>
            <animate attributeName="r" values="2.4;3.8;2.4" dur="1.6s" repeatCount="indefinite" />
          </circle>
          <circle r="1.2" fill="#fff" fillOpacity="0.95">
            <animateMotion
              dur={`${dur}s`}
              begin={offset ? `-${(dur * offset).toFixed(1)}s` : "0s"}
              repeatCount="indefinite"
              rotate="auto"
              keyPoints="0;1"
              keyTimes="0;1"
              calcMode="linear"
            >
              <mpath href={`#${pathId}`} />
            </animateMotion>
          </circle>
        </g>
      ))}
    </g>
  );
}

window.HifiAusMap = HifiAusMap;
