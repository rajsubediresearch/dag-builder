import { useState, useEffect, useRef, useCallback } from "react";
import {
  makeGraph, classify, effectStructure, isValidAdjustment,
  minimalAdjustmentSets, findOpenPath, STRUCT_ROLES,
  noAdjustmentReason, measurementReport, orderedColumns,
} from "./causal.js";

// Roles the user declares. Everything else (confounder, mediator, collider, instrument …)
// is worked out from the arrows relative to the declared exposure and outcome.
const DECLARED = [
  { id: "auto",       label: "Auto (from arrows)",  fill: "#FFFFFF", stroke: "#D1D5DB", text: "#374151", dash: false },
  { id: "exposure",   label: "Exposure",            fill: "#DBEAFE", stroke: "#2563EB", text: "#1E3A8A", dash: false },
  { id: "outcome",    label: "Outcome",             fill: "#D1FAE5", stroke: "#059669", text: "#064E3B", dash: false },
  { id: "unmeasured", label: "Unmeasured (latent)", fill: "#FEF3C7", stroke: "#D97706", text: "#78350F", dash: true  },
  { id: "selection",  label: "Selection node (S)",  fill: "#FFEDD5", stroke: "#EA580C", text: "#7C2D12", dash: false },
  { id: "modifier",   label: "Effect modifier",     fill: "#ECFCCB", stroke: "#65A30D", text: "#1A2E05", dash: false },
  { id: "measured",   label: "Measured version (X*)", fill: "#F8FAFC", stroke: "#334155", text: "#0F172A", dash: false },
];

// Built-in teaching examples: [from, fromRole, to, toRole]
const EXAMPLES = {
  "Confounding": [
    ["Smoking", "exposure", "Lung cancer", "outcome"], ["Age", "auto", "Smoking", "exposure"], ["Age", "auto", "Lung cancer", "outcome"],
  ],
  "Mediation": [
    ["Exercise", "exposure", "Diabetes", "outcome"], ["Exercise", "exposure", "BMI", "auto"], ["BMI", "auto", "Diabetes", "outcome"],
    ["Age", "auto", "Exercise", "exposure"], ["Age", "auto", "Diabetes", "outcome"],
  ],
  "M-bias": [
    ["A", "exposure", "Y", "outcome"], ["U1", "unmeasured", "A", "exposure"], ["U1", "unmeasured", "M", "auto"],
    ["U2", "unmeasured", "M", "auto"], ["U2", "unmeasured", "Y", "outcome"],
  ],
  "Selection bias": [
    ["Exposure", "exposure", "Outcome", "outcome"], ["Exposure", "exposure", "Selected", "selection"], ["Outcome", "outcome", "Selected", "selection"],
  ],
  "Unmeasured confounding": [
    ["A", "exposure", "Y", "outcome"], ["U", "unmeasured", "A", "exposure"], ["U", "unmeasured", "Y", "outcome"], ["Z", "auto", "A", "exposure"],
  ],
  "Recall bias (measurement)": [
    ["Diet", "exposure", "Cancer", "outcome"], ["Diet", "exposure", "Diet*", "measured"],
    ["U_Diet*", "unmeasured", "Diet*", "measured"], ["Cancer", "outcome", "U_Diet*", "unmeasured"],
  ],
  "Time-varying confounding": [
    ["L0", "auto", "A0", "exposure"], ["L0", "auto", "Y2", "outcome"], ["A0", "exposure", "L1", "auto"],
    ["L1", "auto", "A1", "exposure"], ["L1", "auto", "Y2", "outcome"], ["A0", "exposure", "Y2", "outcome"], ["A1", "exposure", "Y2", "outcome"],
  ],
};
const declMap = Object.fromEntries(DECLARED.map(r => [r.id, r]));

const VALIDATIONS = [
  { test: (fr, tr) => fr === "outcome" && tr === "exposure",
    msg: "Outcome → Exposure: this is reverse causation. Did you mean Exposure → Outcome?" },
  { test: (fr) => fr === "selection",
    msg: "A selection node is an effect (of the exposure, outcome or their causes), not a cause. Arrows usually point into S." },
];

function validate(fromRole, toRole) {
  for (const v of VALIDATIONS) if (v.test(fromRole, toRole)) return v.msg;
  return null;
}

const uid = () => Math.random().toString(36).slice(2, 8);
const clean = s => (s || "").trim();

const defaultEdges = [
  { id: uid(), from: "", fromRole: "exposure", to: "", toRole: "outcome" },
];

function RoleSelect({ value, onChange }) {
  const role = declMap[value] || declMap.auto;
  return (
    <div style={{ position: "relative" }}>
      <select
        value={role.id}
        onChange={e => onChange(e.target.value)}
        title="Declare exposure, outcome, unmeasured, selection or effect modifier. Other roles are worked out from the arrows."
        style={{
          fontSize: 11, padding: "3px 22px 3px 8px", borderRadius: 6,
          border: `1.5px ${role.dash ? "dashed" : "solid"} ${role.stroke}`,
          background: role.fill, color: role.text,
          fontWeight: 500, cursor: "pointer", appearance: "none",
          WebkitAppearance: "none", outline: "none", width: "100%",
        }}
      >
        {DECLARED.map(r => <option key={r.id} value={r.id}>{r.label}</option>)}
      </select>
      <span style={{ position: "absolute", right: 6, top: "50%", transform: "translateY(-50%)", fontSize: 9, pointerEvents: "none", color: role.text }}>▾</span>
    </div>
  );
}

function NameInput({ value, placeholder, style, onChange }) {
  return (
    <input
      placeholder={placeholder}
      value={value}
      onChange={e => onChange(e.target.value)}
      style={{
        fontSize: 12, padding: "5px 8px", borderRadius: 6,
        border: `1.5px ${style?.dash ? "dashed" : "solid"} ${value ? style?.stroke || "#D1D5DB" : "#D1D5DB"}`,
        background: value ? style?.fill || "#fff" : "#fff",
        color: value ? style?.text || "#111827" : "#6B7280",
        outline: "none", width: "100%", fontFamily: "'IBM Plex Mono', monospace",
      }}
    />
  );
}

