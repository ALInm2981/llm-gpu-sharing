// The start screen and the thesis screen: each finding of the Results chapter with its text, figures and
// tables as in the thesis, and buttons that load the data behind it into the chart, table or compare screens.

import { D, metricLabel, fmt } from "./data.js?v=4";
import { h } from "./ui.js?v=4";

function findings() {
  const out = [];
  if (!D.thesis) return out;
  for (const rq of D.thesis.rqs) for (const p of rq.parts) for (const f of p.findings) out.push({ f, rq, p });
  return out;
}

export function findingById(id) {
  return findings().find((x) => x.f.id === id) || null;
}

function short(t, n = 120) {
  if (!t) return "";
  const s = t.split(/(?<=[.!?])\s/)[0];
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
}

function table(tb) {
  const t = h("table", { class: "thesis-table" });
  const head = h("thead"), body = h("tbody");
  for (const r of tb.rows) {
    const tr = h("tr", {}, ...r.cells.map(([span, txt]) => h(r.head ? "th" : "td", { colspan: span > 1 ? span : null, class: /^[≥<>\d.,\-–\s%]+$/.test(txt) && !r.head ? "num" : "" }, txt)));
    (r.head ? head : body).append(tr);
  }
  t.append(head, body);
  return h("figure", { class: "tfig" }, h("figcaption", {}, tb.caption), h("div", { class: "tablewrap" }, t));
}

function figure(fg) {
  if (!fg.src) return h("p", { class: "muted small" }, `Figure not exported: ${fg.caption}`);
  return h("figure", { class: "tfig" }, h("a", { href: fg.src, target: "_blank", rel: "noopener", title: "Open the figure full size" },
    h("img", { src: fg.src, alt: fg.caption, loading: "lazy" })), h("figcaption", {}, fg.caption));
}

function nav(ctx) {
  const { S } = ctx;
  const box = h("nav", { class: "tnav", "aria-label": "Thesis findings" });
  for (const rq of D.thesis.rqs) {
    box.append(h("button", { type: "button", class: "tnav-rq" + (S.thesis === rq.id ? " on" : ""), onclick: () => ctx.openThesis(rq.id) }, rq.title));
    for (const p of rq.parts) {
      if (p.title) box.append(h("div", { class: "tnav-part" }, p.title));
      for (const f of p.findings)
        box.append(h("button", { type: "button", class: "tnav-f" + (S.thesis === f.id ? " on" : ""), onclick: () => ctx.openThesis(f.id), title: short(f.lead, 300) },
          h("b", {}, f.id), " ", short(f.lead, 70)));
    }
  }
  return box;
}

export function renderThesis(main, ctx) {
  const { S } = ctx;
  const card = h("section", { class: "card" });
  main.append(card);
  if (!D.thesis || !D.thesis.rqs.length) {
    card.append(h("h2", {}, "Thesis findings"), h("p", { class: "note" }, "Thesis findings are unavailable. Check that the workbench and its data directory are served together."));
    return;
  }
  const all = findings();
  if (!S.thesis) S.thesis = D.thesis.rqs[0].id;
  const grid = h("div", { class: "tgrid" });
  card.append(grid);
  grid.append(nav(ctx));
  const body = h("div", { class: "tbody" });
  grid.append(body);
  const rq = D.thesis.rqs.find((r) => r.id === S.thesis);
  if (rq) { rqPage(body, rq, ctx); return; }
  const k = all.findIndex((x) => x.f.id === S.thesis);
  if (k < 0) { body.append(h("p", { class: "muted" }, "Pick a finding on the left.")); return; }
  const { f, rq: r, p } = all[k];
  const prev = all[k - 1], next = all[k + 1];
  body.append(h("div", { class: "row tcrumbs" }, h("span", { class: "small" }, `${r.title}${p.title ? ` › ${p.title}` : ""}`),
    h("span", { class: "grow" }),
    h("button", { type: "button", disabled: !prev, onclick: () => ctx.openThesis(prev.f.id) }, prev ? `← ${prev.f.id}` : "←"),
    h("button", { type: "button", disabled: !next, onclick: () => ctx.openThesis(next.f.id) }, next ? `${next.f.id} →` : "→")));
  const sel = D.sel.selections.find((s) => s.id === f.id);
  body.append(h("h2", {}, `${f.id}${sel ? `: ${sel.question}` : ""}`));
  body.append(h("div", { class: "tquote" }, ...f.paras.map((t) => h("p", {}, t))));
  for (const fg of f.figures) body.append(figure(fg));
  for (const tb of f.tables) body.append(table(tb));
  body.append(explore(f, sel, ctx));
  if (f.appendix.length) {
    const d = h("details", { class: "section" }, h("summary", {}, `More figures from the appendix (${f.appendix.length})`));
    d.addEventListener("toggle", () => { if (d.open && !d.dataset.filled) { d.dataset.filled = "1"; for (const fg of f.appendix) d.append(figure(fg)); } });
    body.append(d);
  }
}

