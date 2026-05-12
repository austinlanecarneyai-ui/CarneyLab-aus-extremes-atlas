// data.jsx — Loads real BoM production data and exposes the same window-level
// API as the original synthetic seed module. Data is preprocessed by
// scripts/build-data.py and emitted as JSON under app/data/.
//
//   data/stations.json       — station list + annual maxima + θ values
//   data/temp/{bomId}.json   — daily {year, doy, tmax, date}
//   data/rain/{bomId}.json   — daily {year, doy, rain} (sparse: wet days only)
//
// Annual maxima and θ are bundled into stations.json so the map renders
// without per-station network round-trips. Daily series are fetched lazily
// (sync XHR) on the first call to dailyTempFor / dailyRainFor for a station.

// ── Synchronous bundle load ───────────────────────────────────────────────
(function loadStationsBundle() {
  try {
    const xhr = new XMLHttpRequest();
    xhr.open("GET", "data/stations.json", false);
    xhr.send(null);
    window.AU_BUNDLE = JSON.parse(xhr.responseText);
  } catch (e) {
    console.error("Failed to load data/stations.json", e);
    window.AU_BUNDLE = { stations: [], states: [] };
  }
})();

// ── Project lat/lon → viewBox coords (matches hifi-map.jsx projection) ──
const AU_BBOX = { minLon: 112.5, maxLon: 154.0, minLat: -43.8, maxLat: -10.5 };
const VB_W = 1000, VB_H = 820, VB_PAD = 40;
(function () {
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
  window.__projectAU = function (lon, lat) {
    return [
      ox + (lon - AU_BBOX.minLon) * s,
      oy + (AU_BBOX.maxLat - lat) * s,
    ];
  };
})();

// ── Build STATES + STATIONS in the shape the existing app expects ───────
const STATES = (window.AU_BUNDLE.states || []).map((s) => ({
  id: s.id,
  name: s.name,
  labelX: 0,
  labelY: 0,
}));

const STATIONS = (window.AU_BUNDLE.stations || []).map((s) => {
  const [x, y] = window.__projectAU(s.lon, s.lat);
  return {
    id: s.id,
    bomId: s.bomId,
    name: s.name,
    state: s.state,
    x, y,
    ei: s.tempTheta,
    tempTheta: s.tempTheta,
    rainTheta: s.rainTheta,
    lat: s.lat.toFixed(2),
    lon: s.lon.toFixed(2),
    elev: s.elev,
    since: s.since,
    rainStationId: s.rainStationId,
    rainDistanceKm: s.rainDistanceKm,
    _tempAnnualMax: s.tempAnnualMax,
    _rainAnnualMax: s.rainAnnualMax,
  };
});

const STATIONS_BY_STATE = STATES.reduce((acc, s) => {
  acc[s.id] = STATIONS.filter((x) => x.state === s.id);
  return acc;
}, {});

// ── Daily-series lazy loaders with in-memory cache ──────────────────────
const _DAILY_TEMP_CACHE = {};
const _DAILY_RAIN_CACHE = {};

function _fetchSync(url) {
  const xhr = new XMLHttpRequest();
  xhr.open("GET", url, false);
  try {
    xhr.send(null);
    if (xhr.status >= 200 && xhr.status < 300) return JSON.parse(xhr.responseText);
  } catch (e) {
    console.warn("fetch failed", url, e);
  }
  return null;
}

function dailyTempFor(station, _yearsIgnored) {
  if (_DAILY_TEMP_CACHE[station.bomId] != null) return _DAILY_TEMP_CACHE[station.bomId];
  const j = _fetchSync(`data/temp/${station.bomId}.json`);
  const daily = (j && j.daily) ? j.daily : [];
  return _DAILY_TEMP_CACHE[station.bomId] = daily;
}

function dailyRainFor(station, _yearsIgnored) {
  if (_DAILY_RAIN_CACHE[station.bomId] != null) return _DAILY_RAIN_CACHE[station.bomId];
  const j = _fetchSync(`data/rain/${station.bomId}.json`);
  const dense = [];
  if (j && j.daily && j.daily.length) {
    const wet = j.daily;
    const minYear = wet[0].year;
    const maxYear = wet[wet.length - 1].year;
    const wetMap = {};
    for (const r of wet) wetMap[`${r.year}-${r.doy}`] = r.rain;
    for (let y = minYear; y <= maxYear; y++) {
      const days = ((y % 4 === 0 && y % 100 !== 0) || y % 400 === 0) ? 366 : 365;
      for (let d = 0; d < days; d++) {
        dense.push({ year: y, doy: d, rain: wetMap[`${y}-${d}`] || 0 });
      }
    }
  }
  return _DAILY_RAIN_CACHE[station.bomId] = dense;
}

