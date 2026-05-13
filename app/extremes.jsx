// ============================================================================
// extremes.jsx — Extreme-value math layer
// ----------------------------------------------------------------------------
//  • Nelder–Mead optimiser (no derivatives)
//  • GEV and GPD pdf/cdf/inverse-cdf
//  • Non-stationary GEV MLE   μ(x) = μ₀ + μ₁·x,  σ, ξ constant
//  • Non-stationary GEV MLE in BOTH μ and log σ
//  • Generic seasonal-threshold quantile regression: arbitrary harmonic list +
//    a single linear covariate (time year, or N34)
//  • FFT-peak harmonic picker (data-driven, per station)
//  • Stationary GPD MLE on excesses, non-stationary scale GPD MLE
//  • Ferro–Segers (2003) extremal-index estimator (θ̂)
//  • Ferro–Segers intervals declustering: pre-fit cluster-maximum extraction
//  • PIT → U(0,1) → standard-Gumbel z  for QQ diagnostics
//  • Kolmogorov–Smirnov  + p-value  (Kolmogorov asymptotic)
//  • Anderson–Darling (A²) for U(0,1)  + p-value  (Marsaglia–Marsaglia 2004)
//  • χ² survival → likelihood-ratio test p-value
// ============================================================================

// ════════════════════════════════════════════════════════════════════════════
// 1. NELDER–MEAD
// ════════════════════════════════════════════════════════════════════════════
function nelderMead(f, x0, { maxIter = 400, tol = 1e-6, step = 0.1 } = {}) {
  const n = x0.length;
  const simplex = [x0.slice()];
  for (let i = 0; i < n; i++) {
    const p = x0.slice();
    p[i] = p[i] + (p[i] === 0 ? step : p[i] * step) + (p[i] === 0 ? step : 0);
    simplex.push(p);
  }
  let fvals = simplex.map((p) => f(p));
  const alpha = 1, gamma = 2, rho = 0.5, sigma = 0.5;

  for (let iter = 0; iter < maxIter; iter++) {
    const order = fvals.map((v, i) => i).sort((a, b) => fvals[a] - fvals[b]);
    const sorted = order.map((i) => simplex[i]);
    const fsorted = order.map((i) => fvals[i]);
    for (let i = 0; i < simplex.length; i++) { simplex[i] = sorted[i]; fvals[i] = fsorted[i]; }

    const fbest = fvals[0], fworst = fvals[n];
    if (Math.abs(fworst - fbest) < tol) break;

    const centroid = new Array(n).fill(0);
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) centroid[j] += simplex[i][j];
    }
    for (let j = 0; j < n; j++) centroid[j] /= n;

    const xr = centroid.map((c, j) => c + alpha * (c - simplex[n][j]));
    const fr = f(xr);
    if (fr < fvals[0]) {
      const xe = centroid.map((c, j) => c + gamma * (xr[j] - c));
      const fe = f(xe);
      if (fe < fr) { simplex[n] = xe; fvals[n] = fe; }
      else          { simplex[n] = xr; fvals[n] = fr; }
    } else if (fr < fvals[n - 1]) {
      simplex[n] = xr; fvals[n] = fr;
    } else {
      const xc = centroid.map((c, j) => c + rho * (simplex[n][j] - c));
      const fc = f(xc);
      if (fc < fvals[n]) { simplex[n] = xc; fvals[n] = fc; }
      else {
        for (let i = 1; i <= n; i++) {
          simplex[i] = simplex[0].map((b, j) => b + sigma * (simplex[i][j] - b));
          fvals[i] = f(simplex[i]);
        }
      }
    }
  }
  const best = fvals.indexOf(Math.min(...fvals));
  return { x: simplex[best], f: fvals[best] };
}

// ════════════════════════════════════════════════════════════════════════════
// 2. GEV
// ════════════════════════════════════════════════════════════════════════════
function gevLogPdf(x, mu, sigma, xi) {
  if (sigma <= 0) return -Infinity;
  const z = (x - mu) / sigma;
  if (Math.abs(xi) < 1e-8) {
    return -Math.log(sigma) - z - Math.exp(-z);
  }
  const y = 1 + xi * z;
  if (y <= 0) return -Infinity;
  const t = Math.pow(y, -1 / xi);
  return -Math.log(sigma) - (1 + 1 / xi) * Math.log(y) - t;
}
function gevCdf(x, mu, sigma, xi) {
  if (sigma <= 0) return NaN;
  const z = (x - mu) / sigma;
  if (Math.abs(xi) < 1e-8) return Math.exp(-Math.exp(-z));
  const y = 1 + xi * z;
  if (y <= 0) return xi > 0 ? 0 : 1;
  return Math.exp(-Math.pow(y, -1 / xi));
}
function gevQuantile(p, mu, sigma, xi) {
  if (Math.abs(xi) < 1e-8) return mu - sigma * Math.log(-Math.log(p));
  return mu + (sigma / xi) * (Math.pow(-Math.log(p), -xi) - 1);
}
function gevReturnLevel(T, mu, sigma, xi) {
  return gevQuantile(1 - 1 / T, mu, sigma, xi);
}