function EdgeRow({ edge, index, declaredOf, styleOf, onName, onRole, onDelete }) {
  const from = clean(edge.from), to = clean(edge.to);
  const fromRole = (from && declaredOf(from)) || edge.fromRole;
  const toRole   = (to && declaredOf(to)) || edge.toRole;
  const warning = from && to ? validate(fromRole, toRole) : null;

  return (
    <div style={{ marginBottom: 6 }}>
      <div style={{
        display: "grid", gridTemplateColumns: "1fr 36px 1fr 28px",
        gap: 6, alignItems: "center",
        background: warning ? "#FFF7ED" : "transparent",
        borderRadius: 8, padding: warning ? "6px 8px" : "0",
        border: warning ? "1px solid #FED7AA" : "none",
      }}>
        <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
          <NameInput value={edge.from} placeholder={`Variable ${index * 2 + 1}`}
            style={from ? styleOf(from) : null} onChange={v => onName("from", v)} />
          <RoleSelect value={fromRole} onChange={r => onRole("from", r)} />
        </div>

        <div style={{ textAlign: "center", fontSize: 20, color: warning ? "#EA580C" : "#9CA3AF", lineHeight: 1 }}>
          {warning ? "⚡" : "→"}
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
          <NameInput value={edge.to} placeholder={`Variable ${index * 2 + 2}`}
            style={to ? styleOf(to) : null} onChange={v => onName("to", v)} />
          <RoleSelect value={toRole} onChange={r => onRole("to", r)} />
        </div>

        <button onClick={onDelete} title="Delete this arrow" style={{
          width: 28, height: 28, borderRadius: 6, border: "1px solid #E5E7EB",
          background: "transparent", color: "#9CA3AF", cursor: "pointer",
          fontSize: 14, display: "flex", alignItems: "center", justifyContent: "center", alignSelf: "center",
        }}>×</button>
      </div>

      {warning && (
        <div style={{
          fontSize: 11, color: "#C2410C", background: "#FFF7ED",
          border: "1px solid #FED7AA", borderRadius: "0 0 6px 6px",
          padding: "4px 10px", marginTop: -2, display: "flex", gap: 5, alignItems: "flex-start",
        }}>
          <span style={{ fontSize: 12 }}>⚠</span><span>{warning}</span>
        </div>
      )}
    </div>
  );
}

// Parse the edge list: nodes with their declared role (first non-"auto" wins), unique links,
// self-loops, conflicting declarations and any directed cycle.
function buildGraph(edges) {
  const declared = {};
  const declSets = {};
  const links = [];
  const seen = new Set();
  const selfLoops = [];

  const note = (name, role) => {
    if (!(name in declared)) declared[name] = "auto";
    if (role && role !== "auto") {
      if (declared[name] === "auto") declared[name] = role;
      (declSets[name] ||= new Set()).add(role);
    }
  };

  edges.forEach(e => {
    const from = clean(e.from), to = clean(e.to);
    if (!from || !to) return;
    if (from === to) { selfLoops.push(from); return; }
    note(from, e.fromRole);
    note(to, e.toRole);
    const key = from + "\u0000" + to;
    if (seen.has(key)) return;
    seen.add(key);
    links.push({ from, to });
  });

  const roleConflicts = Object.entries(declSets)
    .filter(([, set]) => set.size > 1)
    .map(([name, set]) => ({ name, roles: [...set].map(r => declMap[r]?.label || r) }));

  const nodes = Object.keys(declared);
  return { nodes, declared, links, selfLoops, roleConflicts, cycle: findCycle(nodes, links) };
}

// Returns one directed cycle as a list of node names, or null if the graph is acyclic.
function findCycle(nodes, links) {
  const adj = Object.fromEntries(nodes.map(n => [n, []]));
  links.forEach(({ from, to }) => adj[from]?.push(to));
  const state = {};                       // 1 = on stack, 2 = done
  const stack = [];
  const visit = n => {
    state[n] = 1; stack.push(n);
    for (const m of adj[n]) {
      if (state[m] === 1) return [...stack.slice(stack.indexOf(m)), m];
      if (!state[m]) { const c = visit(m); if (c) return c; }
    }
    stack.pop(); state[n] = 2;
    return null;
  };
  for (const n of nodes) {
    if (!state[n]) { const c = visit(n); if (c) return c; }
  }
  return null;
}

// Everything the UI needs, derived from the edge list and the set of nodes the user conditions on.
function analyse(edges, conditioned) {
  const g = buildGraph(edges);
  const { nodes, declared, links } = g;
  const G = makeGraph(nodes, links);
  const X = nodes.filter(n => declared[n] === "exposure");
  const Y = nodes.filter(n => declared[n] === "outcome");
  const latent = new Set(nodes.filter(n => declared[n] === "unmeasured"));
  const selection = nodes.filter(n => declared[n] === "selection");
  const Z = [...new Set([
    ...nodes.filter(n => conditioned.has(n) && !latent.has(n) && !X.includes(n) && !Y.includes(n)),
    ...selection,
  ])];

  const roles = g.cycle
    ? Object.fromEntries(nodes.map(n => [n, X.includes(n) ? "exposure" : Y.includes(n) ? "outcome" : "unclassified"]))
    : classify(G, X, Y);

  let adj = null;
  if (!g.cycle && X.length && Y.length) {
    const struct = effectStructure(G, X, Y);
    const min = minimalAdjustmentSets(G, X, Y, { latent, forced: selection });
    const forbiddenInZ = Z.filter(z => struct.forbidden.has(z));
    const valid = isValidAdjustment(G, X, Y, Z, struct);
    const open = valid ? null : findOpenPath(struct.pbd, X, Y, Z);
    const reason = !min.tooMany && !min.blockedByForced && min.sets.length === 0
      ? noAdjustmentReason(G, X, Y, { latent, forced: selection }) : null;
    adj = { min, valid, forbiddenInZ, open, reason, hasCausalPath: struct.hasCausalPath };
  }
  const measurement = !g.cycle ? measurementReport(G, X, Y, declared, Z) : null;
  return { ...g, G, X, Y, latent, selection, Z, roles, adj, measurement };
}

function styleFor(a, name) {
  const s = STRUCT_ROLES[a.roles[name] || "unclassified"];
  const d = a.declared[name];
  return { ...s, dash: d === "unmeasured", boxed: a.Z.includes(name), declared: d };
}

// Structural problems that make the diagram invalid or ambiguous.
function graphIssues(a) {
  const issues = [];
  if (a.cycle) issues.push(`Cycle detected: ${a.cycle.join(" → ")}. A DAG cannot contain feedback loops, and dagitty will reject it. Roles are not classified until it is fixed.`);
  [...new Set(a.selfLoops)].forEach(n => issues.push(`"${n}" points to itself; self-loops are ignored.`));
  a.roleConflicts.forEach(({ name, roles }) =>
    issues.push(`"${name}" is declared with different roles (${roles.join(", ")}). Using: ${declMap[a.declared[name]]?.label}.`));
  const byR = {};
  a.nodes.forEach(n => (byR[toR(n)] ||= []).push(n));
  Object.entries(byR).filter(([, ns]) => ns.length > 1)
    .forEach(([r, ns]) => issues.push(`${ns.map(n => `"${n}"`).join(" and ")} become "${r}" in R code and will be merged.`));
  return issues;
}