// ── Annual maxima (preloaded) ───────────────────────────────────────────
function tempHistoryFor(station) {
  return station._tempAnnualMax || [];
}

function rainAnnualMaxHistoryFor(station) {
  return station._rainAnnualMax || [];
}

// === research:cascades:begin ===
// Everything between this marker and === research:cascades:end === is
// owned by the research bubble (027-aus_weather.m-dev.research). Inbound
// migrations splice this block from research/data-cascades.jsx; do not
// hand-edit unless mirroring a research change.
// ════════════════════════════════════════════════════════════════════════════
// Cascade selectors
// ----------------------------------------------------------------------------
// Rule: "compare each vs base". Each more-complex candidate is LR-tested
// against the stationary base (m0) using the accumulated df (m1 vs m0 df=1,
// m2 vs m0 df=2). The most complex model whose vs-base LRT is significant
// at α=0.05 is picked — m2 can therefore win even if the m0→m1 step on its
// own was not significant. Each cascade entry stores both `lrtP` (step vs
// previous level) and `lrtPvsBase` (step vs stationary, accumulated df) so
// the panel can surface the decision path transparently.
// ════════════════════════════════════════════════════════════════════════════

const ALPHA = 0.05;

// Anchor calendar year for mixed-distribution return-level windows. Mirror
// of fit-check.py::CURRENT_YEAR. Bump when the project ages.
const CURRENT_YEAR = 2026;

// Targets and bootstrap reps for mixed-distribution z_T. B is smaller than
// Python's 500 to keep on-demand panel-open snappy in the browser; bump if
// you need tighter CIs at the cost of latency.
const RL_TARGETS = [5, 10, 20, 50, 100];
const RL_BOOTSTRAP_B = 500;
const RL_BOOTSTRAP_SEED = 42;

// ──────────────────────────────────────────────────────────────────────────
// 1. GEV temperature cascade
//    stationary → +μ-trend(time) → +σ-linear(N34)
//    df = 1 per step. μ trend is in TIME (year), NOT N34.
// ──────────────────────────────────────────────────────────────────────────
function _selectGevTemp(values, years, n34) {
  const yearRef = Math.floor(years.reduce((a, b) => a + b, 0) / years.length);
  const yearCent = years.map((y) => y - yearRef);

  const m0 = window.fitGevStationary(values);
  const m1 = window.fitGevTrend(values, yearCent);            // μ(year), σ stationary
  const m2 = m1 ? window.fitGevTrendScale(values, yearCent, n34) : null; // μ(year), log σ(N34)

  // Per-step (vs previous) and vs-base p-values.
  const p10 = m1 ? window.lrtPValue(m1.ll, m0.ll, 1) : null;
  const p21 = (m1 && m2) ? window.lrtPValue(m2.ll, m1.ll, 1) : null;
  const p20 = m2 ? window.lrtPValue(m2.ll, m0.ll, 2) : null;

  const cascade = [];
  cascade.push({ name: "stationary", ll: m0?.ll, k: m0?.k ?? 3,
                 lrtP: null, lrtPvsBase: null });
  if (m1) {
    cascade.push({ name: "+μ-trend(time)", ll: m1.ll, k: m1.k,
                   lrtP: p10, lrtPvsBase: p10 });
  }
  if (m2) {
    cascade.push({ name: "+σ-linear(N34)", ll: m2.ll, k: m2.k,
                   lrtP: p21, lrtPvsBase: p20 });
  }

  // Compare-each-vs-base: prefer the most complex significant model.
  let chosen, fit;
  if (m2 && p20 != null && p20 < ALPHA) {
    chosen = "loc-trend+scale-n34"; fit = m2;
  } else if (m1 && p10 != null && p10 < ALPHA) {
    chosen = "loc-trend"; fit = m1;
  } else {
    chosen = "stationary"; fit = m0;
  }
  return { model: chosen, fit, cascade, yearRef };
}