function explore(f, sel, ctx) {
  const { S } = ctx;
  const box = h("div", { class: "explore" });
  box.append(h("h3", {}, "Explore the data behind it"));
  if (!sel) { box.append(h("p", { class: "muted" }, "No selection file for this finding.")); return box; }
  const ms = (f.metrics.length ? f.metrics : ["ttft_p90_ms", "fin_req_s"]).filter((m) => D.metric[m]);
  if (!ms.includes(S.thesisMetric)) S.thesisMetric = ms[0];
  box.append(h("div", { class: "row" }, h("span", { class: "small" }, "Value to draw:"),
    ...ms.map((m) => h("button", { type: "button", class: "chip-btn" + (S.thesisMetric === m ? " on" : ""), onclick: () => { S.thesisMetric = m; ctx.save(); ctx.render(); } }, metricLabel(m))),
    h("span", { class: "small" }, "or any other value in the chart builder.")));
  const grp = h("div", { class: "egroups" });
  sel.groups.forEach((g, k) => {
    let c = null;
    try { c = ctx.countsOf(g.spec || {}, sel.left_out || []); } catch (e) { c = null; }
    grp.append(h("div", { class: "egroup" },
      h("div", {}, h("b", {}, g.name), c ? h("span", { class: "small" }, ` · ${c.scenarios} scenarios, ${c.runs} runs, ${c.levels} levels`) : ""),
      g.why ? h("div", { class: "small" }, g.why) : null,
      h("div", { class: "row" },
        h("button", { type: "button", class: "primary", onclick: () => ctx.useGroup(sel, k, S.thesisMetric, "chart") }, "Chart"),
        h("button", { type: "button", onclick: () => ctx.useGroup(sel, k, S.thesisMetric, "pivot") }, "Table"),
        h("button", { type: "button", onclick: () => ctx.useGroup(sel, k, S.thesisMetric, "results") }, "Runs"))));
  });
  box.append(grp);
  if (sel.groups.length > 1) box.append(h("div", { class: "row" }, h("button", { type: "button", onclick: () => ctx.compareGroups(sel, S.thesisMetric) },
    `Compare the ${Math.min(4, sel.groups.length)} groups side by side`), h("button", { type: "button", onclick: () => { S.selQ = sel.id; ctx.go("questions"); } }, "Selection details")));
  box.append(h("p", { class: "small" }, "The buttons load the selection the thesis section was built from. The thesis figure may show a narrower part of it, or a summary over runs; set Average in the chart's style to see means."));
  return box;
}

function rqPage(body, rq, ctx) {
  body.append(h("h2", {}, rq.title));
  for (const t of rq.intro) body.append(h("p", {}, t));
  for (const p of rq.parts) {
    if (p.title) body.append(h("h3", {}, p.title));
    for (const t of p.intro) body.append(h("p", { class: "small" }, t));
    const ul = h("div", { class: "tlist" });
    for (const f of p.findings) ul.append(h("button", { type: "button", class: "tlist-i", onclick: () => ctx.openThesis(f.id) }, h("b", {}, f.id), h("span", {}, short(f.lead, 260))));
    body.append(ul);
  }
  if (rq.answer) {
    body.append(h("h3", {}, rq.answer.title));
    body.append(h("div", { class: "tquote" }, ...rq.answer.paras.map((t) => h("p", {}, t))));
  }
}

const GLOSSARY = [
  ["Tenant / model A, B", "One model with its own engine on the GPU. A and B are the roles the filter gives to two tenants of a scenario."],
  ["Alone", "One model with the GPU to itself: the reference a shared tenant is compared with."],
  ["Time-slicing", "The GPU's default sharing: the tenants' engines take turns on the whole GPU."],
  ["MPS", "NVIDIA Multi-Process Service: the tenants' kernels run on the GPU at the same time. With thread caps, each gets a set share of the SMs (for example 60/40)."],
  ["Scenario, run, attempt, level", "A scenario is one configuration on one GPU; a run is one run_id of it; an attempt is one try of a run; a level is one load step of an attempt, with its own measured window."],
  ["Load", "How hard a tenant is pushed in a level: a fraction of the model's capacity alone, a rate in requests per second, or a number of agents or users."],
  ["TTFT", "Time to the first token of a reply. p50 / p90 / p99 are the median and the 90th and 99th percentiles over the requests of a level."],
  ["TPOT", "Time per output token after the first, per finished request; also the inter-token latency here."],
  ["Share within limits", "Share of the requests sent that finished with TTFT ≤ 5 s and TPOT ≤ 200 ms."],
  ["Lower bound (≥, hollow marker)", "A percentile with cut or timed-out requests at or below it: the true value is at least that."],
  ["Energy per output token", "GPU energy in the level (NVML counter, all models on the GPU) divided by the output tokens delivered."],
  ["All models together", "Per-level totals over every tenant on the GPU: finished rate, throughput, the slowest TTFT p90, the lowest share within limits."],
];