// Non-stationary GEV MLE: μ(x) = μ₀ + μ₁ · x, σ, ξ constant
// data: array of {value, cov}; cov is the linear covariate (year, N34, ...).
function fitGevNS(data) {
  if (!data.length) return null;
  const ys = data.map((d) => d.value);
  const meanY = ys.reduce((a, b) => a + b, 0) / ys.length;
  const varY = ys.reduce((a, b) => a + (b - meanY) ** 2, 0) / ys.length;
  const sd = Math.sqrt(varY);
  const sigma0 = Math.max(0.1, sd * Math.sqrt(6) / Math.PI);
  const mu0 = meanY - 0.5772 * sigma0;
  const tries = [0.01, 0.15, -0.1];
  let best = null;
  for (const xiStart of tries) {
    const x0 = [mu0, 0, Math.log(sigma0), xiStart];
    const nll = (p) => {
      const [m0, m1, ls, xi] = p;
      const sigma = Math.exp(ls);
      if (!isFinite(sigma) || sigma <= 0) return 1e12;
      if (xi < -0.6 || xi > 0.7) return 1e12;
      let s = 0;
      for (const d of data) {
        const mu = m0 + m1 * d.cov;
        const lp = gevLogPdf(d.value, mu, sigma, xi);
        if (!isFinite(lp)) return 1e12;
        s -= lp;
      }
      return s;
    };
    const res = nelderMead(nll, x0, { maxIter: 800, tol: 1e-7, step: 0.15 });
    if (!best || res.f < best.f) best = res;
  }
  const [m0, m1, ls, xi] = best.x;
  const sigma = Math.exp(ls);
  const k = 4;
  const aic = 2 * best.f + 2 * k;
  return { mu0: m0, mu1: m1, sigma, xi, ll: -best.f, aic, k };
}

// Stationary GEV MLE
function fitGevStationary(values) {
  if (!values.length) return null;
  const ys = values;
  const meanY = ys.reduce((a, b) => a + b, 0) / ys.length;
  const varY = ys.reduce((a, b) => a + (b - meanY) ** 2, 0) / ys.length;
  const sd = Math.sqrt(varY);
  const sigma0 = Math.max(0.1, sd * Math.sqrt(6) / Math.PI);
  const mu0 = meanY - 0.5772 * sigma0;
  const tries = [0.01, 0.15, -0.1];
  let best = null;
  for (const xiStart of tries) {
    const x0 = [mu0, Math.log(sigma0), xiStart];
    const nll = (p) => {
      const [mu, ls, xi] = p;
      const sigma = Math.exp(ls);
      if (!isFinite(sigma) || sigma <= 0) return 1e12;
      if (xi < -0.6 || xi > 0.7) return 1e12;
      let s = 0;
      for (const v of values) {
        const lp = gevLogPdf(v, mu, sigma, xi);
        if (!isFinite(lp)) return 1e12;
        s -= lp;
      }
      return s;
    };
    const res = nelderMead(nll, x0, { maxIter: 800, tol: 1e-7, step: 0.15 });
    if (!best || res.f < best.f) best = res;
  }
  const [mu, ls, xi] = best.x;
  const sigma = Math.exp(ls);
  const k = 3;
  return { mu, sigma, xi, ll: -best.f, aic: 2 * best.f + 2 * k, k };
}

// Convenience wrappers requested by the spec cascades.
// Temp GEV step "+μ-trend(time)": μ(year) = μ₀ + μ₁·year, σ stationary.
function fitGevTrend(values, years) {
  const data = values.map((v, i) => ({ value: v, cov: years[i] }));
  return fitGevNS(data);
}
// Rain GEV step "+μ(N34)": μ(N) = μ₀ + μ₁·N, σ stationary.
function fitGevLocN34(values, n34) {
  const data = values.map((v, i) => ({ value: v, cov: n34[i] }));
  return fitGevNS(data);
}