// ──────────────────────────────────────────────────────────────────────────
// 2. GEV rainfall cascade
//    stationary → +μ(N34) → +σ-linear(N34)
//    df = 1 per step.
// ──────────────────────────────────────────────────────────────────────────
function _selectGevRain(values, n34) {
  const m0 = window.fitGevStationary(values);
  const data1 = values.map((v, i) => ({ value: v, cov: n34[i] }));
  const m1 = window.fitGevNS(data1);                  // μ(N34), σ stationary
  const m2 = m1 ? window.fitGevLocScaleNS(data1) : null; // μ(N34), log σ(N34)

  const p10 = m1 ? window.lrtPValue(m1.ll, m0.ll, 1) : null;
  const p21 = (m1 && m2) ? window.lrtPValue(m2.ll, m1.ll, 1) : null;
  const p20 = m2 ? window.lrtPValue(m2.ll, m0.ll, 2) : null;

  const cascade = [];
  cascade.push({ name: "stationary", ll: m0?.ll, k: m0?.k ?? 3,
                 lrtP: null, lrtPvsBase: null });
  if (m1) {
    cascade.push({ name: "+μ(N34)", ll: m1.ll, k: m1.k,
                   lrtP: p10, lrtPvsBase: p10 });
  }
  if (m2) {
    cascade.push({ name: "+σ-linear(N34)", ll: m2.ll, k: m2.k,
                   lrtP: p21, lrtPvsBase: p20 });
  }

  let chosen, fit;
  if (m2 && p20 != null && p20 < ALPHA) {
    chosen = "loc-n34+scale-n34"; fit = m2;
  } else if (m1 && p10 != null && p10 < ALPHA) {
    chosen = "loc-n34"; fit = m1;
  } else {
    chosen = "stationary"; fit = m0;
  }
  return { model: chosen, fit, cascade };
}

// ──────────────────────────────────────────────────────────────────────────
// 3. GPD temperature cascade
//    Threshold:    seasonal harmonics (data-driven) + LINEAR TIME trend
//    Declustering: Ferro–Segers intervals on raw exceedances (pre-fit)
//    σ cascade:    stationary → +σ-linear(N34)   df = 1.
//    Single nested step ⇒ vs-base LRT (df=1) is identical to step-vs-previous.
// ──────────────────────────────────────────────────────────────────────────
function _selectGpdTemp(daily) {
  const ninoCache = {};
  const dailyForFit = daily.map((row) => {
    if (ninoCache[row.year] == null) ninoCache[row.year] = window.nino34Annual(row.year);
    return { year: row.year, doy: row.doy, value: row.tmax, nino: ninoCache[row.year] };
  });
  const harmonics = window.pickFourierHarmonics(dailyForFit);
  const thrFit = window.seasonalTimeThreshold(dailyForFit, harmonics, 0.99);
  const N = daily.length;
  const vals = new Float64Array(N);
  const us = new Float64Array(N);
  const covs = new Float64Array(N); // σ-covariate = N34
  const years = new Int32Array(N);
  const exceedIdx = [];
  for (let i = 0; i < N; i++) {
    const r = daily[i];
    vals[i] = r.tmax;
    us[i] = thrFit.eval(r.doy, r.year);
    covs[i] = ninoCache[r.year];
    years[i] = r.year;
    if (r.tmax > us[i]) exceedIdx.push(i);
  }
  const dec = window.ferroSegersDecluster(exceedIdx, vals, us, covs);
  const m0 = window.fitGpd(dec.excess);
  const m1 = (dec.excess.length >= 12) ? window.fitGpdScaleNS(dec.excess, dec.cov) : null;
  const cascade = [];
  cascade.push({ name: "stationary σ", ll: m0?.ll, k: m0?.k ?? 2,
                 lrtP: null, lrtPvsBase: null });
  if (m1) {
    const p = window.lrtPValue(m1.ll, m0.ll, 1);
    cascade.push({ name: "+σ-linear(N34)", ll: m1.ll, k: m1.k,
                   lrtP: p, lrtPvsBase: p });
  }
  let chosen, fit;
  if (m1 && cascade[1].lrtP != null && cascade[1].lrtP < ALPHA) {
    chosen = "scale-n34"; fit = m1;
  } else {
    chosen = "stationary"; fit = m0 || { sigma: 1, xi: 0, ll: 0, aic: 0 };
  }
  const exceedances = exceedIdx.map((j) => ({
    year: daily[j].year, doy: daily[j].doy, tmax: daily[j].tmax,
    threshold: +us[j].toFixed(2), excess: +(vals[j] - us[j]).toFixed(2),
    nino: covs[j],
  }));
  return {
    model: chosen, fit, cascade, harmonics,
    thrFit, daily, dailyForFit,
    exceedances, exceedIdx,
    dec, thetaFS: dec.theta, K: dec.K, ninoCache,
  };
}

