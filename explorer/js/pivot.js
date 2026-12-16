// Group and table: group the measured values of the current filter by any fields, summarise them, and
// draw the grouped table as a chart. Every number in the table is a summary (mean, median, ...) of
// values the backend measured; the summary is named in every column header.

import { D, items, byLevel, fieldValue, metricValue, fmt, natural, csv, download, metricLabel, ruleText, displayModelField } from "./data.js?v=4";
import { draw, heatmap, exportImage, esc } from "./chart.js?v=4";
import { h, copyText, tsv } from "./ui.js?v=4";

export const AGGS = [["mean", "Mean"], ["median", "Median"], ["min", "Min"], ["max", "Max"], ["p90", "90th percentile"], ["std", "Std. deviation"], ["sum", "Sum"], ["count", "Count"]];
const AGG_WORD = Object.fromEntries(AGGS);
const lower = (t) => (/^[A-Z][a-z]/.test(t) ? t.charAt(0).toLowerCase() + t.slice(1) : t);

export function defaultPivot() {
  return { rows: ["node", "setting"], col: "", vals: [{ m: "tot_fin_req_s", agg: "mean" }], role: "A", unit: "level",
    sort: null, chart: { type: "bar", v: 0, logY: false, title: "" } };
}

export function aggregate(vals, how) {
  const xs = vals.map((x) => x.v).filter((v) => typeof v === "number" && Number.isFinite(v));
  if (!xs.length) return how === "count" ? { v: 0, lb: false, n: 0 } : null;
  const lb = vals.some((x) => x.lb);
  if (how === "std" && (lb || xs.length < 2)) return null;
  const s = xs.slice().sort((a, b) => a - b);
  const q = (p) => { const i = (s.length - 1) * p; const lo = Math.floor(i), hi = Math.ceil(i); return s[lo] + (s[hi] - s[lo]) * (i - lo); };
  const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
  let v;
  if (how === "mean") v = mean;
  else if (how === "median") v = q(0.5);
  else if (how === "min") v = s[0];
  else if (how === "max") v = s[s.length - 1];
  else if (how === "p90") v = q(0.9);
  else if (how === "sum") v = xs.reduce((a, b) => a + b, 0);
  else if (how === "count") return { v: xs.length, lb: false, n: xs.length };
  else if (how === "std") v = Math.sqrt(xs.reduce((a, b) => a + (b - mean) ** 2, 0) / (xs.length - 1));
  return { v, lb: lb && how !== "std", n: xs.length, lo: s[0], hi: s[s.length - 1] };
}

export function records(res, role, unit) {
  const out = [];
  for (const it of items(res)) {
    for (const L of byLevel(it)) {
      const here = Object.keys(L.d).sort();
      let roles;
      if (unit === "level") {
        roles = [here.includes(role) ? role : here[0]];
      } else roles = role === "both" ? here : here.filter((r) => r === role);
      for (const r of roles) {
        const x = L.d[r];
        const dd = { ...L.d, __role: r, __run: L.run_id };
        const fv = (f) => {
          if (f === "level") return String(x.level);
          if (f === "attempt_id") return L.attempt_id;
          return fieldValue(it, dd, f && f.startsWith("R.") ? `${unit === "level" && role !== "both" ? role : r}.${f.slice(2)}` : f);
        };
        out.push({ it, L, role: r, x, fv });
      }
    }
  }
  return out;
}

export function pivotGrainError(P) {
  const gpu = P.vals.some((v) => D.metric[v.m].source === "gpu");
  const model = P.vals.some((v) => D.metric[v.m].source !== "gpu");
  if (gpu && model) return "Group GPU and per-model metrics in separate tables because they count different observations.";
  if (gpu && P.unit !== "level") return "Choose one GPU level to count each GPU observation once.";
  if (model && P.unit !== "model") return "Choose one model in one level for per-model measurements.";
  if (gpu && P.role === "both" && [...P.rows, P.col].some((f) => f.startsWith("R.") || f === "role")) {
    return "Choose a reference model for the role-relative grouping fields.";
  }
  return "";
}