// Non-stationary GEV MLE in BOTH location and scale, log-linear.
//   μ(c) = μ₀ + μ₁·c
//   log σ(c) = s₀ + s₁·c
//   ξ constant
// data: array of {value, cov}.
function fitGevLocScaleNS(data) {
  if (!data.length) return null;
  const ys = data.map((d) => d.value);
  const meanY = ys.reduce((a, b) => a + b, 0) / ys.length;
  const varY = ys.reduce((a, b) => a + (b - meanY) ** 2, 0) / ys.length;
  const sd = Math.sqrt(varY);
  const sigma0 = Math.max(0.1, sd * Math.sqrt(6) / Math.PI);
  const mu0 = meanY - 0.5772 * sigma0;
  const tries = [0.01, 0.15, -0.1];
  let best = null;
  for (const xiStart of tries) {
    const x0 = [mu0, 0, Math.log(sigma0), 0, xiStart];
    const nll = (p) => {
      const [m0, m1, s0, s1, xi] = p;
      if (xi < -0.6 || xi > 0.7) return 1e12;
      let s = 0;
      for (const d of data) {
        const mu = m0 + m1 * d.cov;
        const sigma = Math.exp(s0 + s1 * d.cov);
        if (!isFinite(sigma) || sigma <= 0) return 1e12;
        const lp = gevLogPdf(d.value, mu, sigma, xi);
        if (!isFinite(lp)) return 1e12;
        s -= lp;
      }
      return s;
    };
    const res = nelderMead(nll, x0, { maxIter: 1200, tol: 1e-7, step: 0.15 });
    if (!best || res.f < best.f) best = res;
  }
  const [m0, m1, s0, s1, xi] = best.x;
  const sigma0Out = Math.exp(s0);
  const k = 5;
  return {
    mu0: m0, mu1: m1, s0, s1, sigma0: sigma0Out, xi,
    sigma: sigma0Out, // back-compat: σ at neutral covariate (c=0)
    ll: -best.f, aic: 2 * best.f + 2 * k, k,
  };
}

// Spec cascade step "+μ-trend(time) + σ-linear(N34)" for temperature GEV:
// μ(year) = μ₀ + μ₁·year,  log σ(N) = s₀ + s₁·N, ξ constant.
// values[i] paired with years[i] and n34[i].
function fitGevTrendScale(values, years, n34) {
  if (!values.length) return null;
  const meanY = values.reduce((a, b) => a + b, 0) / values.length;
  const varY = values.reduce((a, b) => a + (b - meanY) ** 2, 0) / values.length;
  const sd = Math.sqrt(varY);
  const sigma0 = Math.max(0.1, sd * Math.sqrt(6) / Math.PI);
  const mu0 = meanY - 0.5772 * sigma0;
  const tries = [0.01, 0.15, -0.1];
  let best = null;
  for (const xiStart of tries) {
    const x0 = [mu0, 0, Math.log(sigma0), 0, xiStart];
    const nll = (p) => {
      const [m0, m1, s0, s1, xi] = p;
      if (xi < -0.6 || xi > 0.7) return 1e12;
      let s = 0;
      for (let i = 0; i < values.length; i++) {
        const mu = m0 + m1 * years[i];
        const sigma = Math.exp(s0 + s1 * n34[i]);
        if (!isFinite(sigma) || sigma <= 0) return 1e12;
        const lp = gevLogPdf(values[i], mu, sigma, xi);
        if (!isFinite(lp)) return 1e12;
        s -= lp;
      }
      return s;
    };
    const res = nelderMead(nll, x0, { maxIter: 1200, tol: 1e-7, step: 0.15 });
    if (!best || res.f < best.f) best = res;
  }
  const [m0, m1, s0, s1, xi] = best.x;
  const k = 5;
  return {
    mu0: m0, mu1: m1, s0, s1, sigma0: Math.exp(s0), xi,
    sigma: Math.exp(s0),
    ll: -best.f, aic: 2 * best.f + 2 * k, k,
  };
}

// ════════════════════════════════════════════════════════════════════════════
// 3. GPD
// ════════════════════════════════════════════════════════════════════════════
function gpdLogPdf(y, sigma, xi) {
  if (sigma <= 0 || y < 0) return -Infinity;
  if (Math.abs(xi) < 1e-8) return -Math.log(sigma) - y / sigma;
  const a = 1 + xi * y / sigma;
  if (a <= 0) return -Infinity;
  return -Math.log(sigma) - (1 + 1 / xi) * Math.log(a);
}
function gpdCdf(y, sigma, xi) {
  if (y <= 0) return 0;
  if (Math.abs(xi) < 1e-8) return 1 - Math.exp(-y / sigma);
  const a = 1 + xi * y / sigma;
  if (a <= 0) return xi > 0 ? 0 : 1;
  return 1 - Math.pow(a, -1 / xi);
}