// Force-directed layout. Warm-starts from `init` so adding a variable doesn't scramble the
// diagram; `pinned` nodes (ones the user dragged) stay where they are. Size-aware, so large
// nodes and their conditioning boxes neither overlap nor run off the canvas.
function layoutNodes(nodeNames, links, radiusOf, init = {}, pinned = new Set(), W = 600, H = 400) {
  const pos = {};
  const n = nodeNames.length;
  if (n === 0) return pos;
  const cx = W / 2, cy = H / 2;
  const bound = name => radiusOf(name) + 10;
  const clampTo = (name, p) => ({
    x: Math.max(bound(name), Math.min(W - bound(name), p.x)),
    y: Math.max(bound(name), Math.min(H - bound(name), p.y)),
  });

  nodeNames.forEach((name, i) => {
    if (init[name]) { pos[name] = { ...init[name] }; return; }
    // new node: start next to an already-placed neighbour if it has one, else on a ring
    const nb = links.find(l => (l.from === name && init[l.to]) || (l.to === name && init[l.from]));
    const anchor = nb ? init[nb.from === name ? nb.to : nb.from] : null;
    const angle = (2 * Math.PI * i) / n + 0.3;
    pos[name] = anchor
      ? { x: anchor.x + 120 * Math.cos(angle), y: anchor.y + 120 * Math.sin(angle) }
      : { x: cx + 180 * Math.cos(angle), y: cy + 130 * Math.sin(angle) };
  });
  nodeNames.forEach(name => { pos[name] = clampTo(name, pos[name]); });

  const warm = Object.keys(init).length > 0;
  const iters = warm ? 80 : 160;
  for (let iter = 0; iter < iters; iter++) {
    const forces = Object.fromEntries(nodeNames.map(k => [k, { x: 0, y: 0 }]));

    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const a = nodeNames[i], b = nodeNames[j];
        const dx = pos[a].x - pos[b].x, dy = pos[a].y - pos[b].y;
        const dist = Math.max(Math.sqrt(dx * dx + dy * dy), 0.1);
        const minGap = (radiusOf(a) + radiusOf(b)) * 1.15 + 24;
        let f = 8000 / (dist * dist);
        if (dist < minGap) f += (minGap - dist) * 0.5;          // hard push apart when overlapping
        const ux = dist > 0.1 ? dx / dist : Math.cos(i + j), uy = dist > 0.1 ? dy / dist : Math.sin(i + j);
        forces[a].x += ux * f; forces[a].y += uy * f;
        forces[b].x -= ux * f; forces[b].y -= uy * f;
      }
    }

    links.forEach(({ from, to }) => {
      if (!pos[from] || !pos[to]) return;
      const dx = pos[to].x - pos[from].x, dy = pos[to].y - pos[from].y;
      const dist = Math.max(Math.sqrt(dx * dx + dy * dy), 0.1);
      const ideal = 90 + radiusOf(from) + radiusOf(to);
      const f = (dist - ideal) * 0.03;
      forces[from].x += (dx / dist) * f; forces[from].y += (dy / dist) * f;
      forces[to].x   -= (dx / dist) * f; forces[to].y   -= (dy / dist) * f;
    });

    nodeNames.forEach(name => {
      forces[name].x += (cx - pos[name].x) * 0.005;
      forces[name].y += (cy - pos[name].y) * 0.005;
    });

    const damp = 0.85;
    nodeNames.forEach(name => {
      if (pinned.has(name)) return;
      pos[name] = clampTo(name, { x: pos[name].x + forces[name].x * damp, y: pos[name].y + forces[name].y * damp });
    });
  }
  return pos;
}

function layoutOrdered(a, radiusOf, W = 600, H = 400) {
  const col = orderedColumns(a.G);
  const cols = [...new Set(Object.values(col))].sort((p, q) => p - q);
  const margin = Math.max(...a.nodes.map(radiusOf)) + 8;
  const xOf = c => cols.length === 1 ? W / 2 : margin + (W - 2 * margin) * cols.indexOf(c) / (cols.length - 1);
  const byCol = {};
  a.nodes.forEach(n => (byCol[col[n]] ||= []).push(n));
  const pos = {};
  const place = (c, order) => order.forEach((n, i) => {
    pos[n] = { x: xOf(c), y: order.length === 1 ? H / 2 : margin + (H - 2 * margin) * i / (order.length - 1) };
  });
  cols.forEach(c => place(c, byCol[c]));
  const bary = n => {
    const nb = [...a.G.pa[n], ...a.G.ch[n]].filter(m => pos[m]);
    return nb.length ? nb.reduce((t, m) => t + pos[m].y, 0) / nb.length : pos[n].y;
  };
  for (let sweep = 0; sweep < 4; sweep++) {
    cols.forEach(c => place(c, [...byCol[c]].sort((u, v) => bary(u) - bary(v))));
  }
  return pos;
}