export function build(P, res) {
  const error = pivotGrainError(P);
  if (error) return { error };

  const recs = records(res, P.role, P.unit);
  const groups = new Map();
  const colVals = new Set();
  for (const rc of recs) {
    const rk = P.rows.map((f) => rc.fv(f));
    const cv = P.col ? rc.fv(P.col) : "";
    colVals.add(cv);
    const k = JSON.stringify(rk);
    if (colVals.size * P.vals.length > 120) return { error: "Too many columns. Choose a column field with fewer values or narrow the filter." };
    if (!groups.has(k)) groups.set(k, { keys: rk, cells: new Map(), n: 0, runs: new Set() });
    const g = groups.get(k);
    g.n++;
    g.runs.add(`${rc.it.node}|${rc.L.run_id}`);
    if (!g.cells.has(cv)) g.cells.set(cv, P.vals.map(() => []));
    const cell = g.cells.get(cv);
    P.vals.forEach((val, i) => {
      const mv = metricValue(rc.it.node, rc.x, val.m);
      if (mv) cell[i].push({ ...mv, ref: {
        node: rc.it.node, scenario_id: rc.it.s.scenario_id, run_id: rc.L.run_id,
        attempt_id: rc.L.attempt_id, level: rc.L.level,
        ...(P.unit === "model" ? { role: rc.role, tenant: rc.x.tenant } : {}),
      } });
    });
  }
  const cols = [...colVals].sort(natural);
  const rows = [...groups.values()].sort((a, b) => {
    for (let i = 0; i < a.keys.length; i++) { const c = natural(a.keys[i], b.keys[i]); if (c) return c; }
    return 0;
  });
  if (rows.length * cols.length * P.vals.length > 50000) return { error: "Too many table cells. Narrow the filter or reduce the grouping fields." };
  for (const g of rows) {
    g.out = new Map();
    for (const cv of cols) {
      const cell = g.cells.get(cv);
      g.out.set(cv, P.vals.map((val, i) => {
        if (!cell) return null;
        const a = aggregate(cell[i], val.agg);
        return { ...a, v: a?.v ?? null, n: cell[i].length, refs: cell[i].map((entry) => entry.ref) };
      }));
    }
  }
  return { recs, rows, cols };
}

function colTitle(P, cv, val) {
  const m = D.metric[val.m];
  const name = `${AGG_WORD[val.agg]} ${lower(m.label)} (${val.agg === "count" ? "values" : m.unit})`;
  return P.col ? `${cv || "-"} · ${name}` : name;
}

function tableRows(P, T, ctx) {
  const headers = (columns) => [...P.rows.map((f) => ctx.nice(f)), ...columns.flatMap((cv) => P.vals.map((v) => colTitle(P, cv, v))),
    P.unit === "level" ? "GPU levels grouped" : "Model levels grouped", "Distinct runs"];
  const body = T.rows.map((g) => [...g.keys, ...T.cols.flatMap((cv) => g.out.get(cv).map((a) => a)), g.n, g.runs.size]);
  return { hdr: headers(T.cols), displayHeaders: headers(T.cols.map((value) => displayModelField(P.col, value))), body };
}

function sortBody(P, body) {
  if (!P.sort) return body;
  const { k, dir } = P.sort;
  const val = (c) => (c && typeof c === "object" ? c.v : c);
  return body.slice().sort((a, b) => {
    const x = val(a[k]), y = val(b[k]);
    if (x === null || x === undefined) return 1;
    if (y === null || y === undefined) return -1;
    return (typeof x === "number" && typeof y === "number" ? x - y : natural(String(x), String(y))) * dir;
  });
}

const cellText = (c) => (c && typeof c === "object" && c.v === null ? "-" : c && typeof c === "object" ? `${c.lb ? "≥" : ""}${fmt(c.v)}` : c === null || c === undefined ? "-" : String(c));
// Keep display-unit conversion artifacts out of machine-readable decimal values.
export function csvNumber(value) {
  return value == null ? "" : Number(value.toPrecision(15));
}

export function groupedCSV(hdr, body, nKeys) {
  const nValues = hdr.length - nKeys - 2;
  const heading = hdr.flatMap((name, i) => i >= nKeys && i < nKeys + nValues
    ? [name, `${name} lower_bound`, `${name} observation_count`, `${name} contributing_levels`] : [name]);
  return csv([heading, ...body.map((row) => row.flatMap((c, i) => i >= nKeys && i < nKeys + nValues
    ? [csvNumber(c?.v), c?.v == null ? "" : Number(Boolean(c.lb)), c?.n ?? 0, JSON.stringify(c?.refs ?? [])] : [c]))]);
}