function fitGpd(excesses) {
  if (excesses.length < 10) return null;
  const m = excesses.reduce((a, b) => a + b, 0) / excesses.length;
  const v = excesses.reduce((a, b) => a + (b - m) ** 2, 0) / excesses.length;
  const xi0 = 0.5 * (m * m / v - 1);
  const sigma0 = Math.max(0.1, 0.5 * m * (m * m / v + 1));
  const nll = (p) => {
    const [ls, xi] = p;
    const sigma = Math.exp(ls);
    if (!isFinite(sigma) || sigma <= 0) return 1e12;
    if (xi < -0.5 || xi > 0.7) return 1e12;
    let s = 0;
    for (const y of excesses) {
      const lp = gpdLogPdf(y, sigma, xi);
      if (!isFinite(lp)) return 1e12;
      s -= lp;
    }
    return s;
  };
  const res = nelderMead(nll, [Math.log(sigma0), xi0], { maxIter: 600, tol: 1e-7 });
  return { sigma: Math.exp(res.x[0]), xi: res.x[1], ll: -res.f, aic: 2 * res.f + 4, k: 2 };
}

// Non-stationary-scale GPD: log σ(c) = s₀ + s₁·c, ξ constant.
// excesses[i] paired with covs[i].
function fitGpdScaleNS(excesses, covs) {
  if (excesses.length < 12) return null;
  const m = excesses.reduce((a, b) => a + b, 0) / excesses.length;
  const v = excesses.reduce((a, b) => a + (b - m) ** 2, 0) / excesses.length;
  if (v <= 0) return null;
  const xi0 = 0.5 * (m * m / v - 1);
  const sigma0 = Math.max(0.1, 0.5 * m * (m * m / v + 1));
  const nll = (p) => {
    const [s0, s1, xi] = p;
    if (xi < -0.5 || xi > 0.7) return 1e12;
    let s = 0;
    for (let i = 0; i < excesses.length; i++) {
      const sigma = Math.exp(s0 + s1 * covs[i]);
      if (!isFinite(sigma) || sigma <= 0) return 1e12;
      const lp = gpdLogPdf(excesses[i], sigma, xi);
      if (!isFinite(lp)) return 1e12;
      s -= lp;
    }
    return s;
  };
  const res = nelderMead(nll, [Math.log(sigma0), 0, xi0], { maxIter: 1000, tol: 1e-7 });
  const [s0, s1, xi] = res.x;
  return {
    s0, s1, xi,
    sigma0: Math.exp(s0),
    sigma: Math.exp(s0), // back-compat
    ll: -res.f, aic: 2 * res.f + 2 * 3, k: 3,
  };
}

// ════════════════════════════════════════════════════════════════════════════
// 4. FOURIER-PEAK HARMONIC PICKER
// ────────────────────────────────────────────────────────────────────────────
// Collapse the daily series onto a 365-doy grid by averaging values at the same
// day-of-year, take the DFT, and pick harmonics k ∈ {1..6} where |F_k| is large.
// We always include k=1 (the annual fundamental). For k ∈ {2..6} we add the
// harmonic if |F_k| > 0.5 · max(|F_2..6|), and cap the total list at 3.
// Returns a sorted array of integer harmonics, e.g. [1] or [1, 2] or [1, 2, 3].
// ════════════════════════════════════════════════════════════════════════════
function pickFourierHarmonics(daily) {
  if (!daily || daily.length < 365) return [1];
  const D = 365;
  const sums = new Array(D).fill(0);
  const counts = new Array(D).fill(0);
  for (const r of daily) {
    const v = (r.value != null) ? r.value : (r.tmax != null ? r.tmax : r.rain);
    if (v == null || !isFinite(v)) continue;
    const doy = ((r.doy % D) + D) % D;
    sums[doy] += v;
    counts[doy] += 1;
  }
  // doy-mean series; fall back to overall mean for empty bins.
  let total = 0, ntot = 0;
  for (let i = 0; i < D; i++) { if (counts[i] > 0) { total += sums[i] / counts[i]; ntot++; } }
  const overall = ntot > 0 ? total / ntot : 0;
  const x = new Array(D);
  for (let i = 0; i < D; i++) x[i] = counts[i] > 0 ? sums[i] / counts[i] : overall;
  // Subtract the mean so k=0 doesn't dominate (we don't use it anyway).
  const xm = x.reduce((a, b) => a + b, 0) / D;
  for (let i = 0; i < D; i++) x[i] -= xm;
  // O(K · D) DFT magnitudes for k = 1..6.
  const mags = {};
  for (let k = 1; k <= 6; k++) {
    let re = 0, im = 0;
    const w = (2 * Math.PI * k) / D;
    for (let i = 0; i < D; i++) {
      re += x[i] * Math.cos(w * i);
      im -= x[i] * Math.sin(w * i);
    }
    mags[k] = Math.sqrt(re * re + im * im);
  }
  const out = [1];
  // Among k ∈ {2..6}, pick those exceeding 0.5 · max.
  let tail = [2, 3, 4, 5, 6];
  let maxTail = Math.max(...tail.map((k) => mags[k]));
  if (maxTail > 0) {
    const ranked = tail
      .map((k) => ({ k, m: mags[k] }))
      .filter((o) => o.m > 0.5 * maxTail)
      .sort((a, b) => b.m - a.m);
    for (const r of ranked) {
      if (out.length >= 3) break;
      out.push(r.k);
    }
  }
  out.sort((a, b) => a - b);
  return out;
}

