// Causal-graph engine for DAG Builder.
// Pure functions: no React. All node sets are plain arrays or Sets of node names.

export function makeGraph(nodes, links) {
  const ch = {}, pa = {};
  nodes.forEach(n => { ch[n] = []; pa[n] = []; });
  links.forEach(({ from, to }) => {
    if (!(from in ch) || !(to in ch)) return;
    ch[from].push(to);
    pa[to].push(from);
  });
  return { nodes, ch, pa };
}

// Nodes reachable from `start` by following `step` (parents or children).
// `start` nodes are included. Nodes in `removed` are never entered.
function reach(start, step, removed = new Set()) {
  const seen = new Set();
  const stack = [...start];
  while (stack.length) {
    const v = stack.pop();
    if (seen.has(v)) continue;
    seen.add(v);
    for (const w of step(v)) if (!seen.has(w) && !removed.has(w)) stack.push(w);
  }
  return seen;
}

export const ancestors   = (G, S, removed) => reach(S, v => G.pa[v] || [], removed);
export const descendants = (G, S, removed) => reach(S, v => G.ch[v] || [], removed);

// d-connection via the "reachable" (Bayes-ball) algorithm.
// True if some node in Y is d-connected to some node in X given Z.
export function dConnected(G, X, Y, Z) {
  const Zs = new Set(Z), Ys = new Set(Y);
  const anZ = ancestors(G, [...Zs]);
  const visited = new Set();
  // dir "up": arrived from a child (moving against arrows); "down": arrived from a parent
  const stack = [...X].map(x => [x, "up"]);
  while (stack.length) {
    const [v, dir] = stack.pop();
    const key = v + "\u0000" + dir;
    if (visited.has(key)) continue;
    visited.add(key);
    if (!Zs.has(v) && Ys.has(v)) return true;
    if (dir === "up" && !Zs.has(v)) {
      G.pa[v].forEach(p => stack.push([p, "up"]));
      G.ch[v].forEach(c => stack.push([c, "down"]));
    } else if (dir === "down") {
      if (!Zs.has(v)) G.ch[v].forEach(c => stack.push([c, "down"]));
      if (anZ.has(v)) G.pa[v].forEach(p => stack.push([p, "up"]));   // collider opened by conditioning
    }
  }
  return false;
}

// Structural set-up for the total effect of X on Y
// (generalised adjustment criterion; Shpitser et al. 2010, Perković et al. 2018).
export function effectStructure(G, X, Y) {
  const Xs = new Set(X);
  const deX = descendants(G, X);
  const anYnoX = ancestors(G, Y, Xs);
  // nodes on proper causal paths X -> ... -> Y (excluding X, including Y)
  const cn = [...deX].filter(v => !Xs.has(v) && anYnoX.has(v));
  const forbidden = new Set([...descendants(G, cn), ...X]);
  // proper back-door graph: drop the first edge of every proper causal path
  const cnSet = new Set(cn);
  const ch = {}, pa = {};
  G.nodes.forEach(n => { ch[n] = []; pa[n] = []; });
  G.nodes.forEach(a => G.ch[a].forEach(b => {
    if (Xs.has(a) && cnSet.has(b)) return;
    ch[a].push(b); pa[b].push(a);
  }));
  const pbd = { nodes: G.nodes, ch, pa };
  return { cn, forbidden, pbd, hasCausalPath: cn.length > 0 };
}

export function isValidAdjustment(G, X, Y, Z, struct = effectStructure(G, X, Y)) {
  if ([...Z].some(z => struct.forbidden.has(z))) return false;
  return !dConnected(struct.pbd, X, Y, Z);
}

