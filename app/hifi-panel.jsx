// Station detail panel — Overview / Statistics split.
//
// Overview: return levels at today's climate, mean-trend chart, conditional
// feature cards (trend rate, ENSO sensitivity, clustering) — only renders
// the cards whose covariate the cascade actually retained.
//
// Statistics: GoF pass/fail chips, then the existing diagnostic views
// (AnnualMaximaView / PotTab / RainAnnualMaximaView / RainPotView) re-used
// under a GEV / GPD sub-toggle, with a method blurb appended.

const { useState: useStateP, useMemo: useMemoP } = React;

// ─── helpers ────────────────────────────────────────────────────────────

// Latest year with a complete 12-month N34 series. nino34.json keeps trailing
// nulls for incomplete years.
function latestNino34Year() {
  const anom = window.AU_NINO34 && window.AU_NINO34.anom;
  if (!anom) return new Date().getFullYear() - 1;
  const years = Object.keys(anom).map(Number).sort((a, b) => b - a);
  for (const y of years) {
    if (anom[y].every((v) => v != null)) return y;
  }
  return years[0];
}

function latestStationYear(history) {
  return history && history.length
    ? history[history.length - 1].year
    : new Date().getFullYear() - 1;
}

// Evaluate the fitted GEV at a covariate state.
function evaluateGevAt(gev, opts) {
  if (!gev.ns) return { mu: gev.mu, sigma: gev.sigma, xi: gev.xi };
  const ns = gev.ns;
  const muCov = ns.covName === "Niño 3.4" ? opts.n34 : (opts.year - ns.yearRef);
  const mu = ns.muAt(muCov);
  const sigma = (ns.s1 != null && ns.s0 != null)
    ? Math.exp(ns.s0 + ns.s1 * opts.n34)
    : gev.sigma;
  return { mu, sigma, xi: gev.xi };
}

function returnLevelsAt(gev, opts, periods) {
  const T = periods || [10, 50, 100, 200];
  const { mu, sigma, xi } = evaluateGevAt(gev, opts);
  return T.map((t) => ({ T: t, rl: window.gevReturnLevel(t, mu, sigma, xi) }));
}

function fmt(v, d) {
  if (v == null || !isFinite(v)) return "—";
  return v.toFixed(d == null ? 1 : d);
}
function signed(v, d) {
  return (v >= 0 ? "+" : "") + fmt(v, d);
}

// ─── empty state ────────────────────────────────────────────────────────

function EmptyState() {
  const T = window.SCI_TOKENS;
  return (
    <aside style={{
      height: "100%", background: T.bgPanel, borderLeft: `1px solid ${T.rule}`,
      display: "flex", alignItems: "center", justifyContent: "center", padding: "24px 14px",
    }}>
      <div style={{ textAlign: "center" }}>
        <div style={{ fontSize: 9, letterSpacing: 1.6, textTransform: "uppercase",
          color: T.inkSoft, marginBottom: 10, fontFamily: T.mono }}>No selection</div>
        <div style={{ fontFamily: T.serif, fontStyle: "italic", color: T.inkMid,
          fontSize: 13, lineHeight: 1.4 }}>
          Pick a station from the rail or the map to open its bulletin.
        </div>
        <div style={{ fontFamily: T.mono, fontSize: 10, color: T.inkSoft,
          marginTop: 14, letterSpacing: 0.4 }}>
          n = {window.AU_STATIONS.length}
        </div>
      </div>
    </aside>
  );
}

// ─── header strip ───────────────────────────────────────────────────────