// ════════════════════════════════════════════════════════════════════════════
// 5. SEASONAL THRESHOLD via quantile regression — generic harmonic + 1 linear cov
// ────────────────────────────────────────────────────────────────────────────
// Both temp and rain thresholds use:
//   u(d, c) = β₀ + Σ_{k ∈ harmonics} (a_k cos(kφ) + b_k sin(kφ)) + γ·c
// where φ = 2π·d/365, and c is a single linear covariate (year for temp,
// N34 for rain). harmonics is an array of integers (e.g. [1] or [1, 2]).
// ════════════════════════════════════════════════════════════════════════════

// Internal helper: build the parameter vector and check function for QR.
// daily rows must have {doy, value} and the covariate field {covValue}.
function _seasonalThresholdQR(rows, harmonics, tau) {
  const H = harmonics.length;
  const nParam = 1 + 2 * H + 1; // β₀ + 2 per harmonic + γ
  if (rows.length < Math.max(50, nParam * 10)) {
    const sorted = [...rows.map((r) => r.value)].sort((a, b) => a - b);
    const u = sorted[Math.floor(sorted.length * tau)] || 0;
    const coeffs = new Array(nParam).fill(0);
    coeffs[0] = u;
    return { coeffs, u0: u };
  }
  // Pre-compute φ basis for speed.
  const N = rows.length;
  const cosTab = harmonics.map(() => new Float64Array(N));
  const sinTab = harmonics.map(() => new Float64Array(N));
  const cArr = new Float64Array(N);
  const vArr = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    const phi = (rows[i].doy / 365.25) * 2 * Math.PI;
    for (let h = 0; h < H; h++) {
      cosTab[h][i] = Math.cos(harmonics[h] * phi);
      sinTab[h][i] = Math.sin(harmonics[h] * phi);
    }
    cArr[i] = rows[i].covValue;
    vArr[i] = rows[i].value;
  }
  const check = (p) => {
    const b0 = p[0];
    const gamma = p[1 + 2 * H];
    let s = 0;
    for (let i = 0; i < N; i++) {
      let u = b0 + gamma * cArr[i];
      for (let h = 0; h < H; h++) {
        u += p[1 + 2 * h] * cosTab[h][i] + p[2 + 2 * h] * sinTab[h][i];
      }
      const r = vArr[i] - u;
      s += r >= 0 ? tau * r : (tau - 1) * r;
    }
    return s;
  };
  const sorted = [...rows.map((r) => r.value)].sort((a, b) => a - b);
  const u0 = sorted[Math.floor(sorted.length * tau)] || 0;
  const x0 = new Array(nParam).fill(0);
  x0[0] = u0;
  const res = nelderMead(check, x0, { maxIter: 1200, tol: 1e-5, step: 0.5 });
  return { coeffs: res.x, u0 };
}

// Temperature seasonal threshold: linear covariate is YEAR (centred at yearRef).
// daily rows: {year, doy, value}. harmonics: array of ints (e.g. [1] or [1,2]).
function seasonalTimeThreshold(daily, harmonics, tau = 0.99, yearRef = null) {
  const yr = yearRef ?? (daily.length ? daily[Math.floor(daily.length / 2)].year : 0);
  const rows = daily.map((d) => ({ doy: d.doy, value: d.value, covValue: d.year - yr }));
  const { coeffs } = _seasonalThresholdQR(rows, harmonics, tau);
  const H = harmonics.length;
  const evalU = (doy, year) => {
    const phi = (doy / 365.25) * 2 * Math.PI;
    let u = coeffs[0] + coeffs[1 + 2 * H] * ((year ?? yr) - yr);
    for (let h = 0; h < H; h++) {
      u += coeffs[1 + 2 * h] * Math.cos(harmonics[h] * phi)
         + coeffs[2 + 2 * h] * Math.sin(harmonics[h] * phi);
    }
    return u;
  };
  return {
    coeffs, tau, yearRef: yr, harmonics: harmonics.slice(),
    covariate: "time",
    eval: evalU,
  };
}