export function renderPivot(main, ctx) {
  const { S } = ctx;
  const P = S.pivot;
  const card = h("section", { class: "card" });
  main.append(card);
  card.append(h("h2", {}, "Group and table"));
  card.append(h("p", { class: "small" }, "Pick how to group the runs in the filter (rows, and optionally columns), then which measured values to summarise. The table updates at once; \"Draw it\" turns it into a bar, line or heat-map chart. Each value counted is one model in one level of a run, or one GPU level."));
  if (!S.res) { card.append(h("p", {}, S.err || "No result.")); return; }
  const redraw = () => { ctx.save(); ctx.render(); };

  card.append(h("div", { class: "row presets" }, h("span", { class: "small" }, "Start from:"),
    ...PRESETS.map((p) => h("button", { type: "button", onclick: () => { Object.assign(P, JSON.parse(JSON.stringify(p.p))); P.sort = null; redraw(); } }, p.name))));

  const build1 = h("div", { class: "pivot-build" });
  const rowsBox = h("div", { class: "pb" }, h("div", { class: "pb-t" }, "1 · Rows (group by)"));
  P.rows.forEach((f, i) => {
    rowsBox.append(h("div", { class: "pb-i" }, ctx.fieldSelect(f, (v) => { P.rows[i] = v; P.sort = null; redraw(); }, `Row field ${i + 1}`, ["level", "attempt_id"]),
      h("button", { type: "button", class: "x", "aria-label": "Remove this row field", onclick: () => { P.rows.splice(i, 1); P.sort = null; redraw(); } }, "×")));
  });
  if (P.rows.length < 4) rowsBox.append(h("button", { type: "button", onclick: () => { P.rows.push("node"); redraw(); } }, "+ Add a row field"));
  const colBox = h("div", { class: "pb" }, h("div", { class: "pb-t" }, "2 · Columns (optional)"),
    ctx.fieldSelect(P.col || "none", (v) => { P.col = v === "none" ? "" : v; P.sort = null; redraw(); }, "Column field", ["level"]));
  const valBox = h("div", { class: "pb" }, h("div", { class: "pb-t" }, "3 · Values"));
  P.vals.forEach((val, i) => {
    const ag = h("select", { class: "agg", "aria-label": `Summary ${i + 1}` }, ...AGGS.map(([k, t]) => h("option", { value: k, selected: val.agg === k }, t)));
    ag.addEventListener("change", () => { val.agg = ag.value; redraw(); });
    valBox.append(h("div", { class: "pb-i" }, ag, ctx.metricSelect(val.m, (v) => { val.m = v; redraw(); }, `Value ${i + 1}`),
      P.vals.length > 1 ? h("button", { type: "button", class: "x", "aria-label": "Remove this value", onclick: () => { P.vals.splice(i, 1); P.chart.v = 0; redraw(); } }, "×") : null));
  });
  if (P.vals.length < 6) valBox.append(h("button", { type: "button", onclick: () => { P.vals.push({ m: "J_per_out_tok", agg: "mean" }); redraw(); } }, "+ Add a value"));
  const unit = h("select", { "aria-label": "What one value is" },
    h("option", { value: "level", selected: P.unit === "level" }, "One GPU level (for GPU, energy and all-model totals)"),
    h("option", { value: "model", selected: P.unit === "model" }, "One model in one level"));
  unit.addEventListener("change", () => { P.unit = unit.value; redraw(); });
  const role = h("select", { "aria-label": "Role" }, ...[["A", "Model A"], ["B", "Model B"], ["both", "Both models"]].map(([k, t]) => h("option", { value: k, selected: P.role === k }, t)));
  role.addEventListener("change", () => { P.role = role.value; redraw(); });
  const unitBox = h("div", { class: "pb" }, h("div", { class: "pb-t" }, "4 · Count"), h("label", { class: "lbl" }, "Each value is", unit),
    h("label", { class: "lbl" }, P.unit === "level" ? "Reference model for grouping fields" : "Models", role));
  build1.append(rowsBox, colBox, valBox, unitBox);
  card.append(build1);

  const T = build(P, S.res);
  if (T.error) { card.append(h("p", { class: "note" }, T.error)); return; }
  const { hdr, displayHeaders, body } = tableRows(P, T, ctx);
  const sorted = sortBody(P, body);
  const nKeys = P.rows.length;
  card.append(h("div", { class: "row" },
    h("b", {}, `${T.rows.length} groups`), h("span", { class: "small" }, `from ${T.recs.length} ${P.unit === "level" ? "GPU levels" : "model levels"}`),
    h("button", { type: "button", onclick: () => download("grouped_table.csv", groupedCSV(hdr, sorted, nKeys)) }, "CSV"),
    h("button", { type: "button", onclick: () => copyText(tsv([hdr, ...sorted.map((r) => r.map(cellText))]), "Table copied") }, "Copy (paste into Excel or PowerPoint)")));
  const tw = h("div", { class: "tablewrap pivot" });
  const tb = h("table");
  tb.append(h("thead", {}, h("tr", {}, ...displayHeaders.map((t, k) => h("th", { class: k >= nKeys ? "num" : "", "aria-sort": P.sort?.k === k ? (P.sort.dir > 0 ? "ascending" : "descending") : "none" },
    h("button", { type: "button", class: "sortable", title: "Sort by this column", onclick: () => { P.sort = P.sort && P.sort.k === k ? { k, dir: -P.sort.dir } : { k, dir: k >= nKeys ? -1 : 1 }; redraw(); } },
    t, P.sort && P.sort.k === k ? (P.sort.dir > 0 ? " ▲" : " ▼") : ""))))));
  const tbody = h("tbody");
  const maxRows = 600;
  for (const r of sorted.slice(0, maxRows)) tbody.append(h("tr", {}, ...r.map((c, k) => h("td", { class: k >= nKeys ? "num" : "", title: c && typeof c === "object" ? `${c.n} values, from ${fmt(c.lo)} to ${fmt(c.hi)}` : "" }, cellText(displayModelField(P.rows[k], c))))));
  tb.append(tbody);
  tw.append(tb);
  card.append(tw);
  if (sorted.length > maxRows) card.append(h("p", { class: "small" }, `First ${maxRows} of ${sorted.length} groups; the CSV has them all.`));
  if (!T.rows.length) card.append(h("p", { class: "muted" }, "No values for this filter and grouping."));
  const rules = [...new Set(P.vals.map((v) => ruleText(v.m)).filter(Boolean))];
  for (const r of rules) card.append(h("div", { class: "rule" }, h("b", {}, "Rule: "), r));
  card.append(h("p", { class: "small" }, "\"≥\" marks a summary that includes a lower bound (a percentile with cut or timed-out requests), so the true value is at least that. Hover a cell for how many values it summarises and their range. GPU, energy and all-model values cover every model on the GPU in that level."));

  const cc = P.chart;
  const chartCard = h("section", { class: "card" });
  main.append(chartCard);
  chartCard.append(h("h2", {}, "Draw it"));
  const type = h("select", { "aria-label": "Chart type" }, ...[["bar", "Bars"], ["lines", "Lines"], ["markers", "Points"], ["heatmap", "Heat map (rows × columns)"]].map(([k, t]) => h("option", { value: k, selected: cc.type === k }, t)));
  type.addEventListener("change", () => { cc.type = type.value; ctx.save(); paint(); });
  const vsel = h("select", { "aria-label": "Value to draw" }, ...P.vals.map((v, i) => h("option", { value: i, selected: cc.v === i }, `${AGG_WORD[v.agg]} ${metricLabel(v.m)}`)));
  vsel.addEventListener("change", () => { cc.v = Number(vsel.value); ctx.save(); paint(); });
  const logY = h("input", { type: "checkbox", checked: cc.logY });
  logY.addEventListener("change", () => { cc.logY = logY.checked; ctx.save(); paint(); });
  const ttl = h("input", { type: "text", value: cc.title || "", placeholder: "optional", "aria-label": "Chart title" });
  ttl.addEventListener("change", () => { cc.title = ttl.value; ctx.save(); paint(); });
  const errs = h("input", { type: "checkbox", checked: !!cc.range });
  errs.addEventListener("change", () => { cc.range = errs.checked; ctx.save(); paint(); });
  const plot = h("div", { class: "chart" });
  const note = h("p", { class: "small" });
  chartCard.append(h("div", { class: "controls" }, h("label", {}, "Chart type", type), h("label", {}, "Value", vsel), h("label", {}, "Title", ttl)),
    h("div", { class: "row" }, h("label", { class: "chk" }, logY, "Log scale (y)"), h("label", { class: "chk" }, errs, "Whiskers: min to max of each group"),
      h("button", { type: "button", onclick: () => exportImage(plot, "png", "grouped_chart") }, "PNG"),
      h("button", { type: "button", onclick: () => exportImage(plot, "svg", "grouped_chart") }, "SVG")), plot, note);
  const paint = () => {
    if (T.rows.length * T.cols.length > 3000) { plot.textContent = "Too many grouped values to draw. Narrow the grouping or export the table."; return; }
    if (!T.rows.length) { plot.innerHTML = '<p class="muted">Nothing to draw.</p>'; return; }
    const vi = Math.min(cc.v, P.vals.length - 1);
    const val = P.vals[vi];
    const m = D.metric[val.m];
    const yTitle = `${AGG_WORD[val.agg]} ${lower(m.label)} (${val.agg === "count" ? "values" : m.unit})`;
    const rowLabels = (keys) => keys.map((value, index) => displayModelField(P.rows[index], value));
    const colLabel = (value) => displayModelField(P.col, value);
    if (cc.type === "heatmap") {
      let rowsL, colsL, get;
      if (P.col) {
        rowsL = T.rows.map((g) => rowLabels(g.keys).join(" · "));
        colsL = T.cols.map(colLabel);
        get = (ri, ci) => T.rows[ri].out.get(T.cols[ci])[vi];
      } else if (P.rows.length >= 2) {
        const last = P.rows.length - 1;
        const prefixes = new Map(T.rows.map((g) => [g.keys.slice(0, last).join(" · "), rowLabels(g.keys.slice(0, last)).join(" · ")]));
        const rk = [...prefixes.keys()];
        const ck = [...new Set(T.rows.map((g) => g.keys[last]))].sort(natural);
        const at = new Map(T.rows.map((g) => [`${g.keys.slice(0, last).join(" · ")}\u0001${g.keys[last]}`, g.out.get("")[vi]]));
        rowsL = [...prefixes.values()]; colsL = ck.map((value) => displayModelField(P.rows[last], value));
        get = (ri, ci) => at.get(`${rk[ri]}\u0001${ck[ci]}`);
      } else { plot.innerHTML = '<p class="note">A heat map needs a column field or at least two row fields.</p>'; return; }
      if (rowsL.length * colsL.length > 3000) { plot.textContent = "Too many heat map cells. Narrow the grouping."; return; }
      const z = rowsL.map((_, ri) => colsL.map((_, ci) => { const a = get(ri, ci); return a ? a.v : null; }));
      const text = rowsL.map((_, ri) => colsL.map((_, ci) => { const a = get(ri, ci); return a?.v != null ? `${a.lb ? "≥" : ""}${fmt(a.v)}` : ""; }));
      plot.innerHTML = "";
      heatmap(plot, { rows: rowsL, cols: colsL, z, text, title: cc.title, zTitle: yTitle, logZ: cc.logY,
        xTitle: P.col ? ctx.nice(P.col) : ctx.nice(P.rows[P.rows.length - 1]), yTitle: (P.col ? P.rows : P.rows.slice(0, -1)).map(ctx.nice).join(" · ") });
      note.textContent = "Each cell is one group; the colour follows its value.";
      return;
    }
    const pts = [];
    const xf = P.rows[0];
    const colourBy = P.rows.length >= 2 ? 1 : P.col ? "col" : null;
    const facetBy = P.rows.length >= 3 ? 2 : P.rows.length >= 2 && P.col ? "col" : null;
    for (const g of T.rows) {
      const labels = rowLabels(g.keys);
      for (const cv of T.cols) {
        const a = g.out.get(cv)[vi];
        if (a?.v == null || (cc.logY && !(a.v > 0))) continue;
        const pick = (w) => (w === "col" ? colLabel(cv) : w === null ? "" : labels[w]);
        const xn = Number(g.keys[0]);
        const xv = cc.type !== "bar" && g.keys[0] !== "" && Number.isFinite(xn) ? xn : labels[0];
        const extra = P.rows.length > 3 ? ` · ${labels.slice(3).join(" · ")}` : "";
        const hover = [`<b>${esc(labels.join(" · "))}${P.col ? ` · ${esc(colLabel(cv))}` : ""}</b>`, `${esc(yTitle)}: ${a.lb ? "≥ " : ""}${esc(fmt(a.v))}`,
          `${a.n} values · range ${esc(fmt(a.lo))} to ${esc(fmt(a.hi))}`].join("<br>");
        pts.push({ facet: pick(facetBy), colour: `${pick(colourBy)}${extra}`, role: "A", x: xv, y: a.v, lb: a.lb, series: `${pick(facetBy)}|${pick(colourBy)}${extra}`,
          hover, ref: null, lo: cc.range && !a.lb && a.n > 1 && ["mean", "median", "min", "max", "p90"].includes(val.agg) ? a.lo : undefined, hi: cc.range && !a.lb && a.n > 1 && ["mean", "median", "min", "max", "p90"].includes(val.agg) ? a.hi : undefined });
      }
    }
    if (!pts.length) { plot.innerHTML = '<p class="muted">Nothing to draw.</p>'; return; }
    plot.innerHTML = "";
    const xOrder = [...new Set(T.rows.map((g) => displayModelField(xf, g.keys[0])))].sort(natural);
    draw(plot, pts, { colourField: `pivot:${colourBy === 1 ? P.rows[1] : P.col}`, roleMode: "A", xTitle: ctx.nice(xf), yTitle, logY: cc.logY,
      type: cc.type, title: cc.title, xOrder });
    note.textContent = `x: ${ctx.nice(xf)}${colourBy !== null ? ` · colour: ${ctx.nice(colourBy === "col" ? P.col : P.rows[1])}` : ""}${facetBy !== null ? ` · panels: ${ctx.nice(facetBy === "col" ? P.col : P.rows[2])}` : ""}. Change the order of the row fields to swap them.`;
  };
  setTimeout(paint, 0);
}