// ──────────────────────────────────────────────────────────────────────────
// 4. GPD rainfall cascade
//    Threshold:    seasonal harmonics + LINEAR N34
//    Declustering: Ferro–Segers intervals (pre-fit)
//    σ cascade:    stationary → +σ-linear(N34). Single nested step.
// ──────────────────────────────────────────────────────────────────────────
function _selectGpdRain(daily) {
  const ninoCache = {};
  const dailyForFit = daily.map((row) => {
    if (ninoCache[row.year] == null) ninoCache[row.year] = window.nino34Annual(row.year);
    return { year: row.year, doy: row.doy, value: row.rain, nino: ninoCache[row.year] };
  });
  const harmonics = window.pickFourierHarmonics(dailyForFit);
  const thrFit = window.seasonalEnsoThreshold(dailyForFit, harmonics, 0.95);
  const N = daily.length;
  const vals = new Float64Array(N);
  const us = new Float64Array(N);
  const covs = new Float64Array(N);
  const exceedIdx = [];
  for (let i = 0; i < N; i++) {
    const r = daily[i];
    vals[i] = r.rain;
    us[i] = thrFit.eval(r.doy, ninoCache[r.year]);
    covs[i] = ninoCache[r.year];
    if (r.rain > us[i]) exceedIdx.push(i);
  }
  const dec = window.ferroSegersDecluster(exceedIdx, vals, us, covs);
  const m0 = window.fitGpd(dec.excess);
  const m1 = (dec.excess.length >= 12) ? window.fitGpdScaleNS(dec.excess, dec.cov) : null;
  const cascade = [];
  cascade.push({ name: "stationary σ", ll: m0?.ll, k: m0?.k ?? 2,
                 lrtP: null, lrtPvsBase: null });
  if (m1) {
    const p = window.lrtPValue(m1.ll, m0.ll, 1);
    cascade.push({ name: "+σ-linear(N34)", ll: m1.ll, k: m1.k,
                   lrtP: p, lrtPvsBase: p });
  }
  let chosen, fit;
  if (m1 && cascade[1].lrtP != null && cascade[1].lrtP < ALPHA) {
    chosen = "scale-n34"; fit = m1;
  } else {
    chosen = "stationary"; fit = m0 || { sigma: 1, xi: 0.1, ll: 0, aic: 0 };
  }
  const exceedances = exceedIdx.map((j) => ({
    year: daily[j].year, doy: daily[j].doy, rain: daily[j].rain,
    threshold: +us[j].toFixed(2), excess: +(vals[j] - us[j]).toFixed(2),
    nino: covs[j],
  }));
  return {
    model: chosen, fit, cascade, harmonics,
    thrFit, daily, dailyForFit,
    exceedances, exceedIdx,
    dec, thetaFS: dec.theta, K: dec.K, ninoCache,
  };
}

// ══════════════════════════════════════════════════════════════════════════
// Mixed-distribution return levels for nonstationary GEV fits
// --------------------------------------------------------------------------
// Mirrors fit-check.py::mixed_dist_return_levels. Under nonstationarity the
// per-year GEV shifts, so a "T-year return level" can't be read off a single
// quantile curve. The generalised return level z_T solves
//
//     Σ_{i ∈ window}  (1 − F_i(z_T))  =  1
//
// for the window [CURRENT_YEAR − T + 1, CURRENT_YEAR]. Observed N34 is used
// where the window overlaps the historical record; for years past the record
// N34 is bootstrap-resampled with replacement from the observed series (one
// independent draw per future year per replicate). The summary returns the
// median (central), mean, and 2.5 / 97.5 percentiles of z_T across reps.
// ══════════════════════════════════════════════════════════════════════════

// Build {year → annual N34} from window.AU_NINO34.anom (which the bundle
// loader populates at app start). Empty object if the bundle isn't loaded.
function _observedN34Annual() {
  const out = {};
  const bundle = (typeof window !== "undefined") ? window.AU_NINO34 : null;
  if (!bundle || !bundle.anom) return out;
  for (const yStr of Object.keys(bundle.anom)) {
    const row = bundle.anom[yStr];
    if (!Array.isArray(row)) continue;
    let s = 0, n = 0;
    for (const v of row) {
      if (v != null && Number.isFinite(v)) { s += v; n += 1; }
    }
    if (n > 0) out[+yStr] = s / n;
  }
  return out;
}

// Mulberry32 — small, fast, decent-quality seeded PRNG. Keeps bootstrap
// reproducible within a single panel-open (each call seeds fresh).
function _mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Scalar GEV CDF. Outside support: 0 below the lower endpoint (xi>0) or
// 1 above the upper endpoint (xi<0).
function _gevCdfScalar(z, mu, sigma, xi) {
  if (sigma <= 0) return 0;
  const t = (z - mu) / sigma;
  if (Math.abs(xi) < 1e-9) return Math.exp(-Math.exp(-t));
  const a = 1 + xi * t;
  if (a <= 0) return xi > 0 ? 0 : 1;
  return Math.exp(-Math.pow(a, -1 / xi));
}