function DAGCanvas({ a, onToggle, relayoutSignal = 0, layoutMode = "free", width = 600, height = 400 }) {
  const { nodes: nodeNames, links, declared } = a;

  const [positions, setPositions] = useState({});
  const dragRef = useRef(null);
  const pinnedRef = useRef(new Set());
  const svgRef = useRef(null);

  const nodeRadius = name => Math.max(28, Math.min(48, name.length * 4.2 + 22));
  const outerRadius = name => nodeRadius(name) + (a.Z.includes(name) ? 7 : 0);
  const layoutRadius = name => nodeRadius(name) + 7;   // always leave room for a box

  // Re-run the layout when variables or arrows change, warm-started from the current positions.
  const linkKey = links.map(l => l.from + ">" + l.to).join("|");
  useEffect(() => {
    if (layoutMode === "ordered") { setPositions(layoutOrdered(a, layoutRadius)); return; }
    setPositions(prev => {
      const keep = {};
      nodeNames.forEach(n => { if (prev[n]) keep[n] = prev[n]; });
      [...pinnedRef.current].forEach(n => { if (!nodeNames.includes(n)) pinnedRef.current.delete(n); });
      return layoutNodes(nodeNames, links, layoutRadius, keep, pinnedRef.current);
    });
  }, [nodeNames.join(","), linkKey, layoutMode]);

  // "Re-arrange": forget manual positions and lay out from scratch
  useEffect(() => {
    if (!relayoutSignal) return;
    pinnedRef.current = new Set();
    setPositions(layoutMode === "ordered" ? layoutOrdered(a, layoutRadius) : layoutNodes(nodeNames, links, layoutRadius));
  }, [relayoutSignal]);

  const pos = positions;

  const toSvg = (clientX, clientY) => {
    const rect = svgRef.current.getBoundingClientRect();
    return { x: (clientX - rect.left) * (600 / rect.width), y: (clientY - rect.top) * (400 / rect.height) };
  };

  const onPointerDown = (clientX, clientY, name) => {
    if (!svgRef.current) return;
    const m = toSvg(clientX, clientY);
    dragRef.current = { name, offsetX: m.x - (pos[name]?.x || 0), offsetY: m.y - (pos[name]?.y || 0) };
    pinnedRef.current.add(name);
  };

  const onMouseMove = useCallback((e) => {
    if (!dragRef.current || !svgRef.current) return;
    const m = toSvg(e.clientX, e.clientY);
    const { name, offsetX, offsetY } = dragRef.current;
    setPositions(prev => ({
      ...prev,
      [name]: {
        x: Math.max(layoutRadius(name) + 4, Math.min(600 - layoutRadius(name) - 4, m.x - offsetX)),
        y: Math.max(layoutRadius(name) + 4, Math.min(400 - layoutRadius(name) - 4, m.y - offsetY)),
      },
    }));
  }, []);

  const onMouseUp = useCallback(() => { dragRef.current = null; }, []);

  const onTouchMove = useCallback((e) => {
    if (!dragRef.current || !e.touches[0]) return;
    e.preventDefault();
    onMouseMove(e.touches[0]);
  }, [onMouseMove]);

  useEffect(() => {
    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
    window.addEventListener("touchmove", onTouchMove, { passive: false });
    window.addEventListener("touchend", onMouseUp);
    window.addEventListener("touchcancel", onMouseUp);
    return () => {
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
      window.removeEventListener("touchmove", onTouchMove);
      window.removeEventListener("touchend", onMouseUp);
      window.removeEventListener("touchcancel", onMouseUp);
    };
  }, [onMouseMove, onMouseUp, onTouchMove]);

  // Curved bezier path between two nodes, bending away from nodes that lie near the straight line.
  const curvedPath = (from, to) => {
    const p1 = pos[from], p2 = pos[to];
    if (!p1 || !p2) return null;
    const r1 = outerRadius(from), r2 = outerRadius(to) + 5;
    const dx = p2.x - p1.x, dy = p2.y - p1.y;
    const dist = Math.sqrt(dx * dx + dy * dy);
    if (dist < 1) return null;
    const px = -dy / dist, py = dx / dist;

    let offset = 0, dominantSide = 0;
    nodeNames.forEach(name => {
      if (name === from || name === to) return;
      const np = pos[name];
      if (!np) return;
      const t = ((np.x - p1.x) * dx + (np.y - p1.y) * dy) / (dist * dist);
      if (t < 0.05 || t > 0.95) return;
      const cx = p1.x + t * dx, cy = p1.y + t * dy;
      const dToLine = Math.sqrt((np.x - cx) ** 2 + (np.y - cy) ** 2);
      const threshold = outerRadius(name) + 55;
      if (dToLine < threshold) {
        const side = (np.x - p1.x) * py - (np.y - p1.y) * px > 0 ? -1 : 1;
        offset += side * (threshold - dToLine) * 1.1;
        dominantSide += side;
      }
    });
    if (Math.abs(dominantSide) > 1) offset *= 1.3;
    if (Math.abs(offset) < 18) {
      const edgeIndex = links.findIndex(l => l.from === from && l.to === to);
      offset = 18 * (edgeIndex % 2 === 0 ? 1 : -1);
    }
    if (links.some(l => l.from === to && l.to === from)) offset = Math.max(Math.abs(offset), 40);

    const mx = (p1.x + p2.x) / 2 + px * offset;
    const my = (p1.y + p2.y) / 2 + py * offset;
    const a1 = Math.atan2(my - p1.y, mx - p1.x);
    const a2 = Math.atan2(my - p2.y, mx - p2.x);
    return {
      d: `M ${p1.x + Math.cos(a1) * r1} ${p1.y + Math.sin(a1) * r1} Q ${mx} ${my} ${p2.x + Math.cos(a2) * r2} ${p2.y + Math.sin(a2) * r2}`,
    };
  };

  const modifiers = nodeNames.filter(n => declared[n] === "modifier");

  return (
    <svg
      id="dag-svg"
      ref={svgRef}
      xmlns="http://www.w3.org/2000/svg"
      width={width}
      height={height}
      style={{ width: "100%", height: "100%", touchAction: "none" }}
      viewBox="0 0 600 400"
    >
      <defs>
        <marker id="arrowhead" markerWidth="8" markerHeight="8" refX="6" refY="3" orient="auto">
          <polygon points="0 0, 8 3, 0 6" fill="#374151" />
        </marker>
        <marker id="arrowhead-dash" markerWidth="8" markerHeight="8" refX="6" refY="3" orient="auto">
          <polygon points="0 0, 8 3, 0 6" fill="#9CA3AF" />
        </marker>
        <marker id="arrowhead-warn" markerWidth="8" markerHeight="8" refX="6" refY="3" orient="auto">
          <polygon points="0 0, 8 3, 0 6" fill="#EA580C" />
        </marker>
      </defs>

      {links.map((link, i) => {
        const curve = curvedPath(link.from, link.to);
        if (!curve) return null;
        const isDash = declared[link.from] === "unmeasured";
        const warn = validate(declared[link.from], declared[link.to]);
        return (
          <path
            key={i}
            d={curve.d}
            fill="none"
            stroke={warn ? "#EA580C" : isDash ? "#9CA3AF" : "#374151"}
            strokeWidth={warn ? 1.5 : 1.2}
            strokeDasharray={isDash ? "6 4" : warn ? "4 3" : "none"}
            markerEnd={`url(#${warn ? "arrowhead-warn" : isDash ? "arrowhead-dash" : "arrowhead"})`}
            opacity={warn ? 0.6 : 1}
          />
        );
      })}

      {nodeNames.map(name => {
        const p = pos[name];
        if (!p) return null;
        const s = styleFor(a, name);
        const r = nodeRadius(name);
        const label = name + (s.declared === "modifier" ? "*" : "");
        const maxChars = Math.floor(r * 0.55);
        const lines = [];
        for (let rest = label; rest.length > 0; rest = rest.slice(maxChars)) lines.push(rest.slice(0, maxChars));
        const box = r + 7;

        return (
          <g
            key={name}
            onMouseDown={e => { e.preventDefault(); onPointerDown(e.clientX, e.clientY, name); }}
            onTouchStart={e => { const t = e.touches[0]; if (t) onPointerDown(t.clientX, t.clientY, name); }}
            onDoubleClick={() => onToggle(name)}
            style={{ cursor: "grab" }}
          >
            <title>{`${name}: ${s.label}${s.dash ? " (unmeasured)" : ""}${s.boxed ? " — conditioned on" : ""}. Double-click to ${s.boxed ? "remove from" : "add to"} the conditioning set.`}</title>
            {s.boxed && (
              <rect x={p.x - box} y={p.y - box} width={box * 2} height={box * 2} rx={3}
                fill="none" stroke="#111827" strokeWidth={1.6} />
            )}
            <circle
              cx={p.x} cy={p.y} r={r}
              fill={s.fill} stroke={s.stroke} strokeWidth={1.5}
              strokeDasharray={s.dash ? "5 3" : "none"}
            />
            {s.declared === "measured" && (
              <circle cx={p.x} cy={p.y} r={r - 4} fill="none" stroke={s.stroke} strokeWidth={1} />
            )}
            {lines.map((line, li) => (
              <text
                key={li}
                x={p.x}
                y={p.y + (li - (lines.length - 1) / 2) * 11}
                textAnchor="middle"
                dominantBaseline="middle"
                fontSize={Math.max(9, Math.min(11, r * 0.28))}
                fill={s.text}
                fontFamily="'IBM Plex Mono', monospace"
                fontWeight="500"
              >{line}</text>
            ))}
          </g>
        );
      })}

      {modifiers.length > 0 && (
        <text x={10} y={height - 10} fontSize={10} fill="#4D7C0F" fontStyle="italic" fontFamily="sans-serif">
          * Effect modifier{modifiers.length > 1 ? "s" : ""}: {modifiers.join(", ")} (modification is not encoded by DAG structure)
        </text>
      )}
      {a.Z.length > 0 && (
        <text x={width - 10} y={height - 10} textAnchor="end" fontSize={10} fill="#374151" fontFamily="sans-serif">
          □ = conditioned on
        </text>
      )}

      {nodeNames.length === 0 && (
        <text x={width / 2} y={height / 2} textAnchor="middle" fontSize={13} fill="#9CA3AF" fontFamily="sans-serif">
          Add arrows on the left to see your DAG
        </text>
      )}
    </svg>
  );
}