// Enumerate minimal sufficient adjustment sets drawn from observed, non-forbidden nodes.
// `forced` nodes (e.g. selection nodes) are in every set because the data are already conditioned on them.
export function minimalAdjustmentSets(G, X, Y, { latent = new Set(), forced = [], maxCandidates = 16 } = {}) {
  const struct = effectStructure(G, X, Y);
  const fixed = [...new Set(forced)];
  if (fixed.some(f => struct.forbidden.has(f))) return { sets: [], blockedByForced: true, tooMany: false };
  const Xs = new Set(X), Ys = new Set(Y), F = new Set(fixed);
  const cand = G.nodes.filter(v => !Xs.has(v) && !Ys.has(v) && !latent.has(v) && !F.has(v) && !struct.forbidden.has(v));
  if (cand.length > maxCandidates) return { sets: null, blockedByForced: false, tooMany: true };

  const found = [];
  // subsets in order of size so that the first valid ones are minimal
  const bySize = Array.from({ length: cand.length + 1 }, () => []);
  for (let mask = 0; mask < (1 << cand.length); mask++) {
    let c = 0, m = mask; while (m) { c += m & 1; m >>= 1; }
    bySize[c].push(mask);
  }
  for (const masks of bySize) {
    for (const mask of masks) {
      if (found.some(f => (f & mask) === f)) continue;          // superset of a minimal set
      const Z = [...fixed, ...cand.filter((_, i) => mask & (1 << i))];
      if (isValidAdjustment(G, X, Y, Z, struct)) found.push(mask);
    }
  }
  return {
    sets: found.map(mask => cand.filter((_, i) => mask & (1 << i))),
    forced: fixed, blockedByForced: false, tooMany: false,
  };
}

// Find one open non-causal path between X and Y given Z (for explanations). Returns
// an array of tokens like ["A", "←", "L", "→", "Y"], or null.
export function findOpenPath(G, X, Y, Z, { maxSteps = 20000 } = {}) {
  const Zs = new Set(Z), Xs = new Set(X), Ys = new Set(Y);
  const anZ = ancestors(G, [...Zs]);
  const nbrs = v => [...G.pa[v].map(p => [p, "←"]), ...G.ch[v].map(c => [c, "→"])];
  let steps = 0, result = null;
  const dfs = (path, arrows) => {
    if (result || ++steps > maxSteps) return;
    const v = path[path.length - 1];
    for (const [w, arrow] of nbrs(v)) {
      if (path.includes(w) || (Xs.has(w))) continue;
      // check whether v (interior) blocks, now that we know both of its edges
      if (path.length >= 2) {
        const into = arrows[arrows.length - 1] === "→" && arrow === "←";   // a → v ← w
        const open = into ? anZ.has(v) : !Zs.has(v);
        if (!open) continue;
      }
      if (Ys.has(w)) {
        const toks = [];
        [...path, w].forEach((n, i) => { if (i) toks.push([...arrows, arrow][i - 1]); toks.push(n); });
        result = toks; return;
      }
      dfs([...path, w], [...arrows, arrow]);
      if (result) return;
    }
  };
  for (const x of X) { dfs([x], []); if (result) break; }
  return result;
}

export const STRUCT_ROLES = {
  exposure:   { label: "Exposure",                 fill: "#DBEAFE", stroke: "#2563EB", text: "#1E3A8A" },
  outcome:    { label: "Outcome",                  fill: "#D1FAE5", stroke: "#059669", text: "#064E3B" },
  confounder: { label: "Confounder",               fill: "#FEE2E2", stroke: "#DC2626", text: "#7F1D1D" },
  mediator:   { label: "Mediator",                 fill: "#EDE9FE", stroke: "#7C3AED", text: "#3B0764" },
  tvConfounder:{ label: "Time-varying confounder (affected by earlier exposure)", fill: "#FDF4FF", stroke: "#C026D3", text: "#701A75" },
  collider:   { label: "Collider (common effect)", fill: "#F3F4F6", stroke: "#4B5563", text: "#1F2937" },
  instrument: { label: "Instrument (candidate)",   fill: "#F0FDF4", stroke: "#15803D", text: "#14532D" },
  ancExposure:{ label: "Cause of exposure only",   fill: "#EFF6FF", stroke: "#60A5FA", text: "#1E3A8A" },
  ancOutcome: { label: "Cause of outcome only",    fill: "#ECFEFF", stroke: "#0891B2", text: "#164E63" },
  descExposure:{ label: "Descendant of exposure",  fill: "#F5F3FF", stroke: "#A78BFA", text: "#4C1D95" },
  descOutcome:{ label: "Descendant of outcome",    fill: "#F0FDFA", stroke: "#2DD4BF", text: "#134E4A" },
  bdCollider: { label: "Collider on a back-door path", fill: "#FFF7ED", stroke: "#C2410C", text: "#7C2D12" },
  other:      { label: "Not a cause of exposure or outcome", fill: "#FFFFFF", stroke: "#9CA3AF", text: "#374151" },
  unclassified:{ label: "Not classified",          fill: "#FFFFFF", stroke: "#9CA3AF", text: "#374151" },
};

