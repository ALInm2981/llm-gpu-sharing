import { h } from "./ui.js";
import { groupModelOptions, modelLabel } from "./data.js?v=4";

const PATTERNS = {
  occasional: ["People making occasional calls", "Explore bursts and sessions with pauses as possible analogues.",
    ["burst", "onoff", "mmpp", "step", "ramp", "mix", "sessions", "partial", "reentry"]],
  steady: ["A steady stream of requests", "Requests arrive continuously, with regular or random timing.", ["const", "poisson", "gamma"]],
  agent: ["Coding agents with pauses", "Replay coding-agent traces with recorded or synthetic pauses.", ["agent"]],
  trace: ["Replay of real request traffic", "Use arrival and request shapes drawn from published workload traces.", ["trace"]],
  closed: ["Clients waiting for each response", "Each client sends its next request after the previous one returns.", ["closed"]],
  any: ["Any pattern", "Browse all measured arrival patterns.", []],
};

const PATTERN_LABELS = {
  agent: "Coding-agent trace", burst: "Bursts", closed: "Closed-loop clients", const: "Constant arrivals",
  gamma: "Variable spacing (gamma)", idle: "Loaded, idle", mix: "Mixed client streams", mmpp: "Switching between rates",
  onoff: "Alternating active and idle", partial: "Multi-turn sessions with think time", poisson: "Random arrivals (Poisson)",
  ramp: "Gradual change in rate", reentry: "Return after an idle period", sessions: "Multi-turn sessions", step: "Step changes in rate",
  trace: "Request trace replay",
};
const PAUSE_LABELS = {
  none: "No extra pauses", recorded: "Pauses from the trace", "exp:2": "Random pauses averaging 2 s",
  "exp:30": "Random pauses averaging 30 s", "pareto:1:1.5": "Many short pauses, some much longer (Pareto)",
  "bimodal:0.8:1:120": "Mix of short and long pauses", "human:84:1236": "Human-scale pauses (median 84 s, p90 1,236 s)",
};

const PAGE_SIZES = [10, 25, 50];
const SORT_OPTIONS = [
  ["setup", "Mix GPUs and sharing setups"],
  ["scenario", "Scenario ID, ascending"],
  ["activity", "GPU compute activity, highest first"],
  ["output", "Delivered output, highest first"],
  ["rate", "Total offered rate, highest first"],
  ["latency", "First-token p90 of slowest service, lowest first"],
];
const finderData = new WeakMap();
const naturalOrder = new Intl.Collator("en", { numeric: true });
const integer = new Intl.NumberFormat("en", { maximumFractionDigits: 0 });
const decimal = new Intl.NumberFormat("en", { maximumFractionDigits: 2 });
const rateFormat = new Intl.NumberFormat("en", { maximumSignificantDigits: 5 });
const percent = new Intl.NumberFormat("en", { style: "percent", maximumFractionDigits: 1 });
const blankLoad = { minRate: "", maxRate: "", agents: "", clients: "", pause: "" };
const blankModels = { model: "", neighbour: "", shape: "" };
const defaults = () => ({ gpu: "any", pattern: "any", deployment: "any", ...blankModels, ...blankLoad, maxTTFT: "", minService: "" });

function requestShape(row, line) {
  if (line.workload_key) return line.workload_key;
  const index = row.scenario.tenants.findIndex((tenant) => tenant.tenant === line.tenant);
  const shape = row.scenario.words.tenants[index]?.shape;
  if (shape === "trace lengths") return "trace-lengths";
  return shape?.match(/^(\d+\/\d+) tokens$/)?.[1] || "unrecorded";
}