const toR = name => {
  let r = name.trim().replace(/\s+/g, "_").replace(/[^A-Za-z0-9_.]/g, "_");
  if (!r || /^[0-9_]/.test(r) || /^\.[0-9]/.test(r)) r = "v_" + r;
  return r;
};

function generateRCode(a) {
  const q = xs => xs.map(x => `"${toR(x)}"`).join(", ");
  const { nodes, links, X, Y, latent, selection, Z } = a;
  const latents = [...latent];

  const edgeStr = links.map(l => `  ${toR(l.from)} -> ${toR(l.to)}`).join("\n");
  const nodeStr = nodes.map(n => `  ${toR(n)}`).join("\n");
  const nodeSizeLines = nodes
    .map(n => `  "${toR(n)}" = ${Math.max(14, Math.min(28, toR(n).length * 1.6 + 10)).toFixed(0)}`)
    .join(",\n");

  const lines = [];
  if (X.length) lines.push(`exposures(dag)     <- c(${q(X)})`);
  if (Y.length) lines.push(`outcomes(dag)      <- c(${q(Y)})`);
  if (latents.length) lines.push(`latents(dag)       <- c(${q(latents)})`);
  if (Z.length) lines.push(`adjustedNodes(dag) <- c(${q(Z)})   # drawn with a box`);

  const selNote = selection.length
    ? `\n# Selection node${selection.length > 1 ? "s" : ""} ${selection.map(toR).join(", ")}: the data are conditioned on ${selection.length > 1 ? "these" : "this"} by design,\n# so ${selection.length > 1 ? "they are" : "it is"} included in adjustedNodes().`
    : "";

  return `library(dagitty)
library(ggdag)
library(ggplot2)
library(dplyr)

dag <- dagitty('dag {
${nodeStr}
${edgeStr}
}')
${lines.join("\n")}${selNote}

# Node sizes scaled by label length
node_sizes <- c(
${nodeSizeLines}
)

# Build tidy DAG
dag_tidy <- tidy_dagitty(dag, layout = "nicely", seed = 42)
dag_tidy$data <- dag_tidy$data %>%
  mutate(node_size = node_sizes[name])

# Shorten edges so arrowheads land outside node circles
edges_df <- dag_tidy$data[!is.na(dag_tidy$data$xend), ]
nodes_df <- dag_tidy$data[!duplicated(dag_tidy$data$name) & !is.na(dag_tidy$data$x), ]
nodes_df$shape <- ifelse(nodes_df$name %in% adjustedNodes(dag), 22, 21)  # square = conditioned on
nodes_df$lty   <- ifelse(nodes_df$name %in% latents(dag), "dashed", "solid")

r_scale <- 0.12  # approximate node radius in layout units
dx <- edges_df$xend - edges_df$x
dy <- edges_df$yend - edges_df$y
len <- sqrt(dx^2 + dy^2)
edges_df$x2 <- edges_df$xend - (dx / len) * r_scale
edges_df$y2 <- edges_df$yend - (dy / len) * r_scale
edges_df$x1 <- edges_df$x    + (dx / len) * r_scale * 0.5
edges_df$y1 <- edges_df$y    + (dy / len) * r_scale * 0.5

ggplot() +
  geom_segment(
    data = edges_df,
    aes(x = x1, y = y1, xend = x2, yend = y2),
    arrow = arrow(length = unit(6, "pt"), type = "closed", ends = "last"),
    colour = "black", linewidth = 0.5
  ) +
  geom_point(
    data = nodes_df,
    aes(x = x, y = y, size = node_size, shape = shape),
    fill = "white", color = "black", stroke = 1.2, show.legend = FALSE
  ) +
  scale_size_identity() +
  scale_shape_identity() +
  geom_text(
    data = nodes_df,
    aes(x = x, y = y, label = name),
    color = "black", size = 3.0
  ) +
  theme_void() +
  theme(plot.background = element_rect(fill = "white", color = NA))
${X.length && Y.length ? `
# Minimal sufficient adjustment sets for the total effect
adjustmentSets(dag, type = "minimal", effect = "total")

# Is the set you conditioned on (adjustedNodes) sufficient?
isAdjustmentSet(dag, adjustedNodes(dag))

# Implied conditional independencies (testable against data)
impliedConditionalIndependencies(dag)` : ""}`;
}


const chip = (role, extra = {}) => ({
  fontSize: 10, padding: "2px 8px", borderRadius: 999,
  background: role.fill, border: `1px ${role.dash ? "dashed" : "solid"} ${role.stroke}`,
  color: role.text, fontWeight: 500, whiteSpace: "nowrap", ...extra,
});

const sectionTitle = {
  fontSize: 10, fontWeight: 600, color: "#9CA3AF", textTransform: "uppercase",
  letterSpacing: ".06em", marginBottom: 8,
};

function SetChips({ names, empty = "∅ (no adjustment needed)" }) {
  if (!names.length) return <span style={{ fontFamily: "'IBM Plex Mono', monospace" }}>{empty}</span>;
  return (
    <span style={{ fontFamily: "'IBM Plex Mono', monospace" }}>
      {"{ "}{names.join(", ")}{" }"}
    </span>
  );
}