// (mu_y, sigma_y, xi) for a single window year under the chosen GEV model.
function _yearParamsGev(model, fit, year, yearRef, n34) {
  const xi = fit.xi ?? 0;
  if (model === "stationary") {
    return [fit.mu ?? 0, fit.sigma ?? 1, xi];
  }
  if (model === "loc-trend") {
    return [(fit.mu0 ?? 0) + (fit.mu1 ?? 0) * (year - yearRef),
            fit.sigma ?? 1, xi];
  }
  if (model === "loc-n34") {
    return [(fit.mu0 ?? 0) + (fit.mu1 ?? 0) * n34,
            fit.sigma ?? 1, xi];
  }
  if (model === "loc-trend+scale-n34") {
    const mu = (fit.mu0 ?? 0) + (fit.mu1 ?? 0) * (year - yearRef);
    const sigma = Math.exp((fit.s0 ?? 0) + (fit.s1 ?? 0) * n34);
    return [mu, sigma, xi];
  }
  if (model === "loc-n34+scale-n34") {
    const mu = (fit.mu0 ?? 0) + (fit.mu1 ?? 0) * n34;
    const sigma = Math.exp((fit.s0 ?? 0) + (fit.s1 ?? 0) * n34);
    return [mu, sigma, xi];
  }
  return [fit.mu ?? 0, fit.sigma ?? 1, xi];
}

// Bisection root-finder for Σ (1 − F_i(z)) = target. Bracket expands until
// a sign change is found. Returns NaN on failure (rare; only degenerate fits).
function _solveMixedZ(params, target) {
  if (!params.length) return NaN;
  const g = (z) => {
    let s = 0;
    for (const [mu, sigma, xi] of params) s += 1 - _gevCdfScalar(z, mu, sigma, xi);
    return s - target;
  };
  let mus = params.map((p) => p[0]);
  let sigmas = params.map((p) => Math.max(p[1], 1e-6));
  const smax = Math.max(...sigmas);
  let lo = Math.min(...mus) - 50 * smax;
  let hi = Math.max(...mus) + 200 * smax;
  let glo = g(lo), ghi = g(hi);
  for (let tries = 0; tries < 20 && glo * ghi > 0; tries++) {
    if (glo <= 0) { lo -= 50 * smax; glo = g(lo); }
    if (ghi >= 0) { hi += 50 * smax; ghi = g(hi); }
  }
  if (glo * ghi > 0) return NaN;
  for (let it = 0; it < 80; it++) {
    const mid = 0.5 * (lo + hi);
    const gm = g(mid);
    if (gm === 0 || (hi - lo) < 1e-6 * (1 + Math.abs(mid))) return mid;
    if (gm * glo < 0) { hi = mid; ghi = gm; }
    else              { lo = mid; glo = gm; }
  }
  return 0.5 * (lo + hi);
}

