// The page: filter panel, results table, chart builder, compare, sub-questions, run detail, export, checks.
// Every number shown comes from the exported backend tables; the filter rule is select.js.

import { select, applyLeftOut, checkSpec, resultKeys, wanted, SpecError } from "./select.js?v=4";
import { D, loadShared, loadThesis, loadNode, label, tenantOf, fieldValue, items, byLevel, counts, natural, metricValue, fmt,
  fmtMetric, metricLabel, ruleText, csv, download, loadCalls, cellText, shown, modelLabel, displayModelField, groupModelOptions } from "./data.js?v=4";
import { draw, clearPlot, esc, exportImage, resetColours } from "./chart.js?v=4";
import { h, $, clone, copyText, tsv } from "./ui.js?v=4";
import { renderPivot, defaultPivot, aggregate, csvNumber } from "./pivot.js?v=4";
import { renderThesis } from "./thesis.js?v=4";
import { mountFinder } from "./finder.js";

// ----------------------------------------------------------------- state

const CHART_DEFAULT = { y: "ttft_p90_ms", x: "load", role: "A", colour: "setting", facet: "node", logY: false, logX: false, type: "lines",
  agg: "none", title: "", yMin: "", yMax: "", xMin: "", xMax: "", height: "", markerSize: "", legend: true, refY: "", fontSize: "" };
const DEFAULT_RUN_COLUMNS = ["scenario_id", "node", "setting", "subfamily", "models", "planned_load", "levels"];
const S = {
  view: "start",
  spec: {},
  leftOut: [],
  origin: "",
  res: null,
  err: "",
  chart: { ...CHART_DEFAULT },
  pivot: defaultPivot(),
  thesis: "",
  thesisMetric: "",
  compare: { sets: [], row: "node" },
  table: { cols: [...DEFAULT_RUN_COLUMNS], page: 0, open: new Set() },
  run: { node: "H100", run_id: "", focus: "" },
  lookup: "",
  exp: { id: "UI1", question: "", notes: "", source: "filter" },
  selQ: "",
};

const SCEN_FIELDS = [["node", "GPU"], ["n_tenants", "Tenants on the GPU"], ["setting", "Sharing mode"], ["engine", "Inference engine (any tenant)"],
  ["family", "Experiment family"], ["subfamily", "Experiment subgroup"], ["caps", "MPS compute caps (A | B %)"],
  ["load_rule", "How load was set"], ["idlekv", "Idle-agent memory policy"]];
const ROLE_FIELDS = [["model_id", "Model"], ["size_class", "Size class"], ["kind", "Dense or MoE"], ["engine_alias", "Engine"],
  ["planned_role", "Load: fixed, rising or idle"], ["load_kind", "Load kind"], ["pattern_kind", "Arrival pattern or trace kind"],
  ["trace_or_dataset", "Trace or dataset"], ["pat_gap", "Agent pause pattern"], ["pat_agents", "Agents"],
  ["pat_fanout", "Sub-agent fan-out"], ["workload_key", "Request shape (in/out tokens)"], ["mem_util", "Memory share"]];
const NICE = {
  none: "(none)", node: "GPU", setting: "Sharing setting", caps: "MPS caps", label: "Scenario label", family: "Family",
  subfamily: "Subfamily", engine: "Engine (any model)", n_tenants: "Models on the GPU", load_rule: "Load rule",
  idlekv: "Idle-agent memory policy", run_id: "Run", role: "Role", scenario_id: "Scenario", level: "Level number", attempt_id: "Attempt",
};
for (const [k, v] of ROLE_FIELDS) NICE[`R.${k}`] = `Plotted role: ${v.toLowerCase()}`;
NICE["R.load"] = "Plotted role: load";
const COLOUR_FIELDS = ["none", "node", "setting", "caps", "engine", "family", "subfamily", "n_tenants", "load_rule", "idlekv",
  "label", "run_id", "role", "R.model_id", "R.size_class", "R.kind", "R.engine_alias", "R.pattern_kind", "R.trace_or_dataset",
  "R.pat_gap", "R.pat_agents", "R.pat_fanout", "R.load", "R.mem_util", "R.workload_key", "A.model_id", "B.model_id",
  "A.load", "B.load", "A.pattern_kind", "B.pattern_kind", "A.workload_key", "B.workload_key", "A.pat_gap"];
const LEVEL_METRICS = ["ttft_p50_ms", "ttft_p90_ms", "ttft_p99_ms", "tpot_p50_ms", "tpot_p90_ms", "e2e_p50_ms", "e2e_p90_ms",
  "share_d020", "share_dec70b", "out_tok_s", "out_delivered_share", "J_per_out_tok", "power_mean_W", "mem_used_max_MiB",
  "dcgm_SMACT", "dcgm_DRAMA"];

function setStatus(t, err = false) { const s = $("#status"); s.textContent = t; s.classList.toggle("err", err); }

const FAMILY_FIELDS = new Set(["family", "subfamily", "families", "subfamilies"]);
function displayValue(field, value) {
  if (field === "scenario_id" && Array.isArray(value) && value.length > 4) return `${value.length.toLocaleString("en")} selected scenarios`;
  if (Array.isArray(value)) return value.map((x) => displayValue(field, x)).join(", ");
  if (field === "model_id") return modelLabel(value);
  if (FAMILY_FIELDS.has(field)) return globalThis.experimentLabel?.(value) || shown(cellText(value));
  if (field === "setting") return ({ alone: "One tenant on the GPU", "MPS caps": "MPS with compute caps",
    MPS: "MPS without compute caps", "time-slicing": "Time-slicing" })[value] || shown(cellText(value));
  return shown(cellText(value));
}

function glossary() {
  return h("a", { href: "../docs/glossary.md" }, "Glossary");
}

// ----------------------------------------------------------------- filtering

function run(spec, leftOut) {
  const res = select(spec, D.nodes, D.meta);
  return applyLeftOut(res, leftOut);
}

function refresh(opts = {}) {
  try {
    S.res = run(S.spec, S.leftOut);
    S.err = "";
  } catch (e) {
    S.res = null;
    S.err = e instanceof SpecError ? e.message : String(e);
    if (!(e instanceof SpecError)) console.error(e);
  }
  if (!opts.keepPage) { S.table.page = 0; }
  saveHash(opts.push);
  renderFilters();
  renderView();
}

// distinct values with counts, over every scenario of both GPUs (not just the filtered ones)
const optCache = new Map();
function options(field, role) {
  const key = `${role || ""}.${field}`;
  if (optCache.has(key)) return optCache.get(key);
  const c = new Map();
  const add = (v) => { const s = cellText(v); c.set(s, (c.get(s) || 0) + 1); };
  for (const n of D.meta.nodes) {
    for (const s of D.nodes[n].scenarios) {
      if (field === "node") { add(n); continue; }
      if (role) for (const t of s.tenants) { const v = t[field]; if (v === undefined) continue; (Array.isArray(v) ? v : [v]).forEach(add); }
      else { const v = s[field]; (Array.isArray(v) ? v : [v]).forEach(add); }
    }
  }
  const out = [...c.entries()].sort((a, b) => natural(a[0], b[0]));
  optCache.set(key, out);
  return out;
}

function getList(field, role) {
  if (!role) return wanted(S.spec[field]);
  const ts = S.spec.tenants || [];
  const t = ts[role === "A" ? 0 : 1];
  return t ? wanted(t[field]) : [];
}

function setList(field, role, vals) {
  if (!role) {
    if (vals.length) S.spec[field] = vals; else delete S.spec[field];
  } else {
    const k = role === "A" ? 0 : 1;
    const ts = S.spec.tenants ? S.spec.tenants.slice() : [];
    while (ts.length <= k) ts.push({});
    const t = { ...ts[k] };
    if (vals === null || (Array.isArray(vals) && !vals.length)) delete t[field]; else t[field] = vals;
    ts[k] = t;
    while (ts.length && !Object.keys(ts[ts.length - 1]).length) ts.pop();
    if (ts.length) S.spec.tenants = ts; else delete S.spec.tenants;
  }
  refresh();
}

// ----------------------------------------------------------------- filter panel

function multi(field, title, role) {
  const sel = getList(field, role);
  const opts = options(field, role);
  const known = new Set(opts.map((o) => o[0]));
  const extra = sel.filter((v) => !known.has(v)).map((v) => [v, null]);
  const all = [...extra, ...opts];
  const optionText = (id) => displayValue(field, id);
  const d = h("details", { class: "ms" + (sel.length ? " set" : "") });
  const summ = h("summary", {}, h("span", { class: "k" }, title), h("span", { class: "v" }, sel.length ? sel.map(optionText).join(", ") : "any"));
  d.append(summ);
  const list = h("div", { class: "opts" });
  if (all.length > 12) {
    const find = h("input", { type: "text", class: "find", placeholder: "Type to narrow the list", "aria-label": `Narrow ${title}` });
    find.addEventListener("input", () => {
      const q = find.value.toLowerCase();
      for (const lab of list.querySelectorAll("[data-v]")) {
        lab.hidden = !`${optionText(lab.dataset.v)} ${lab.dataset.v}`.toLowerCase().includes(q);
      }
      for (const group of list.querySelectorAll("fieldset")) group.hidden = !group.querySelector("[data-v]:not([hidden])");
    });
    d.append(find);
  }
  const option = ([v, n]) => {
    const cb = h("input", { type: "checkbox", checked: sel.includes(v) });
    cb.addEventListener("change", () => {
      const cur = getList(field, role).filter((x) => x !== v);
      if (cb.checked) cur.push(v);
      setList(field, role, cur);
    });
    const help = FAMILY_FIELDS.has(field) && globalThis.experimentHelp?.(v);
    return h("label", { "data-v": v }, cb, h("span", {}, v === "" ? "(empty)" : optionText(v),
      help ? h("small", { class: "option-help" }, help) : null), h("span", { class: "n" }, n === null ? "saved filter" : n));
  };
  if (field === "model_id") list.append(...groupModelOptions(all).map(([name, values]) =>
    h("fieldset", { class: "model-options" }, h("legend", {}, name), values.map(option))));
  else list.append(...all.map(option));
  d.append(list);
  if (S.openMs && S.openMs.has(`${role || ""}.${field}`)) d.open = true;
  d.addEventListener("toggle", () => {
    S.openMs = S.openMs || new Set();
    const k = `${role || ""}.${field}`;
    if (d.open) S.openMs.add(k); else S.openMs.delete(k);
  });
  return d;
}