function AdjustmentPanel({ a, onUse }) {
  const box = {
    background: "#fff", border: "1px solid #E5E7EB", borderRadius: 12,
    padding: "12px 16px", fontSize: 12, color: "#1F2937", lineHeight: 1.6,
  };
  if (a.nodes.length === 0) return null;
  if (a.cycle) return <div style={box}>Fix the cycle to classify variables and find adjustment sets.</div>;
  if (!a.adj) {
    return (
      <div style={box}>
        Declare one variable as <b>Exposure</b> and one as <b>Outcome</b>. The app will then classify the
        other variables from the arrows and find the adjustment sets.
      </div>
    );
  }
  const { min, valid, forbiddenInZ, open, hasCausalPath } = a.adj;
  const selected = a.Z.filter(z => !a.selection.includes(z));
  const roleLabel = n => STRUCT_ROLES[a.roles[n]]?.label.toLowerCase() || "variable";

  return (
    <div style={box}>
      <div style={{ marginBottom: 6 }}>
        <span style={{ color: "#6B7280" }}>Estimand:</span> {a.X.length > 1 ? "joint effect" : "total effect"} of{" "}
        <b>{a.X.join(", ")}</b> on <b>{a.Y.join(", ")}</b>
        {!hasCausalPath && (
          <span style={{ color: "#B45309" }}> — no directed path from exposure to outcome, so this DAG assumes no effect.</span>
        )}
      </div>

      <div style={{ marginBottom: 6 }}>
        <span style={{ color: "#6B7280" }}>Minimal sufficient adjustment sets: </span>
        {min.tooMany && <span>too many variables to list here; run <code>adjustmentSets()</code> in the R code.</span>}
        {min.blockedByForced && (
          <span style={{ color: "#B91C1C" }}>
            none. The selection node is affected by the exposure, so conditioning on it by design
            opens a path that no covariate adjustment can close.
          </span>
        )}
        {!min.tooMany && !min.blockedByForced && min.sets.length === 0 && (
          <span style={{ color: "#B91C1C" }}>
            {a.adj.reason === "feedback"
              ? "none. A variable that must be adjusted for is itself affected by an earlier exposure (treatment–confounder feedback). Conventional adjustment cannot work here; use g-methods (IP weighting, the parametric g-formula or g-estimation)."
              : a.adj.reason === "latent"
              ? "none. No set of measured variables blocks every back-door path (an unmeasured variable is in the way)."
              : "none. No set of measured variables gives an unbiased estimate under this DAG."}
          </span>
        )}
        {!min.tooMany && !min.blockedByForced && min.sets.map((s, i) => (
          <span key={i} style={{ display: "inline-flex", alignItems: "center", gap: 4, marginRight: 10 }}>
            <SetChips names={s} />
            <button onClick={() => onUse(s)} title="Condition on exactly this set" style={{
              fontSize: 10, padding: "1px 6px", borderRadius: 6, border: "1px solid #D1D5DB",
              background: "#F9FAFB", cursor: "pointer", color: "#374151",
            }}>use</button>
          </span>
        ))}
        {!min.tooMany && !min.blockedByForced && a.selection.length > 0 && min.sets.length > 0 && (
          <span style={{ color: "#6B7280" }}> (plus {a.selection.join(", ")}, already conditioned on by design)</span>
        )}
      </div>

      <div>
        <span style={{ color: "#6B7280" }}>Your conditioning set </span>
        <SetChips names={a.Z} empty="∅ (nothing)" />
        {valid
          ? <span style={{ color: "#047857", fontWeight: 600 }}> ✓ sufficient</span>
          : <span style={{ color: "#B91C1C", fontWeight: 600 }}> ✗ not sufficient</span>}
        {!valid && (
          <ul style={{ margin: "4px 0 0 18px", color: "#7F1D1D" }}>
            {forbiddenInZ.map(n => (
              <li key={n}>
                <b>{n}</b>{a.selection.includes(n) ? " (selection node)" : ""} is a {roleLabel(n)}. Conditioning on it
                {a.roles[n] === "mediator" || a.roles[n] === "tvConfounder"
                  ? " blocks part of the effect you want to estimate."
                  : " can introduce bias, because it is affected by the exposure."}
              </li>
            ))}
            {open && (
              <li>
                Open non-causal path: <span style={{ fontFamily: "'IBM Plex Mono', monospace" }}>{open.join(" ")}</span>
                {open.some((t, i) => i % 2 === 0 && a.Z.includes(t)) ? " (opened by conditioning on a collider)" : ""}
              </li>
            )}
          </ul>
        )}
        {selected.length === 0 && !valid && min.sets?.length > 0 && (
          <div style={{ color: "#6B7280", marginTop: 4 }}>Double-click a node, tick “Adjust” in the variable list, or press “use” above.</div>
        )}
      </div>

      {a.measurement && (
        <div style={{ marginTop: 10, paddingTop: 8, borderTop: "1px solid #F3F4F6" }}>
          <span style={{ color: "#6B7280" }}>Measurement: </span>
          {a.measurement.nullBias !== null && (
            a.measurement.nullBias
              ? <span style={{ color: "#B91C1C", fontWeight: 600 }}>bias under the null — the measured variables would be associated even if the exposure had no effect.</span>
              : <span style={{ color: "#047857", fontWeight: 600 }}>no bias under the null (a true effect may still be attenuated).</span>
          )}
          <ul style={{ margin: "4px 0 0 18px" }}>
            {a.measurement.notes.map((n, i) => (
              <li key={i} style={{ color: n.kind === "bad" ? "#7F1D1D" : n.kind === "ok" ? "#065F46" : "#374151" }}>{n.text}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

export default function App() {
  const [edges, setEdges] = useState(defaultEdges);
  const [conditioned, setConditioned] = useState(() => new Set());
  const [activeTab, setActiveTab] = useState("editor");
  const [copied, setCopied] = useState(false);
  const [relayout, setRelayout] = useState(0);
  const [layoutMode, setLayoutMode] = useState("free");

  const a = analyse(edges, conditioned);
  const issues = graphIssues(a);
  const edgeWarnings = a.links.filter(l => validate(a.declared[l.from], a.declared[l.to]));
  const warningCount = issues.length + edgeWarnings.length;

  const addEdge = () => setEdges(prev => [...prev, { id: uid(), from: "", fromRole: "auto", to: "", toRole: "auto" }]);
  const deleteEdge = id => setEdges(prev => prev.filter(e => e.id !== id));

  const setName = (id, side, value) =>
    setEdges(prev => prev.map(e => e.id === id ? { ...e, [side]: value } : e));

  // A declared role belongs to the variable, so changing it updates every row that uses that name.
  const setRole = (id, side, role) => setEdges(prev => {
    const edge = prev.find(e => e.id === id);
    const name = clean(edge?.[side]);
    return prev.map(e => {
      let next = e;
      if (e.id === id) next = { ...next, [side + "Role"]: role };
      if (name) {
        if (clean(e.from) === name) next = { ...next, fromRole: role };
        if (clean(e.to) === name) next = { ...next, toRole: role };
      }
      return next;
    });
  });

  const toggle = name => {
    const d = a.declared[name];
    if (d === "unmeasured" || d === "selection" || d === "exposure" || d === "outcome") return;
    setConditioned(prev => {
      const next = new Set(prev);
      next.has(name) ? next.delete(name) : next.add(name);
      return next;
    });
  };
  const useSet = names => setConditioned(new Set(names));

  const loadExample = name => {
    const rows = EXAMPLES[name];
    if (!rows) return;
    setEdges(rows.map(([from, fromRole, to, toRole]) => ({ id: uid(), from, fromRole, to, toRole })));
    setConditioned(new Set());
    setLayoutMode(name === "Time-varying confounding" ? "ordered" : "free");
    setRelayout(k => k + 1);
  };

  // Add a measured version X* (with its own error term) of variable X. A covariate whose
  // measured version is added becomes unmeasured itself: the data only contain X*.
  const addMeasured = n => {
    const star = n + "*", err = "U_" + n + "*";
    const d = a.declared[n];
    const keepRole = d === "exposure" || d === "outcome" || d === "unmeasured";
    const role = keepRole ? d : "unmeasured";
    setEdges(prev => [
      ...prev.map(e => ({
        ...e,
        fromRole: clean(e.from) === n ? role : e.fromRole,
        toRole: clean(e.to) === n ? role : e.toRole,
      })),
      { id: uid(), from: n, fromRole: role, to: star, toRole: "measured" },
      { id: uid(), from: err, fromRole: "unmeasured", to: star, toRole: "measured" },
    ]);
    setConditioned(prev => { const next = new Set(prev); next.delete(n); return next; });
  };

  const rCode = generateRCode(a);

  const copyCode = () => {
    navigator.clipboard.writeText(rCode).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  };

  const downloadSVG = () => {
    const svg = document.getElementById("dag-svg");
    if (!svg) return;
    const blob = new Blob([svg.outerHTML], { type: "image/svg+xml" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a"); link.href = url; link.download = "dag.svg"; link.click();
    URL.revokeObjectURL(url);
  };

  const usedStructRoles = [...new Set(a.nodes.map(n => a.roles[n]))]
    .filter(r => r && r !== "exposure" && r !== "outcome");

  return (
    <div style={{ minHeight: "100vh", background: "#F9FAFB", fontFamily: "'IBM Plex Sans', -apple-system, sans-serif" }}>
      {/* Header */}
      <div style={{
        background: "#fff", borderBottom: "1px solid #E5E7EB",
        padding: "12px 24px", display: "flex", alignItems: "center", justifyContent: "space-between",
      }}>
        <div>
          <div style={{ fontSize: 18, fontWeight: 600, color: "#111827", letterSpacing: "-0.02em" }}>DAG Builder</div>
          <div style={{ fontSize: 11, color: "#6B7280", marginTop: 1 }}>Causal diagram editor · powered by dagitty</div>
        </div>
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <select value="" onChange={e => loadExample(e.target.value)} title="Load a textbook example" style={{
            fontSize: 12, padding: "6px 10px", borderRadius: 8, border: "1px solid #E5E7EB",
            background: "#fff", color: "#374151", cursor: "pointer", appearance: "auto", WebkitAppearance: "menulist",
          }}>
            <option value="" disabled>Examples…</option>
            {Object.keys(EXAMPLES).map(k => <option key={k} value={k}>{k}</option>)}
          </select>
          {warningCount > 0 && (
            <div style={{
              fontSize: 11, color: "#C2410C", background: "#FFF7ED", border: "1px solid #FED7AA",
              borderRadius: 8, padding: "4px 10px", display: "flex", alignItems: "center", gap: 5,
            }}>⚠ {warningCount} warning{warningCount > 1 ? "s" : ""}</div>
          )}
          <button onClick={downloadSVG} style={{
            fontSize: 12, padding: "6px 14px", borderRadius: 8, border: "1px solid #E5E7EB",
            background: "#fff", color: "#374151", cursor: "pointer", fontWeight: 500,
          }}>↓ SVG</button>
          <button onClick={copyCode} style={{
            fontSize: 12, padding: "6px 14px", borderRadius: 8, border: "1px solid #E5E7EB",
            background: "#fff", color: copied ? "#059669" : "#374151", cursor: "pointer", fontWeight: 500,
          }}>{copied ? "✓ Copied!" : "Copy R code"}</button>
        </div>
      </div>

      {/* Body */}
      <div style={{ display: "grid", gridTemplateColumns: "400px 1fr", height: "calc(100vh - 57px)" }}>

        {/* Left panel */}
        <div style={{ borderRight: "1px solid #E5E7EB", background: "#fff", display: "flex", flexDirection: "column", overflow: "hidden" }}>
          <div style={{ display: "flex", borderBottom: "1px solid #E5E7EB", padding: "0 16px" }}>
            {["editor", "code"].map(tab => (
              <button key={tab} onClick={() => setActiveTab(tab)} style={{
                fontSize: 12, fontWeight: 500, padding: "10px 12px", background: "transparent",
                border: "none", cursor: "pointer",
                color: activeTab === tab ? "#111827" : "#6B7280",
                borderBottom: activeTab === tab ? "2px solid #2563EB" : "2px solid transparent",
                marginBottom: -1,
              }}>{tab === "editor" ? "Edge editor" : "R code"}</button>
            ))}
          </div>

          {activeTab === "editor" ? (
            <div style={{ flex: 1, overflowY: "auto", padding: 16 }}>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 36px 1fr 28px", gap: 6, marginBottom: 8, paddingLeft: 2 }}>
                <div style={{ ...sectionTitle, color: "#6B7280", marginBottom: 0 }}>From (cause)</div>
                <div />
                <div style={{ ...sectionTitle, color: "#6B7280", marginBottom: 0 }}>To (effect)</div>
                <div />
              </div>

              {edges.map((edge, i) => (
                <EdgeRow
                  key={edge.id}
                  edge={edge}
                  index={i}
                  declaredOf={n => a.declared[n]}
                  styleOf={n => styleFor(a, n)}
                  onName={(side, v) => setName(edge.id, side, v)}
                  onRole={(side, r) => setRole(edge.id, side, r)}
                  onDelete={() => deleteEdge(edge.id)}
                />
              ))}

              {issues.length > 0 && (
                <div style={{
                  margin: "4px 0 8px", padding: "8px 12px", borderRadius: 8,
                  background: "#FEF2F2", border: "1px solid #FECACA", fontSize: 11, color: "#991B1B",
                }}>
                  {issues.map((msg, i) => <div key={i} style={{ marginTop: i ? 4 : 0 }}>⚠ {msg}</div>)}
                </div>
              )}

              <button onClick={addEdge} style={{
                width: "100%", padding: "8px", borderRadius: 8, border: "1.5px dashed #D1D5DB",
                background: "transparent", color: "#6B7280", fontSize: 12, cursor: "pointer", marginTop: 4,
                display: "flex", alignItems: "center", justifyContent: "center", gap: 6,
              }}>
                <span style={{ fontSize: 16, lineHeight: 1 }}>+</span> Add arrow
              </button>

              {/* Variables: auto-classified role + conditioning toggle */}
              {a.nodes.length > 0 && (
                <div style={{ marginTop: 20, paddingTop: 16, borderTop: "1px solid #F3F4F6" }}>
                  <div style={sectionTitle}>Variables</div>
                  {a.nodes.map(n => {
                    const s = styleFor(a, n);
                    const d = a.declared[n];
                    const locked = d === "unmeasured" || d === "selection" || d === "exposure" || d === "outcome";
                    const why = d === "unmeasured" ? "Unmeasured variables cannot be adjusted for"
                      : d === "selection" ? "The data are already conditioned on a selection node"
                      : "Exposure and outcome are not part of the adjustment set";
                    return (
                      <div key={n} style={{
                        display: "grid", gridTemplateColumns: "1fr auto auto", gap: 8, alignItems: "center",
                        padding: "4px 0", borderBottom: "1px solid #F9FAFB", fontSize: 12,
                      }}>
                        <span style={{ fontFamily: "'IBM Plex Mono', monospace", color: "#111827", overflow: "hidden", textOverflow: "ellipsis" }}>{n}</span>
                        <span style={{ display: "flex", gap: 4, alignItems: "center" }}>
                          {d !== "measured" && !a.nodes.includes(n + "*") && !n.startsWith("U_") && (
                            <button onClick={() => addMeasured(n)} title={`Add ${n}* — the measured version of ${n} — with its own error term`} style={{
                              fontSize: 10, padding: "1px 5px", borderRadius: 6, border: "1px solid #E5E7EB",
                              background: "#fff", color: "#6B7280", cursor: "pointer",
                            }}>+ X*</button>
                          )}
                          <span style={chip(s, { borderStyle: s.dash ? "dashed" : "solid" })}>{s.label}</span>
                          {d === "unmeasured" && <span style={chip(declMap.unmeasured)}>latent</span>}
                          {d === "selection" && <span style={chip(declMap.selection)}>S</span>}
                          {d === "modifier" && <span style={chip(declMap.modifier)}>modifier</span>}
                          {d === "measured" && <span style={chip(declMap.measured)}>measured</span>}
                        </span>
                        <label title={locked ? why : "Condition on this variable (drawn with a box)"} style={{
                          display: "flex", alignItems: "center", gap: 4, fontSize: 11,
                          color: locked ? "#D1D5DB" : "#374151", cursor: locked ? "not-allowed" : "pointer",
                          visibility: d === "exposure" || d === "outcome" ? "hidden" : "visible",
                        }}>
                          <input type="checkbox" disabled={locked} checked={a.Z.includes(n)} onChange={() => toggle(n)} />
                          Adjust
                        </label>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Legend */}
              <div style={{ marginTop: 20, paddingTop: 16, borderTop: "1px solid #F3F4F6" }}>
                <div style={sectionTitle}>Legend</div>
                <div style={{ fontSize: 11, color: "#6B7280", marginBottom: 6 }}>
                  You declare these; every other role is worked out from the arrows.
                </div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 5, marginBottom: 10 }}>
                  {DECLARED.filter(r => r.id !== "auto").map(r => <span key={r.id} style={chip(r)}>{r.label}</span>)}
                </div>
                {usedStructRoles.length > 0 && (
                  <>
                    <div style={{ fontSize: 11, color: "#6B7280", marginBottom: 6 }}>Classified in this DAG:</div>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 5 }}>
                      {usedStructRoles.map(r => <span key={r} style={chip(STRUCT_ROLES[r])}>{STRUCT_ROLES[r].label}</span>)}
                    </div>
                  </>
                )}
                <div style={{ fontSize: 11, color: "#6B7280", marginTop: 10 }}>
                  □ box = conditioned on (adjusted, restricted or selected) · dashed = unmeasured · double ring = measured version (X*).
                  Use “+ X*” in the variable list to add a measured version with its own error term.
                </div>
              </div>
            </div>
          ) : (
            <div style={{ flex: 1, overflowY: "auto", padding: 16 }}>
              <pre style={{
                fontSize: 11, lineHeight: 1.7, color: "#1F2937", background: "#F9FAFB",
                border: "1px solid #E5E7EB", borderRadius: 8, padding: 14, whiteSpace: "pre-wrap",
                fontFamily: "'IBM Plex Mono', monospace", margin: 0,
              }}>{rCode}</pre>
              <button onClick={copyCode} style={{
                marginTop: 10, width: "100%", padding: "8px", borderRadius: 8, border: "1px solid #E5E7EB",
                background: copied ? "#D1FAE5" : "#fff", color: copied ? "#059669" : "#374151",
                fontSize: 12, cursor: "pointer", fontWeight: 500,
              }}>{copied ? "✓ Copied to clipboard!" : "Copy R code"}</button>
            </div>
          )}
        </div>

        {/* Right panel */}
        <div style={{ background: "#F9FAFB", display: "flex", flexDirection: "column", alignItems: "stretch", padding: 24, gap: 12, overflowY: "auto" }}>
          <div style={{
            position: "relative", flex: 1, minHeight: 320, background: "#fff", borderRadius: 12, border: "1px solid #E5E7EB",
            overflow: "hidden", display: "flex", alignItems: "center", justifyContent: "center",
          }}>
            {a.nodes.length > 1 && (
              <button onClick={() => setLayoutMode(m => m === "free" ? "ordered" : "free")}
                title="Free layout, or causal/time order from left to right (columns from names like A0, L1, Y2, else from the arrows)"
                style={{
                  position: "absolute", top: 10, right: 110, zIndex: 1, fontSize: 11, padding: "4px 10px",
                  borderRadius: 8, border: `1px solid ${layoutMode === "ordered" ? "#2563EB" : "#E5E7EB"}`,
                  background: layoutMode === "ordered" ? "#EFF6FF" : "#fff", color: "#374151", cursor: "pointer",
                }}>{layoutMode === "ordered" ? "⇢ Time order" : "⇢ Time order: off"}</button>
            )}
            {a.nodes.length > 1 && (
              <button onClick={() => setRelayout(k => k + 1)} title="Discard manual positions and lay the diagram out again" style={{
                position: "absolute", top: 10, right: 10, zIndex: 1, fontSize: 11, padding: "4px 10px",
                borderRadius: 8, border: "1px solid #E5E7EB", background: "#fff", color: "#374151", cursor: "pointer",
              }}>↻ Re-arrange</button>
            )}
            <div style={{ width: "100%", height: "100%" }}>
              <DAGCanvas a={a} onToggle={toggle} relayoutSignal={relayout} layoutMode={layoutMode} width={600} height={400} />
            </div>
          </div>

          <AdjustmentPanel a={a} onUse={useSet} />

          <div style={{ fontSize: 11, color: "#9CA3AF", textAlign: "center" }}>
            Drag nodes to rearrange · double-click a node to condition on it · dashed = unmeasured
          </div>
        </div>
      </div>
    </div>
  );
}