// Rainfall seasonal threshold: linear covariate is N34. Wet-day prefilter
// (value > 0) so τ is on wet days only.
function seasonalEnsoThreshold(daily, harmonics, tau = 0.95) {
  const wet = daily.filter((d) => d.value > 0);
  const H = harmonics.length;
  const rows = wet.map((d) => ({ doy: d.doy, value: d.value, covValue: d.nino }));
  const { coeffs } = _seasonalThresholdQR(rows, harmonics, tau);
  const evalU = (doy, N = 0) => {
    const phi = (doy / 365.25) * 2 * Math.PI;
    let u = coeffs[0] + coeffs[1 + 2 * H] * N;
    for (let h = 0; h < H; h++) {
      u += coeffs[1 + 2 * h] * Math.cos(harmonics[h] * phi)
         + coeffs[2 + 2 * h] * Math.sin(harmonics[h] * phi);
    }
    return u;
  };
  return {
    coeffs, tau, harmonics: harmonics.slice(),
    covariate: "n34",
    eval: evalU,
  };
}

// ════════════════════════════════════════════════════════════════════════════
// 6. PIT → U(0,1) → Gumbel for QQ
// ════════════════════════════════════════════════════════════════════════════
function gevPIT(data, fit) {
  return data.map((d) => {
    const mu = (fit.mu0 ?? fit.mu) + (fit.mu1 ?? 0) * (d.cov ?? 0);
    return gevCdf(d.value, mu, fit.sigma, fit.xi);
  });
}
// PIT for fits with separate location and scale covariates.
// data rows must carry {value, muCov, sigmaCov} when using two covariates;
// fall back to {cov} for the single-covariate case.
function gevPITLocScale(data, fit) {
  return data.map((d) => {
    const mc = d.muCov != null ? d.muCov : (d.cov ?? 0);
    const sc = d.sigmaCov != null ? d.sigmaCov : (d.cov ?? 0);
    const mu = (fit.mu0 ?? fit.mu) + (fit.mu1 ?? 0) * mc;
    const sigma = (fit.s0 != null)
      ? Math.exp(fit.s0 + (fit.s1 ?? 0) * sc)
      : fit.sigma;
    return gevCdf(d.value, mu, sigma, fit.xi);
  });
}
function gpdPIT(excesses, fit) {
  return excesses.map((y) => gpdCdf(y, fit.sigma, fit.xi));
}
function gpdPITScaleNS(excesses, covs, fit) {
  if (fit.s0 == null) return gpdPIT(excesses, fit);
  return excesses.map((y, i) => gpdCdf(y, Math.exp(fit.s0 + (fit.s1 ?? 0) * covs[i]), fit.xi));
}
function uToGumbel(u) {
  return u.map((v) => {
    const w = Math.min(1 - 1e-9, Math.max(1e-9, v));
    return -Math.log(-Math.log(w));
  });
}

// ════════════════════════════════════════════════════════════════════════════
// 7. KS and Anderson–Darling on U(0,1)
// ════════════════════════════════════════════════════════════════════════════
function ksTest(u) {
  const n = u.length;
  const s = [...u].sort((a, b) => a - b);
  let D = 0;
  for (let i = 0; i < n; i++) {
    const d1 = (i + 1) / n - s[i];
    const d2 = s[i] - i / n;
    D = Math.max(D, d1, d2);
  }
  const en = Math.sqrt(n);
  const lambda = (en + 0.12 + 0.11 / en) * D;
  let p = 0;
  for (let j = 1; j <= 100; j++) {
    p += 2 * Math.pow(-1, j - 1) * Math.exp(-2 * j * j * lambda * lambda);
  }
  p = Math.max(0, Math.min(1, p));
  return { stat: D, p };
}

function andersonDarling(u) {
  const n = u.length;
  const s = [...u].sort((a, b) => a - b);
  let A = 0;
  for (let i = 0; i < n; i++) {
    const ui = Math.min(1 - 1e-12, Math.max(1e-12, s[i]));
    const un = Math.min(1 - 1e-12, Math.max(1e-12, s[n - 1 - i]));
    A += (2 * (i + 1) - 1) * (Math.log(ui) + Math.log(1 - un));
  }
  const A2 = -n - A / n;
  const p = _adPValue(A2);
  return { stat: A2, p };
}
function _adPValue(A2) {
  // Marsaglia & Marsaglia (2004) asymptotic series for the Uniform known-parameter null.
  // Empirically calibrated: 5% CV ~= 2.492, 1% CV ~= 3.857.
  // Stephens (1974) polynomials (prior implementation) reject ~51% of valid U(0,1)
  // samples at nominal 5% and are wrong for this statistic.
  if (A2 < 2.0) {
    const c = 2.00012 + (0.247105 - (0.0649821 - (0.0347962 - (0.011672 - 0.00168691 * A2) * A2) * A2) * A2) * A2;
    return Math.max(0, Math.min(1, 1 - Math.exp(-1.2337141 / A2) / Math.sqrt(A2) * c));
  }
  return Math.max(0, Math.min(1, 1 - Math.exp(-Math.exp(1.0776 - (2.30695 - (0.43424 - (0.082433 - (0.008056 - 0.0003146 * A2) * A2) * A2) * A2) * A2))));
}