function renderFilters() {
  const box = $("#filters");
  const scroll = box.scrollTop;
  box.innerHTML = "";
  const c = S.res ? counts(S.res) : null;
  const tog = h("button", { class: "filters-toggle", type: "button", onclick: () => box.classList.toggle("collapsed") },
    c ? `Filter · ${c.scenarios} scenarios, ${c.runs} runs` : "Filter");
  box.append(tog);
  const body = h("div", { class: "fbody" });
  box.append(body);
  body.append(h("div", { class: "row filter-heading" }, h("h2", {}, "Filter runs"), glossary()));
  if (c) body.append(h("div", { class: "counts", "aria-live": "polite" },
    h("span", {}, h("b", {}, c.scenarios), " scenarios"), h("span", {}, h("b", {}, c.runs), " runs used"),
    h("span", {}, h("b", {}, c.levels), " levels"), h("span", {}, h("b", {}, c.tenantLevels), " model-levels"),
    h("span", { class: "muted" }, h("b", {}, c.runsOut), " runs left out")));
  if (S.err) body.append(h("div", { class: "note" }, "Spec error: ", S.err));
  if (S.origin) body.append(h("div", { class: "rule" }, "Loaded from ", h("b", {}, S.origin), ". ",
    S.leftOut.length ? `The selection also leaves out ${S.leftOut.reduce((a, x) => a + x.run_ids.length, 0)} run_ids by hand. ` : "",
    h("button", { type: "button", onclick: () => { S.origin = ""; S.leftOut = []; refresh(); } }, "Drop the link")));
  body.append(h("button", { type: "button", onclick: () => { S.spec = {}; S.leftOut = []; S.origin = ""; refresh(); } }, "Clear all"));

  // GPU
  const gpus = wanted(S.spec.node);
  const g = h("fieldset", {}, h("legend", {}, "GPU"));
  const gr = h("div", { class: "row" });
  for (const n of D.meta.nodes) {
    const on = !gpus.length || gpus.includes(n);
    const cb = h("input", { type: "checkbox", checked: on });
    cb.addEventListener("change", () => {
      let cur = D.meta.nodes.filter((x) => (x === n ? cb.checked : !gpus.length || gpus.includes(x)));
      if (!cur.length) cur = D.meta.nodes.filter((x) => x !== n);
      setList("node", null, cur.length === D.meta.nodes.length ? [] : cur);
    });
    gr.append(h("label", { class: "chk" }, cb, n));
  }
  g.append(gr);
  body.append(g);

  const sc = h("fieldset", {}, h("legend", {}, "Configuration"));
  for (const [k, t] of SCEN_FIELDS.slice(1, 4)) sc.append(multi(k, t));
  sc.append(h("p", { class: "small" }, "MPS lets CUDA processes share GPU compute concurrently. Time-slicing switches between processes."));
  body.append(sc);

  const advanced = h("details", { class: "section", open: S.advancedOpen || null }, h("summary", {}, "Advanced filters"));
  advanced.addEventListener("toggle", () => { S.advancedOpen = advanced.open; });
  const af = h("fieldset", {}, h("legend", {}, "Experiment details"));
  for (const [k, t] of SCEN_FIELDS.slice(4)) af.append(multi(k, t));
  advanced.append(af);
  for (const role of ["A", "B"]) {
    if (role === "A") body.append(multi("model_id", "Model on the GPU", role));
    const fs = h("fieldset", {}, h("legend", {}, `Tenant role ${role}`));
    fs.append(h("p", { class: "small" }, role === "A"
      ? "A and B are filter roles for distinct tenants. By default either role can match any physical tenant letter."
      : "Match a second tenant in the same configuration."));
    for (const [k, t] of ROLE_FIELDS) if (role === "B" || k !== "model_id") fs.append(multi(k, t, role));
    const ts = (S.spec.tenants || [])[role === "A" ? 0 : 1] || {};
    const fr = h("div", { class: "grid2" });
    for (const [k, t] of [["frac_min", "Load from (fraction)"], ["frac_max", "Load to (fraction)"]]) {
      const inp = h("input", { type: "number", step: "0.1", min: "0", value: ts[k] ?? "", "aria-label": `${t}, model ${role}` });
      inp.addEventListener("change", () => setList(k, role, inp.value === "" ? null : Number(inp.value)));
      fr.append(h("label", { class: "lbl" }, t, inp));
    }
    fs.append(fr);
    advanced.append(fs);
  }
  const ordered = h("input", { type: "checkbox", checked: !!S.spec.tenants_ordered });
  ordered.addEventListener("change", () => { if (ordered.checked) S.spec.tenants_ordered = true; else delete S.spec.tenants_ordered; refresh(); });
  advanced.append(h("label", { class: "chk" }, ordered, "Match role A to physical tenant A first (ordered)"));

  const rs = h("fieldset", {}, h("legend", {}, "Runs"));
  const like = h("input", { type: "text", value: S.spec.run_id_like ?? "", placeholder: "for example s7b_*_srch", "aria-label": "Run ID pattern" });
  like.addEventListener("change", () => { if (like.value.trim()) S.spec.run_id_like = like.value.trim(); else delete S.spec.run_id_like; refresh(); });
  rs.append(h("label", { class: "lbl" }, "Run ID pattern (* and ? wildcards)", like));
  const att = h("select", { "aria-label": "Attempt policy" },
    h("option", { value: "newest_ok", selected: (S.spec.attempts ?? "newest_ok") === "newest_ok" }, "Newest attempt, when it finished ok (default)"),
    h("option", { value: "all_with_data", selected: S.spec.attempts === "all_with_data" }, "Every attempt with request records"));
  att.addEventListener("change", () => { if (att.value === "newest_ok") delete S.spec.attempts; else S.spec.attempts = att.value; refresh(); });
  rs.append(h("label", { class: "lbl" }, "Attempts", att));
  advanced.append(rs);

  const fl = h("fieldset", {}, h("legend", {}, "Leave out attempts with these flags"));
  const xf = wanted(S.spec.exclude_flags);
  const fd = h("details", { class: "ms" + (xf.length ? " set" : "") }, h("summary", {}, h("span", { class: "k" }, "Flags"),
    h("span", { class: "v" }, xf.length ? xf.join(", ") : "none")));
  const fo = h("div", { class: "opts" });
  for (const f of D.meta.flags) {
    const cb = h("input", { type: "checkbox", checked: xf.includes(f.flag) });
    cb.addEventListener("change", () => setList("exclude_flags", null, cb.checked ? [...xf, f.flag] : xf.filter((x) => x !== f.flag)));
    fo.append(h("label", { title: f.about }, cb, h("span", {}, f.flag), h("span", { class: "n" }, `${f.counts.H100}/${f.counts.A100}`)));
  }
  fd.append(h("p", { class: "small", style: "margin:4px 8px" }, "Counts are attempts on H100/A100. Hover a flag for what it means."), fo);
  if (S.openMs && S.openMs.has("flags")) fd.open = true;
  fd.addEventListener("toggle", () => { S.openMs = S.openMs || new Set(); if (fd.open) S.openMs.add("flags"); else S.openMs.delete("flags"); });
  fl.append(fd);
  advanced.append(fl);

  // spec keys the panel has no control for
  const shown = new Set(["node", "tenants", "tenants_ordered", "run_id_like", "attempts", "exclude_flags", ...SCEN_FIELDS.map((x) => x[0])]);
  const other = Object.keys(S.spec).filter((k) => !shown.has(k));
  const roleKeys = new Set([...ROLE_FIELDS.map((x) => x[0]), "frac_min", "frac_max"]);
  const otherRole = [];
  (S.spec.tenants || []).forEach((t, k) => Object.keys(t).forEach((f) => {
    if (!roleKeys.has(f) || k > 1) otherRole.push([k, f]);
  }));
  if (other.length || otherRole.length) {
    const box2 = h("div", { class: "rule" }, h("b", {}, "Also in the spec "), "(edit them in the spec below): ");
    const chips = h("div", { class: "chips" });
    for (const k of other) chips.append(h("span", { class: "chip" }, `${k} = ${displayValue(k, S.spec[k])}`));
    for (const [k, f] of otherRole) chips.append(h("span", { class: "chip" }, `${String.fromCharCode(65 + k)}.${f} = ${cellText(S.spec.tenants[k][f])}`));
    box2.append(chips);
    body.append(box2);
  }

  const sd = h("details", { class: "section", open: S.specOpen || null }, h("summary", {}, "The filter as a spec (JSON)"));
  sd.addEventListener("toggle", () => { S.specOpen = sd.open; });
  const ta = h("textarea", { "aria-label": "Filter spec JSON", spellcheck: "false" });
  ta.value = JSON.stringify(S.spec, null, 1);
  const msg = h("div", { class: "small" }, "The same keys as the analysis query command. Unknown keys are an error.");
  sd.append(ta, h("div", { class: "row" }, h("button", { type: "button", class: "primary", onclick: () => {
    try {
      const sp = JSON.parse(ta.value);
      checkSpec(sp, D.meta);
      S.spec = sp;
      refresh();
    } catch (e) {
      S.res = null;
      S.err = `Filter error: ${e.message}`;
      msg.textContent = S.err;
      msg.setAttribute("role", "alert");
      renderView();
    }
  } }, "Apply spec")), msg);
  advanced.append(sd);
  body.append(advanced);
  box.scrollTop = scroll;
}

// ----------------------------------------------------------------- results table

const COLS = {
  node: ["GPU", (it) => it.node], scenario_id: ["Scenario", (it) => it.s.scenario_id], label: ["Label", (it) => label(it.s, it.role_of)],
  setting: ["Sharing mode", (it) => displayValue("setting", it.s.setting)], family: ["Experiment family", (it) => displayValue("family", it.s.family)],
  subfamily: ["Experiment subgroup", (it) => displayValue("subfamily", it.s.subfamily)], engine: ["Engine", (it) => cellText(it.s.engine)],
  n_tenants: ["Models", (it) => it.s.n_tenants], load_rule: ["Load rule", (it) => it.s.load_rule], caps: ["Caps", (it) => it.s.caps],
  idlekv: ["Idle KV", (it) => it.s.idlekv], dur_s: ["Level length s", (it) => it.s.dur_s],
  runs_used: ["Runs used", (it) => it.runs.filter((r) => r.included).length, true],
  runs_out: ["Runs left out", (it) => it.runs.filter((r) => !r.included).length, true],
  levels: ["Levels", (it) => new Set(it.levels.map((x) => `${x.attempt_id}|${x.level}`)).size, true],
  flags: ["Flags", (it) => [...new Set(it.runs.flatMap((r) => r.flags))].join(", ")],
  description: ["Description", (it) => it.s.description],
};
for (const role of ["A", "B"]) {
  for (const [f, t] of [["model_id", "model"], ["size_class", "size"], ["kind", "dense/MoE"], ["engine_alias", "engine"],
    ["pattern_kind", "pattern"], ["trace_or_dataset", "trace or dataset"], ["planned_spec", "planned load"], ["mem_util", "memory share"],
    ["workload_key", "request shape"], ["pat_gap", "pause pattern"]]) {
    COLS[`${role}.${f}`] = [`${role} ${t}`, (it) => fieldValue(it, null, `${role}.${f}`)];
  }
}

function runTenantList(it, describe) {
  return h("ul", { class: "run-tenant-list" }, it.s.tenants.map((tenant, i) =>
    h("li", {}, h("b", {}, `Tenant ${tenant.tenant}`), " · ", describe(tenant, it.s.words.tenants[i]))));
}

const LOAD_UNITS = { frac: "Fraction of solo request-rate capacity", cfrac: "Fraction of solo concurrency capacity",
  conc: "Concurrency", rps: "Requests per second" };
const RUN_COLUMNS = {
  scenario_id: COLS.scenario_id, node: COLS.node, setting: COLS.setting,
  subfamily: ["Experiment", COLS.subfamily[1]],
  models: ["Models", (it) => runTenantList(it, (tenant) => modelLabel(tenant.model_id))],
  planned_load: ["Planned load", (it) => runTenantList(it, (tenant, words) => h("span", {},
    words?.planned || tenant.planned_spec || "Unavailable",
    LOAD_UNITS[tenant.load_kind] && h("small", {}, LOAD_UNITS[tenant.load_kind])))],
  levels: ["Measured levels", COLS.levels[1], true],
};
for (const [key, column] of Object.entries(COLS)) {
  if (key === "label" || key in RUN_COLUMNS) continue;
  const [tenant, field] = key.split(".");
  RUN_COLUMNS[key] = field ? [`Tenant ${column[0]}`, (it) => cellText(tenantOf(it.s, tenant)?.t[field]) || "-"] : column;
}

export function findEvidence(data, query) {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const matches = [];
  for (const [node, d] of Object.entries(data)) {
    const add = (kind, id, ref) => {
      if (!id) return;
      const key = id.toLowerCase();
      if (key.includes(q)) matches.push({ node, kind, id, exact: key === q, ...ref });
    };
    for (const id of d.scenById.keys()) add("Scenario", id, { scenario_id: id });
    for (const [id, attempts] of d.byRun) add("Run", id, { run_id: id, scenario_id: attempts.find((a) => a.scenario_id)?.scenario_id });
    for (const [id, a] of d.attempts) add("Attempt", id, { run_id: a.run_id, attempt_id: id, scenario_id: a.scenario_id });
  }
  const exact = matches.filter((x) => x.exact);
  return exact.length ? exact : matches.sort((a, b) => natural(a.id, b.id) || natural(a.node, b.node));
}

function showScenarios(ids) {
  S.spec = { scenario_id: ids };
  S.origin = "";
  S.leftOut = [];
  S.lookup = "";
  S.table.open = ids.length === 1 ? new Set([`${ids[0].split("-")[0]}|${ids[0]}`]) : new Set();
  S.view = "results";
  refresh({ push: true });
  window.scrollTo(0, 0);
}

function evidenceLink(ref, content, attrs = {}) {
  const onClick = (e) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    openEvidence(ref);
  };
  return h("a", { href: evidenceHref(ref), onclick: onClick, ...attrs }, content);
}

function lookupPanel() {
  const form = h("form", { class: "lookup-form" });
  const val = h("input", { type: "search", name: "id", value: S.lookup, placeholder: "e.g. H100-2140", required: true });
  const answer = h("div", { "aria-live": "polite" });
  const paint = (hits, q) => {
    answer.replaceChildren();
    if (!q) return;
    if (!hits.length) {
      answer.append(h("p", { class: "note" }, `No scenario, run or attempt ID matches “${q}”. Try a shorter part of the ID.`));
      return;
    }
    const list = h("ul");
    for (const hit of hits.slice(0, 25)) {
      const link = hit.kind === "Scenario"
        ? h("a", { href: `#results&state=${encodeURIComponent(JSON.stringify({ s: { scenario_id: [hit.scenario_id] } }))}`, onclick: (e) => {
          if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
          e.preventDefault(); showScenarios([hit.scenario_id]);
        } }, h("code", {}, hit.id))
        : evidenceLink(hit, h("code", {}, hit.id));
      list.append(h("li", {}, `${hit.kind} · ${hit.node} · `, link));
    }
    answer.append(h("p", { class: "small" }, hits.length > 25 ? `Showing 25 of ${hits.length} matching IDs. Enter more of the ID to narrow the list.` :
      `${hits.length} matching ${hits.length === 1 ? "ID" : "IDs"} across both GPUs.`), list);
  };
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    S.lookup = val.value.trim();
    const hits = findEvidence(D.nodes, S.lookup);
    if (hits.length === 1 && hits[0].exact) {
      const hit = hits[0];
      if (hit.kind === "Scenario") showScenarios([hit.scenario_id]); else openEvidence(hit);
    } else paint(hits, S.lookup);
  });
  form.append(h("label", {}, "Scenario, run or attempt ID", val), h("button", { class: "primary", type: "submit" }, "Find ID"));
  return h("section", { class: "lookup" }, form, answer);
}

