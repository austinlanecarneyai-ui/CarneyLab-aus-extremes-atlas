// Atlas design tokens — Australia Weather Stations hi-fi product.
// Confident editorial palette: deep navy ink on cream, with a real
// diverging θ ramp (teal → amber → red) so dots carry meaning by color.

window.SCI_TOKENS = {
  // Surfaces — cream paper, white inset, navy ink
  bgCanvas:    "#efeae0",   // warm cream — the page
  bgPanel:     "#ffffff",   // bright panels (rail, detail)
  bgPanelAlt:  "#faf6ec",   // tinted alt panels
  bgInset:     "#e9e3d4",
  bgMap:       "#f5efe1",   // map paper
  bgOcean:     "#dde7ec",   // ocean fill — cool pale
  bgOceanDeep: "#c9d6dd",
  rule:        "#dcd4c0",
  ruleSoft:    "#e7e1d0",
  ruleStrong:  "#bdb39a",

  // Ink — deep navy instead of warm black; reads as institutional + modern
  ink:         "#0e1f33",
  inkMid:      "#3c4a5e",
  inkSoft:     "#6f7a8b",
  inkFaint:    "#a6adb9",

  // Brand accent — a confident product red, used sparingly
  hot:         "#b53a25",
  hotSoft:     "#d97757",
  hotWash:     "rgba(181,58,37,0.08)",
  cold:        "#1f5a7a",
  coldWash:    "rgba(31,90,122,0.08)",

  // Diverging θ ramp — clustered (low θ, alarming) → independent (high θ, calm)
  // Six stops: red → orange → amber → cream → teal → deep teal
  theta: {
    s00: "#a8312a", // θ ≤ 0.20 — extreme clustering
    s20: "#cf5d2c", // θ ≈ 0.30
    s40: "#e69245", // θ ≈ 0.45
    s60: "#d8b56a", // θ ≈ 0.60
    s80: "#5a9aa1", // θ ≈ 0.75
    s100:"#2a6c7a", // θ ≥ 0.90 — fully independent
  },

  // Status / signal colors
  ok:          "#2f7a4d",
  okSoft:      "#cfe3d6",
  warn:        "#c47b1a",
  live:        "#2f9e62",   // "live" pulse green
  liveSoft:    "rgba(47,158,98,0.18)",

  // Chart neutrals
  axisInk:     "#1a2b3f",
  gridSoft:    "#e7e1d0",

  // Elevation — used sparingly
  shadowSm:    "0 1px 2px rgba(14,31,51,0.06), 0 1px 1px rgba(14,31,51,0.04)",
  shadowMd:    "0 4px 14px rgba(14,31,51,0.08), 0 1px 3px rgba(14,31,51,0.05)",

  // Typography
  serif:       "'Source Serif 4', 'Source Serif Pro', Georgia, serif",
  sans:        "'IBM Plex Sans', -apple-system, system-ui, sans-serif",
  mono:        "'IBM Plex Mono', ui-monospace, Menlo, monospace",
};

// Map a θ ∈ [0,1] to a color from the diverging ramp.
window.thetaColor = function (theta) {
  const T = window.SCI_TOKENS.theta;
  const t = Math.max(0, Math.min(1, theta));
  if (t < 0.2)  return T.s00;
  if (t < 0.35) return T.s20;
  if (t < 0.5)  return T.s40;
  if (t < 0.65) return T.s60;
  if (t < 0.85) return T.s80;
  return T.s100;
};