// Public API: full mixed-distribution z_T summary for a nonstationary GEV
// fit. Returns null for stationary fits (the calendar-year return-level
// curve already conveys the right interpretation).
function _mixedDistReturnLevels(model, fit, yearRef, opts) {
  if (model === "stationary" || !fit) return null;
  const currentYear = (opts && opts.currentYear) || CURRENT_YEAR;
  const T_targets   = (opts && opts.T_targets)   || RL_TARGETS;
  const B           = (opts && opts.B)           || RL_BOOTSTRAP_B;
  const seed        = (opts && opts.seed)        || RL_BOOTSTRAP_SEED;

  const n34History = _observedN34Annual();
  const observedYears = Object.keys(n34History).map((y) => +y).sort((a, b) => a - b);
  if (!observedYears.length) return null;
  const obsN34 = observedYears.map((y) => n34History[y]);
  const lastObsYear = observedYears[observedYears.length - 1];
  const yrRef = (yearRef == null) ? currentYear : yearRef;
  const rng = _mulberry32(seed);

  const values = {};
  for (const T of T_targets) {
    const window_ = [];
    for (let y = currentYear - T + 1; y <= currentYear; y++) window_.push(y);
    const observedPart = window_
      .filter((y) => n34History[y] !== undefined)
      .map((y) => [y, n34History[y]]);
    const futurePart = window_.filter((y) => n34History[y] === undefined);

    // Deterministic case: every window year has an observed N34.
    if (futurePart.length === 0) {
      const params = observedPart.map(([y, n]) =>
        _yearParamsGev(model, fit, y, yrRef, n));
      const z = _solveMixedZ(params, 1.0);
      if (Number.isFinite(z)) {
        values[T] = { central: z, mean: z, p025: z, p975: z,
                      B_eff: 1, deterministic: true };
      } else {
        values[T] = { central: null, mean: null, p025: null, p975: null,
                      B_eff: 0, deterministic: true };
      }
      continue;
    }

    // Bootstrap N34 for future-in-window years and recompute z each draw.
    const observedParams = observedPart.map(([y, n]) =>
      _yearParamsGev(model, fit, y, yrRef, n));
    const zSamples = [];
    for (let b = 0; b < B; b++) {
      const params = observedParams.slice();
      for (let k = 0; k < futurePart.length; k++) {
        const draw = obsN34[Math.floor(rng() * obsN34.length)];
        params.push(_yearParamsGev(model, fit, futurePart[k], yrRef, draw));
      }
      const z = _solveMixedZ(params, 1.0);
      if (Number.isFinite(z)) zSamples.push(z);
    }
    if (!zSamples.length) {
      values[T] = { central: null, mean: null, p025: null, p975: null,
                    B_eff: 0, deterministic: false };
      continue;
    }
    zSamples.sort((a, b) => a - b);
    const n = zSamples.length;
    const pct = (p) => zSamples[Math.min(n - 1, Math.max(0, Math.floor(p * (n - 1))))];
    const mean = zSamples.reduce((a, b) => a + b, 0) / n;
    values[T] = {
      central:       zSamples[Math.floor(n / 2)],
      mean,
      p025:          pct(0.025),
      p975:          pct(0.975),
      B_eff:         n,
      deterministic: false,
    };
  }

  return {
    method:         "mixed_distribution_expected_count",
    anchorYear:     currentYear,
    T_targets:      T_targets.slice(),
    B,
    n34RecordEnd:   lastObsYear,
    values,
  };
}

// KS/AD goodness-of-fit flag at α=ALPHA. Mirrors fit-check.py::gof_flag —
// surfaced via _packGev / _packGpd so consumers (the app, downstream
// tooling) can read a single decision without re-checking p-values.
function _gofFlag(ks, ad) {
  const ksFail = !!(ks && ks.p != null && ks.p < ALPHA);
  const adFail = !!(ad && ad.p != null && ad.p < ALPHA);
  const parts = [];
  if (ksFail) parts.push("ks");
  if (adFail) parts.push("ad");
  return {
    ks_fail: ksFail,
    ad_fail: adFail,
    fail:    ksFail || adFail,
    fail_reason: parts.join("+"),
    alpha:   ALPHA,
  };
}

// ══════════════════════════════════════════════════════════════════════════
// Pack helpers — translate cascade results into the shape the panels read.
// ══════════════════════════════════════════════════════════════════════════