function renderResults(main) {
  const card = h("section", { class: "card" });
  main.append(card);
  card.append(h("h2", {}, "Runs"), lookupPanel());
  card.append(h("p", { class: "small" }, "Each row is a tested GPU configuration. Expand a scenario to see its runs and measurements. ",
    h("a", { href: "index.html#reading-runs" }, "How to read Runs")));
  if (!S.res) { card.append(h("p", {}, S.err || "No result.")); return; }
  const its = items(S.res);
  const colPick = h("details", { class: "ms", open: S.table.columnsOpen }, h("summary", {}, h("span", { class: "k" }, "Columns"), h("span", { class: "v" }, `${S.table.cols.length} shown`)));
  colPick.addEventListener("toggle", () => { S.table.columnsOpen = colPick.open; });
  const co = h("div", { class: "opts" });
  for (const [k, [t]] of Object.entries(RUN_COLUMNS)) {
    const cb = h("input", { type: "checkbox", checked: S.table.cols.includes(k) });
    cb.addEventListener("change", () => {
      S.table.cols = cb.checked ? [...S.table.cols, k] : S.table.cols.filter((x) => x !== k);
      S.table.cols.sort((a, b) => Object.keys(RUN_COLUMNS).indexOf(a) - Object.keys(RUN_COLUMNS).indexOf(b));
      renderView();
    });
    co.append(h("label", {}, cb, t));
  }
  colPick.append(co);
  card.append(h("div", { class: "row" }, colPick,
    h("button", { type: "button", onclick: () => download("scenarios.csv", scenariosCSV(its)) }, "Scenarios CSV"),
    h("button", { type: "button", onclick: () => download("levels.csv", levelsCSV(its)) }, "Levels CSV (with measured values)"),
    h("button", { type: "button", onclick: () => download("left_out.csv", leftOutCSV()) }, "Left-out CSV")),
    h("p", { class: "small" }, "The levels CSV has one row per physical model and level. GPU metrics appear once per attempt and level."));
  const per = 50, pages = Math.max(1, Math.ceil(its.length / per));
  S.table.page = Math.min(S.table.page, pages - 1);
  const pager = () => h("div", { class: "pager" },
    h("button", { type: "button", disabled: S.table.page === 0, onclick: () => { S.table.page--; renderView(); } }, "Previous"),
    h("span", {}, `Page ${S.table.page + 1} of ${pages} (${its.length} scenarios)`),
    h("button", { type: "button", disabled: S.table.page >= pages - 1, onclick: () => { S.table.page++; renderView(); } }, "Next"));
  card.append(pager());
  const tw = h("div", { class: "tablewrap", role: "region", "aria-label": "Tested scenarios", tabindex: 0 });
  const tb = h("table", { class: "runs-table" });
  const head = h("tr", {}, h("th", { scope: "col" }, "Runs"), ...S.table.cols.map((k) =>
    h("th", { scope: "col", class: RUN_COLUMNS[k][2] ? "num" : "", "data-column": k }, RUN_COLUMNS[k][0])));
  tb.append(h("thead", {}, head));
  const body = h("tbody");
  for (const it of its.slice(S.table.page * per, S.table.page * per + per)) {
    const key = `${it.node}|${it.s.scenario_id}`;
    const open = S.table.open.has(key);
    body.append(h("tr", {}, h("td", {}, h("button", { type: "button", class: "tog", "aria-expanded": open ? "true" : "false",
      "aria-label": `Show runs of ${it.s.scenario_id}`, onclick: () => { if (open) S.table.open.delete(key); else S.table.open.add(key); renderView(); } }, open ? "−" : "+")),
      ...S.table.cols.map((k) => h("td", { class: RUN_COLUMNS[k][2] ? "num" : "", "data-column": k },
        displayModelField(k, RUN_COLUMNS[k][1](it))))));
    if (open) for (const tr of runRows(it, S.table.cols.length + 1)) body.append(tr);
  }
  tb.append(body);
  tw.append(tb);
  card.append(tw, pager());
}

function runRows(it, span) {
  const out = [];
  const lv = byLevel(it);
  for (const r of it.runs) {
    const key = `run|${it.node}|${r.run_id}|${it.s.scenario_id}`;
    const open = S.table.open.has(key);
    out.push(h("tr", { class: "sub" + (r.included ? "" : " out") }, h("td", {}, r.included ? h("button", { type: "button", class: "tog",
      "aria-expanded": open ? "true" : "false", "aria-label": `Show levels of ${r.run_id}`,
      onclick: () => { if (open) S.table.open.delete(key); else S.table.open.add(key); renderView(); } }, open ? "−" : "+") : ""),
      h("td", { colspan: span - 1 }, evidenceLink({ node: it.node, run_id: r.run_id, scenario_id: it.s.scenario_id }, h("code", {}, r.run_id)),
        r.included ? ` · Included · ${r.attempt_ids.length} ${r.attempt_ids.length === 1 ? "attempt" : "attempts"}` : ` · Excluded: ${r.why}`,
        r.flags.length ? h("span", {}, " ", ...r.flags.map((f) => h("span", { class: "flag", title: (D.flagInfo[f] || {}).about || "" }, f)), " ") : "")));
    if (!open) continue;
    const metrics = ["ttft_p50_ms", "ttft_p90_ms", "tpot_p50_ms", "e2e_p50_ms", "share_d020", "share_dec70b", "out_tok_s", "out_delivered_share", "J_per_out_tok", "power_mean_W", "dcgm_SMACT"];
    const t = h("table", {}, h("thead", {}, h("tr", {}, ...["Level", "Tenant", "Model", "Recorded load", "Sent", "Finished", ...metrics.map(metricLabel)].map((x, k) => h("th", { class: k >= 4 ? "num" : "" }, x)))));
    const tbody = h("tbody");
    for (const L of lv.filter((x) => x.run_id === r.run_id)) {
      for (const x of Object.values(L.d).sort((a, b) => natural(a.tenant, b.tenant))) {
        const ref = { node: it.node, run_id: L.run_id, attempt_id: L.attempt_id, level: x.level, tenant: x.tenant };
        tbody.append(h("tr", {}, h("td", {}, evidenceLink(ref, x.level, { "aria-label": `Open level ${x.level}, tenant ${x.tenant}` })), h("td", {}, x.tenant),
          h("td", {}, modelLabel(x.model_id)), h("td", {}, x.load),
          h("td", { class: "num" }, x.n_sent ?? "-"), h("td", { class: "num" }, x.n_finished ?? "-"),
          ...metrics.map((m) => h("td", { class: "num" }, fmtMetric(metricValue(it.node, x, m))))));
      }
    }
    t.append(tbody);
    out.push(h("tr", { class: "sub2" }, h("td", {}, ""), h("td", { colspan: span - 1 }, h("div", { class: "tablewrap" }, t),
      h("p", { class: "small" }, "Shares: ", ruleText("share_d020"), " / ", ruleText("share_dec70b"), ". \"≥\" is a lower bound. GPU energy, power and SMACT cover every model on the GPU in that level."))));
  }
  return out;
}

function levelRecords(its) {
  const out = [];
  for (const it of its) for (const L of byLevel(it)) for (const role of Object.keys(L.d).sort()) out.push({ it, L, role, x: L.d[role] });
  return out;
}

function scenariosCSV(its) {
  const ks = Object.keys(COLS);
  return csv([ks.map((k) => COLS[k][0]), ...its.map((it) => ks.map((k) => COLS[k][1](it)))]);
}

const colName = (k) => k.replace(/_d020$/, "_slo").replace(/_dec70b$/, "_slo_length_adjusted");

export function levelsCSV(its) {
  const hdr = ["node", "scenario_id", "label", "setting", "run_id", "attempt_id", "level", "role", "tenant", "model_id", "engine_alias",
    "load", "level_spec", "load_frac", "rate", "pattern_kind", "trace_or_dataset", "workload_key", "mem_util"];
  const rows = [[...hdr, ...D.meta.metrics.flatMap((m) => [`${colName(m.key)} [${m.unit}]`, ...(m.lb ? [`${colName(m.key)}_lower_bound`] : [])])]];
  const gpuLevels = new Set();
  for (const { it, L, role, x } of levelRecords(its)) {
    const base = [it.node, it.s.scenario_id, label(it.s, it.role_of), it.s.words.setting, L.run_id, L.attempt_id, L.level, role,
      x.tenant, x.model_id, x.engine_alias, x.load, x.level_spec, x.load_frac, x.rate, x.pattern_kind, x.trace_or_dataset, x.workload_key, x.mem_util];
    const grain = JSON.stringify([it.node, L.attempt_id, L.level]);
    const vals = [];
    for (const m of D.meta.metrics) {
      const mv = m.source === "gpu" && gpuLevels.has(grain) ? null : metricValue(it.node, x, m.key);
      vals.push(csvNumber(mv?.v));
      if (m.lb) vals.push(mv ? (mv.lb ? 1 : 0) : "");
    }
    gpuLevels.add(grain);
    rows.push([...base, ...vals]);
  }
  return csv(rows);
}

function leftOutCSV() {
  return csv([["node", "scenario_id", "run_id", "attempt_id", "level", "reason"],
    ...S.res.left_out.map((x) => [x.node, x.scenario_id, x.run_id, x.attempt_id, x.level, x.reason])]);
}

// ----------------------------------------------------------------- chart builder

function metricSelect(value, onchange, aria) {
  const s = h("select", { "aria-label": aria });
  const groups = new Map();
  for (const m of D.meta.metrics) {
    const g = m.group || "Other";
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(m.key);
  }
  for (const [g, ks] of groups) s.append(h("optgroup", { label: g }, ...ks.map((k) => h("option", { value: k, selected: k === value }, metricLabel(k)))));
  s.addEventListener("change", () => onchange(s.value));
  return s;
}

function fieldSelect(value, onchange, aria, extra = []) {
  const s = h("select", { "aria-label": aria });
  const common = [...extra, ...COLOUR_FIELDS];
  s.append(h("optgroup", { label: "Common" }, ...common.map((k) => h("option", { value: k, selected: k === value }, NICE[k] || k))));
  const scen = D.meta.fields.scenario.filter((k) => !common.includes(k) && k !== "tenants");
  s.append(h("optgroup", { label: "Every scenario field" }, ...scen.map((k) => h("option", { value: k, selected: k === value }, k))));
  const ten = D.meta.fields.tenant.filter((k) => !common.includes(`R.${k}`));
  s.append(h("optgroup", { label: "Every model field (plotted role)" }, ...ten.map((k) => h("option", { value: `R.${k}`, selected: `R.${k}` === value }, `role: ${k}`))));
  if (![...s.options].some((o) => o.selected) && value) s.prepend(h("option", { value, selected: true }, value));
  s.addEventListener("change", () => onchange(s.value));
  return s;
}

function chartControls(onchange, opts = {}) {
  const c = S.chart;
  const set = (k) => (v) => { c[k] = v; saveHash(); onchange(); };
  const xs = h("select", { "aria-label": "x axis" },
    ...[["load", "Load of the plotted role"], ["load@A", "Load of model A"], ["load@B", "Load of model B"], ["load_frac", "Load as a fraction of solo capacity"], ["rate", "Request rate of the plotted role (req/s)"], ["rate@A", "Request rate of model A (req/s)"], ["rate@B", "Request rate of model B (req/s)"], ["m:tot_rate", "Offered rate, all models together (req/s)"], ["level", "Level number (run order)"]]
      .map(([k, t]) => h("option", { value: k, selected: c.x === k }, t)),
    ...[...new Set(D.meta.metrics.map((m) => m.group))].map((g) => h("optgroup", { label: `Measured: ${g}` },
      ...D.meta.metrics.filter((m) => m.group === g).map((m) => h("option", { value: `m:${m.key}`, selected: c.x === `m:${m.key}` }, metricLabel(m.key))))),
    h("optgroup", { label: "A field (as categories)" }, ...COLOUR_FIELDS.filter((k) => k !== "none").map((k) => h("option", { value: `f:${k}`, selected: c.x === `f:${k}` }, NICE[k] || k))));
  xs.addEventListener("change", () => set("x")(xs.value));
  const role = h("select", { "aria-label": "Role" }, ...[["A", "Model A"], ["B", "Model B"], ["both", "Both (A circles, B squares)"]]
    .map(([k, t]) => h("option", { value: k, selected: c.role === k }, t)));
  role.addEventListener("change", () => set("role")(role.value));
  const sel = (k, list, aria) => { const e = h("select", { "aria-label": aria }, ...list.map(([v, t]) => h("option", { value: v, selected: String(c[k]) === v }, t))); e.addEventListener("change", () => set(k)(e.value)); return e; };
  const chk = (k, t) => { const i = h("input", { type: "checkbox", checked: c[k] }); i.addEventListener("change", () => set(k)(i.checked)); return h("label", { class: "chk" }, i, t); };
  const inp = (k, t, ph, type = "text") => { const i = h("input", { type, value: c[k] ?? "", placeholder: ph || "", "aria-label": t, step: type === "number" ? "any" : null }); i.addEventListener("change", () => set(k)(i.value)); return h("label", {}, t, i); };
  const style = h("details", { class: "section style", open: S.styleOpen || null }, h("summary", {}, "Style: title, axis ranges, size, reference line"));
  style.addEventListener("toggle", () => { S.styleOpen = style.open; });
  style.append(h("div", { class: "controls" }, inp("title", "Title", "optional"), inp("yMin", "y from", "auto", "number"), inp("yMax", "y to", "auto", "number"),
    inp("xMin", "x from", "auto", "number"), inp("xMax", "x to", "auto", "number"), inp("refY", "Reference line at y =", "for example 0.9", "number"),
    inp("height", "Height (px)", "auto", "number"), inp("markerSize", "Point size", "9", "number"), inp("fontSize", "Text size", "12", "number")),
    h("div", { class: "row" }, chk("legend", "Show the legend"),
      h("button", { type: "button", onclick: () => { Object.assign(c, { title: "", yMin: "", yMax: "", xMin: "", xMax: "", refY: "", height: "", markerSize: "", fontSize: "", legend: true }); saveHash(); onchange(true); } }, "Reset the style")));
  return h("div", {},
    h("div", { class: "controls" },
      h("label", {}, "Y axis: measured value", metricSelect(c.y, set("y"), "y axis")),
      h("label", {}, "X axis", xs),
      h("label", {}, "Role", role),
      h("label", {}, "Colour by", fieldSelect(c.colour, set("colour"), "Colour by")),
      opts.noFacet ? null : h("label", {}, "Panels by", fieldSelect(c.facet, set("facet"), "Panels by")),
      h("label", {}, "Chart type", sel("type", [["lines", "Points joined per run"], ["markers", "Points only"], ["bar", "Bars"], ["box", "Box plot (spread)"]], "Chart type")),
      h("label", {}, "Average", sel("agg", [["none", "No: every run"], ["mean", "Mean over runs at each x"], ["median", "Median over runs at each x"], ["range", "Mean with min–max whiskers"]], "Average over runs"))),
    h("div", { class: "row" }, chk("logY", "Log scale (y)"), chk("logX", "Log scale (x)"),
      h("button", { type: "button", onclick: () => { resetColours(); onchange(); } }, "Reset colours"),
      h("button", { type: "button", onclick: () => { Object.assign(c, CHART_DEFAULT); saveHash(); onchange(true); } }, "Reset the chart")),
    style);
}

