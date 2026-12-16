// Plotly figures for the chart builder, compare, the group table and the thesis screen. Points come in
// already measured or already grouped; this module only lays them out.

import { natural } from "./data.js?v=4";

const SLOTS = 8;
const SYMBOLS = ["circle", "square", "diamond", "triangle-up", "triangle-down", "cross", "x", "star"];
const ROLE_SYMBOLS = { A: "circle", B: "square", C: "diamond", D: "triangle-up", E: "triangle-down" };
const ROLE_DASH = { A: "solid", B: "dot", C: "dash", D: "dashdot", E: "longdash" };
const COLOUR_DASH = ["solid", "dash", "dot", "dashdot", "longdash", "longdashdot"];

const colourMaps = new Map();
export function resetColours() { colourMaps.clear(); }
function slotOf(field, values) {
  if (!colourMaps.has(field)) colourMaps.set(field, new Map());
  const m = colourMaps.get(field);
  const used = new Set(m.values());
  for (const v of [...values].sort(natural)) {
    if (m.has(v)) continue;
    let k = 0;
    while (used.has(k) && k < SLOTS) k++;
    if (k < SLOTS) { m.set(v, k); used.add(k); }
  }
  return (v) => (m.has(v) ? m.get(v) : -1);
}

function css(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

export function themeColours() {
  return {
    series: Array.from({ length: SLOTS }, (_, k) => css(`--s${k + 1}`)),
    other: css("--other"), ink: css("--ink"), ink2: css("--ink-2"), muted: css("--muted"),
    grid: css("--grid"), axis: css("--axis"), surface: css("--surface"),
  };
}

function range(lo, hi, log) {
  const a = lo === "" || lo === null || lo === undefined ? null : Number(lo);
  const b = hi === "" || hi === null || hi === undefined ? null : Number(hi);
  if (a === null && b === null) return undefined;
  const f = (v) => (v === null || !Number.isFinite(v) ? null : log ? (v > 0 ? Math.log10(v) : null) : v);
  return [f(a), f(b)];
}

// points: [{facet, colour, role, x, y, lb, series, hover, ref, lo, hi}]
// opts: {colourField, roleMode, xTitle, yTitle, logX, logY, lines, type, facetCols, facetOrder, title, height,
//        markerSize, legend, yMin, yMax, xMin, xMax, refY, fontSize, colourOrder}
let plotlyLoading;
const pendingPlots = new WeakMap();

function loadPlotly() {
  if (window.Plotly) return Promise.resolve(window.Plotly);
  if (!plotlyLoading) {
    plotlyLoading = new Promise((resolve) => {
      const script = document.createElement("script");
      script.src = "https://cdnjs.cloudflare.com/ajax/libs/plotly.js/2.34.0/plotly.min.js";
      script.onload = () => resolve(window.Plotly ?? null);
      script.onerror = () => resolve(null);
      document.head.append(script);
    });
  }
  return plotlyLoading;
}

function queuePlot(el, paint) {
  const previous = pendingPlots.get(el);
  const job = Promise.resolve(previous).catch(() => {}).then(() => {
    if (el.isConnected && pendingPlots.get(el) === job) return paint(() => el.isConnected && pendingPlots.get(el) === job);
  });
  pendingPlots.set(el, job);
  return job;
}

export function clearPlot(el, message) {
  return queuePlot(el, () => {
    if (el.data) window.Plotly?.purge(el);
    el.textContent = message;
  });
}

function renderPlot(el, traces, layout) {
  return queuePlot(el, async (current) => {
    const plotly = await loadPlotly();
    if (!current()) return;
    if (!plotly) {
      el.textContent = "The chart library could not load. The tables and CSV exports are still available.";
      return;
    }
    if (!el.data) el.replaceChildren();
    try {
      await plotly.react(el, traces, layout, config());
    } catch (e) {
      console.error(e);
      if (current()) {
        if (el.data) plotly.purge(el);
        el.textContent = "This chart could not be drawn. Use the plotted values table to inspect the data.";
      }
    }
  });
}

export async function draw(el, points, opts) {
  const th = themeColours();
  const type = opts.type || (opts.lines ? "lines" : "markers");
  const facets = opts.facetOrder || [...new Set(points.map((p) => p.facet))].sort(natural);
  if (facets.length > 24) {
    await clearPlot(el, `There are ${facets.length} panels. Choose a panel field with at most 24 values or narrow the filter.`);
    return { folded: 0 };
  }
  const colours = [...new Set(points.map((p) => p.colour))];
  const slot = slotOf(opts.colourField || "-", colours);
  const folded = colours.filter((c) => slot(c) < 0);
  const both = opts.roleMode === "both";
  const numericX = type !== "box" && points.every((p) => typeof p.x === "number" && Number.isFinite(p.x));
  const xCats = numericX ? null : [...new Set(points.map((p) => String(p.x)))].sort(opts.xOrder ? (a, b) => opts.xOrder.indexOf(a) - opts.xOrder.indexOf(b) : natural);
  const fs = Number(opts.fontSize) || 12;
  const ms = Number(opts.markerSize) || 9;

  const nF = Math.max(1, facets.length);
  const cols = Math.min(nF, opts.facetCols || (el.clientWidth < 640 ? 1 : nF === 2 || nF === 4 ? 2 : 3));
  const rows = Math.ceil(nF / cols);
  const traces = [];
  const legendSeen = new Set();
  const groups = new Map();
  for (const p of points) {
    const k = `${p.facet}\u0001${slot(p.colour) >= 0 ? p.colour : "\u0002other"}\u0001${both ? p.role : ""}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(p);
  }
  function slotKey(c) { return c === "\u0002other" ? SLOTS : slot(c); }
  const keys = [...groups.keys()].sort((a, b) => {
    const [fa, ca, ra] = a.split("\u0001"), [fb, cb, rb] = b.split("\u0001");
    return facets.indexOf(fa) - facets.indexOf(fb) || slotKey(ca) - slotKey(cb) || natural(ra, rb);
  });
  for (const k of keys) {
    const [fv, cv, role] = k.split("\u0001");
    const fi = facets.indexOf(fv);
    const axis = fi === 0 ? "" : String(fi + 1);
    const other = cv === "\u0002other";
    const s = other ? -1 : slot(cv);
    const colour = other ? th.other : th.series[s];
    const sym = both ? ROLE_SYMBOLS[role] || "circle" : other ? "circle" : SYMBOLS[s];
    const pts = groups.get(k).slice().sort((a, b) => natural(a.series, b.series) ||
      (numericX ? a.x - b.x : xCats.indexOf(String(a.x)) - xCats.indexOf(String(b.x))));
    const name = other ? `Other (${folded.length} values)` : both ? `${cv || "-"} · ${opts.roleLabel || "role"} ${role}` : cv || "-";
    const lg = `${cv}|${both ? role : ""}`;
    const base = { xaxis: `x${axis}`, yaxis: `y${axis}`, name, legendgroup: lg, showlegend: opts.legend !== false && !legendSeen.has(lg) };
    legendSeen.add(lg);
    if (type === "bar") {
      traces.push({ ...base, type: "bar", x: pts.map((p) => (numericX ? p.x : String(p.x))), y: pts.map((p) => p.y),
        marker: { color: colour, opacity: pts.map((p) => (p.lb ? 0.45 : 1)), line: { color: colour, width: pts.map((p) => (p.lb ? 2 : 0)) } },
        hovertext: pts.map((p) => p.hover), customdata: pts.map((p) => p.ref), hovertemplate: "%{hovertext}<extra></extra>", textposition: "none",
        error_y: errorBars(pts, colour) });
      continue;
    }
    if (type === "box") {
      traces.push({ ...base, type: "box", x: pts.map((p) => String(p.x)), y: pts.map((p) => p.y), marker: { color: colour, size: Math.max(3, ms - 4) },
        line: { color: colour }, boxpoints: "all", jitter: 0.4, pointpos: 0, hovertext: pts.map((p) => p.hover), customdata: pts.map((p) => p.ref),
        hovertemplate: "%{hovertext}<extra></extra>" });
      continue;
    }
    const X = [], Y = [], S = [], T = [], R = [], LO = [], HI = [];
    let last = null;
    for (const p of pts) {
      if (last !== null && p.series !== last) { X.push(null); Y.push(null); S.push("circle"); T.push(""); R.push(null); LO.push(0); HI.push(0); }
      X.push(numericX ? p.x : String(p.x)); Y.push(p.y); S.push(p.lb ? `${sym}-open` : sym); T.push(p.hover); R.push(p.ref);
      LO.push(p.lo !== undefined && p.lo !== null ? p.y - p.lo : 0); HI.push(p.hi !== undefined && p.hi !== null ? p.hi - p.y : 0);
      last = p.series;
    }
    const tr = { ...base, type: "scatter", mode: type === "lines" ? "lines+markers" : "markers", x: X, y: Y, connectgaps: false,
      line: { color: colour, width: 2, dash: both ? ROLE_DASH[role] || "solid" : COLOUR_DASH[s % COLOUR_DASH.length] || "solid" },
      marker: { color: colour, size: ms, symbol: S, line: { color: S.map((x) => (x.endsWith("-open") ? colour : th.surface)), width: S.map((x) => (x.endsWith("-open") ? 2 : 1)) } },
      text: T, customdata: R, hovertemplate: "%{text}<extra></extra>" };
    if (pts.some((p) => p.lo !== undefined)) tr.error_y = { type: "data", symmetric: false, array: HI, arrayminus: LO, color: colour, thickness: 1.2, width: 3 };
    traces.push(tr);
  }
  if (points.some((p) => p.lb) && opts.legend !== false) {
    traces.push({ type: "scatter", mode: "markers", x: [null], y: [null], name: type === "bar" ? "pale bar = lower bound (≥)" : "hollow = lower bound (≥)",
      marker: { color: th.ink2, size: 9, symbol: "circle-open", line: { color: th.ink2, width: 2 } }, hoverinfo: "skip" });
  }

  const axisBase = {
    gridcolor: th.grid, linecolor: th.axis, zerolinecolor: th.axis, tickfont: { color: th.ink2, size: fs - 1 },
    title: { font: { color: th.ink2, size: fs } }, automargin: true,
  };
  const height = Number(opts.height) || Math.max(380, rows * 300 + 120);
  const layout = {
    paper_bgcolor: th.surface, plot_bgcolor: th.surface, font: { family: "system-ui, -apple-system, Segoe UI, sans-serif", color: th.ink, size: fs },
    margin: { l: 60, r: 16, t: 40 + (opts.title ? 26 : 0), b: 60 }, height,
    hovermode: "closest", hoverlabel: { bgcolor: th.surface, bordercolor: th.axis, font: { color: th.ink, size: 12 } },
    showlegend: opts.legend !== false,
    legend: { orientation: "h", y: -0.28 / rows, yanchor: "top", x: 0, font: { size: fs - 1, color: th.ink2 } },
    grid: { rows, columns: cols, pattern: "independent", xgap: 0.08, ygap: 0.22 / Math.max(1, rows - 0.5) },
    annotations: [], shapes: [], barmode: "group", boxmode: "group",
  };
  if (opts.title) layout.title = { text: esc(opts.title), font: { size: fs + 3, color: th.ink }, x: 0, xanchor: "left" };
  const refY = opts.refY === "" || opts.refY === null || opts.refY === undefined ? null : Number(opts.refY);
  for (let i = 0; i < nF; i++) {
    const a = i === 0 ? "" : String(i + 1);
    const lastRow = Math.floor(i / cols) === rows - 1 || i + cols >= nF;
    layout[`xaxis${a}`] = { ...axisBase, type: numericX ? (opts.logX ? "log" : "linear") : "category",
      categoryorder: numericX ? undefined : "array", categoryarray: xCats || undefined, range: numericX ? range(opts.xMin, opts.xMax, opts.logX) : undefined,
      matches: i === 0 ? undefined : "x", title: { ...axisBase.title, text: lastRow ? opts.xTitle : "" }, showticklabels: true };
    layout[`yaxis${a}`] = { ...axisBase, type: opts.logY ? "log" : "linear", matches: i === 0 ? undefined : "y",
      range: range(opts.yMin, opts.yMax, opts.logY),
      title: { ...axisBase.title, text: i % cols === 0 ? opts.yTitle : "" }, rangemode: opts.logY ? undefined : "tozero" };
    if (facets.length > 1 || (facets.length === 1 && facets[0] !== "")) {
      layout.annotations.push({ text: `<b>${esc(facets[i])}</b>`, xref: `x${a} domain`, yref: `y${a} domain`, x: 0, y: 1.02,
        xanchor: "left", yanchor: "bottom", showarrow: false, font: { size: fs, color: th.ink } });
    }
    if (refY !== null && Number.isFinite(refY)) {
      layout.shapes.push({ type: "line", xref: `x${a} domain`, yref: `y${a}`, x0: 0, x1: 1, y0: refY, y1: refY, line: { color: th.ink2, width: 1.5, dash: "dash" } });
    }
  }
  await renderPlot(el, traces, layout);
  return { folded: folded.length };
}

function errorBars(pts, colour) {
  if (!pts.some((p) => p.lo !== undefined)) return undefined;
  return { type: "data", symmetric: false, array: pts.map((p) => Math.max(0, (p.hi ?? p.y) - p.y)), arrayminus: pts.map((p) => Math.max(0, p.y - (p.lo ?? p.y))), color: colour, thickness: 1.2, width: 3 };
}

function config() {
  return { responsive: true, displaylogo: false, modeBarButtonsToRemove: ["lasso2d", "select2d"],
    toImageButtonOptions: { format: "png", filename: "gpu_sharing_chart", scale: 2 } };
}

// rows, cols: labels; z: rows x cols numbers (null for empty); text: same shape, shown in the cells
export function heatmap(el, { rows, cols, z, text, title, xTitle, yTitle, zTitle, logZ, height, fontSize }) {
  const th = themeColours();
  const fs = Number(fontSize) || 12;
  const zz = logZ ? z.map((r) => r.map((v) => (v !== null && v > 0 ? Math.log10(v) : null))) : z;
  const trace = { type: "heatmap", x: cols.map(String), y: rows.map(String), z: zz, text, texttemplate: "%{text}", hovertemplate: "%{y} · %{x}<br>%{text}<extra></extra>",
    colorscale: [[0, th.surface], [1, th.series[0]]], colorbar: { title: { text: logZ ? `log10 ${zTitle}` : zTitle, font: { color: th.ink2 } }, tickfont: { color: th.ink2 } },
    hoverongaps: false, xgap: 2, ygap: 2, textfont: { color: th.ink, size: fs - 1 } };
  const layout = { paper_bgcolor: th.surface, plot_bgcolor: th.surface, font: { color: th.ink, size: fs },
    margin: { l: 80, r: 16, t: title ? 50 : 24, b: 80 }, height: Number(height) || Math.max(360, rows.length * 34 + 160),
    xaxis: { type: "category", title: { text: xTitle, font: { color: th.ink2 } }, tickfont: { color: th.ink2 }, automargin: true },
    yaxis: { type: "category", autorange: "reversed", title: { text: yTitle, font: { color: th.ink2 } }, tickfont: { color: th.ink2 }, automargin: true } };
  if (title) layout.title = { text: esc(title), x: 0, xanchor: "left", font: { size: fs + 3 } };
  return renderPlot(el, [trace], layout);
}

export function esc(s) {
  return String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
}

export function exportImage(el, format, name) {
  if (!window.Plotly || !el.data) return;
  return window.Plotly.downloadImage(el, { format, filename: name, width: el.clientWidth || 900, height: el.clientHeight || 500, scale: format === "png" ? 2 : 1 });
}