// ════════════════════════════════════════════════════════════════════════════
// 8. χ² survival → likelihood-ratio test p-value
// ════════════════════════════════════════════════════════════════════════════
function _logGamma(z) {
  const c = [
    0.99999999999980993, 676.5203681218851, -1259.1392167224028,
    771.32342877765313, -176.61502916214059, 12.507343278686905,
    -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7,
  ];
  if (z < 0.5) {
    return Math.log(Math.PI / Math.sin(Math.PI * z)) - _logGamma(1 - z);
  }
  z -= 1;
  let x = c[0];
  for (let i = 1; i < 9; i++) x += c[i] / (z + i);
  const t = z + 7.5;
  return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(x);
}
function _gammaP(s, x) {
  if (x <= 0) return 0;
  if (x < s + 1) {
    let term = 1 / s, sum = term;
    for (let n = 1; n < 200; n++) {
      term *= x / (s + n);
      sum += term;
      if (Math.abs(term) < Math.abs(sum) * 1e-15) break;
    }
    return Math.exp(-x + s * Math.log(x) - _logGamma(s)) * sum;
  }
  let b = x + 1 - s, c = 1e30, d = 1 / b, h = d;
  for (let i = 1; i < 200; i++) {
    const an = -i * (i - s);
    b += 2;
    d = an * d + b; if (Math.abs(d) < 1e-30) d = 1e-30;
    c = b + an / c; if (Math.abs(c) < 1e-30) c = 1e-30;
    d = 1 / d;
    const del = d * c; h *= del;
    if (Math.abs(del - 1) < 1e-15) break;
  }
  const Q = Math.exp(-x + s * Math.log(x) - _logGamma(s)) * h;
  return 1 - Q;
}
function chiSquaredSf(x, df) {
  if (x <= 0) return 1;
  return Math.max(0, Math.min(1, 1 - _gammaP(df / 2, x / 2)));
}
function lrtPValue(llFull, llReduced, df) {
  const stat = Math.max(0, 2 * (llFull - llReduced));
  return chiSquaredSf(stat, df);
}

// ════════════════════════════════════════════════════════════════════════════
// 9. Ferro–Segers extremal-index estimator + intervals declustering
// ────────────────────────────────────────────────────────────────────────────
// θ̂ from Ferro & Segers (2003) intervals estimator on inter-exceedance times.
// Declustering: K = ⌈θ̂·n⌉; the K largest order statistics of T_i mark new
// clusters; per cluster, keep the maximum exceedance.
// ════════════════════════════════════════════════════════════════════════════
function ferroSegers(indices) {
  const n = indices.length;
  if (n < 2) return null;
  const T = [];
  for (let i = 1; i < n; i++) T.push(indices[i] - indices[i - 1]);
  const N = T.length;
  const maxT = Math.max(...T);
  let num, den;
  if (maxT <= 2) {
    const s1 = T.reduce((a, b) => a + b, 0);
    const s2 = T.reduce((a, b) => a + b * b, 0);
    num = 2 * s1 * s1; den = N * s2;
  } else {
    const s1 = T.reduce((a, b) => a + (b - 1), 0);
    const s2 = T.reduce((a, b) => a + (b - 1) * (b - 2), 0);
    num = 2 * s1 * s1; den = N * s2;
  }
  if (den <= 0) return null;
  return Math.max(0, Math.min(1, num / den));
}