export function averaged(pts, how) {
  if (!how || how === "none") return pts;
  const g = new Map();
  for (const p of pts) {
    const k = JSON.stringify([p.facet, p.colour, p.role, typeof p.x === "number" ? p.x : `s:${p.x}`]);
    if (!g.has(k)) g.set(k, []);
    g.get(k).push(p);
  }
  const out = [];
  for (const v of g.values()) {
    const a = aggregate(v.map((p) => ({ v: p.y, lb: p.lb })), how === "median" ? "median" : "mean");
    if (!a) continue;
    const p0 = v[0];
    const refs = v.map((p) => p.ref);
    const runs = new Set(refs.map((ref) => JSON.stringify([ref.node, ref.run_id]))).size;
    out.push({ ...p0, ref: null, refs, n: a.n, runs, summary: how === "median" ? "median" : "mean", y: a.v, lb: a.lb, series: `${p0.facet}|${p0.colour}|${p0.role}`, lo: how === "range" && !a.lb ? a.lo : undefined, hi: how === "range" && !a.lb ? a.hi : undefined,
      hover: `<b>${how === "median" ? "Median" : "Mean"} of ${a.n} values (${runs} runs)</b><br>${esc(p0.colour || "")} · x ${esc(typeof p0.x === "number" ? fmt(p0.x) : p0.x)}<br>${esc(fmt(a.v))}${a.lb ? " (includes lower bounds: at least)" : ""} · range ${esc(fmt(a.lo))} to ${esc(fmt(a.hi))}` });
  }
  return out;
}

function styleOpts(c) {
  return { type: c.type || (c.lines === false ? "markers" : "lines"), title: c.title, yMin: c.yMin, yMax: c.yMax, xMin: c.xMin, xMax: c.xMax, refY: c.refY,
    height: c.height, markerSize: c.markerSize, fontSize: c.fontSize, legend: c.legend !== false };
}

export function chartPoints(res, cfg, facetFn) {
  const pts = [];
  let skippedLog = 0, skippedXBound = 0, missingGpu = 0;
  const mx = cfg.x.startsWith("m:") ? D.metric[cfg.x.slice(2)] : null;
  const loadKinds = new Set();
  const m = D.metric[cfg.y];
  for (const it of items(res)) {
    for (const L of byLevel(it)) {
      const rolesHere = Object.keys(L.d).sort();
      const selectedRoles = cfg.role === "both" ? rolesHere : rolesHere.filter((r) => r === cfg.role);
      const roles = m.source === "gpu" ? selectedRoles.slice(0, 1) : selectedRoles;
      let missingThisLevel = false;
      for (const role of roles) {
        const x = L.d[role];
        if (m.source !== "gpu" && !(typeof x.n_sent === "number" && x.n_sent > 0)) continue;
        // A session can generate several requests. Its arrival rate has different units.
        if ((cfg.y === "tot_rate" || cfg.x === "m:tot_rate") &&
            Object.values(L.d).some((line) => line.pattern_kind === "partial")) continue;
        const mv = metricValue(it.node, x, cfg.y);
        if (!mv) { missingThisLevel ||= m.source === "gpu"; continue; }
        if (cfg.logY && !(mv.v > 0)) { skippedLog++; continue; }
        const dd = { ...L.d, __role: role, __run: L.run_id };
        const fv = (f) => FAMILY_FIELDS.has(f) || f === "setting" ? displayValue(f, it.s[f]) :
          f === "label" ? label(it.s, it.role_of, modelLabel) :
            displayModelField(f, fieldValue(it, dd, f && f.startsWith("R.") ? `${role}.${f.slice(2)}` : f));
        let xv;
        if (cfg.x === "load" || cfg.x.startsWith("load@")) {
          const lx = cfg.x === "load" ? x : L.d[cfg.x.slice(5)];
          if (!lx) continue;
          const n = Number(lx.load_value);
          xv = lx.load_value !== undefined && lx.load_value !== "" && Number.isFinite(n) ? n : lx.load;
          loadKinds.add(lx.level_spec ? lx.level_spec.split(":")[0] : "-");
        } else if (cfg.x.startsWith("rate@")) {
          if (L.d[cfg.x.slice(5)]?.pattern_kind === "partial") continue;
          const rate = L.d[cfg.x.slice(5)]?.rate;
          if (rate == null || rate === "" || !Number.isFinite(Number(rate))) continue;
          xv = Number(rate);
        } else if (cfg.x === "load_frac" || cfg.x === "rate") {
          if (cfg.x === "rate" && x.pattern_kind === "partial") continue;
          const n = Number(x[cfg.x]);
          if (x[cfg.x] === undefined || x[cfg.x] === "" || !Number.isFinite(n)) continue;
          xv = n;
        } else if (cfg.x === "level") xv = Number(x.level);
        else if (cfg.x.startsWith("m:")) {
          const xm = metricValue(it.node, x, cfg.x.slice(2));
          if (!xm) { missingThisLevel ||= mx?.source === "gpu"; continue; }
          if (xm.lb) { skippedXBound++; continue; }
          if (cfg.logX && !(xm.v > 0)) { skippedLog++; continue; }
          xv = xm.v;
        } else xv = fv(cfg.x.slice(2));
        if (cfg.logX && typeof xv === "number" && !(xv > 0)) { skippedLog++; continue; }
        const yTxt = `${mv.lb ? "≥ " : ""}${fmt(mv.v)} ${m.unit}`;
        const hover = [`<b>${esc(L.run_id)}</b>`, `${esc(it.node)} · scenario ${esc(it.s.scenario_id)} · level ${esc(x.level)}`,
          `${m.source === "gpu" ? "GPU measurement" : `Tenant ${esc(x.tenant)} · filter role ${esc(role)} · ${esc(modelLabel(x.model_id))}`} · ${esc(it.s.words.setting)}`,
          `Recorded load for selected role: ${esc(x.load)}`, `${esc(m.label)}: ${esc(yTxt)}${mv.lb ? " (lower bound)" : ""}`,
          `<span style="font-size:10px">Attempt ${esc(L.attempt_id)}</span>`].join("<br>");
        pts.push({ facet: facetFn ? facetFn(it, fv) : fv(cfg.facet), colour: fv(cfg.colour), role, x: xv, y: mv.v, lb: mv.lb,
          series: `${it.node}|${L.attempt_id}|${role}`, hover, ref: { node: it.node, scenario_id: it.s.scenario_id, run_id: L.run_id, attempt_id: L.attempt_id, level: x.level,
            ...(m.source === "gpu" ? { gpu_measurement: true } : { role, tenant: x.tenant }) } });
      }
      if (missingThisLevel) missingGpu++;
    }
  }
  return { pts, skippedLog, skippedXBound, loadKinds, missingGpu };
}

function xTitle(cfg, loadKinds) {
  if (cfg.x === "load" || cfg.x.startsWith("load@")) {
    const words = { frac: "fraction of solo capacity", cfrac: "fraction of closed-loop capacity", conc: "agents, users or fan-out (count)",
      rps: "requests per second", plateau: "closed-loop users", idle: "idle" };
    const ks = [...loadKinds].map((k) => words[k] || k);
    const who = cfg.x.startsWith("load@") ? `model ${cfg.x.slice(5)}` : cfg.role === "both" ? "each role" : `model ${cfg.role}`;
    return ks.length > 1 ? `Load of ${who} (mixed units)` : `Load of ${who} (${ks[0] || "-"})`;
  }
  if (cfg.x === "load_frac") return "Load (fraction of solo capacity)";
  if (cfg.x === "rate") return "Request rate (req/s)";
  if (cfg.x.startsWith("rate@")) return "Model " + cfg.x.slice(5) + " rate (req/s)";
  if (cfg.x === "level") return "Level number (order run)";
  if (cfg.x.startsWith("m:")) return metricLabel(cfg.x.slice(2));
  return NICE[cfg.x.slice(2)] || cfg.x.slice(2);
}

function chartNotes(box, cfg, info) {
  const m = D.metric[cfg.y];
  if (m.rule) box.append(h("div", { class: "rule" }, h("b", {}, "Rule: "), ruleText(cfg.y)));
  if (m.lb) box.append(h("div", { class: "rule" }, "A ≥ label or hollow marker identifies a lower bound. The reported value uses the observed portion of requests cut off at the window end or timed out. The underlying latency may be higher."));
  if (m.source === "gpu") box.append(h("div", { class: "rule" }, "GPU values cover every model on the GPU in that level. Each level appears once. The role supplies the reference model for the horizontal axis and grouping fields."));
  if (info.missingGpu) box.append(h("p", { class: "note" }, `${info.missingGpu} ${info.missingGpu === 1 ? "level is" : "levels are"} missing a recorded GPU value for a selected axis. The chart skips those levels.`));
  if (info.overlapping) box.append(h("p", { class: "note" }, `${info.overlapping} chart positions contain overlapping points. Click a legend entry to hide a series, double-click to isolate it, or open Plotted values to inspect every row.`));
  if (info.loadKinds?.size > 1) box.append(h("p", { class: "note" },
    "The horizontal axis combines different units of load. Choose a single load kind in Advanced filters, or choose another horizontal axis such as level number."));
  if (cfg.y === "solo_ttft_ratio") box.append(h("div", { class: "rule" }, "The ratio uses the first solo reference with the same model, engine, request and arrival shape, options, and recorded rate or concurrency. It prefers the same memory share. A missing or censored baseline suppresses the ratio."));
  if (cfg.x.startsWith("rate") || cfg.x === "m:tot_rate" || cfg.y === "tot_rate")
    box.append(h("p", { class: "note" }, "Request-rate axes exclude session-start rates. Use level number to explore partly-open sessions."));
  if (info.skippedXBound) box.append(h("p", { class: "note" }, `${info.skippedXBound} values with lower bounds on the horizontal axis were excluded. Choose another horizontal axis to see those values.`));
  if (info.folded) box.append(h("div", { class: "note" }, `${info.folded} colour values beyond the eight colour slots are drawn grey as "Other". Narrow the filter or use panels to tell them apart.`));
  if (info.skippedLog) box.append(h("div", { class: "note" }, `${info.skippedLog} nonpositive values were excluded from logarithmic axes.`));
  box.append(h("p", { class: "small" }, cfg.agg === "none"
    ? "Lines join levels within the same attempt. Click a point or open Plotted values to see its source record."
    : "Each point summarises observations with the same horizontal position, panel, colour and role. Open Plotted values to follow the contributing records."));
}

export function overlapCount(pts) {
  const seen = new Set();
  const overlaps = new Set();
  for (const p of pts) {
    const key = JSON.stringify([p.facet, p.x, p.y]);
    if (seen.has(key)) overlaps.add(key); else seen.add(key);
  }
  return overlaps.size;
}

function renderChart(main) {
  const card = h("section", { class: "card" });
  main.append(card);
  card.append(h("div", { class: "row" }, h("h2", { class: "grow" }, "Chart builder"),
    h("button", { id: "present", class: "ghost", type: "button", title: "Larger chart, no filter panel (key P)", onclick: () => present() },
      document.body.classList.contains("present") ? "Exit presentation" : "Present")));
  if (!S.res) { card.append(h("p", {}, S.err || "No result.")); return; }
  const plot = h("div", { class: "chart", id: "plot" });
  const notes = h("div");
  const table = h("details", { class: "section" }, h("summary", {}, "Plotted values and source runs"));
  let drawId = 0;
  const draw1 = async (full) => {
    if (!plot.isConnected) return;
    if (full === true) { renderView(); return; }
    const id = ++drawId;
    notes.replaceChildren();
    const { pts, skippedLog, skippedXBound, loadKinds, missingGpu } = chartPoints(S.res, S.chart);
    table.hidden = !pts.length;
    if (!pts.length) {
      clearPlot(plot, "No measured values for this filter, role and axes.");
      chartNotes(notes, S.chart, { skippedLog, skippedXBound, missingGpu });
      return;
    }
    const shown = averaged(pts, S.chart.agg);
    const axis = xTitle(S.chart, loadKinds);
    const yMetric = D.metric[S.chart.y];
    fillTable(table, shown, axis, yMetric);
    const info = await draw(plot, shown, { colourField: S.chart.colour, roleMode: S.chart.role, xTitle: xTitle(S.chart, loadKinds), yTitle: metricLabel(S.chart.y),
      logX: S.chart.logX, logY: S.chart.logY, ...styleOpts(S.chart) });
    if (id !== drawId || !plot.isConnected) return;
    chartNotes(notes, S.chart, { ...info, skippedLog, skippedXBound, missingGpu, loadKinds, overlapping: overlapCount(shown) });
    bindClick(plot);
  };
  card.append(h("p", { class: "small" }, "Choose a measurement and what to plot it against. Use colour or separate panels to distinguish configurations. ", glossary()),
    chartControls(draw1), h("div", { class: "row" },
    h("button", { type: "button", onclick: () => exportImage(plot, "png", "chart") }, "PNG"),
    h("button", { type: "button", onclick: () => exportImage(plot, "svg", "chart") }, "SVG"),
    h("span", { class: "small" }, `${counts(S.res).runs} runs in the filter`)), plot, notes, table);
  setTimeout(draw1, 0);
}