// Classify every node relative to the exposure set X and outcome set Y.
export function classify(G, X, Y) {
  const out = {};
  if (!X.length || !Y.length) {
    G.nodes.forEach(v => { out[v] = X.includes(v) ? "exposure" : Y.includes(v) ? "outcome" : "unclassified"; });
    return out;
  }
  const Xs = new Set(X), Ys = new Set(Y);
  const anX = ancestors(G, X), deX = descendants(G, X), deY = descendants(G, Y);
  const anYnoX = ancestors(G, Y, Xs);
  // graph with the exposure nodes deleted, to test instrument candidates
  const keep = G.nodes.filter(v => !Xs.has(v));
  const GnoX = makeGraph(keep, keep.flatMap(a => G.ch[a].filter(b => !Xs.has(b)).map(b => ({ from: a, to: b }))));
  G.nodes.forEach(v => {
    if (Xs.has(v)) out[v] = "exposure";
    else if (Ys.has(v)) out[v] = "outcome";
    else if (deX.has(v) && anYnoX.has(v)) out[v] = anX.has(v) ? "tvConfounder" : "mediator";
    else if (deX.has(v) && deY.has(v)) out[v] = "collider";
    else if (deY.has(v)) out[v] = "descOutcome";
    else if (deX.has(v)) out[v] = "descExposure";
    else if (anX.has(v) && anYnoX.has(v)) out[v] = "confounder";
    else if (anX.has(v)) out[v] = dConnected(GnoX, [v], Y.filter(y => !Xs.has(y)), []) ? "ancExposure" : "instrument";
    else if (anYnoX.has(v)) out[v] = "ancOutcome";
    else out[v] = "other";
  });
  // A non-ancestor that opens a path when conditioned on is a collider on a back-door path (e.g. M-bias).
  const { pbd } = effectStructure(G, X, Y);
  const baseOpen = dConnected(pbd, X, Y, []);
  G.nodes.forEach(v => {
    if (out[v] === "other" && !baseOpen && dConnected(pbd, X, Y, [v])) out[v] = "bdCollider";
  });
  return out;
}

// Why no adjustment set exists. "latent": an unmeasured variable would have to be adjusted for.
// "feedback": a variable that must be adjusted for is itself affected by the exposure (e.g.
// time-varying confounding affected by earlier treatment) — g-methods are needed.
export function noAdjustmentReason(G, X, Y, { latent = new Set(), forced = [] } = {}) {
  const withLatent = minimalAdjustmentSets(G, X, Y, { latent: new Set(), forced });
  if (withLatent.sets && withLatent.sets.length > 0) return "latent";
  const struct = effectStructure(G, X, Y);
  const Xs = new Set(X), Ys = new Set(Y);
  const everything = G.nodes.filter(v => !Xs.has(v) && !Ys.has(v));
  if (!dConnected(struct.pbd, X, Y, everything)) return "feedback";
  return "other";
}

// The variable a measured node measures: "A*" measures "A" if A is its parent; otherwise its
// first parent that is not an unmeasured error term.
export function trueOf(G, m, declared) {
  const base = m.replace(/\*+$/, "").trim();
  if (base !== m && G.pa[m].includes(base)) return base;
  return G.pa[m].find(p => declared[p] !== "unmeasured") || G.pa[m][0] || null;
}

