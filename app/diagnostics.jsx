// ============================================================================
// diagnostics.jsx — shared QQ-plot, GoF table, return-level curve components
// Imports React from the global scope (already loaded by host page).
// ============================================================================

const { useState: dUseState, useMemo: dUseMemo } = React;

// ── PIT-to-Gumbel QQ plot + KS/AD goodness-of-fit table ────────────────────
// Props:
//   uValues   array of PIT values in (0,1)
//   ks        {stat, p}
//   ad        {stat, p}
//   accent    color for the points
//   fidelity  "sketch" | "editorial" | "clean"
//   label     short text e.g. "GEV residuals"
function QQGof({ uValues, ks, ad, accent = "#d1443a", fidelity = "sketch", label = "Residuals" }) {
  const W = 240, H = 180;
  const M = { l: 36, r: 12, t: 10, b: 26 };
  const innerW = W - M.l - M.r;
  const innerH = H - M.t - M.b;
  const stroke = fidelity === "clean" ? "#333" : "#1a1a1a";
  const pointR = fidelity === "clean" ? 2.4 : 2.8;

  // Empirical Gumbel quantiles via PIT, theoretical via plotting positions
  const pts = dUseMemo(() => {
    const u = [...uValues].filter((v) => v > 0 && v < 1).sort((a, b) => a - b);
    const n = u.length;
    if (!n) return null;
    const empirical = u.map((v) => -Math.log(-Math.log(Math.min(1 - 1e-9, Math.max(1e-9, v)))));
    const theoretical = u.map((_, i) => {
      const p = (i + 0.5) / n;
      return -Math.log(-Math.log(p));
    });
    const all = [...empirical, ...theoretical];
    const lo = Math.min(...all);
    const hi = Math.max(...all);
    return { empirical, theoretical, lo, hi, n };
  }, [uValues]);

  if (!pts) {
    return <div style={{ fontSize: 11, color: "#888" }}>insufficient data for QQ plot</div>;
  }

  const x = (v) => M.l + ((v - pts.lo) / (pts.hi - pts.lo || 1)) * innerW;
  const y = (v) => H - M.b - ((v - pts.lo) / (pts.hi - pts.lo || 1)) * innerH;

  const verdict = (p) => {
    if (p > 0.10) return { txt: "OK", col: "#15803d" };
    if (p > 0.05) return { txt: "borderline", col: "#a16207" };
    return { txt: "reject", col: "#b91c1c" };
  };
  const ksV = verdict(ks.p);
  const adV = verdict(ad.p);

  return (
    <div>
      <div style={{ fontSize: 10, letterSpacing: 1.2, textTransform: "uppercase", color: "#666", marginBottom: 4 }}>
        QQ plot · {label} → standard Gumbel
      </div>
      <svg width={W} height={H} style={{ display: "block" }}>
        {/* axes */}
        <line x1={M.l} x2={W - M.r} y1={H - M.b} y2={H - M.b} stroke={stroke} strokeWidth="1" />
        <line x1={M.l} x2={M.l} y1={M.t} y2={H - M.b} stroke={stroke} strokeWidth="1" />
        {/* y=x reference */}
        <line x1={x(pts.lo)} y1={y(pts.lo)} x2={x(pts.hi)} y2={y(pts.hi)} stroke={stroke} strokeDasharray="3 3" opacity="0.5" />
        {/* points */}
        {pts.theoretical.map((tx, i) => (
          <circle key={i} cx={x(tx)} cy={y(pts.empirical[i])} r={pointR} fill={accent} fillOpacity="0.7" stroke={stroke} strokeWidth="0.4" />
        ))}
        {/* labels */}
        <text x={W / 2} y={H - 6} textAnchor="middle" fontSize="10" fill="#666">theoretical Gumbel quantile</text>
        <text x={10} y={H / 2} textAnchor="middle" fontSize="10" fill="#666" transform={`rotate(-90 10 ${H / 2})`}>empirical</text>
      </svg>
      <table style={{ fontSize: 11, marginTop: 6, borderCollapse: "collapse", width: "100%" }}>
        <thead>
          <tr style={{ color: "#888", textAlign: "left" }}>
            <th style={{ fontWeight: 500, padding: "2px 6px 2px 0" }}>test</th>
            <th style={{ fontWeight: 500, padding: "2px 6px", textAlign: "right" }}>statistic</th>
            <th style={{ fontWeight: 500, padding: "2px 6px", textAlign: "right" }}>p-value</th>
            <th style={{ fontWeight: 500, padding: "2px 0 2px 6px", textAlign: "right" }}>verdict</th>
          </tr>
        </thead>
        <tbody style={{ fontVariantNumeric: "tabular-nums" }}>
          <tr>
            <td style={{ padding: "2px 6px 2px 0" }}>Kolmogorov–Smirnov</td>
            <td style={{ padding: "2px 6px", textAlign: "right" }}>{ks.stat.toFixed(3)}</td>
            <td style={{ padding: "2px 6px", textAlign: "right" }}>{ks.p.toFixed(3)}</td>
            <td style={{ padding: "2px 0 2px 6px", textAlign: "right", color: ksV.col, fontWeight: 600 }}>{ksV.txt}</td>
          </tr>
          <tr>
            <td style={{ padding: "2px 6px 2px 0" }}>Anderson–Darling</td>
            <td style={{ padding: "2px 6px", textAlign: "right" }}>{ad.stat.toFixed(3)}</td>
            <td style={{ padding: "2px 6px", textAlign: "right" }}>{ad.p.toFixed(3)}</td>
            <td style={{ padding: "2px 0 2px 6px", textAlign: "right", color: adV.col, fontWeight: 600 }}>{adV.txt}</td>
          </tr>
        </tbody>
      </table>
      <div style={{ fontSize: 10, color: "#888", marginTop: 4 }}>
        n = {pts.n}. Verdict at α = 0.05 / 0.10. Tests are computed on PIT-uniformised values.
      </div>
    </div>
  );
}