export function plottedRows(pts, axis, yMetric) {
  return [["panel", "colour", "role", axis, `${yMetric.key} [${yMetric.unit}]`, "y_lower_bound", "summary", "observation_count", "distinct_run_count",
    "node", "scenario_id", "run_id", "attempt_id", "level", "contributing_levels", "tenant"],
    ...pts.map((p) => [p.facet, p.colour, p.role, typeof p.x === "number" ? csvNumber(p.x) : p.x, csvNumber(p.y), Number(Boolean(p.lb)), p.summary ?? "observation", p.n ?? 1, p.runs ?? 1,
      p.ref?.node, p.ref?.scenario_id, p.ref?.run_id, p.ref?.attempt_id, p.ref?.level, JSON.stringify(p.refs ?? [p.ref]), p.ref?.tenant])];
}

function fillTable(det, pts, axis, yMetric) {
  det.querySelector(".plotted-records")?.remove();
  const body = h("div", { class: "plotted-records" });
  det.append(body);
  const rows = () => plottedRows(pts, axis, yMetric);
  const per = 75;
  let page = 0;
  const paint = () => {
    const table = h("table", {}, h("thead", {}, h("tr", {}, ...["Panel", "Colour", "Filter role", axis, `${yMetric.label} (${yMetric.unit})`, "Type", "Source record"].map((x) => h("th", { scope: "col" }, x)))));
    const tbody = h("tbody");
    for (const p of pts.slice(page * per, (page + 1) * per)) tbody.append(h("tr", {},
      ...[p.facet, p.colour, p.role, p.x, `${p.lb ? "≥" : ""}${csvNumber(p.y)}`, p.summary ?? "Observation"].map((v) => h("td", {}, v)),
      h("td", {}, p.ref ? recordLink(p.ref) : contributors(p.refs))));
    table.append(tbody);
    const pages = Math.ceil(pts.length / per);
    body.replaceChildren(h("div", { class: "row" }, h("button", { type: "button", onclick: () => download("chart_values.csv", csv(rows())) }, "Download plotted CSV"),
      h("button", { type: "button", onclick: () => copyText(tsv(rows()), "Values copied") }, "Copy all values")),
    h("div", { class: "pager" }, h("button", { type: "button", disabled: !page, onclick: () => { page--; paint(); } }, "Previous"),
      h("span", {}, `Page ${page + 1} of ${pages} (${pts.length} points)`),
      h("button", { type: "button", disabled: page + 1 >= pages, onclick: () => { page++; paint(); } }, "Next")),
    h("div", { class: "tablewrap" }, table));
  };
  det.ontoggle = () => { if (det.open && !body.childElementCount) paint(); };
  if (det.open) paint();
}

function recordLink(ref) {
  return evidenceLink(ref, h("span", {}, h("code", {}, ref.run_id),
    ` · level ${ref.level}${ref.tenant ? ` · tenant ${ref.tenant}` : ref.gpu_measurement ? " · GPU" : ""}`,
    h("small", { class: "record-attempt" }, `${ref.scenario_id} · ${ref.attempt_id}`)));
}

function contributors(refs) {
  const det = h("details", {}, h("summary", {}, `${refs.length} contributing ${refs.length === 1 ? "record" : "records"}`));
  det.ontoggle = () => {
    if (det.open && det.childElementCount === 1) det.append(h("ul", {}, ...refs.map((ref) => h("li", {}, recordLink(ref)))));
  };
  return det;
}

function bindClick(plot) {
  if (typeof plot.on !== "function") return;
  plot.removeAllListeners && plot.removeAllListeners("plotly_click");
  plot.on("plotly_click", (ev) => {
    const p = ev.points && ev.points[0];
    if (p && p.customdata) openEvidence(p.customdata);
  });
}

// ----------------------------------------------------------------- compare

function settingSplit() {
  if (!S.res) return;
  const seen = new Map();
  for (const x of S.res.scenarios) {
    const s = x.scenario;
    const k = s.setting === "MPS caps" ? `MPS caps|${s.caps}` : s.setting;
    if (!seen.has(k)) seen.set(k, { setting: s.setting, caps: s.caps, n: 0 });
    seen.get(k).n++;
  }
  const keys = [...seen.keys()].sort(natural);
  S.compare.sets = keys.slice(0, 4).map((k) => {
    const v = seen.get(k);
    const spec = clone(S.spec);
    spec.setting = [v.setting];
    if (v.setting === "MPS caps") spec.caps = [v.caps]; else delete spec.caps;
    return { name: v.setting === "MPS caps" ? `MPS caps ${v.caps.replaceAll("|", "/")}` : v.setting, spec, leftOut: clone(S.leftOut) };
  });
  S.compare.note = keys.length > 4 ? `The filter has ${keys.length} settings; the first four are shown.` : "";
}

function renderCompare(main) {
  const card = h("section", { class: "card" });
  main.append(card);
  card.append(h("h2", {}, "Compare"));
  card.append(h("p", { class: "small" }, "Two to four filtered sets side by side, on shared axes. Each set is a spec of its own. For example, take one pair and split it by setting to see time-slicing, MPS and MPS 60/40 together."));
  const sets = S.compare.sets;
  card.append(h("div", { class: "row" },
    h("button", { type: "button", class: "primary", disabled: sets.length >= 4, onclick: () => {
      sets.push({ name: `Set ${sets.length + 1}`, spec: clone(S.spec), leftOut: clone(S.leftOut) }); saveHash(); renderView(); } }, "Add the current filter as a set"),
    h("button", { type: "button", onclick: () => { settingSplit(); saveHash(); renderView(); } }, "Split the current filter by setting"),
    h("button", { type: "button", disabled: !sets.length, onclick: () => { S.compare.sets = []; saveHash(); renderView(); } }, "Remove all sets")));
  if (S.compare.note) card.append(h("div", { class: "note" }, S.compare.note));
  const results = [];
  sets.forEach((st, k) => {
    let res = null, err = "";
    try { res = run(st.spec, st.leftOut); } catch (e) { err = e.message; }
    results.push(res);
    const c = res ? counts(res) : null;
    const name = h("input", { type: "text", value: st.name, "aria-label": `Name of set ${k + 1}` });
    name.addEventListener("change", () => { st.name = name.value.trim() || `Set ${k + 1}`; saveHash(); renderView(); });
    card.append(h("div", { class: "set-card" }, h("div", { class: "row" }, h("b", {}, `Set ${k + 1}`), name,
      h("span", { class: "small" }, c ? `${c.scenarios} scenarios · ${c.runs} runs · ${c.levels} levels` : err),
      h("button", { type: "button", onclick: () => { S.spec = clone(st.spec); S.leftOut = clone(st.leftOut || []); S.origin = `compare set "${st.name}"`; go("results"); refresh(); } }, "Load into the filter"),
      h("button", { type: "button", onclick: () => { st.spec = clone(S.spec); st.leftOut = clone(S.leftOut); saveHash(); renderView(); } }, "Replace with the current filter"),
      h("button", { type: "button", onclick: () => { sets.splice(k, 1); saveHash(); renderView(); } }, "Remove")),
      h("details", {}, h("summary", { class: "small" }, "Spec"), h("pre", {}, JSON.stringify(st.spec, null, 1)))));
  });
  if (sets.length < 2) { card.append(h("p", { class: "muted" }, "Add at least two sets to compare.")); return; }
  const plot = h("div", { class: "chart", id: "cmpplot" });
  const notes = h("div");
  const rowSel = fieldSelect(S.compare.row, (v) => { S.compare.row = v; saveHash(); draw2(); }, "Rows by");
  const table = h("details", { class: "section" }, h("summary", {}, "Plotted values and source runs"));
  let drawId = 0;
  const draw2 = async (full) => {
    if (!plot.isConnected) return;
    if (full === true) { renderView(); return; }
    const id = ++drawId;
    notes.replaceChildren();
    let all = [], skipped = 0, skippedXBound = 0, missingGpu = 0;
    const kinds = new Set();
    const rowVals = new Set();
    sets.forEach((st, k) => {
      if (!results[k]) return;
      const r = chartPoints(results[k], S.chart, (it, fv) => {
        const rv = S.compare.row && S.compare.row !== "none" ? fv(S.compare.row) : "";
        rowVals.add(rv);
        return rv ? `${st.name} · ${rv}` : st.name;
      });
      r.pts.forEach((p) => { p.hover = `<b>${esc(st.name)}</b><br>` + p.hover; });
      all = all.concat(r.pts);
      skipped += r.skippedLog;
      skippedXBound += r.skippedXBound;
      missingGpu += r.missingGpu;
      r.loadKinds.forEach((x) => kinds.add(x));
    });
    table.hidden = !all.length;
    if (!all.length) {
      clearPlot(plot, "No measured values for these comparisons.");
      chartNotes(notes, S.chart, { skippedLog: skipped, skippedXBound, missingGpu });
      return;
    }
    const rows = [...rowVals].sort(natural);
    const order = [];
    for (const rv of rows) for (const st of sets) order.push(rv ? `${st.name} · ${rv}` : st.name);
    const present = new Set(all.map((p) => p.facet));
    const shown = averaged(all, S.chart.agg);
    fillTable(table, shown, xTitle(S.chart, kinds), D.metric[S.chart.y]);
    const info = await draw(plot, shown, { colourField: S.chart.colour, roleMode: S.chart.role, xTitle: xTitle(S.chart, kinds), yTitle: metricLabel(S.chart.y),
      logX: S.chart.logX, logY: S.chart.logY, ...styleOpts(S.chart), facetCols: plot.clientWidth < 640 ? 1 : sets.length,
      facetOrder: plot.clientWidth < 640 ? order.filter((f) => present.has(f)) : order });
    if (id !== drawId || !plot.isConnected) return;
    chartNotes(notes, S.chart, { ...info, skippedLog: skipped, skippedXBound, missingGpu, loadKinds: kinds, overlapping: overlapCount(shown) });
    bindClick(plot);
  };
  card.append(chartControls(draw2, { noFacet: true }), h("div", { class: "controls" }, h("label", {}, "Rows by (columns are the sets)", rowSel)),
    h("div", { class: "row" }, h("button", { type: "button", onclick: () => exportImage(plot, "png", "compare") }, "PNG"),
      h("button", { type: "button", onclick: () => exportImage(plot, "svg", "compare") }, "SVG")), plot, notes, table);
  setTimeout(draw2, 0);
}

// ----------------------------------------------------------------- sub-questions

function chartFromSelection(g) {
  const ch = g.chart || {};
  const x = ch.x || "A.load";
  const m = /^([A-H])\.load$/.exec(x);
  if (m) { S.chart.x = "load"; S.chart.role = m[1]; } else { S.chart.x = `f:${x}`; }
  const cb = (g.compare_by || [])[0];
  S.chart.colour = cb || "setting";
  S.chart.facet = ch.facet || "node";
}