function PanelHeader({ station, onClose }) {
  const T = window.SCI_TOKENS;
  return (
    <div style={{ padding: "16px 18px 12px", borderBottom: `1px solid ${T.rule}`,
      background: T.bgPanel, flexShrink: 0 }}>
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 10 }}>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div style={{ fontSize: 10, letterSpacing: 1.6, textTransform: "uppercase",
            color: T.inkSoft, marginBottom: 4, fontFamily: T.mono }}>
            {station.state} · Station #{station.id}
          </div>
          <div style={{ fontFamily: T.serif, fontSize: 22, fontWeight: 600,
            lineHeight: 1.15, color: T.ink }}>{station.name}</div>
          <div style={{ marginTop: 8, fontFamily: T.mono, fontSize: 10.5,
            color: T.inkMid, letterSpacing: 0.3,
            display: "flex", gap: 10, flexWrap: "wrap" }}>
            <span>{station.lat}°, {station.lon}°</span>
            <span style={{ color: T.inkFaint }}>·</span>
            <span>{station.elev} m</span>
            <span style={{ color: T.inkFaint }}>·</span>
            <span>since {station.since}</span>
          </div>
        </div>
        {onClose && (
          <button onClick={onClose} aria-label="Close" style={{
            background: "transparent", border: `1px solid ${T.rule}`, color: T.inkMid,
            width: 26, height: 26, borderRadius: 5, cursor: "pointer",
            fontSize: 14, lineHeight: "1", flexShrink: 0,
          }}>×</button>
        )}
      </div>
    </div>
  );
}

// ─── tab bar ────────────────────────────────────────────────────────────

function TabBar({ tab, onTab }) {
  const T = window.SCI_TOKENS;
  const tabs = [["overview", "Overview"], ["statistics", "Statistics"]];
  return (
    <div style={{ display: "flex", borderBottom: `1px solid ${T.rule}`, padding: "0 14px",
      flexShrink: 0, background: T.bgPanel }}>
      {tabs.map(([id, label]) => {
        const active = tab === id;
        return (
          <button key={id} onClick={() => onTab(id)} style={{
            padding: "12px 14px",
            background: "transparent", border: "none",
            borderBottom: active ? `2px solid ${T.hot}` : "2px solid transparent",
            fontFamily: T.sans, fontWeight: active ? 600 : 500,
            color: active ? T.ink : T.inkMid,
            fontSize: 13, letterSpacing: 0.2, cursor: "pointer",
          }}>{label}</button>
        );
      })}
    </div>
  );
}

// ─── mean-trend chart ───────────────────────────────────────────────────

function MeanTrendChart({ history, gev, valueKey, accent }) {
  const T = window.SCI_TOKENS;
  const W = 360, H = 144;
  const M = { l: 36, r: 12, t: 14, b: 22 };
  const innerW = W - M.l - M.r;
  const innerH = H - M.t - M.b;

  if (!history.length) {
    return (
      <svg viewBox={`0 0 ${W} ${H}`} style={{ width: "100%", height: "auto", display: "block" }}>
        <text x={W / 2} y={H / 2} textAnchor="middle" fontSize="11"
          fontFamily={T.mono} fill={T.inkSoft}>No data available</text>
      </svg>
    );
  }

  const vals = history.map((h) => h[valueKey]);
  const yMin = Math.min.apply(null, vals);
  const yMax = Math.max.apply(null, vals);
  const yRange = yMax - yMin || 1;
  const yLo = yMin - yRange * 0.08;
  const yHi = yMax + yRange * 0.08;
  const xMin = history[0].year;
  const xMax = history[history.length - 1].year;
  const xRange = xMax - xMin || 1;

  const x = (yr) => M.l + ((yr - xMin) / xRange) * innerW;
  const y = (v) => M.t + (1 - (v - yLo) / (yHi - yLo)) * innerH;

  let muLine = null;
  if (gev && gev.ns) {
    muLine = history.map((h) => {
      const muCov = gev.ns.covName === "Niño 3.4"
        ? window.nino34Annual(h.year)
        : (h.year - gev.ns.yearRef);
      return { year: h.year, mu: gev.ns.muAt(muCov) };
    });
  }

  return (
    <svg viewBox={`0 0 ${W} ${H}`} style={{ width: "100%", height: "auto", display: "block" }}>
      {[0.25, 0.5, 0.75].map((p, i) => (
        <line key={i}
          x1={M.l} x2={W - M.r}
          y1={M.t + p * innerH} y2={M.t + p * innerH}
          stroke={T.gridSoft} strokeWidth="0.6" />
      ))}
      <polyline
        points={history.map((h) => `${x(h.year)},${y(h[valueKey])}`).join(" ")}
        fill="none" stroke={T.ink} strokeWidth="1.1" opacity="0.42" />
      {history.map((h, i) => (
        <circle key={i} cx={x(h.year)} cy={y(h[valueKey])} r="1.6"
          fill={T.ink} opacity="0.8" />
      ))}
      {muLine && (
        <polyline
          points={muLine.map((p) => `${x(p.year)},${y(p.mu)}`).join(" ")}
          fill="none" stroke={accent} strokeWidth="1.8" />
      )}
      <line x1={M.l} x2={W - M.r} y1={H - M.b} y2={H - M.b}
        stroke={T.inkSoft} strokeWidth="0.6" />
      <text x={M.l} y={H - 6} fontSize="9" fontFamily={T.mono} fill={T.inkMid}>{xMin}</text>
      <text x={W - M.r} y={H - 6} fontSize="9" fontFamily={T.mono} fill={T.inkMid} textAnchor="end">{xMax}</text>
      <text x={M.l - 4} y={M.t + 8} fontSize="9" fontFamily={T.mono} fill={T.inkMid} textAnchor="end">{yHi.toFixed(0)}</text>
      <text x={M.l - 4} y={H - M.b - 2} fontSize="9" fontFamily={T.mono} fill={T.inkMid} textAnchor="end">{yLo.toFixed(0)}</text>
    </svg>
  );
}

