# DAG Builder

A browser-based causal diagram (DAG) editor that exports dagitty R code.
No installation required for end users — just open in a browser:
**https://rajsubediresearch.github.io/dag-builder/**

---
[![DOI](https://zenodo.org/badge/DOI/10.5281/zenodo.20058008.svg)](https://doi.org/10.5281/zenodo.20058008)

## Quickstart (run locally)

**Requirements:** Node.js ≥ 18 — download from https://nodejs.org

```bash
# 1. Go into the project folder
cd dag-builder

# 2. Install dependencies (one time only)
npm install

# 3. Start the app
npm run dev
```

Then open http://localhost:5173 in your browser. Done.

---

## Build for sharing (optional)

To create a standalone folder you can host anywhere:

```bash
npm run build
```

This creates a `dist/` folder you can host on any static web server
(for example, drag it to **Netlify Drop** at netlify.com/drop). Opening
`dist/index.html` straight from disk will not work, because browsers block
module scripts loaded from `file://`; use `npm run preview` to test it locally.

This repository deploys automatically: every push to `main` runs
`.github/workflows/deploy.yml`, which builds the app and publishes it to
GitHub Pages.

---

## Project structure

```
dag-builder/
├── index.html          # HTML entry point
├── package.json        # Dependencies
├── vite.config.js      # Build config
├── .github/workflows/
│   └── deploy.yml      # Build + deploy to GitHub Pages on push to main
└── src/
    ├── main.jsx        # React root
    ├── App.jsx         # User interface
    └── causal.js       # Graph engine: role classification, d-separation,
                        # adjustment sets (no dependencies)
```

---

## Features

- Edge-by-edge DAG construction (From → To)
- **Declare only what you know:** Exposure, Outcome, Unmeasured (latent),
  Selection node (S) and Effect modifier. Everything else is worked out from
  the arrows relative to the exposure and outcome:
  confounder, mediator, collider (common effect), collider on a back-door path
  (e.g. M-bias), instrument (candidate), cause of exposure only, cause of
  outcome only, and descendants of the exposure or outcome
- **Conditioning boxes:** tick "Adjust" or double-click a node to condition on it;
  conditioned variables are drawn with a box (the standard notation for
  adjustment, restriction or selection). Selection nodes are always boxed
- **Adjustment analysis in the browser** for the total effect of the exposure on
  the outcome (generalised adjustment criterion):
  - lists the minimal sufficient adjustment sets (one click to use a set)
  - checks whether your current conditioning set is sufficient and explains why
    not — a mediator or other descendant of the exposure is in the set, or a
    named non-causal path is still open (including paths opened by
    conditioning on a collider)
  - says when no adjustment set exists (unmeasured confounding, or selection
    on a consequence of the exposure)
  - when no set exists, says why: unmeasured confounding, selection on a
    consequence of the exposure, or treatment–confounder feedback (time-varying
    confounding affected by earlier exposure, which needs g-methods)
- **Measurement nodes:** "+ X*" adds a measured version X* with its own error
  term (Hernán & Cole 2009). Measured covariates become unmeasured, so residual
  confounding shows up in the adjustment analysis. For a measured exposure or
  outcome the app reports differential error (e.g. recall or detection bias),
  dependent error, and whether there is bias under the null
- **Time order layout:** arranges the DAG left to right by time index taken from
  names such as `A0`, `L1`, `Y2` (or by causal order when names have no index),
  and labels time-varying confounders affected by earlier exposure
- **Examples menu:** confounding, mediation, M-bias, selection bias, unmeasured
  confounding, recall bias and time-varying confounding
- Warnings: reverse causation (Outcome → Exposure), arrows out of a selection
  node, cycles, self-loops, a variable declared with two roles, and names that
  collide once converted to R identifiers
- Live rendering with a size-aware layout; drag nodes (mouse or touch) and
  "Re-arrange" to start over
- R code export: dagitty with `exposures()`, `outcomes()`, `latents()` and
  `adjustedNodes()`, a ggplot figure with square nodes for conditioned
  variables, `adjustmentSets()`, `isAdjustmentSet()` and
  `impliedConditionalIndependencies()`
- SVG download

---

## Citation

If used in a manuscript:
- Subedi RK. (2026). DAG Builder (v2.0.0) [Software]. Zenodo. https://doi.org/10.5281/zenodo.24614786
  (all versions: https://doi.org/10.5281/zenodo.20058008)
- Tennant PWG et al. (2021). Use of directed acyclic graphs (DAGs) to identify
  confounders in applied health research: review and recommendations.
  Int J Epidemiol. 50(2):620–632.
- Hernán MA, Hernández-Díaz S, Robins JM (2004). A structural approach to
  selection bias. Epidemiology. 15(5):615–625.
- Hernán MA, Cole SR (2009). Invited commentary: causal diagrams and
  measurement bias. Am J Epidemiol. 170(8):959–962.
- Textor J et al. (2016). Robust causal inference using directed acyclic graphs:
  the R package 'dagitty'. Int J Epidemiol. 45(6):1887–1894.