function renderQuestions(main) {
  const card = h("section", { class: "card" });
  main.append(card);
  card.append(h("h2", {}, "Sub-questions"));
  card.append(h("p", { class: "small" }, "The 53 selection files. Pick one to see its question, notes and groups. A group's filter loads into the panel; its selection's hand-made left-out list comes with it."));
  const sels = new Map(D.sel.selections.map((s) => [s.id, s]));
  const list = h("div", { class: "qlist" });
  let lastRq = "", lastSec = "";
  for (const q of D.sel.index) {
    const s = sels.get(q.id);
    if (q.rq !== lastRq) { list.append(h("h3", { class: "q" }, q.rq)); lastRq = q.rq; lastSec = ""; }
    if (q.section && q.section !== lastSec) { list.append(h("h4", { class: "q muted" }, q.section)); lastSec = q.section; }
    if (!s) { list.append(h("div", { class: "q small muted" }, `${q.id} (no page)`)); continue; }
    list.append(h("div", { class: "q" }, h("button", { type: "button", class: S.selQ === q.id ? "on" : "", onclick: () => { S.selQ = q.id; saveHash(); renderView(); } },
      h("b", {}, q.id), " ", s.question)));
  }
  for (const s of D.sel.selections) if (!D.sel.index.some((q) => q.id === s.id))
    list.append(h("div", { class: "q" }, h("button", { type: "button", onclick: () => { S.selQ = s.id; renderView(); } }, h("b", {}, s.id), " ", s.question)));
  const det = h("div");
  const s = sels.get(S.selQ);
  if (s) {
    det.append(h("h3", {}, `${s.id}: ${s.question}`));
        if ((s.left_out || []).length) det.append(h("div", { class: "rule" }, h("b", {}, "Left out by hand: "),
      ...s.left_out.map((x) => h("div", {}, x.run_ids.map((r) => h("code", {}, r, " ")), "— ", x.why))));
    det.append(h("div", { class: "row" }, h("button", { type: "button", onclick: () => {
      S.compare.sets = s.groups.slice(0, 4).map((g) => ({ name: g.name, spec: clone(g.spec || {}), leftOut: clone(s.left_out || []) }));
      S.compare.note = s.groups.length > 4 ? `${s.id} has ${s.groups.length} groups; the first four are compared.` : "";
      chartFromSelection(s.groups[0]);
      S.compare.row = "node";
      go("compare");
    } }, s.groups.length > 1 ? `Compare its groups (${Math.min(4, s.groups.length)})` : "Open in Compare")));
    s.groups.forEach((g, k) => {
      let c = null, err = "";
      try { c = counts(run(g.spec || {}, s.left_out)); } catch (e) { err = e.message; }
      const use = (view) => { S.spec = clone(g.spec || {}); S.leftOut = clone(s.left_out || []); S.origin = `${s.id} group ${k + 1}: ${g.name}`; chartFromSelection(g); go(view); refresh(); };
      det.append(h("div", { class: "set-card" }, h("h4", {}, `Group ${k + 1}: ${g.name}`), g.why ? h("p", {}, g.why) : null,
        h("p", { class: "small" }, c ? `${c.scenarios} scenarios · ${c.runs} runs used · ${c.runsOut} runs left out · ${c.levels} levels` : err,
          (g.compare_by || []).length ? ` · compared by ${g.compare_by.join(", ")}` : ""),
        h("div", { class: "row" }, h("button", { type: "button", class: "primary", onclick: () => use("results") }, "Use as the filter"),
          h("button", { type: "button", onclick: () => use("chart") }, "Chart it"),
          h("button", { type: "button", disabled: S.compare.sets.length >= 4, onclick: () => { S.compare.sets.push({ name: g.name, spec: clone(g.spec || {}), leftOut: clone(s.left_out || []) }); saveHash(); renderView(); } }, "Add to Compare")),
        h("details", {}, h("summary", { class: "small" }, "Spec"), h("pre", {}, JSON.stringify(g.spec || {}, null, 1)))));
    });
  } else det.append(h("p", { class: "muted" }, "Pick a sub-question."));
  card.append(h("div", { class: "grid-q" }, list, h("hr"), det));
}

// ----------------------------------------------------------------- run detail

function openRun(node, runId, focus = "") {
  S.run = { node, run_id: runId, focus };
  go("run");
}

function runState(ref) {
  const { node, run_id, attempt_id, level, tenant, gpu_measurement } = ref;
  return { node, run_id, focus: attempt_id ? [attempt_id, level ?? "", tenant ?? "", gpu_measurement ? "GPU" : ""].join("|") : "" };
}

function evidenceHref(ref) {
  return "#run&state=" + encodeURIComponent(JSON.stringify({ r: runState(ref), s: S.spec }));
}

function openEvidence(ref) {
  S.lookup = "";
  S.run = runState(ref);
  go("run");
}

function renderRun(main) {
  const card = h("section", { class: "card" });
  main.append(card);
  card.append(h("h2", {}, "Run detail"), lookupPanel());
  if (!S.run.run_id) return;
  const d = D.nodes[S.run.node];
  if (!d) { card.append(h("p", { class: "note" }, `Unknown GPU type “${S.run.node}”. Search by ID to find its GPU.`)); return; }
  const atts = (d.byRun.get(S.run.run_id) || []).slice().sort((a, b) => (a.attempt_id < b.attempt_id ? -1 : 1));
  if (!atts.length) { card.append(h("p", { class: "note" }, `No run ID ${S.run.run_id} on ${S.run.node}.`)); return; }
  const [attemptId, level, tenant, scope] = (S.run.focus || "").split("|");
  if (attemptId) card.append(h("p", { class: "note evidence-summary" }, h("b", {}, "Selected record "), h("code", {}, attemptId),
    level ? ` · level ${level}` : "", tenant ? ` · tenant ${tenant}` : scope === "GPU" ? " · GPU measurement" : ""));
  const inRes = S.res ? S.res.runs.filter((r) => r.node === S.run.node && r.run_id === S.run.run_id) : [];
  const sids = [...new Set(atts.map((a) => a.scenario_id).filter(Boolean))];
  for (const sid of sids) {
    const s = d.scenById.get(sid);
    if (!s) continue;
    const sec = h("div", { class: "card" });
    card.append(sec);
    sec.append(h("h3", {}, `${S.run.run_id} · ${S.run.node} · scenario ${sid}`),
      h("p", {}, [displayValue("setting", s.setting), displayValue("subfamily", s.subfamily)].filter(Boolean).join(" · ")));
    sec.append(h("p", { class: "small" }, `Experiment family ${displayValue("family", s.family)}. `, s.description || "", " ", glossary()));
    sec.append(h("p", { class: "small" }, h("a", { href: `dataset.html?scenario=${encodeURIComponent(sid)}#raw-archives` }, "Find raw archive files")));
    const tt = h("table", {}, h("thead", {}, h("tr", {}, ...["Tenant", "Model", "Engine", "Memory share", "Cap", "Arrivals or trace", "Request shape", "Planned load"].map((x) => h("th", {}, x)))));
    const tb = h("tbody");
    s.tenants.forEach((t, k) => {
      const w = s.words.tenants[k];
      tb.append(h("tr", {}, h("td", {}, t.tenant), h("td", {}, modelLabel(t.model_id), h("small", {}, `${t.model_id} · ${t.size_gb || "?"} GB`)),
        h("td", {}, t.engine || t.engine_alias), h("td", {}, t.mem_util), h("td", {}, t.cap), h("td", {}, w.pattern, t.trace_or_dataset && !["agent", "trace"].includes(t.pattern_kind) ? ` · ${t.trace_or_dataset}` : ""),
        h("td", {}, w.shape), h("td", {}, w.planned)));
    });
    tt.append(tb);
    sec.append(h("div", { class: "tablewrap" }, tt));
    const scenarioAttempts = atts.filter((a) => a.scenario_id === sid);
    sec.append(h("h4", {}, "Attempts"), attemptTable(d, scenarioAttempts, inRes.find((x) => x.scenario_id === sid)));
    for (const a of scenarioAttempts.filter((a) => d.lines(a.attempt_id).length)) runAttempt(sec, d, a);
  }
  const other = atts.filter((a) => !d.scenById.has(a.scenario_id));
  if (other.length) card.append(h("h3", {}, `Attempts without a scenario · ${S.run.node}`), attemptTable(d, other));
  if (S.run.focus) requestAnimationFrame(() => {
    const target = main.querySelector(".evidence-target");
    if (target) {
      target.focus({ preventScroll: true });
      target.scrollIntoView({ block: "center", inline: "nearest" });
    }
  });
}

function attemptTable(d, atts, r) {
  const labels = ["Attempt ID", "Source", "Status", "Newest", "Start (UTC)", "Duration (s)", "Planned levels", "Logged levels", "Published levels", "Current filter", "Flags"];
  const at = h("table", {}, h("thead", {}, h("tr", {}, ...labels.map((x) => h("th", {}, x)))));
  const ab = h("tbody");
  const [attemptId, level] = (S.run.focus || "").split("|");
  for (const a of atts) {
    const focus = a.attempt_id === attemptId && (!level || !d.lines(a.attempt_id).some((x) => String(x.level) === level));
    const used = r?.attempt_ids.includes(a.attempt_id) ? "Included" : r && !r.included ? r.why : "Outside selection";
    const observed = new Set(d.lines(a.attempt_id).map((x) => x.level)).size;
    ab.append(h("tr", { class: focus ? "evidence-target" : "", tabindex: focus ? "-1" : null }, h("td", {}, h("code", {}, a.attempt_id)), h("td", {}, a.source),
      h("td", {}, `${a.final_status}${a.bundle_status && a.bundle_status !== a.final_status ? ` (bundle ${a.bundle_status})` : ""}${a.fail_reason ? ` · ${a.fail_reason}` : ""}`),
      h("td", {}, a.is_newest === "1" ? "Yes" : "No"), h("td", {}, a.t_start_utc), h("td", {}, a.wall_s),
      h("td", {}, a.n_levels_planned || "Unknown"), h("td", {}, a.n_levels_run || "Unknown"), h("td", {}, observed), h("td", {}, used),
      h("td", {}, ...a.flags.map(([f, dd]) => h("div", {}, h("span", { class: "flag", title: (D.flagInfo[f] || {}).about || "" }, f), " ", h("small", {}, dd))))));
  }
  at.append(ab);
  return h("div", {}, h("p", { class: "small" },
    "Planned levels come from the configuration. Logged levels come from the attempt record. Published levels have tenant rows in this explorer. Early stops and incomplete records can make these counts differ."),
    h("div", { class: "tablewrap" }, at));
}

function runAttempt(sec, d, a) {
  const lines = d.lines(a.attempt_id);
  sec.append(h("h4", {}, `Levels of ${a.attempt_id}`));
  const ms = ["ttft_p50_ms", "ttft_p90_ms", "ttft_p99_ms", "tpot_p50_ms", "tpot_p90_ms", "e2e_p50_ms", "e2e_p90_ms", "share_d020", "share_dec70b", "out_tok_s", "out_delivered_share", "solo_ttft_ratio"];
  const t = h("table", {}, h("thead", {}, h("tr", {}, ...["Level", "Tenant", "Model", "Recorded load", "Sent", "Finished", "Cut", "Timed out", ...ms.map(metricLabel),
    `Matched solo time to first token p90 (${D.metric.ttft_p90_ms.unit}), match count`].map((x, k) => h("th", { class: k >= 4 ? "num" : "" }, x)))));
  const b = h("tbody");
  const [attemptId, level, tenant, scope] = (S.run.focus || "").split("|");
  for (const x of lines) {
    const focus = attemptId === a.attempt_id && level === String(x.level) && scope !== "GPU" && (!tenant || tenant === x.tenant);
    const solo = x.solo || [];
    const s0 = solo.length ? d.rows[solo[0]] : null;
    b.append(h("tr", { class: focus ? "evidence-target" : "", tabindex: focus ? "-1" : null }, h("td", {}, x.level), h("td", {}, x.tenant),
      h("td", {}, modelLabel(x.model_id)), h("td", {}, x.load),
      h("td", { class: "num" }, x.n_sent ?? "-"), h("td", { class: "num" }, x.n_finished ?? "-"), h("td", { class: "num" }, x.n_cut ?? "-"), h("td", { class: "num" }, x.n_timeout ?? "-"),
      ...ms.map((m) => h("td", { class: "num" }, fmtMetric(metricValue(d.node, x, m)))),
      h("td", { class: "num" }, s0 ? `${fmtMetric(metricValue(d.node, s0, "ttft_p90_ms"))} (${solo.length})` : "none")));
  }
  t.append(b);
  sec.append(h("div", { class: "tablewrap" }, t), h("p", { class: "small" }, "Shares: ", ruleText("share_d020"), " / ", ruleText("share_dec70b"), ". \"≥\" is a lower bound."));

  const gk = ["energy_J", "power_mean_W", "power_max_W", "J_per_out_tok", "mem_used_max_MiB", "sm_clock_mean_MHz", "power_cap_frac", "dcgm_SMACT", "dcgm_DRAMA", "dcgm_GRACT", "dcgm_TENSO"];
  const levels = [...new Set(lines.map((x) => x.level))];
  const gt = h("table", {}, h("thead", {}, h("tr", {}, ...["Level", "GPUs", "Window s", ...gk.map(metricLabel), "Max temp °C", "NVML samples", "DCGM samples"].map((x, k) => h("th", { class: k ? "num" : "" }, x)))));
  const gb = h("tbody");
  for (const lv of levels) {
    const g = d.gpu.get(`${a.attempt_id}|${lv}`);
    const focused = attemptId === a.attempt_id && level === String(lv) && scope === "GPU";
    const attrs = { class: focused ? "evidence-target" : "", tabindex: focused ? "-1" : null };
    if (!g) { gb.append(h("tr", attrs, h("td", {}, lv), h("td", { colspan: gk.length + 5 }, "No GPU telemetry for this level"))); continue; }
    gb.append(h("tr", attrs, h("td", {}, lv), h("td", { class: "num" }, g.n_gpus ?? "-"), h("td", { class: "num" }, fmt(g.window_s)),
      ...gk.map((k) => h("td", { class: "num" }, fmt(g[k]))), h("td", { class: "num" }, g.temp_max_C ?? "-"), h("td", { class: "num" }, g.nvml_n ?? "-"), h("td", { class: "num" }, g.dcgm_n ?? "-")));
  }
  gt.append(gb);
  sec.append(h("h4", {}, "GPU telemetry per level"), h("div", { class: "tablewrap" }, gt), h("p", { class: "small" }, "Summed over the run's GPUs (energy, power, memory) or averaged (DCGM activity); it covers every model on those GPUs."));

  const sd = h("details", { class: "section" }, h("summary", {}, "Solo references (the same model alone at the same load and shape)"));
  const st = h("table", {}, h("thead", {}, h("tr", {}, ...["Level", "Tenant", "Solo run", "Solo attempt", "Solo level", "Recorded load", "Workload", "Memory share", "Same memory share", ...["ttft_p90_ms", "tpot_p50_ms", "share_d020", "out_tok_s"].map(metricLabel)].map((x) => h("th", {}, x)))));
  const sb = h("tbody");
  let any = false;
  for (const x of lines) for (const i of x.solo || []) {
    any = true;
    const r = d.rows[i];
    sb.append(h("tr", {}, h("td", {}, x.level), h("td", {}, x.tenant), h("td", {}, h("a", { href: "#run", onclick: (e) => { e.preventDefault(); openRun(d.node, r.run_id); } }, h("code", {}, r.run_id))),
      h("td", {}, h("code", {}, r.attempt_id)), h("td", {}, r.level), h("td", {}, r.load), h("td", {}, r.workload_key), h("td", {}, r.mem_util), h("td", {}, r.mem_util === x.mem_util ? "Yes" : "No"),
      ...["ttft_p90_ms", "tpot_p50_ms", "share_d020", "out_tok_s"].map((m) => h("td", { class: "num" }, fmtMetric(metricValue(d.node, r, m))))));
  }
  st.append(sb);
  sd.append(any ? h("div", { class: "tablewrap" }, st) : h("p", { class: "muted" }, "No solo reference for these levels."));
  sd.append(h("p", { class: "small" }, "The first listed match for each level and tenant supplies the baseline. Missing or censored solo TTFT suppresses the ratio. Memory share can differ."));
  sec.append(sd);

  if (a.calls_shard !== null && a.calls_shard !== undefined) {
    const cbox = h("div");
    const btn = h("button", { type: "button", class: "primary", onclick: async () => {
      btn.disabled = true; btn.textContent = "Loading the call table…";
      try { await showCalls(cbox, d.node, a); btn.remove(); } catch (e) { btn.textContent = `Could not load: ${e.message}`; console.error(e); }
    } }, "Load the call-by-call table");
    sec.append(h("h4", {}, "Agent calls"), btn, cbox);
  }
}