function _packGev(sel, kind /* "temp" | "rain" */, station, history) {
  const { fit, cascade, model, yearRef } = sel;
  const sigma = fit.sigma;
  const xi = fit.xi;

  const isNS = model !== "stationary";

  // Return levels:
  //   stationary  → original GEV(T) read off the single fitted curve
  //                 (this IS valid in calendar years for stationary fits)
  //   nonstationary → mixed-distribution z_T anchored on CURRENT_YEAR,
  //                   with bootstrap-CI'd central value (rl). p025/p975
  //                   are exposed alongside for the display layer.
  let returnLevels;
  let returnLevelsMixed = null;
  const muRef = isNS ? (fit.mu0 ?? 0) : (fit.mu ?? 0);
  if (!isNS) {
    returnLevels = RL_TARGETS.map((T) => {
      const rl = window.gevReturnLevel(T, muRef, sigma, xi);
      return { T, rl: kind === "temp" ? +rl.toFixed(2) : +rl.toFixed(1) };
    });
  } else {
    returnLevelsMixed = _mixedDistReturnLevels(model, fit, yearRef, {});
    returnLevels = RL_TARGETS.map((T) => {
      const entry = returnLevelsMixed && returnLevelsMixed.values[T];
      const rl = entry && entry.central != null
        ? entry.central
        : window.gevReturnLevel(T, muRef, sigma, xi);
      const out = { T, rl: kind === "temp" ? +rl.toFixed(2) : +rl.toFixed(1) };
      if (entry && entry.p025 != null) {
        out.p025 = +entry.p025.toFixed(kind === "temp" ? 2 : 1);
        out.p975 = +entry.p975.toFixed(kind === "temp" ? 2 : 1);
        out.deterministic = entry.deterministic;
      }
      return out;
    });
  }

  let dataForPit;
  if (kind === "temp") {
    dataForPit = history.map((h) => ({
      value: h.tmax,
      muCov: h.year - yearRef,
      sigmaCov: window.nino34Annual(h.year),
      cov: h.year - yearRef,
    }));
  } else {
    const c = history.map((h) => window.nino34Annual(h.year));
    dataForPit = history.map((h, i) => ({
      value: h.rmax, muCov: c[i], sigmaCov: c[i], cov: c[i], year: h.year,
    }));
  }
  let u;
  if (model === "stationary") {
    u = dataForPit.map((d) => window.gevCdf(d.value, fit.mu, fit.sigma, fit.xi));
  } else if (fit.s0 == null) {
    u = dataForPit.map((d) =>
      window.gevCdf(d.value, fit.mu0 + fit.mu1 * d.muCov, fit.sigma, fit.xi)
    );
  } else {
    u = window.gevPITLocScale(dataForPit, fit);
  }
  const ks = u.length > 1 ? window.ksTest(u) : { stat: 0, p: 1 };
  const ad = u.length > 1 ? window.andersonDarling(u) : { stat: 0, p: 1 };
  const gofFlag = _gofFlag(ks, ad);

  const ns = isNS ? {
    mu0: fit.mu0,
    mu1: fit.mu1 ?? 0,
    s0: fit.s0,
    s1: fit.s1,
    sigma: fit.sigma,
    xi: fit.xi,
    isNS: true,
    covName: kind === "temp" ? "year (centred)" : "Niño 3.4",
    yearRef: kind === "temp" ? yearRef : null,
    muAt: (c) => fit.mu0 + (fit.mu1 ?? 0) * c,
    ll: fit.ll, aic: fit.aic,
  } : null;

  return {
    mu: kind === "temp" ? +muRef.toFixed(2) : +muRef.toFixed(2),
    sigma: +sigma.toFixed(2),
    xi: +xi.toFixed(3),
    returnLevels,
    returnLevelsMixed, // null for stationary, full bootstrap summary otherwise
    theta: kind === "temp"
      ? (station.tempTheta ?? station.ei ?? 0.5)
      : (station.rainTheta ?? 0.5),
    model,
    cascade,
    ns,
    gofFlag,
    diag: { u, ks, ad, data: dataForPit, hist: history, gofFlag },
  };
}

function _packGpd(sel, kind /* "temp" | "rain" */, station) {
  const {
    fit, cascade, model, harmonics, thrFit, daily, dailyForFit,
    exceedances, exceedIdx, dec, thetaFS, K, ninoCache,
  } = sel;

  const sigma = fit.sigma ?? 1;
  const xi = fit.xi ?? 0;
  const isNS = (model !== "stationary") && (fit.s0 != null);

  const peaks = [];
  for (let d = 0; d < 365; d += 30) peaks.push(thrFit.eval(d, 0));
  const uPeak = Math.max(...peaks);
  const uRef = thrFit.coeffs[0]; // β₀

  const nTotal = daily.length;
  const nExceed = exceedIdx.length;
  const nClusters = K;
  const zeta = nTotal > 0 ? (nClusters / nTotal) : 0;
  const nPerYear = 365;

  const uForRL = kind === "temp" ? uRef : uPeak;
  const returnLevels = [5, 10, 20, 50, 100].map((T) => {
    const m = T * nPerYear;
    let rl;
    if (Math.abs(xi) < 1e-6) rl = uForRL + sigma * Math.log(m * zeta);
    else rl = uForRL + (sigma / xi) * (Math.pow(m * zeta, xi) - 1);
    return { T, rl: kind === "temp" ? +rl.toFixed(2) : +rl.toFixed(1) };
  });

  const u = isNS
    ? window.gpdPITScaleNS(dec.excess, dec.cov, fit)
    : window.gpdPIT(dec.excess, fit);
  const ks = dec.excess.length > 1 ? window.ksTest(u) : { stat: 0, p: 1 };
  const ad = dec.excess.length > 1 ? window.andersonDarling(u) : { stat: 0, p: 1 };
  const gofFlag = _gofFlag(ks, ad);

  return {
    threshold: +(kind === "temp" ? uRef : uPeak).toFixed(2),
    thresholdFit: thrFit,
    seasonal: thrFit,
    yearRef: thrFit.yearRef,
    harmonics,
    nExceed, nTotal,
    nClusters,
    rawNExceed: nExceed,
    zeta: +zeta.toFixed(4),
    sigma: +sigma.toFixed(2), xi: +xi.toFixed(3),
    returnLevels,
    thetaRuns: thetaFS == null ? 0.5 : +thetaFS.toFixed(2),
    thetaFS: thetaFS == null ? 0.5 : +thetaFS.toFixed(3),
    K,
    ninoByYear: ninoCache,
    exceedances,
    daily,
    cascade,
    model,
    ns: isNS ? {
      s0: fit.s0, s1: fit.s1, sigma: fit.sigma, xi: fit.xi,
      isNS: true, covName: "Niño 3.4",
    } : null,
    gofFlag,
    diag: { u, ks, ad, excesses: dec.excess, gofFlag },
  };
}