// Measurement-bias diagnostics (Hernán & Cole 2009; VanderWeele & Hernán 2012).
export function measurementReport(G, X, Y, declared, Z = []) {
  const measured = G.nodes.filter(n => declared[n] === "measured");
  if (!measured.length) return null;
  const Xs = new Set(X), Ys = new Set(Y);
  const items = measured.map(m => ({ m, t: trueOf(G, m, declared) }));
  const expM = items.filter(i => Xs.has(i.t));
  const outM = items.filter(i => Ys.has(i.t));
  const covM = items.filter(i => !Xs.has(i.t) && !Ys.has(i.t));
  const notes = [];

  expM.forEach(({ m, t }) => {
    const anc = ancestors(G, [m], new Set([t]));
    const diff = Y.filter(y => anc.has(y));
    notes.push(diff.length
      ? { kind: "bad", text: `${m} is differential: the outcome (${diff.join(", ")}) affects how the exposure is measured, as in recall bias.` }
      : { kind: "ok",  text: `${m} is nondifferential with respect to the outcome.` });
  });
  outM.forEach(({ m, t }) => {
    const anc = ancestors(G, [m], new Set([t]));
    const diff = X.filter(x => anc.has(x));
    notes.push(diff.length
      ? { kind: "bad", text: `${m} is differential: the exposure (${diff.join(", ")}) affects how the outcome is measured, as in detection bias.` }
      : { kind: "ok",  text: `${m} is nondifferential with respect to the exposure.` });
  });
  expM.forEach(({ m: a }) => outM.forEach(({ m: y }) => {
    const removed = new Set([...X, ...Y]);
    const ancA = ancestors(G, [a], removed), ancY = ancestors(G, [y], removed);
    const shared = [...ancA].filter(v => v !== a && v !== y && ancY.has(v));
    if (shared.length) notes.push({ kind: "bad", text: `Errors in ${a} and ${y} are dependent: they share ${shared.join(", ")} (for example the same interview or instrument).` });
  }));
  covM.forEach(({ m, t }) => {
    if (t && declared[t] === "unmeasured")
      notes.push({ kind: "info", text: `${m} stands in for the unmeasured ${t}. Adjusting for ${m} does not fully block paths through ${t}, so expect residual confounding.` });
  });

  // Would the measured exposure and outcome be associated even if the exposure had no effect?
  let nullBias = null;
  if (X.length && Y.length) {
    const { pbd } = effectStructure(G, X, Y);
    const A = expM.length ? expM.map(i => i.m) : X;
    const B = outM.length ? outM.map(i => i.m) : Y;
    if (expM.length || outM.length) nullBias = dConnected(pbd, A, B, Z);
  }
  return { notes, nullBias, expM: expM.map(i => i.m), outM: outM.map(i => i.m) };
}

// Left-to-right layout: column = time index taken from the name ("A0", "L_1", "Y2", "A1*") when
// every variable has one, otherwise the longest-path depth in the DAG.
export function timeIndex(name) {
  const m = name.match(/(\d+)\s*\**$/);
  return m ? parseInt(m[1], 10) : null;
}

export function orderedColumns(G) {
  const times = G.nodes.map(timeIndex);
  if (G.nodes.length && times.every(t => t !== null)) {
    const uniq = [...new Set(times)].sort((p, q) => p - q);
    return Object.fromEntries(G.nodes.map((n, i) => [n, uniq.indexOf(times[i])]));
  }
  const depth = {};
  const visit = (v, stack = new Set()) => {
    if (v in depth) return depth[v];
    if (stack.has(v)) return 0;               // cycle guard
    stack.add(v);
    depth[v] = G.pa[v].length ? 1 + Math.max(...G.pa[v].map(p => visit(p, stack))) : 0;
    stack.delete(v);
    return depth[v];
  };
  G.nodes.forEach(n => visit(n));
  return depth;
}