function numeric(value) {
  if (typeof value !== "number" && (typeof value !== "string" || value.trim() === "")) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function isIdle(line) {
  return line.pattern_kind === "idle" || line.rate === "idle";
}

function activeLines(row) {
  return row.lines.filter((line) => !isIdle(line));
}

function incomplete(row) {
  return row.lines.length !== Number(row.scenario.n_tenants);
}

function totalRate(row) {
  if (incomplete(row)) return null;
  const rates = activeLines(row).map((line) => ["closed", "partial"].includes(line.pattern_kind) ? null : numeric(line.rate));
  return rates.length && rates.every((rate) => rate !== null) ? rates.reduce((a, b) => a + b, 0) : null;
}

export function buildFinderRows(data) {
  const results = [];
  for (const dataset of Object.values(data.nodes)) {
    for (const attempt of dataset.attempts.values()) {
      if (attempt.is_newest !== "1" || attempt.final_status !== "ok") continue;
      const scenario = dataset.scenById.get(attempt.scenario_id);
      if (!scenario) continue;
      const grouped = new Map();
      for (const line of dataset.lines(attempt.attempt_id)) {
        if (!grouped.has(line.level)) grouped.set(line.level, []);
        grouped.get(line.level).push(line);
      }
      for (const [level, lines] of grouped) {
        const gpu = dataset.gpu.get(`${attempt.attempt_id}|${level}`);
        if (gpu?.n_gpus > 1 || !lines.some((line) => line.n_sent > 0)) continue;
        const row = { node: dataset.node, scenario_id: scenario.scenario_id, run_id: attempt.run_id,
          attempt_id: attempt.attempt_id, level, scenario, attempt, lines, gpu };
        row.totalRate = totalRate(row);
        results.push(row);
      }
    }
  }
  return results;
}

function patternLines(row, pattern) {
  const kinds = PATTERNS[pattern][2];
  return activeLines(row).filter((line) => !kinds.length || kinds.includes(line.pattern_kind));
}

function trafficMatches(rows, answer) {
  return rows.filter((row) => (answer.gpu === "any" || row.node === answer.gpu) &&
    (answer.deployment === "any" || (answer.deployment === "one") === (Number(row.scenario.n_tenants) === 1)) &&
    patternLines(row, answer.pattern).length > 0);
}

function neighboursOf(row, line) {
  return row.scenario.tenants.filter((tenant) => tenant.tenant !== line.tenant).map((tenant) => tenant.model_id);
}

function chosenLines(row, answer) {
  return patternLines(row, answer.pattern).filter((line) =>
    (!answer.model || line.model_id === answer.model) &&
    (!answer.shape || requestShape(row, line) === answer.shape) &&
    (!answer.neighbour || neighboursOf(row, line).includes(answer.neighbour)));
}

function performance(row, answer) {
  const maxTTFT = numeric(answer.maxTTFT);
  const minService = numeric(answer.minService);
  if (maxTTFT === null && minService === null) return "match";
  let uncertain = incomplete(row);
  for (const line of activeLines(row)) {
    if (maxTTFT !== null) {
      const p90 = numeric(line.ttft_p90_ms);
      if (p90 !== null && p90 > maxTTFT) return "outside";
      if (p90 === null || line.ttft_p90_lb !== 0) uncertain = true;
    }
    if (minService !== null) {
      const share = numeric(line.share_d020);
      if (share !== null && share < minService / 100) return "outside";
      if (share === null) uncertain = true;
    }
  }
  return uncertain ? "uncertain" : "match";
}

export function matchFinderRows(rows, answer) {
  const minRate = numeric(answer.minRate);
  const maxRate = numeric(answer.maxRate);
  const traffic = trafficMatches(rows, answer);
  const model = traffic.filter((row) => chosenLines(row, answer).length > 0);
  const load = model.filter((row) => {
    if (answer.clients && !chosenLines(row, answer).some((line) =>
      line.pattern_kind === "closed" && line.rate === "closed:" + answer.clients)) return false;
    if ((answer.agents || answer.pause) && !chosenLines(row, answer).some((line) =>
      (!answer.agents || String(line.pat_agents) === answer.agents) && (!answer.pause || line.pat_gap === answer.pause))) return false;
    if (minRate === null && maxRate === null) return true;
    return row.totalRate !== null && (minRate === null || row.totalRate >= minRate) && (maxRate === null || row.totalRate <= maxRate);
  });
  const matches = [];
  const uncertain = [];
  for (const row of load) {
    const result = performance(row, answer);
    if (result === "match") matches.push(row);
    if (result === "uncertain") uncertain.push(row);
  }
  return { traffic, model, load, matches, uncertain };
}

function uniqueOptions(values, format = (x) => x) {
  return [...new Set(values.filter(Boolean))].map((v) => [v, format(v)])
    .sort((a, b) => naturalOrder.compare(a[1], b[1]));
}

export function filterChoices(rows, answers, models) {
  const answer = { ...answers };
  const traffic = trafficMatches(rows, answer);
  let services = traffic.flatMap((row) => patternLines(row, answer.pattern).map((line) => ({ row, line })));
  const options = {};
  const choose = (key, values, format, auto = true) => {
    const choices = uniqueOptions(values, format);
    if (answer[key] && !choices.some(([value]) => value === answer[key])) answer[key] = answers[key] = "";
    const only = auto && choices.length === 1 && values.every(Boolean);
    if (only) answer[key] = choices[0][0];
    options[key] = { choices, only };
    return answer[key];
  };
  const name = (id) => modelLabel(id, models);
  const model = choose("model", services.map(({ line }) => line.model_id), name);
  if (model) services = services.filter(({ line }) => line.model_id === model);
  const neighbour = choose("neighbour", services.flatMap(({ row, line }) => neighboursOf(row, line)), name,
    answer.deployment === "shared");
  if (neighbour) services = services.filter(({ row, line }) => neighboursOf(row, line).includes(neighbour));
  const shape = choose("shape", services.map(({ row, line }) => requestShape(row, line)), (key) => {
    if (key === "unrecorded") return "No fixed shape recorded";
    if (key === "trace-lengths") return "Lengths from the trace";
    if (/^\d+\/\d+$/.test(key)) {
      const [input, output] = key.split("/");
      return `${integer.format(input)} input / ${integer.format(output)} output tokens`;
    }
    return key.replace(/^(trace|dataset):(.+)\/-$/i, (_, type, name) =>
      `${type === "trace" ? "Trace" : "Dataset"} · ${name.replaceAll("_", " ")}`);
  });
  if (shape) services = services.filter(({ row, line }) => requestShape(row, line) === shape);
  const rates = [...new Set(services.map(({ row }) => row.totalRate).filter(Number.isFinite))];
  if (!rates.length) answer.minRate = answer.maxRate = answers.minRate = answers.maxRate = "";
  const agentValues = answer.pattern === "agent" ? services.map(({ line }) => String(line.pat_agents ?? "")) : [];
  const agents = choose("agents", agentValues);
  choose("pause", answer.pattern === "agent" ? services.filter(({ line }) => !agents || String(line.pat_agents) === agents)
    .map(({ line }) => line.pat_gap) : [], (value) => PAUSE_LABELS[value] || value);
  choose("clients", answer.pattern === "closed" ? services.map(({ line }) => /^closed:\d+$/.test(line.rate) ? line.rate.slice(7) : "") : []);
  return { answer, options, rates };
}

function dropdown(key, label, choices, value, { first, only, groups } = {}) {
  const option = ([v, text]) => h("option", { value: v, selected: value === v }, text);
  return h("label", { class: "finder-field" }, label, h("select", { name: key, disabled: only || !choices.length },
    first && !only && h("option", { value: "" }, choices.length ? first : "No compatible options"),
    groups ? groups.map(([name, group]) => h("optgroup", { label: name }, group.map(option))) : choices.map(option)));
}

function numberField(key, label, answer, max) {
  return h("label", { class: "finder-field" }, label, h("input", { type: "number", step: "any", min: 0, max,
    name: key, value: answer[key], placeholder: "Any" }));
}

function setupOrder(rows) {
  const groups = new Map();
  for (const row of rows) {
    const setup = `${row.node} ${row.scenario.setting}`;
    if (!groups.has(setup)) groups.set(setup, []);
    groups.get(setup).push(row);
  }
  const all = [...groups.values()];
  const ordered = [];
  for (let i = 0; ordered.length < rows.length; i++) for (const group of all) {
    if (i < group.length) ordered.push(group[i]);
  }
  return ordered;
}

function sortRows(rows, order) {
  if (order === "setup") return setupOrder(rows);
  if (order === "scenario") return rows.slice().sort((a, b) => naturalOrder.compare(a.scenario_id, b.scenario_id) ||
    Number(a.level) - Number(b.level));
  if (order === "latency") {
    const ranked = rows.map((row) => {
      const lines = activeLines(row);
      const exact = !incomplete(row) && lines.every((line) => Number.isFinite(line.ttft_p90_ms) && line.ttft_p90_lb === 0);
      return { row, p90: exact ? Math.max(...lines.map((line) => line.ttft_p90_ms)) : Infinity };
    });
    ranked.sort((a, b) => a.p90 - b.p90);
    return ranked.map(({ row }) => row);
  }
  const value = (row) => order === "activity" ? row.gpu?.dcgm_SMACT : order === "rate" ? row.totalRate : row.gpu?.tot_out_tok_s;
  return rows.slice().sort((a, b) => (value(b) ?? -Infinity) - (value(a) ?? -Infinity));
}

const labelOfSetting = (row) => ({ alone: "Model served alone", none: "Shared, no dedicated mechanism" })[row.scenario.setting]
  || row.scenario.setting;
const shown = (n, format = decimal) => Number.isFinite(n) ? format.format(n) : "Unavailable";

function tenantLoad(line) {
  if (isIdle(line)) return "Idle";
  const count = numeric(line.pat_agents);
  if (count !== null) return `${integer.format(count)} ${line.pattern_kind === "agent" ? "agents" : "sessions"}`;
  if (String(line.rate).startsWith("closed:")) return `${String(line.rate).slice(7)} closed-loop clients`;
  const rate = numeric(line.rate);
  if (line.pattern_kind === "partial" && rate !== null) return rateFormat.format(rate) + " session starts/s";
  return rate === null || line.pattern_kind === "closed" ? "Unavailable" : `${rateFormat.format(rate)} req/s`;
}

function resultCard(row, uncertain, data, { resultHref, openResult }) {
  const lines = activeLines(row);
  const serviceValues = lines.map((line) => line.share_d020);
  const worstService = !incomplete(row) && serviceValues.every(Number.isFinite) ? Math.min(...serviceValues) : null;
  const gpu = row.gpu;
  const count = row.scenario.n_tenants;
  const config = `${row.node} · ${labelOfSetting(row)} · ${count} model ${count === "1" ? "service" : "services"}`;
  const runLabel = `${row.scenario_id} · Level ${row.level}`;
  const heading = resultHref
    ? h("a", { href: resultHref(row), onclick: (e) => {
      if (openResult && e.button === 0 && !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey) {
        e.preventDefault(); openResult(row);
      }
    } }, runLabel)
    : h("button", { type: "button", disabled: !openResult, onclick: () => openResult(row) }, runLabel);
  const metricLabels = ["Offered load", "First token p90 (ms)", "Within fixed limits", "Finished / recorded"];
  const table = h("div", { class: "finder-table", role: "region", tabindex: 0, "aria-label": `${runLabel} model service measurements` },
    h("table", { role: "table" }, h("thead", { role: "rowgroup" }, h("tr", { role: "row" },
      ["Model, workload and engine", ...metricLabels].map((v) => h("th", { scope: "col", role: "columnheader" }, v)))),
    h("tbody", { role: "rowgroup" }, row.lines.map((line) => {
      const index = row.scenario.tenants.findIndex((t) => t.tenant === line.tenant);
      const tenant = row.scenario.tenants[index];
      const context = row.scenario.words.tenants[index];
      const details = [tenant?.engine || line.engine_alias, context?.shape,
        tenant?.mem_util && `memory setting ${tenant.mem_util}`, PAUSE_LABELS[line.pat_gap]].filter(Boolean);
      const ttft = Number.isFinite(line.ttft_p90_ms) ? `${line.ttft_p90_lb === 1 ? "≥" : ""}${decimal.format(line.ttft_p90_ms)}` : "Unavailable";
      const requests = Number.isFinite(line.n_sent) && Number.isFinite(line.n_finished)
        ? `${integer.format(line.n_finished)} / ${integer.format(line.n_sent)}` : isIdle(line) ? "Idle" : "Unavailable";
      const values = [tenantLoad(line), ttft, shown(line.share_d020, percent), requests];
      return h("tr", { role: "row" }, h("th", { scope: "row", role: "rowheader" }, `${line.tenant} · ${modelLabel(line.model_id, data.models)}`,
        h("small", {}, [PATTERN_LABELS[line.pattern_kind] || line.pattern_kind, ...details].filter(Boolean).join(" · "))),
      values.map((value, i) => h("td", { role: "cell" }, h("span", { class: "finder-cell-label", "aria-hidden": "true" }, metricLabels[i]), value)));
    }))));
  const facts = [
    ["GPU compute activity (SM)", shown(gpu?.dcgm_SMACT, percent), Number.isFinite(gpu?.dcgm_n) ? `${integer.format(gpu.dcgm_n)} usable DCGM samples` : "Sample count unavailable"],
    ["Delivered output", Number.isFinite(gpu?.tot_out_tok_s) ? `${decimal.format(gpu.tot_out_tok_s)} tok/s` : "Unavailable"],
    ["Lowest service share", shown(worstService, percent)],
    ["Total offered rate", row.totalRate === null ? "Unavailable" : `${rateFormat.format(row.totalRate)} req/s`],
  ];
  return h("article", { class: "finder-result" }, h("div", { class: "finder-result-head" },
    h("div", {}, h("h3", {}, heading), h("p", { class: "finder-secondary" }, `${config} · ${row.run_id}`)),
    h("span", { class: "finder-status" }, uncertain ? "Performance unconfirmed" : "Measured level")),
  h("dl", { class: "finder-facts" }, facts.map(([label, n, note]) =>
    h("div", {}, h("dt", {}, label), h("dd", {}, n, note && h("small", {}, note))))), table,
  (incomplete(row) || !gpu?.n_gpus || row.attempt.flags?.length) && h("p", { class: "finder-secondary finder-row-note" },
    [incomplete(row) && "One or more model services have no level record.", !gpu?.n_gpus && "GPU count unavailable.",
      row.attempt.flags?.length && `Catalog diagnostics (${row.attempt.flags.length}) in run detail.`].filter(Boolean).join(" ")));
}

export function mountFinder(container, { data, resultHref, openResult, openResults } = {}) {
  if (!finderData.has(data)) finderData.set(data, { rows: buildFinderRows(data),
    state: { answer: defaults(), page: 0, pageSize: PAGE_SIZES[0], order: "setup" } });
  const { rows, state } = finderData.get(data);
  const button = (text, onclick, attrs = {}) => h("button", { type: "button", onclick, ...attrs }, text);
  const form = h("form", { class: "finder-form", "aria-label": "Workload filters", onsubmit: (event) => event.preventDefault() });
  const count = h("p", { class: "finder-count", role: "status", "aria-atomic": "true" });
  const summary = h("p", { class: "finder-secondary" });
  const title = h("h2", { tabindex: -1 }, "Measured workloads");
  const resultsLink = h("a", { class: "finder-skip-results", href: "#finder-results-title", onclick: (event) => {
    event.preventDefault();
    title.focus();
  } }, "See results");
  const range = h("p", { class: "finder-range" });
  const cards = h("div", { class: "finder-result-list" });
  const empty = h("p", { class: "finder-empty", hidden: true });
  const method = h("details", { class: "finder-method" }, h("summary", {}, "How to compare the measurements"),
    h("p", {}, "Each result is one measured load level in the latest attempt of a run marked OK. Levels with multiple observed GPUs are excluded. Coverage varies by model, engine, load and sharing setup."),
    h("p", {}, "Compare results with similar request shapes, engines, memory settings and offered load. Higher SM activity means more sampled time with GPU cores active. It can come with slower responses or more unfinished requests."),
    h("p", {}, "First token p90 shows the time within which about 90% of eligible requests began streaming. A ≥ value is a lower bound. Sorting by first-token p90 puts missing and lower-bound values last. The service share includes failed and unfinished requests in the denominator. Delivered output includes partial output."),
    h("p", {}, h("a", { href: "../docs/methodology.md" }, "Methods"), " · ", h("a", { href: "../docs/limitations.md" }, "Limitations"),
      " · ", h("a", { href: "../docs/glossary.md" }, "Glossary")));
  let prepared;
  let results;
  let candidates = [];
  let pages = 1;

  function goTo(page, focusHeading = false) {
    state.page = Math.max(0, Math.min(page, pages - 1));
    renderPage();
    if (focusHeading) title.focus();
  }

  const nav = () => ({
    previous: button("Previous", () => goTo(state.page - 1)),
    next: button("Next", () => goTo(state.page + 1)),
  });
  const top = nav();
  const bottom = {
    previous: button("Previous", () => goTo(state.page - 1, true)),
    next: button("Next", () => goTo(state.page + 1, true)),
  };
  const pageNumber = h("input", { type: "number", min: 1, step: 1, required: true, "aria-label": "Page number" });
  const pageLabel = h("span", { class: "finder-page-label" });
  const jump = h("form", { class: "finder-jump", onsubmit: (event) => {
    event.preventDefault();
    if (pageNumber.reportValidity()) goTo(pageNumber.valueAsNumber - 1);
  } }, h("label", { class: "finder-page-label" }, "Page ", pageNumber), pageLabel, h("button", { type: "submit" }, "Go"));
  const pager = h("nav", { class: "finder-pager", "aria-label": "Result pages" }, top.previous, jump, top.next);
  const endPager = h("nav", { class: "finder-pager", "aria-label": "More result pages" }, bottom.previous, bottom.next);
  const all = openResults && button("Open all matching scenarios in Runs", () => openResults(candidates), { class: "primary" });
  const sort = dropdown("order", "Sort by", SORT_OPTIONS, state.order);
  const size = dropdown("pageSize", "Results per page", PAGE_SIZES.map((n) => [String(n), n]), String(state.pageSize));
  const toolbar = h("div", { class: "finder-results-toolbar" }, sort, size, all);
  toolbar.addEventListener("change", (event) => {
    if (event.target.name === "order") {
      state.order = event.target.value;
      orderResults();
    } else {
      state.pageSize = Number(event.target.value);
    }
    goTo(0);
  });

  function orderResults() {
    candidates = sortRows([...results.matches, ...results.uncertain], state.order);
  }

  function renderPage() {
    pages = Math.max(1, Math.ceil(candidates.length / state.pageSize));
    state.page = Math.min(state.page, pages - 1);
    const start = state.page * state.pageSize;
    const visible = candidates.slice(start, start + state.pageSize);
    const unconfirmed = new Set(results?.uncertain);
    cards.replaceChildren(...visible.map((row) => resultCard(row, unconfirmed.has(row), data, { resultHref, openResult })));
    range.hidden = toolbar.hidden = !candidates.length;
    pager.hidden = endPager.hidden = pages === 1;
    range.textContent = visible.length ? `Showing ${integer.format(start + 1)}–${integer.format(start + visible.length)} of ${integer.format(candidates.length)} measured levels` : "";
    pageNumber.value = state.page + 1;
    pageNumber.max = pages;
    pageLabel.textContent = `of ${integer.format(pages)}`;
    top.previous.disabled = bottom.previous.disabled = state.page === 0;
    top.next.disabled = bottom.next.disabled = state.page >= pages - 1;
  }

  function updateResults(resetPage = true) {
    const min = form.elements.namedItem("minRate");
    const max = form.elements.namedItem("maxRate");
    if (min && max) max.setCustomValidity(min.value !== "" && max.value !== "" && max.valueAsNumber < min.valueAsNumber
      ? "Maximum offered rate must be at least the minimum." : "");
    const invalid = form.querySelector("input:invalid");
    let scenarioCount = 0;
    if (resetPage) state.page = 0;
    if (invalid) {
      results = null;
      candidates = [];
      count.textContent = "Check your filters";
      summary.textContent = "";
      empty.textContent = invalid.validationMessage;
    } else {
      results = matchFinderRows(rows, prepared.answer);
      orderResults();
      scenarioCount = new Set(candidates.map((row) => row.scenario_id)).size;
      count.textContent = `${integer.format(candidates.length)} measured ${candidates.length === 1 ? "level" : "levels"} across ${integer.format(scenarioCount)} ${scenarioCount === 1 ? "scenario" : "scenarios"}`;
      const target = prepared.answer.maxTTFT !== "" || prepared.answer.minService !== "";
      summary.textContent = target ? `${integer.format(results.matches.length)} meet the limits · ${integer.format(results.uncertain.length)} unconfirmed · ${integer.format(results.load.length - candidates.length)} outside the limits` : "";
      empty.textContent = !results.traffic.length ? "Try a different GPU, traffic pattern or deployment."
        : !results.model.length ? "Try a different model or request shape."
        : !results.load.length ? "Widen the load range or clear it to include levels driven by concurrency or sessions."
        : "Try relaxing the performance limits.";
    }
    empty.hidden = candidates.length > 0;
    resultsLink.textContent = invalid ? "See results" : `See ${integer.format(candidates.length)} measured levels`;
    if (all) all.textContent = scenarioCount === 1 ? "Open matching scenario in Runs" :
      `Open all ${integer.format(scenarioCount)} matching scenarios in Runs`;
    renderPage();
  }

  function renderFilters(focusName) {
    prepared = filterChoices(rows, state.answer, data.models);
    const { answer, options, rates } = prepared;
    const pick = (key, label, first) => {
      const { choices, only } = options[key];
      const groups = ["model", "neighbour"].includes(key) ? groupModelOptions(choices, data.models) : undefined;
      return dropdown(key, label, choices, answer[key], { first, only, groups });
    };
    const group = (label, ...fields) => h("fieldset", { class: "finder-group" }, h("legend", {}, label), fields);
    form.replaceChildren(
      group("GPU and traffic",
        dropdown("gpu", "GPU", [["any", "Either GPU"], ...data.meta.nodes.map((node) => [node, node])], answer.gpu),
        dropdown("pattern", "How does your traffic arrive?", ["any", ...Object.keys(PATTERNS).filter((key) => key !== "any")]
          .map((key) => [key, PATTERNS[key][0]]), answer.pattern),
        answer.pattern !== "any" && h("p", { class: "finder-secondary" }, PATTERNS[answer.pattern][1]),
        dropdown("deployment", "Model services on the GPU", [["any", "Any setup"], ["one", "One model service"],
          ["shared", "Multiple model services"]], answer.deployment)),
      group("Models and request shape",
        pick("model", "Model serving this workload", "Any observed model"),
        options.neighbour.choices.length > 0 && pick("neighbour", "Second model service", "Any or none"),
        pick("shape", "Request shape", "Any observed shape")),
      group("Offered load",
        options.agents.choices.length > 0 && pick("agents", "Coding agents in the replay", "Any recorded agent count"),
        options.pause.choices.length > 0 && pick("pause", "Agent pause pattern", "Any recorded pause pattern"),
        options.clients.choices.length > 0 && pick("clients", "Concurrent clients per service", "Any recorded client count"),
        rates.length > 0 ? h("div", {},
          h("p", { class: "finder-secondary" }, `Recorded rate: ${rateFormat.format(Math.min(...rates))}–${rateFormat.format(Math.max(...rates))} requests/s. Leave blank to include levels without a comparable rate.`),
          h("div", { class: "finder-fields" }, numberField("minRate", "Min. requests/s", answer), numberField("maxRate", "Max. requests/s", answer)))
          : h("p", { class: "finder-secondary" }, "No comparable request rates for these selections.")),
      group("Response performance",
        numberField("maxTTFT", "Maximum first-token p90 (ms)", answer),
        numberField("minService", "Minimum requests within fixed limits (%)", answer, 100),
        h("p", { class: "finder-secondary" }, "Fixed limits are 5,000 ms to the first token and 200 ms per output token on average."),
        button("Use the study’s 90% service target", () => {
          const service = form.elements.namedItem("minService");
          service.value = prepared.answer.minService = state.answer.minService = "90";
          updateResults();
        }, { class: "ghost" })));
    if (focusName) form.elements.namedItem(focusName)?.focus({ preventScroll: true });
  }

  form.addEventListener("change", (event) => {
    if (event.target.tagName !== "SELECT") return;
    const { name, value } = event.target;
    state.answer[name] = value;
    renderFilters(name);
    updateResults();
  });
  form.addEventListener("input", (event) => {
    if (event.target.type !== "number") return;
    const { name, value } = event.target;
    prepared.answer[name] = state.answer[name] = value;
    updateResults();
  });
  const reset = button("Clear filters", () => {
    state.answer = defaults();
    renderFilters();
    updateResults();
  }, { class: "ghost" });
  const resultsPanel = h("section", { class: "finder-results", "aria-labelledby": "finder-results-title" },
    title, count, summary, toolbar, range, pager, cards, endPager, empty, method);
  title.id = "finder-results-title";
  container.classList.add("finder");
  container.replaceChildren(h("aside", { class: "finder-sidebar" },
    h("div", { class: "finder-header" }, h("h2", {}, "Filter workloads"), reset, resultsLink), form), resultsPanel);
  renderFilters();
  updateResults(false);
}