// Ferro–Segers intervals declustering.
//
// exceedIdx : array of day-indices (sorted, ascending) where vals[idx] > us[idx].
// vals      : full per-day value array.
// us        : full per-day threshold array (same length as vals).
// covs      : full per-day covariate array (e.g. N34) used downstream as
//             σ-covariate. Same length as vals; pass an array of zeros if
//             unused.
//
// Returns: { excess, cov, idx, theta, K, n, T }
//   excess : cluster-maximum excesses (length K)
//   cov    : covariate at each cluster maximum (length K)
//   idx    : day-index of each cluster maximum (length K)
//   theta  : θ̂ from ferroSegers (intervals estimator)
//   K      : ⌈θ̂·n⌉ (number of clusters)
//   n      : number of exceedances
//   T      : inter-exceedance times (length n-1)
function ferroSegersDecluster(exceedIdx, vals, us, covs) {
  const n = exceedIdx.length;
  if (n === 0) return { excess: [], cov: [], idx: [], theta: null, K: 0, n: 0, T: [] };
  if (n === 1) {
    const j = exceedIdx[0];
    return {
      excess: [vals[j] - us[j]], cov: [covs ? covs[j] : 0], idx: [j],
      theta: 1, K: 1, n: 1, T: [],
    };
  }
  const T = [];
  for (let i = 1; i < n; i++) T.push(exceedIdx[i] - exceedIdx[i - 1]);
  const theta = ferroSegers(exceedIdx);
  const thetaUse = (theta == null || !isFinite(theta) || theta <= 0) ? 1 : theta;
  let K = Math.max(1, Math.ceil(thetaUse * n));
  if (K > n) K = n;
  // K largest inter-exceedance times → cluster boundaries between exceedance
  // i-1 and exceedance i. With K clusters we need (K-1) boundaries.
  const sortedT = T
    .map((t, i) => ({ t, i }))
    .sort((a, b) => b.t - a.t);
  const boundaryAfter = new Array(n - 1).fill(false);
  const nBoundaries = Math.max(0, K - 1);
  for (let i = 0; i < nBoundaries && i < sortedT.length; i++) {
    boundaryAfter[sortedT[i].i] = true;
  }
  // Walk exceedances; emit cluster maxima.
  const excess = [], cov = [], idx = [];
  let cs = 0;
  for (let i = 0; i < n; i++) {
    const isLast = (i === n - 1);
    const breakHere = isLast || (boundaryAfter[i] === true);
    if (breakHere) {
      let bestJ = exceedIdx[cs];
      let bestE = vals[bestJ] - us[bestJ];
      for (let k = cs + 1; k <= i; k++) {
        const j = exceedIdx[k];
        const e = vals[j] - us[j];
        if (e > bestE) { bestE = e; bestJ = j; }
      }
      excess.push(bestE);
      cov.push(covs ? covs[bestJ] : 0);
      idx.push(bestJ);
      cs = i + 1;
    }
  }
  return { excess, cov, idx, theta: thetaUse, K, n, T };
}

// ════════════════════════════════════════════════════════════════════════════
// 10. Niño 3.4 SST anomaly series (NOAA bundle preferred; deterministic AR(1)
//     fallback if bundle is missing — kept for offline / unit-test paths).
// ════════════════════════════════════════════════════════════════════════════
function _mulberry32(a) {
  return function () {
    let t = (a += 0x6D2B79F5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function _hash(s) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
let _nino34Override = null;
function setNino34Override(fn) { _nino34Override = fn; _nino34Built = false; }
let _nino34Built = false;
const _nino34Series = {};
function _buildNino34() {
  const startYear = 1950, endYear = 2030;
  const rng = _mulberry32(_hash("nino34_global_seed_v2"));
  let v = 0;
  for (let y = startYear; y <= endYear; y++) {
    for (let m = 0; m < 12; m++) {
      const eps = _normalFromUniform(rng) * 0.55;
      v = 0.85 * v + eps;
      if ((y === 1972 || y === 1982 || y === 1997 || y === 2015) && m >= 6 && m <= 11) v += 0.8;
      if ((y === 1988 || y === 1998 || y === 2010 || y === 2020) && m >= 6 && m <= 11) v -= 0.7;
      _nino34Series[`${y}-${m}`] = v;
    }
  }
  _nino34Built = true;
}
function nino34Monthly(year, month) {
  if (_nino34Override) return _nino34Override(year, month);
  const real = (typeof window !== "undefined") ? window.AU_NINO34 : null;
  if (real && real.anom) {
    const row = real.anom[String(year)];
    if (row && row[month] != null) return row[month];
  }
  if (!_nino34Built) _buildNino34();
  return _nino34Series[`${year}-${month}`] ?? 0;
}
function _normalFromUniform(rng) {
  const u1 = Math.max(1e-9, rng());
  const u2 = rng();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}
const _nino34AnnualCache = {};
function nino34Annual(year) {
  if (_nino34AnnualCache[year] != null) return _nino34AnnualCache[year];
  let s = 0;
  for (let m = 0; m < 12; m++) s += nino34Monthly(year, m);
  return _nino34AnnualCache[year] = s / 12;
}

// ════════════════════════════════════════════════════════════════════════════
// Expose
// ════════════════════════════════════════════════════════════════════════════
Object.assign(window, {
  nelderMead,
  gevLogPdf, gevCdf, gevQuantile, gevReturnLevel,
  fitGevNS, fitGevStationary, fitGevLocScaleNS,
  fitGevTrend, fitGevTrendScale, fitGevLocN34,
  gpdLogPdf, gpdCdf, fitGpd, fitGpdScaleNS,
  pickFourierHarmonics,
  seasonalTimeThreshold, seasonalEnsoThreshold,
  ferroSegers, ferroSegersDecluster,
  gevPIT, gevPITLocScale, gpdPIT, gpdPITScaleNS, uToGumbel,
  ksTest, andersonDarling,
  chiSquaredSf, lrtPValue,
  nino34Monthly, nino34Annual, setNino34Override,
});