// ── Return-level curve over covariate range, with reference picker ─────────
// Props:
//   ns         { mu0, mu1, sigma, xi, covName? }  — non-stationary GEV fit
//   covValues  array of covariate values (for plot range)
//   refValue   currently selected reference covariate value
//   onRefChange (value) => void
//   covLabel   axis label e.g. "Year (centred at 1990)" or "Niño 3.4 anomaly (°C)"
//   periods    return periods to plot (default [10, 50, 100])
//   accent     color
//   fidelity
function ReturnLevelCurve({ ns, covValues, refValue, onRefChange, covLabel = "covariate", periods = [10, 50, 100], accent = "#d1443a", fidelity = "sketch" }) {
  const W = 360, H = 200;
  const M = { l: 44, r: 16, t: 12, b: 32 };
  const innerW = W - M.l - M.r;
  const innerH = H - M.t - M.b;
  const stroke = fidelity === "clean" ? "#333" : "#1a1a1a";

  const range = dUseMemo(() => {
    const lo = Math.min(...covValues);
    const hi = Math.max(...covValues);
    const pad = (hi - lo) * 0.05 || 0.5;
    return { lo: lo - pad, hi: hi + pad };
  }, [covValues]);

  // For each period, compute a curve of return levels over covariate
  const curves = dUseMemo(() => {
    const N = 80;
    return periods.map((T) => {
      const pts = [];
      for (let i = 0; i <= N; i++) {
        const c = range.lo + (range.hi - range.lo) * (i / N);
        const mu = ns.mu0 + ns.mu1 * c;
        const rl = window.gevReturnLevel(T, mu, ns.sigma, ns.xi);
        pts.push({ c, rl });
      }
      return { T, pts };
    });
  }, [ns, range, periods]);

  const allRl = curves.flatMap((c) => c.pts.map((p) => p.rl));
  const yLo = Math.min(...allRl);
  const yHi = Math.max(...allRl);
  const yPad = (yHi - yLo) * 0.05 || 1;
  const x = (c) => M.l + ((c - range.lo) / (range.hi - range.lo)) * innerW;
  const y = (v) => H - M.b - ((v - (yLo - yPad)) / ((yHi + yPad) - (yLo - yPad))) * innerH;

  const palette = ["#1a1a1a", accent, "#2563eb"];
  const refMu = ns.mu0 + ns.mu1 * refValue;
  const refLevels = periods.map((T) => ({ T, rl: window.gevReturnLevel(T, refMu, ns.sigma, ns.xi) }));

  // covariate ticks: 5 evenly spaced
  const xTicks = dUseMemo(() => {
    const out = [];
    for (let i = 0; i <= 4; i++) out.push(range.lo + (range.hi - range.lo) * (i / 4));
    return out;
  }, [range]);

  return (
    <div>
      <div style={{ fontSize: 10, letterSpacing: 1.2, textTransform: "uppercase", color: "#666", marginBottom: 4 }}>
        Return levels vs {covLabel}
      </div>
      <svg width={W} height={H} style={{ display: "block" }}>
        {/* axes */}
        <line x1={M.l} x2={W - M.r} y1={H - M.b} y2={H - M.b} stroke={stroke} strokeWidth="1" />
        <line x1={M.l} x2={M.l} y1={M.t} y2={H - M.b} stroke={stroke} strokeWidth="1" />
        {/* x ticks */}
        {xTicks.map((t, i) => (
          <g key={i}>
            <line x1={x(t)} x2={x(t)} y1={H - M.b} y2={H - M.b + 4} stroke={stroke} />
            <text x={x(t)} y={H - M.b + 14} textAnchor="middle" fontSize="9" fill="#666">{t.toFixed(1)}</text>
          </g>
        ))}
        {/* y ticks */}
        {[yLo, (yLo + yHi) / 2, yHi].map((v, i) => (
          <g key={i}>
            <line x1={M.l - 4} x2={M.l} y1={y(v)} y2={y(v)} stroke={stroke} />
            <text x={M.l - 6} y={y(v) + 3} textAnchor="end" fontSize="9" fill="#666">{v.toFixed(0)}</text>
          </g>
        ))}
        {/* curves */}
        {curves.map((c, i) => (
          <polyline
            key={c.T}
            fill="none"
            stroke={palette[i % palette.length]}
            strokeWidth="1.6"
            points={c.pts.map((p) => `${x(p.c)},${y(p.rl)}`).join(" ")}
          />
        ))}
        {/* reference line */}
        <line x1={x(refValue)} x2={x(refValue)} y1={M.t} y2={H - M.b} stroke={accent} strokeWidth="1" strokeDasharray="3 3" opacity="0.85" />
        {/* refLevel dots */}
        {refLevels.map((r, i) => (
          <circle key={r.T} cx={x(refValue)} cy={y(r.rl)} r="3.2" fill={palette[i % palette.length]} stroke="#fff" strokeWidth="1" />
        ))}
        {/* legend */}
        {periods.map((T, i) => (
          <g key={T} transform={`translate(${W - M.r - 60}, ${M.t + 4 + i * 13})`}>
            <line x1="0" x2="14" y1="6" y2="6" stroke={palette[i % palette.length]} strokeWidth="1.6" />
            <text x="18" y="9" fontSize="10" fill="#444">T = {T}y</text>
          </g>
        ))}
        <text x={W / 2} y={H - 4} textAnchor="middle" fontSize="10" fill="#666">{covLabel}</text>
      </svg>

      {/* reference picker */}
      <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 6, fontSize: 11 }}>
        <span style={{ color: "#666" }}>reference {covLabel}:</span>
        <input
          type="range"
          min={range.lo}
          max={range.hi}
          step={(range.hi - range.lo) / 100}
          value={refValue}
          onChange={(e) => onRefChange(+e.target.value)}
          style={{ flex: 1 }}
        />
        <span style={{ fontVariantNumeric: "tabular-nums", minWidth: 44, textAlign: "right" }}>{refValue.toFixed(2)}</span>
      </div>
      <div style={{ display: "flex", gap: 12, fontSize: 11, color: "#444", marginTop: 4 }}>
        {refLevels.map((r) => (
          <span key={r.T}><b>{r.T}y</b> {r.rl.toFixed(1)}</span>
        ))}
      </div>
    </div>
  );
}

Object.assign(window, { QQGof, ReturnLevelCurve });