async function showCalls(box, node, a) {
  const { hdr, rows } = await loadCalls(node, a.calls_shard);
  const mine = rows.filter((r) => r[0] === a.attempt_id);
  const ix = Object.fromEntries(hdr.map((c, k) => [c, k]));
  box.append(h("p", { class: "small" }, `${mine.length} calls. pause_ms is the wait before the call; ttft_ms with "≥" was cut before its first token (censored). Times in ms.`));
  box.append(h("button", { type: "button", onclick: () => download(`calls_${a.attempt_id.replace(/[\\/]/g, "_")}.csv`, csv([hdr, ...mine])) }, "Calls CSV"));
  const plot = h("div", { class: "chart" });
  box.append(plot);
  const pts = mine.filter((r) => r[ix.ttft_ms] !== "").map((r) => ({ facet: "", colour: `level ${r[ix.level]}`, role: r[ix.tenant],
    x: Number(r[ix.t_rel_s]), y: Number(r[ix.ttft_ms]), lb: r[ix.ttft_censored] === "1", series: `${r[ix.level]}|${r[ix.tenant]}|${r[ix.sess]}`,
    hover: `level ${esc(r[ix.level])} · tenant ${esc(r[ix.tenant])}<br>session ${esc(r[ix.sess])} turn ${esc(r[ix.turn])}<br>Time to first token ${r[ix.ttft_censored] === "1" ? "≥ " : ""}${fmt(Number(r[ix.ttft_ms]))} ms · ${esc(r[ix.outcome])}`, ref: null }));
  if (pts.length) draw(plot, pts, { colourField: "calls-level", roleMode: "both", roleLabel: "tenant",
    xTitle: "Time since the run started (s)", yTitle: "Time to first token (ms)", logY: true, lines: false });
  else plot.remove();
  const show = ["level", "tenant", "sess", "turn", "group", "kind", "outcome", "in_tok", "in_target", "out_tok", "t_rel_s", "pause_ms", "ttft_ms", "tpot_ms", "e2e_ms"];
  let page = 0;
  const per = 100;
  const wrap = h("div");
  const paint = () => {
    wrap.innerHTML = "";
    const t = h("table", {}, h("thead", {}, h("tr", {}, ...show.map((c) => h("th", {}, c)))));
    const b = h("tbody");
    for (const r of mine.slice(page * per, page * per + per))
      b.append(h("tr", {}, ...show.map((c) => h("td", { class: /tok|_ms|_s$/.test(c) ? "num" : "" }, c === "ttft_ms" && r[ix.ttft_censored] === "1" ? `≥${r[ix[c]]}` : r[ix[c]]))));
    t.append(b);
    const pages = Math.max(1, Math.ceil(mine.length / per));
    wrap.append(h("div", { class: "pager" }, h("button", { type: "button", disabled: page === 0, onclick: () => { page--; paint(); } }, "Previous"),
      h("span", {}, `Page ${page + 1} of ${pages}`), h("button", { type: "button", disabled: page >= pages - 1, onclick: () => { page++; paint(); } }, "Next")),
      h("div", { class: "tablewrap" }, t));
  };
  paint();
  box.append(wrap);
}

// ----------------------------------------------------------------- export

function selectionJSON() {
  const e = S.exp;
  const roleOk = (f) => (f && f.startsWith("R.") ? `${S.chart.role === "B" ? "B" : "A"}.${f.slice(2)}` : f);
  const cmp = [roleOk(S.chart.colour)].filter((f) => f && !["none", "role", "run_id", "label"].includes(f));
  const x = S.chart.x.startsWith("load@") ? `${S.chart.x.slice(5)}.load` : `${S.chart.role === "B" ? "B" : "A"}.load`;
  const chart = { x, y: "label", facet: "node" };
  let groups, leftOut = [];
  if (e.source === "compare" && S.compare.sets.length) {
    groups = S.compare.sets.map((st, k) => ({ name: st.name || `Set ${k + 1}`, why: `Compare set ${k + 1} from the browser UI.`, spec: clone(st.spec), compare_by: cmp, chart }));
    const seen = new Set();
    groups.forEach((g, k) => { while (seen.has(g.name)) g.name = `${g.name} (${k + 1})`; seen.add(g.name); });
    leftOut = mergeLeftOut(S.compare.sets.map((s) => s.leftOut || []));
  } else {
    groups = [{ name: e.question ? e.question.slice(0, 80) : "Filter from the browser UI", why: S.origin ? `From ${S.origin}, as filtered in the browser UI.` : "Filtered in the browser UI.", spec: clone(S.spec), compare_by: cmp, chart }];
    leftOut = clone(S.leftOut);
  }
  const sel = { id: e.id, question: e.question || "Selection made in the browser UI", notes: e.notes || "", groups };
  if (leftOut.length) sel.left_out = leftOut;
  return sel;
}

function mergeLeftOut(lists) {
  const out = [];
  const seen = new Set();
  for (const l of lists) for (const x of l) { const k = JSON.stringify(x); if (!seen.has(k)) { seen.add(k); out.push(clone(x)); } }
  return out;
}

function renderExport(main) {
  const card = h("section", { class: "card" });
  main.append(card);
  card.append(h("h2", {}, "Export"));
  const e = S.exp;
  card.append(h("h3", {}, "The filter as a selection file"));
  card.append(h("p", { class: "small" }, "Download the filter as a selection file for the analysis query command."));
  const inp = (k, t, ph) => { const i = h("input", { type: "text", value: e[k], placeholder: ph || "", "aria-label": t }); i.addEventListener("change", () => { e[k] = i.value.trim(); saveHash(); renderView(); }); return h("label", {}, t, i); };
  const src = h("select", { "aria-label": "Source" }, h("option", { value: "filter", selected: e.source === "filter" }, "The current filter (one group)"),
    h("option", { value: "compare", selected: e.source === "compare", disabled: !S.compare.sets.length }, `The compare sets (${S.compare.sets.length} groups)`));
  src.addEventListener("change", () => { e.source = src.value; renderView(); });
  card.append(h("div", { class: "controls" }, inp("id", "ID (also the file name)", "UI1"), inp("question", "Question"), inp("notes", "Notes"), h("label", {}, "Groups from", src)));
  const okId = /^[A-Za-z0-9_-]+$/.test(e.id || "");
  const sel = selectionJSON();
  const text = JSON.stringify(sel, null, 1) + "\n";
  card.append(h("div", { class: "row" }, h("button", { type: "button", class: "primary", disabled: !okId, onclick: () => download(`${e.id}.json`, text, "application/json") }, `Download ${e.id || "?"}.json`),
    okId ? null : h("span", { class: "note" }, "The ID may hold letters, digits, - and _ only.")));
  card.append(h("p", { class: "small" }, "Run the query from the repository root with the path to your downloaded selection."));
  card.append(h("pre", {}, `python -m analysis query "${e.id || "selection"}.json"`));
  card.append(h("details", {}, h("summary", {}, "Preview"), h("pre", {}, text)));

  card.append(h("h3", {}, "Charts"));
  card.append(h("p", { class: "small" }, "Each chart has PNG and SVG buttons above it. These export the last chart drawn on each screen."));
  card.append(h("div", { class: "row" }, h("button", { type: "button", onclick: () => go("chart") }, "Open the chart builder"), h("button", { type: "button", onclick: () => go("compare") }, "Open Compare")));
  card.append(h("h3", {}, "Tables"));
  if (S.res) {
    const its = items(S.res);
    card.append(h("div", { class: "row" },
      h("button", { type: "button", onclick: () => download("scenarios.csv", scenariosCSV(its)) }, "Scenarios CSV"),
      h("button", { type: "button", onclick: () => download("levels.csv", levelsCSV(its)) }, "Levels CSV (with measured values)"),
      h("button", { type: "button", onclick: () => download("left_out.csv", leftOutCSV()) }, "Left-out CSV")),
    h("p", { class: "small" }, "The levels CSV has one row per physical model and level. GPU metrics appear once per attempt and level."));
  }
}

// ----------------------------------------------------------------- about and checks

