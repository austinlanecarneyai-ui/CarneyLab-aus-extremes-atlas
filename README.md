# Australian Extremes Atlas

Interactive web atlas of extreme-value statistical fits (GEV / GPD) for
Australian Bureau of Meteorology station temperature and rainfall
records. Covers 112 ACORN-SAT stations.

**Live demo:** _(GitHub Pages URL will appear here after first deploy — typically `https://<username>.github.io/<repo-name>/`)_

This repository contains the **deploy build** of the atlas — a static
single-page app served by GitHub Pages. The full source tree
(preprocessing scripts, raw data ingestion, statistical research bubble,
test suite, change log) lives elsewhere and is not required to run the
demo.

---

## Quick start (local preview)

The app is fully static — no build step, no server. To preview locally:

```bash
cd app
python -m http.server 8000
# open http://localhost:8000/
```

Any static web server works; the only requirement is that `.jsx` files
are served (their MIME type does not matter, because Babel Standalone
reads the script content directly).

---

## What's in here

```
app/                       # everything that gets served (~142 MB)
  index.html               # single entry point
  *.jsx                    # React components, transpiled in-browser by Babel
  au-states.geojson        # state boundaries
  data/
    stations.json          # 112-station index
    nino34.json            # Niño 3.4 annual anomalies (CPC 1991-2020 climatology)
    temp/*.json            # per-station daily Tmax + annual maxima
    rain/*.json            # per-station daily rain + annual maxima
.github/workflows/pages.yml   # auto-deploys app/ to GitHub Pages on push to main
.nojekyll                  # tells GitHub Pages not to run Jekyll
```

---

## Statistical methods

The atlas fits both stationary and non-stationary extreme-value models:

- **GEV** on annual maxima of daily maximum temperature and daily
  rainfall — fitted as stationary, year-trend in location, and Niño 3.4
  covariate in location and/or scale. Selection uses a forward LRT
  cascade at α = 0.05 with accumulated degrees of freedom against the
  stationary base.
- **GPD** on declustered daily peaks-over-threshold with a 98th-percentile
  threshold — seasonal Fourier in rate and shape; Niño 3.4 in scale.
- **Goodness-of-fit:** Kolmogorov-Smirnov and Anderson-Darling on PIT
  residuals (Uniform known-parameter null, Marsaglia & Marsaglia 2004).
- **Return levels:** non-stationary plug-in at today's covariate on the
  Overview tab; bootstrap mixed-distribution summary exposed for the
  Statistics tab.

Block-maxima respect the "any-missing → block-missing" contract from
Coles (2001 §3): any calendar year containing even one missing day is
dropped before fitting.

---

## How to cite

If you use this atlas in academic work, please cite via Zenodo:

> _Replace this block with the Zenodo DOI block after the first GitHub
> release. The Zenodo–GitHub integration auto-mints a DOI on each tagged
> release; the BibTeX/RIS block from the Zenodo record goes here._

Suggested citation skeleton (until the DOI is minted):

```
McVeigh, _Author Name_. (2026). Australian Extremes Atlas (v1.0.0)
[Software]. Available at https://github.com/<owner>/<repo>
```

---

## Data sources

- Daily temperature and rainfall: Australian Bureau of Meteorology
  (ACORN-SAT homogenised stations).
- Niño 3.4 SST index: NOAA Climate Prediction Center, ERSSTv5.
- State boundaries: derived from Australian Bureau of Statistics
  (ABS) ASGS digital boundary files.

Raw inputs are not redistributed in this repository; the preprocessing
scripts that turn raw BoM/CPC files into `app/data/*.json` live in the
separate development tree.

---

## License

- **Code** — GNU Affero General Public License v3.0 (AGPL-3.0). See
  [`LICENSE`](./LICENSE). Anyone who uses or hosts a modified version
  of this code (including as a web service) must publish their
  modifications under the same licence and preserve attribution.
- **Processed data** under `app/data/` — Creative Commons Attribution
  4.0 International (CC-BY-4.0). See
  [`app/data/LICENSE`](./app/data/LICENSE). Free to use and redistribute
  with attribution.
- **Raw inputs** (Australian Bureau of Meteorology daily station files;
  NOAA CPC Niño 3.4 index; ABS state boundaries) — not redistributed in
  this repository; retain their original licences and terms.

If you fork or extend this atlas, please cite the Zenodo DOI (see
"How to cite" above).

---

## Acknowledgements

Built with React 18 (UMD CDN) and Babel Standalone. No bundler. The
atlas is deliberately small-footprint and reproducible — the entire
client side runs from static files served over HTTPS.