const PRESETS = [
  { name: "Energy per output token by setting and load", p: { rows: ["R.load", "setting", "node"], col: "", vals: [{ m: "J_per_out_tok", agg: "median" }], unit: "level", role: "A", chart: { type: "lines", v: 0, logY: true, title: "" } } },
  { name: "Finished rate of all models by setting and GPU", p: { rows: ["setting", "node"], col: "", vals: [{ m: "tot_fin_req_s", agg: "mean" }, { m: "tot_out_tok_s", agg: "mean" }], unit: "level", role: "A", chart: { type: "bar", v: 0, logY: false, title: "" } } },
  { name: "TTFT p90 by model and setting", p: { rows: ["R.model_id", "setting", "node"], col: "", vals: [{ m: "ttft_p90_ms", agg: "median" }, { m: "ttft_p90_ms", agg: "p90" }], unit: "model", role: "both", chart: { type: "bar", v: 0, logY: true, title: "" } } },
  { name: "Share within limits: setting × GPU", p: { rows: ["setting"], col: "node", vals: [{ m: "share_d020", agg: "mean" }], unit: "model", role: "both", chart: { type: "heatmap", v: 0, logY: false, title: "" } } },
  { name: "Power and GPU activity by engine", p: { rows: ["R.engine_alias", "node"], col: "", vals: [{ m: "power_mean_W", agg: "mean" }, { m: "dcgm_SMACT", agg: "mean" }, { m: "dcgm_DRAMA", agg: "mean" }], unit: "level", role: "A", chart: { type: "bar", v: 0, logY: false, title: "" } } },
  { name: "GPU levels per family", p: { rows: ["family"], col: "node", vals: [{ m: "tot_n_sent", agg: "count" }], unit: "level", role: "A", chart: { type: "bar", v: 0, logY: false, title: "" } } },
];