export function renderStart(main, ctx) {
  const card = h("section", { class: "card hero" });
  main.append(card);
  card.append(h("h2", {}, "The measured data behind the thesis"));
  card.append(h("p", {}, "Every run of the GPU sharing experiments on the University of Melbourne's Spartan HPC H100 and A100 nodes: models served alone and side by side under time-slicing and MPS, with chat traffic, traces and coding agents. Latency, throughput, energy, power and GPU activity are measured per model and per load level. The workbench displays the measured values and supports summaries over runs."));
  const tiles = h("div", { class: "tiles" });
  let energy = 0, lines = 0, att = 0, scen = 0;
  for (const n of D.meta.nodes) {
    const d = D.nodes[n];
    scen += d.scenarios.length;
    att += d.attempts.size;
    lines += d.rows.filter((r) => !r.solo_only).length;
    for (const g of d.gpu.values()) if (typeof g.energy_J === "number") energy += g.energy_J;
  }
  const tile = (v, t) => h("div", { class: "tile" }, h("div", { class: "tv" }, v), h("div", { class: "tt" }, t));
  tiles.append(tile(D.meta.nodes.join(" + "), "GPUs"), tile(scen.toLocaleString("en"), "scenarios"), tile(att.toLocaleString("en"), "attempts"),
    tile(lines.toLocaleString("en"), "browser snapshot rows"), tile(16, "observed model IDs"), tile(D.meta.models.length, "model metadata entries"), tile(`${fmt(energy / 3.6e6)} kWh`, "GPU energy measured in level windows"),
    tile(D.thesis ? findings().length : "-", "thesis findings linked"));
  card.append(tiles, h("p", { class: "small" }, "The workbench includes all 22,011 measured tenant-level rows and 222 additional rows with zero recorded requests. The overview counts only the measured rows."));
  const go = (v, t, d) => h("button", { type: "button", class: "big", onclick: () => ctx.go(v) }, h("b", {}, t), h("span", {}, d));
  card.append(h("div", { class: "bigs" },
    go("thesis", "Thesis findings", "Each Results section with its figure and one click to its data."),
    go("chart", "Chart builder", "Any measured value against load or another value, coloured and split as you like."),
    go("pivot", "Group and table", "Group runs by any field, summarise values, then draw the table."),
    go("results", "Browse runs", "Every scenario, run and level with its measured values."),
    go("compare", "Compare", "Up to four filters side by side on shared axes.")));
  const how = h("section", { class: "card" });
  main.append(how);
  how.append(h("h3", {}, "How to use it"));
  how.append(h("ol", {},
    h("li", {}, h("b", {}, "Narrow the data "), "with the filter on the left (GPU, sharing setting, model, engine, workload…). The chips above each screen show what is set; × removes one."),
    h("li", {}, h("b", {}, "Pick a screen: "), "a chart, a grouped table, or the list of runs. A thesis finding sets the filter and the chart for you."),
    h("li", {}, h("b", {}, "Shape the chart: "), "y and x values, colour, panels, chart type, averages over runs, log scales, axis ranges, title and a reference line."),
    h("li", {}, h("b", {}, "Take it with you: "), "PNG or SVG of any chart, CSV or copy of any table, and \"Copy link\" to reopen exactly this view.")));
  how.append(h("p", { class: "small" }, "Press P (or the Present button) for a presentation layout with larger text and no filter panel. Click any chart point to open its run."));
  const gl = h("section", { class: "card" });
  main.append(gl);
  gl.append(h("h3", {}, "Words used on the page"));
  gl.append(h("dl", { class: "gloss" }, ...GLOSSARY.flatMap(([k, v]) => [h("dt", {}, k), h("dd", {}, v)])));
  gl.append(h("p", { class: "small" }, "The models, flags and rules are listed under About."));
}