// ─── section label ──────────────────────────────────────────────────────

function SectionLabel({ children, top }) {
  const T = window.SCI_TOKENS;
  return (
    <div style={{
      fontSize: 10, letterSpacing: 1.6, textTransform: "uppercase",
      color: T.inkSoft, fontFamily: T.mono,
      marginTop: top == null ? 18 : top, marginBottom: 8,
    }}>{children}</div>
  );
}

// ─── return level table ─────────────────────────────────────────────────

function ReturnLevelsTable({ levels, unit, caption }) {
  const T = window.SCI_TOKENS;
  return (
    <div style={{ background: T.bgPanelAlt, border: `1px solid ${T.ruleSoft}`,
      borderRadius: 6, padding: "10px 14px" }}>
      <table style={{ width: "100%", borderCollapse: "collapse",
        fontVariantNumeric: "tabular-nums" }}>
        <tbody>
          {levels.map((r, i) => (
            <tr key={r.T} style={{
              borderBottom: i < levels.length - 1 ? `1px solid ${T.ruleSoft}` : "none",
            }}>
              <td style={{ padding: "6px 0", fontFamily: T.mono,
                fontSize: 11, color: T.inkMid, letterSpacing: 0.3 }}>{r.T}-year</td>
              <td style={{ padding: "6px 0", textAlign: "right",
                fontFamily: T.serif, fontSize: 16, fontWeight: 600, color: T.ink }}>
                {fmt(r.rl, unit === "mm" ? 0 : 1)}
                <span style={{ fontSize: 11, fontWeight: 400, color: T.inkSoft, marginLeft: 4,
                  fontFamily: T.mono }}>{unit}</span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {caption && (
        <div style={{ marginTop: 8, fontSize: 10.5, color: T.inkSoft,
          fontFamily: T.serif, fontStyle: "italic", lineHeight: 1.4 }}>{caption}</div>
      )}
    </div>
  );
}

// ─── feature cards ──────────────────────────────────────────────────────

function FeatureCard({ title, body }) {
  const T = window.SCI_TOKENS;
  return (
    <div style={{ display: "flex", gap: 10, padding: "10px 0",
      borderBottom: `1px solid ${T.ruleSoft}` }}>
      <div style={{ flexShrink: 0, marginTop: 3, color: T.hot, fontFamily: T.mono,
        fontSize: 14, lineHeight: 1, fontWeight: 600 }}>›</div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontFamily: T.serif, fontSize: 13, fontWeight: 600,
          color: T.ink, lineHeight: 1.3 }}>{title}</div>
        <div style={{ marginTop: 3, fontSize: 12, color: T.inkMid, lineHeight: 1.45 }}>{body}</div>
      </div>
    </div>
  );
}

function buildFeatureCards(gev, dataMode) {
  const cards = [];
  const isRain = dataMode === "rainfall";
  const unit = isRain ? "mm" : "°C";
  const subject = isRain ? "Wettest day" : "Hottest day";

  // Trend rate — only if the cascade picked a μ-trend(time) model.
  if (gev.ns && /loc-trend/.test(gev.model) && gev.ns.mu1 != null) {
    const ratePerDecade = gev.ns.mu1 * 10;
    const verb = isRain
      ? (ratePerDecade >= 0 ? "intensifying" : "weakening")
      : (ratePerDecade >= 0 ? "warming" : "cooling");
    cards.push({
      title: `${subject} ${verb}`,
      body: `${signed(ratePerDecade, 2)} ${unit} per decade in the location parameter μ (retained by the LRT cascade).`,
    });
  }

  // ENSO sensitivity — any model with an N34 covariate.
  if (gev.ns && /n34/.test(gev.model)) {
    const parts = [];
    if (/loc-n34/.test(gev.model) && gev.ns.mu1 != null) {
      const dir = gev.ns.mu1 >= 0 ? "rises" : "falls";
      parts.push(`${subject.toLowerCase()} ${dir} ${signed(gev.ns.mu1, 2)} ${unit} per +1 °C Niño 3.4`);
    }
    if (/scale-n34/.test(gev.model) && gev.ns.s1 != null) {
      const factor = Math.exp(gev.ns.s1);
      parts.push(`variability scales ×${factor.toFixed(2)} per +1 °C Niño 3.4`);
    }
    const lean = (gev.ns.mu1 != null ? gev.ns.mu1 : (gev.ns.s1 || 0)) >= 0;
    const tail = lean
      ? "Stronger response in El Niño (warm) years."
      : "Stronger response in La Niña (cool) years.";
    cards.push({ title: "ENSO sensitivity", body: parts.join("; ") + ". " + tail });
  }

  // Clustering — always.
  if (gev.theta != null) {
    const theta = gev.theta;
    const runLen = 1 / Math.max(theta, 0.01);
    const interp = theta < 0.4
      ? "consecutive extreme days are typical here"
      : theta < 0.75
      ? "mild clustering — events partly group together"
      : "extremes occur largely independently";
    cards.push({
      title: "Clustering",
      body: `Extremal index θ = ${theta.toFixed(2)} → typical run length ≈ ${runLen.toFixed(1)} ${isRain ? "wet days" : "days"}. ${interp}.`,
    });
  }

  return cards;
}

// ─── Overview tab ───────────────────────────────────────────────────────

function OverviewTab({ station, dataMode }) {
  const T = window.SCI_TOKENS;
  const accent = T.hot;
  const isRain = dataMode === "rainfall";
  const unit = isRain ? "mm" : "°C";
  const valueKey = isRain ? "rmax" : "tmax";

  const history = useMemoP(() => isRain
    ? window.rainAnnualMaxHistoryFor(station)
    : window.tempHistoryFor(station),
    [station.id, isRain]);
  const gev = useMemoP(() => isRain
    ? window.rainGevFit(station)
    : window.gevFit(station),
    [station.id, isRain]);

  // All hooks must be called unconditionally before any early return.
  const todayN34Year = useMemoP(() => latestNino34Year(), []);
  const todayN34 = useMemoP(() => window.nino34Annual(todayN34Year), [todayN34Year]);
  const todayYear = isRain ? todayN34Year : latestStationYear(history);

  const levels = useMemoP(() => gev ? returnLevelsAt(gev,
    { year: todayYear, n34: todayN34 }) : [],
    [gev, todayYear, todayN34]);

  if (!gev) {
    return (
      <div style={{ padding: "14px 18px 18px" }}>
        <SectionLabel top={0}>
          {isRain ? "Annual maximum daily rainfall" : "Annual maximum temperature"} · {unit}
        </SectionLabel>
        <MeanTrendChart history={history} gev={null} valueKey={valueKey} accent={accent} />
        <div style={{ marginTop: 14, padding: "10px 14px",
          background: T.bgInset, borderRadius: 4,
          borderLeft: `3px solid ${T.inkFaint}` }}>
          <div style={{ fontFamily: T.mono, fontSize: 10, color: T.inkSoft,
            letterSpacing: 0.5, textTransform: "uppercase", marginBottom: 4 }}>
            No model available
          </div>
          <div style={{ fontFamily: T.serif, fontSize: 12,
            color: T.inkMid, lineHeight: 1.5 }}>
            Fewer than {window.MIN_GEV_YEARS} complete years of annual maxima are
            available for this station after applying the data-quality filter.
            Return levels and model statistics cannot be computed reliably.
          </div>
        </div>
      </div>
    );
  }

  let caption;
  if (!gev.ns) {
    caption = "Stationary model — return levels are time-invariant.";
  } else {
    const parts = [];
    if (/loc-trend/.test(gev.model)) parts.push(`year ${todayYear}`);
    if (/n34/.test(gev.model)) parts.push(`Niño 3.4 = ${signed(todayN34, 2)} °C (${todayN34Year})`);
    caption = `Evaluated at ${parts.join(", ")}.`;
  }

  const cards = buildFeatureCards(gev, dataMode);

  return (
    <div style={{ padding: "14px 18px 18px" }}>
      <SectionLabel top={0}>
        {isRain ? "Annual maximum daily rainfall" : "Annual maximum temperature"} · {unit}
      </SectionLabel>
      <MeanTrendChart history={history} gev={gev} valueKey={valueKey} accent={accent} />
      {gev.ns && (
        <div style={{ fontSize: 10.5, color: T.inkSoft, fontFamily: T.serif,
          fontStyle: "italic", marginTop: 4, lineHeight: 1.4 }}>
          Dark line: observed annual maxima. <span style={{ color: accent }}>Coloured line</span>: fitted location μ trajectory.
        </div>
      )}

      <SectionLabel>Return levels · today's climate</SectionLabel>
      <ReturnLevelsTable levels={levels} unit={unit} caption={caption} />

      {cards.length > 0 && (
        <>
          <SectionLabel>What the model says</SectionLabel>
          <div style={{ borderTop: `1px solid ${T.ruleSoft}` }}>
            {cards.map((c, i) => (
              <FeatureCard key={i} title={c.title} body={c.body} />
            ))}
          </div>
        </>
      )}

      <div style={{ marginTop: 16, fontSize: 10, fontFamily: T.mono,
        color: T.inkSoft, letterSpacing: 0.3, lineHeight: 1.5 }}>
        Method: GEV / annual maxima · {gev.model}.
      </div>
    </div>
  );
}

// ─── Statistics tab ─────────────────────────────────────────────────────

function PassFailChip({ p }) {
  const T = window.SCI_TOKENS;
  const pass = p >= 0.05;
  return (
    <span style={{
      display: "inline-flex", alignItems: "center",
      padding: "2px 7px", borderRadius: 3,
      border: `1px solid ${pass ? T.okSoft : "rgba(181,58,37,0.3)"}`,
      background: pass ? "#f0f7f2" : "rgba(181,58,37,0.06)",
      color: pass ? T.ok : T.hot,
      fontFamily: T.mono, fontSize: 10, fontWeight: 600, letterSpacing: 0.3,
    }}>{pass ? "✓ PASS" : "✗ FAIL"}</span>
  );
}

function GoFHeader({ fit }) {
  const T = window.SCI_TOKENS;
  if (!fit.diag) return null;
  const ks = fit.diag.ks;
  const ad = fit.diag.ad;
  return (
    <div style={{ display: "flex", gap: 16, flexWrap: "wrap", alignItems: "center",
      padding: "10px 12px", background: T.bgPanelAlt,
      border: `1px solid ${T.ruleSoft}`, borderRadius: 6, marginBottom: 14 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <span style={{ fontFamily: T.mono, fontSize: 11, color: T.inkMid, letterSpacing: 0.4 }}>
          KS · D={ks.stat.toFixed(3)} · p={ks.p.toFixed(3)}
        </span>
        <PassFailChip p={ks.p} />
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <span style={{ fontFamily: T.mono, fontSize: 11, color: T.inkMid, letterSpacing: 0.4 }}>
          AD · A²={ad.stat.toFixed(3)} · p={ad.p.toFixed(3)}
        </span>
        <PassFailChip p={ad.p} />
      </div>
    </div>
  );
}

function MethodBlurb({ dataMode, view }) {
  const T = window.SCI_TOKENS;
  const lines = [];
  if (view === "annual") {
    lines.push("Fit: maximum-likelihood on annual maxima via numerical optimisation.");
    lines.push("Model selection: spec-driven LRT cascade at α = 0.05, df = 1 per step.");
    lines.push("Goodness of fit: KS and Anderson–Darling on PIT-uniform residuals.");
  } else {
    const tau = dataMode === "rainfall" ? "0.95" : "0.99";
    const cov = dataMode === "rainfall" ? "Niño 3.4" : "linear time";
    lines.push(`Threshold u(d, t): quantile regression at τ = ${tau} on day-of-year (Fourier) + ${cov}.`);
    lines.push("Declustering: Ferro–Segers intervals estimator on raw exceedances (K = ⌈θ̂·n⌉).");
    lines.push("GPD fit: maximum-likelihood on cluster maxima.");
  }
  const thrLabel = dataMode === "rainfall" ? "95th percentile" : "99th percentile";
  lines.push(`Extremal index θ: Ferro–Segers intervals estimator at the ${thrLabel} threshold.`);
  return (
    <div style={{ marginTop: 18, padding: "10px 12px",
      background: T.bgPanelAlt, border: `1px solid ${T.ruleSoft}`, borderRadius: 6 }}>
      <div style={{ fontSize: 10, letterSpacing: 1.6, textTransform: "uppercase",
        color: T.inkSoft, marginBottom: 6, fontFamily: T.mono }}>Method</div>
      <ul style={{ margin: 0, paddingLeft: 16, fontSize: 11.5,
        color: T.inkMid, lineHeight: 1.55 }}>
        {lines.map((l, i) => <li key={i} style={{ marginBottom: 3 }}>{l}</li>)}
      </ul>
    </div>
  );
}

function StatisticsTab({ station, dataMode }) {
  const T = window.SCI_TOKENS;
  const accent = T.hot;
  const isRain = dataMode === "rainfall";
  const [view, setView] = useStateP("annual");

  const fit = useMemoP(() => {
    if (view === "annual") return isRain ? window.rainGevFit(station) : window.gevFit(station);
    return isRain ? window.rainPotFit(station) : window.potFit(station);
  }, [station.id, view, isRain]);

  const subBtn = (id, label) => {
    const active = view === id;
    return (
      <button onClick={() => setView(id)} style={{
        flex: 1, padding: "7px 10px",
        background: active ? T.ink : "transparent",
        color: active ? T.bgPanel : T.inkMid,
        border: `1px solid ${active ? T.ink : T.rule}`,
        borderRight: id === "annual" && !active ? "none" : `1px solid ${active ? T.ink : T.rule}`,
        fontFamily: T.mono, fontSize: 10.5, letterSpacing: 0.4, fontWeight: 600,
        cursor: "pointer",
      }}>{label}</button>
    );
  };

  const renderDetail = () => {
    if (view === "annual") {
      if (isRain) {
        return <window.RainAnnualMaximaView station={station} fidelity="clean" accent={accent} />;
      }
      return (
        <window.AnnualMaximaView
          station={station}
          history={window.tempHistoryFor(station)}
          gev={fit}
          fidelity="clean"
          accent={accent}
        />
      );
    }
    return isRain
      ? <window.RainPotView station={station} fidelity="clean" accent={accent} />
      : <window.PotTab station={station} fidelity="clean" accent={accent} />;
  };

  return (
    <div style={{ padding: "14px 18px 18px" }}>
      <div style={{ display: "flex", marginBottom: 14 }}>
        {subBtn("annual", "Annual maxima · GEV")}
        {subBtn("pot", "Peaks over threshold · GPD")}
      </div>

      <GoFHeader fit={fit} />

      {renderDetail()}

      <MethodBlurb dataMode={dataMode} view={view} />
    </div>
  );
}

// ─── panel root ─────────────────────────────────────────────────────────

function HifiStationPanel({ station, dataMode, onClose }) {
  const T = window.SCI_TOKENS;
  const [tab, setTab] = useStateP("overview");

  if (!station) return <EmptyState />;

  return (
    <aside style={{
      height: "100%", background: T.bgPanel, borderLeft: `1px solid ${T.rule}`,
      display: "flex", flexDirection: "column", minHeight: 0, overflow: "hidden",
    }}>
      <PanelHeader station={station} onClose={onClose} />
      <TabBar tab={tab} onTab={setTab} />
      <div style={{ flex: 1, overflow: "auto", minHeight: 0 }}>
        {tab === "overview"
          ? <OverviewTab station={station} dataMode={dataMode} />
          : <StatisticsTab station={station} dataMode={dataMode} />}
      </div>
    </aside>
  );
}

window.HifiStationPanel = HifiStationPanel;