async function sha256(lines) {
  const enc = new TextEncoder();
  const buf = enc.encode(lines.map((x) => x + "\n").join(""));
  const d = await crypto.subtle.digest("SHA-256", buf);
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function parityCheck(out) {
  out.textContent = "Checking…";
  const r = await fetch("data/parity.json");
  const { cases } = await r.json();
  let ok = 0;
  const bad = [];
  for (const c of cases) {
    const res = run(c.spec, c.left_out);
    const keys = resultKeys(res);
    let same = true;
    for (const k of ["scenarios", "runs", "levels", "left_out"]) {
      if (keys[k].length !== c.expected[k].n || (await sha256(keys[k])) !== c.expected[k].sha256) { same = false; bad.push(`${c.name}: ${k}`); }
    }
    if (same) ok++;
  }
  out.textContent = `${ok} of ${cases.length} specs give exactly what select() gives (scenarios, roles, runs, attempts, flags, levels and left-out reasons).`;
  if (bad.length) out.append(h("div", { class: "note" }, "Differ: ", bad.join("; ")));
  out.dataset.result = `${ok}/${cases.length}`;
}

function renderAbout(main) {
  const card = h("section", { class: "card" });
  main.append(card);
  card.append(h("h2", {}, "About the data"));
  const cat = D.meta.catalogue;
  card.append(h("p", {}, "These experiments ran on the University of Melbourne's Spartan HPC. Metrics were derived from client request logs and GPU telemetry. See the ",
    h("a", { href: "../data/README.md" }, "data guide"), " for definitions and provenance."));
  card.append(h("ul", {}, ...D.meta.nodes.map((n) => h("li", {}, `${n}: ${cat[n].scenarios} scenarios, last run ended ${cat[n].data_date}, catalogue fingerprint `, h("code", {}, cat[n].fingerprint)))));
  card.append(h("h3", {}, "Rules behind the values"));
  card.append(h("div", { class: "rule" }, h("b", {}, "Share within limits: "), D.meta.rules.d020));
  card.append(h("div", { class: "rule" }, h("b", {}, "Share within limits, length-adjusted TTFT limit: "), D.meta.rules.dec70b));
  card.append(h("p", {}, "A latency written \"≥\" (hollow in charts) marks a lower bound on the percentile because some requests timed out or were cut off at the window end. TPOT = (end − first token) / (output tokens − 1) per finished request; the client records no individual token intervals. TPOT averages generation time per token after the first token. GPU energy, power and memory are summed over a run's GPUs and DCGM activity is averaged, per level, so they cover every model on those GPUs."));
  card.append(h("h3", {}, "Filter rule"));
  card.append(h("p", {}, "The filter is ", h("code", {}, "js/select.js"), ", a line-by-line copy of ", h("code", {}, "query.select()"),
    ": the same field names, \"any of\" lists, * and ? wildcards (Python fnmatch), numbers compared by value, role A and B matched in either order unless ordered, the attempt policy, flag exclusions, frac ranges, include and exclude run_ids, and a selection's hand-made left-out list. The attempt policy's answer per run_id is exported from Python, not redone here."));
  const out = h("div", { class: "rule", id: "parity" }, "Not run yet.");
  card.append(h("div", { class: "row" }, h("button", { type: "button", class: "primary", onclick: () => parityCheck(out).catch((e) => { out.textContent = `Check failed: ${e.message}`; }) }, "Check the filter against select()")), out);
  card.append(h("h3", {}, "Known limits"));
  card.append(h("ul", {},
    h("li", {}, "Text is compared by UTF-16 code units in the browser and by code points in Python; they differ only for characters outside the Basic Multilingual Plane, which the catalogue does not use."),
    h("li", {}, "JSON numbers carry no int/float split, so a spec value 2.0 shows as 2. Matching compares numbers by value in both, so the rows are the same."),
    h("li", {}, "Colours: eight colour-blind-checked slots, each with its own marker shape. More than eight values in one chart fold into a grey \"Other\"; use panels or a narrower filter."),
    h("li", {}, "Charts draw one point per model and level with at least one request sent, as the rendered pages do."),
    h("li", {}, "The page needs a web server (it cannot open from a file:// path) and loads Plotly from cdnjs.")));
  card.append(h("h3", {}, "Flags"));
  const ft = h("table", {}, h("thead", {}, h("tr", {}, h("th", {}, "Flag"), h("th", {}, "Meaning"), h("th", { class: "num" }, "H100 attempts"), h("th", { class: "num" }, "A100 attempts"))));
  const fb = h("tbody");
  for (const f of D.meta.flags) fb.append(h("tr", {}, h("td", {}, h("code", {}, f.flag)), h("td", {}, f.about), h("td", { class: "num" }, f.counts.H100), h("td", { class: "num" }, f.counts.A100)));
  ft.append(fb);
  card.append(h("div", { class: "tablewrap" }, ft));
  const observed = new Set(Object.values(D.nodes).flatMap((node) =>
    node.scenarios.flatMap((scenario) => scenario.tenants.map((tenant) => tenant.model_id))));
  card.append(h("h3", {}, "Model catalogue"),
    h("p", { class: "small" }, "The catalogue includes entries without a recorded scenario. The last column indicates whether the model appears in the scenario data."));
  const mt = h("table", {}, h("thead", {}, h("tr", {}, ...["ID", "Model", "Hugging Face repository", "Weights (GB)", "In recorded scenarios"].map((x) => h("th", {}, x)))));
  for (const [category, models] of groupModelOptions(D.meta.models.map((model) => [model.id, model]))) {
    const mb = h("tbody", {}, h("tr", {}, h("th", { colspan: 5, scope: "rowgroup" }, category)));
    for (const [id, model] of models) mb.append(h("tr", {}, h("td", {}, id), h("td", {}, modelLabel(id)),
      h("td", {}, h("code", {}, model.repo || model.hf_name || "")), h("td", { class: "num" }, model.size_gb || ""), h("td", {}, observed.has(id) ? "Yes" : "—")));
    mt.append(mb);
  }
  card.append(h("div", { class: "tablewrap" }, mt));
}

// ----------------------------------------------------------------- links between screens

function nice(f) {
  if (!f) return "";
  if (NICE[f]) return NICE[f];
  if (f.startsWith("R.")) return `Model ${f.slice(2)}`;
  return f;
}

function useGroup(sel, k, metric, view) {
  const g = sel.groups[k];
  S.spec = clone(g.spec || {});
  S.leftOut = clone(sel.left_out || []);
  S.origin = `${sel.id} group ${k + 1}: ${g.name}`;
  chartFromSelection(g);
  if (metric && D.metric[metric]) S.chart.y = metric;
  if (view === "pivot") {
    const cb = (g.compare_by || [])[0] || "setting";
    const ld = S.chart.x === "load" ? "R.load" : S.chart.x.startsWith("load@") ? `${S.chart.x.slice(5)}.load` : S.chart.x.startsWith("f:") ? S.chart.x.slice(2) : "R.load";
    const m = metric && D.metric[metric] ? metric : S.chart.y;
    S.pivot = { ...S.pivot, rows: [ld, cb, "node"].filter((x, i, a) => a.indexOf(x) === i), col: "", vals: [{ m, agg: "median" }], role: S.chart.role,
      unit: D.metric[m].source === "gpu" ? "level" : "model", sort: null, chart: { ...S.pivot.chart, type: "lines", v: 0 } };
  }
  S.view = view;
  refresh();
  window.scrollTo(0, 0);
}

function compareGroups(sel, metric) {
  S.compare.sets = sel.groups.slice(0, 4).map((g) => ({ name: g.name, spec: clone(g.spec || {}), leftOut: clone(sel.left_out || []) }));
  S.compare.note = sel.groups.length > 4 ? `${sel.id} has ${sel.groups.length} groups; the first four are compared.` : "";
  chartFromSelection(sel.groups[0]);
  if (metric && D.metric[metric]) S.chart.y = metric;
  S.compare.row = "node";
  go("compare");
}

function openThesis(id) {
  S.thesis = id;
  S.view = "thesis";
  saveHash();
  renderView();
  window.scrollTo(0, 0);
}

const ctx = {
  S, go, openRun, openThesis, useGroup, compareGroups, fieldSelect, metricSelect, nice,
  save: () => saveHash(), render: () => renderView(), countsOf: (spec, lo) => counts(run(spec, lo)),
};

// ----------------------------------------------------------------- active filter chips

function chipsOf(spec) {
  const out = [];
  const words = { node: "GPU", run_id_like: "run_id like", exclude_flags: "Leave out flags", attempts: "Attempts", tenants_ordered: "A is first",
    include_run_ids: "Add runs", exclude_run_ids: "Drop runs" };
  for (const [k, v] of Object.entries(spec)) {
    if (k === "tenants") continue;
    const name = words[k] || (SCEN_FIELDS.find((x) => x[0] === k) || [])[1] || k;
    out.push({ text: `${name}: ${displayValue(k, v)}`, drop: () => { delete S.spec[k]; } });
  }
  (spec.tenants || []).forEach((t, i) => {
    for (const [k, v] of Object.entries(t)) {
      const name = (ROLE_FIELDS.find((x) => x[0] === k) || [])[1] || k;
      out.push({ text: `Model ${String.fromCharCode(65 + i)} ${name.toLowerCase()}: ${displayValue(k, v)}`, drop: () => {
        const ts = S.spec.tenants.map((x) => ({ ...x }));
        delete ts[i][k];
        while (ts.length && !Object.keys(ts[ts.length - 1]).length) ts.pop();
        if (ts.length) S.spec.tenants = ts; else delete S.spec.tenants;
      } });
    }
  });
  return out;
}

function renderChips(main) {
  const bar = h("div", { class: "chipbar" });
  const chips = chipsOf(S.spec);
  const c = S.res ? counts(S.res) : null;
  bar.append(h("span", { class: "small" }, c ? `${c.scenarios} scenarios · ${c.runs} runs · ${c.levels} levels` : "", S.origin ? ` · from ${S.origin}` : ""));
  if (!chips.length) bar.append(h("span", { class: "chip muted" }, "No filter: all the data"));
  for (const ch of chips) bar.append(h("span", { class: "chip" }, ch.text, h("button", { type: "button", class: "x", "aria-label": `Remove ${ch.text}`, onclick: () => { ch.drop(); refresh(); } }, "×")));
  if (chips.length) bar.append(h("button", { type: "button", class: "ghost", onclick: () => { S.spec = {}; S.leftOut = []; S.origin = ""; refresh(); } }, "Clear all"));
  if (document.body.classList.contains("present")) bar.append(h("button", { type: "button", class: "ghost", onclick: () => document.body.classList.toggle("showfilters") }, "Filter panel"));
  main.append(bar);
}

// ----------------------------------------------------------------- routing

function renderStartView(main) {
  const finder = h("div", { id: "workload-finder" });
  main.append(finder);
  mountFinder(finder, {
    data: D,
    openResult: (row) => openEvidence({ ...row, tenant: row.lines.length === 1 ? row.lines[0].tenant : undefined }),
    resultHref: (row) => evidenceHref({ ...row, tenant: row.lines.length === 1 ? row.lines[0].tenant : undefined }),
    openResults: (rows) => showScenarios([...new Set(rows.map((x) => x.scenario_id))]),
  });
}

let thesisPending = false;

function renderThesisView(main) {
  if (D.thesis !== undefined && !thesisPending) { renderThesis(main, ctx); return; }
  main.append(h("p", { role: "status" }, "Loading the archive…"));
  if (thesisPending) return;
  thesisPending = true;
  loadThesis().then(() => { thesisPending = false; if (S.view === "thesis") renderView(); });
}

const VIEWS = { start: renderStartView, thesis: renderThesisView, results: renderResults, chart: renderChart, pivot: (m) => renderPivot(m, ctx),
  compare: renderCompare, questions: renderQuestions, run: renderRun, export: renderExport, about: renderAbout };
const WITH_FILTER = new Set(["results", "chart", "pivot", "export"]);

function go(view) {
  S.view = VIEWS[view] ? view : "start";
  saveHash(true);
  renderView();
  window.scrollTo(0, 0);
}

function renderView() {
  if (S.view !== "chart") document.body.classList.remove("present", "showfilters");
  const main = $("#main");
  main.querySelectorAll(".chart").forEach((p) => { try { window.Plotly.purge(p); } catch (e) { /* not a plot */ } });
  main.innerHTML = "";
  const layout = document.querySelector(".layout");
  layout.dataset.view = S.view;
  layout.classList.toggle("nofilter", !WITH_FILTER.has(S.view));
  const tabs = $("#tabs");
  for (const a of tabs.querySelectorAll("a")) {
    const active = a.dataset.view === S.view || (S.view === "run" && a.dataset.view === "results");
    a.classList.toggle("on", active);
    if (active) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
  }
  tabs.querySelector(".more-views").classList.toggle("on", Boolean(tabs.querySelector(".more-views .on")));
  if (WITH_FILTER.has(S.view)) renderChips(main);
  VIEWS[S.view](main);
}

function saveHash(push = false) {
  const st = { v: S.view, s: S.spec, l: S.leftOut, o: S.origin, c: S.chart, k: S.compare.sets, kr: S.compare.row, r: S.run, q: S.selQ,
    p: S.pivot, t: S.thesis, tm: S.thesisMetric, ms: true };
  const text = `#${S.view}&state=${encodeURIComponent(JSON.stringify(st))}`;
  if (text !== location.hash) history[push ? "pushState" : "replaceState"](null, "", text);
}

function readHash() {
  const m = /^#([a-z]+)(?:&state=(.*))?$/.exec(location.hash);
  if (!m) return;
  if (VIEWS[m[1]]) S.view = m[1];
  if (!m[2]) return;
  try {
    const st = JSON.parse(decodeURIComponent(m[2]));
    if (st.s) S.spec = st.s;
    S.leftOut = st.l || [];
    S.origin = st.o || "";
    if (st.c) {
      Object.assign(S.chart, st.c);
      if (!st.c.type) S.chart.type = st.c.lines === false ? "markers" : "lines";
      if (!D.metric[S.chart.y]) S.chart.y = CHART_DEFAULT.y;
      if (!st.ms) {
        const wasSeconds = (m) => /^(?:max_)?ttft_p\d+_ms$|^e2e_p\d+_ms$/.test(m);
        const fields = [...(wasSeconds(S.chart.y) ? ["yMin", "yMax", "refY"] : []),
          ...(S.chart.x.startsWith("m:") && wasSeconds(S.chart.x.slice(2)) ? ["xMin", "xMax"] : [])];
        for (const k of fields) if (st.c[k] != null && st.c[k] !== "" && Number.isFinite(Number(st.c[k]))) S.chart[k] = String(Number(st.c[k]) * 1000);
      }
    }
    if (st.k) S.compare.sets = st.k;
    if (st.kr) S.compare.row = st.kr;
    if (st.r) S.run = st.r;
    if (st.q) S.selQ = st.q;
    if (st.p) {
      S.pivot = { ...defaultPivot(), ...st.p };
      S.pivot.vals = (S.pivot.vals || []).filter((v) => D.metric[v.m]);
      if (!S.pivot.vals.length) S.pivot.vals = defaultPivot().vals;
    }
    if (st.t) S.thesis = st.t;
    if (st.tm) S.thesisMetric = st.tm;
  } catch (e) { console.warn("ignored the state in the address:", e.message); }
}

function present(on) {
  if (S.view !== "chart") return;
  const restoreFocus = document.activeElement === $("#present");
  const b = document.body;
  const v = on === undefined ? !b.classList.contains("present") : on;
  b.classList.toggle("present", v);
  b.classList.remove("showfilters");
  renderView();
  if (restoreFocus) $("#present").focus();
}

function keys(e) {
  const t = e.target;
  if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return;
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === "p" || e.key === "P") present();
  else if (e.key === "Escape" && document.body.classList.contains("present")) present(false);
  else if (S.view === "thesis" && (e.key === "ArrowRight" || e.key === "ArrowLeft")) {
    const btns = document.querySelectorAll(".tcrumbs button");
    if (btns.length === 2 && !btns[e.key === "ArrowRight" ? 1 : 0].disabled) btns[e.key === "ArrowRight" ? 1 : 0].click();
  }
}

async function main() {
  window.addEventListener("themechange", () => {
    if (D.meta && ["chart", "compare", "run", "pivot", "thesis"].includes(S.view)) renderView();
  });
  $("#copylink").addEventListener("click", () => { saveHash(); copyText(location.href, "Link copied"); });
  document.addEventListener("keydown", keys);
  for (const a of document.querySelectorAll("#tabs a[data-view]")) a.addEventListener("click", (e) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    const menu = a.closest("details");
    if (menu) menu.open = false;
    go(a.dataset.view);
  });
  if (location.protocol === "file:") return;
  try {
    setStatus("Loading the shared files…");
    await loadShared();
    setStatus("Loading H100 and A100 data…");
    await Promise.all(D.meta.nodes.map(loadNode));
    readHash();
    refresh({ keepPage: true });
    $("#status").hidden = true;
  } catch (e) {
    console.error(e);
    setStatus(`Could not start: ${e.message}`, true);
    if (D.meta && Object.keys(D.nodes).length === D.meta.nodes.length) { readHash(); refresh(); }
  }
  window.addEventListener("hashchange", () => { readHash(); refresh({ keepPage: true }); });
}

if (typeof window !== "undefined") {
  window.__ui = { S, D, run, resultKeys, go };
  main();
}
