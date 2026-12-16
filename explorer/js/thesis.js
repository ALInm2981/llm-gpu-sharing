// Each finding of the Results chapter with its text, figures and
// tables as in the thesis, and buttons that load the data behind it into the chart, table or compare screens.

import { D, metricLabel } from "./data.js?v=4";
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
  card.append(h("h2", {}, "Thesis context"), h("p", { class: "small" },
    "Author's interpretations, figures and tables from the Results chapter. Open a linked selection to inspect the measurements separately."));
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