// ══════════════════════════════════════════════════════════════════════════
// Public API — wrappers the app calls. References data accessors that live
// in app/data.jsx (window.dailyTempFor, window.tempHistoryFor, etc). The
// bubble does not execute these; they are surface-only.
// ══════════════════════════════════════════════════════════════════════════

function gevFit(station) {
  const hist = window.tempHistoryFor(station);
  if (!hist.length) {
    return {
      mu: 40, sigma: 1.5, xi: 0,
      returnLevels: [], theta: station.ei,
      cascade: [], model: "stationary",
    };
  }
  const values = hist.map((h) => h.tmax);
  const years = hist.map((h) => h.year);
  const n34 = hist.map((h) => window.nino34Annual(h.year));
  const sel = _selectGevTemp(values, years, n34);
  return _packGev(sel, "temp", station, hist);
}

function rainGevFit(station) {
  const hist = window.rainAnnualMaxHistoryFor(station);
  if (!hist.length) {
    return {
      mu: 50, sigma: 20, xi: 0.1,
      returnLevels: [], theta: 0.5,
      cascade: [], model: "stationary",
    };
  }
  const values = hist.map((h) => h.rmax);
  const n34 = hist.map((h) => window.nino34Annual(h.year));
  const sel = _selectGevRain(values, n34);
  return _packGev(sel, "rain", station, hist);
}

function potFit(station) {
  const daily = window.dailyTempFor(station);
  if (!daily.length) {
    return {
      threshold: 35, thresholdFit: { coeffs: [35, 0, 0, 0], eval: () => 35, yearRef: 2010, harmonics: [1] },
      yearRef: 2010, nExceed: 0, nTotal: 0, nClusters: 0, zeta: 0,
      sigma: 1, xi: 0, returnLevels: [],
      thetaRuns: 0.5, thetaFS: 0.5, K: 0,
      exceedances: [], daily: [], harmonics: [1],
      cascade: [], model: "stationary",
      diag: { u: [], ks: { stat: 0, p: 1 }, ad: { stat: 0, p: 1 }, excesses: [] },
    };
  }
  const sel = _selectGpdTemp(daily);
  return _packGpd(sel, "temp", station);
}

function rainPotFit(station) {
  const daily = window.dailyRainFor(station);
  if (!daily.length) {
    return {
      threshold: 50, thresholdFit: { coeffs: [50, 0, 0, 0], eval: () => 50, harmonics: [1] },
      seasonal: { coeffs: [50, 0, 0, 0], eval: () => 50, harmonics: [1] },
      ninoByYear: {}, nExceed: 0, nTotal: 0, nClusters: 0, zeta: 0,
      sigma: 10, xi: 0.1, returnLevels: [],
      thetaRuns: 0.5, thetaFS: 0.5, K: 0,
      exceedances: [], daily: [], harmonics: [1],
      cascade: [], model: "stationary",
      diag: { u: [], ks: { stat: 0, p: 1 }, ad: { stat: 0, p: 1 }, excesses: [] },
    };
  }
  const sel = _selectGpdRain(daily);
  return _packGpd(sel, "rain", station);
}

function rainThetaFast(station) {
  return station.rainTheta != null ? station.rainTheta : 0.5;
}

Object.assign(window, {
  gevFit,
  potFit,
  rainGevFit,
  rainPotFit,
  rainThetaFast,
  // Cascade selectors exposed for tests / fit-check parity.
  _selectGevTemp,
  _selectGevRain,
  _selectGpdTemp,
  _selectGpdRain,
  // Mixed-distribution return-level helpers exposed so tests / inspectors
  // can call them directly without going through gevFit.
  _mixedDistReturnLevels,
  _gofFlag,
});
// === research:cascades:end ===

// App-side data-loader exports (NOT owned by the research bubble).
Object.assign(window, {
  AU_STATES: STATES,
  AU_STATIONS: STATIONS,
  AU_STATIONS_BY_STATE: STATIONS_BY_STATE,
  tempHistoryFor,
  dailyTempFor,
  dailyRainFor,
  rainAnnualMaxHistoryFor,
});
