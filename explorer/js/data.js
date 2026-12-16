// Loading the published data files and reading values
// out of a filter result. Solo ratios are rebuilt using the recorded load and matched baseline.

export const D = { meta: null, sel: null, nodes: {}, loading: {} };

async function getJSON(path) {
  const r = await fetch(path, { cache: "no-cache" });
  if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
  return r.json();
}

export async function loadShared() {
  const [meta, sel] = await Promise.all([getJSON("data/meta.json"), getJSON("data/selections.json")]);
  for (const m of meta.metrics) {
    if (m.key.endsWith("_ms")) Object.assign(m, { div: 1, unit: "ms" });
    m.label = m.label.replace(/\bTTFT\b/g, "Time to first token").replace(/TPOT (p\d+) \(also inter-token\)/, "Time per output token $1")
      .replace(/\bTPOT\b/g, "Time per output token");
    if (m.key === "solo_ttft_ratio") m.label = "Time to first token p90 relative to a matched solo run";
  }
  D.meta = meta;
  D.sel = sel;
  D.metric = Object.fromEntries(meta.metrics.map((m) => [m.key, m]));
  D.models = Object.fromEntries(meta.models.map((m) => [m.id, m]));
  D.flagInfo = Object.fromEntries(meta.flags.map((f) => [f.flag, f]));
}

let thesisLoading;
export function loadThesis() {
  thesisLoading ??= getJSON("data/thesis.json").then((data) => D.thesis = data, () => D.thesis = null);
  return thesisLoading;
}

function soloKey(row, tenant) {
  const rate = row.rate || "";
  const closed = rate.startsWith("closed:");
  const load = Number(closed ? rate.slice(7) : rate);
  let shape = row.workload_key;
  if (!shape && closed && [tenant?.in_tokens, tenant?.out_tokens].every((v) => /^\d+$/.test(v)))
    shape = ["closed", tenant.in_tokens, tenant.out_tokens, row.trace_or_dataset];
  if (!row.model_id || !tenant?.engine || !shape || !row.pattern_kind ||
      !Number.isFinite(load) || load <= 0 || (closed && !Number.isInteger(load))) return null;
  const pattern = ["", "-", "poisson"].includes(row.pattern) ? "" : row.pattern;
  return JSON.stringify([row.model_id, tenant.hf_name, row.engine_alias, tenant.engine,
    shape, row.capacity_shape, row.pattern_kind, pattern, tenant.content, row.tenant_opts, closed, load]);
}

function rebuildSolo(rows, attempts, scenById) {
  const index = new Map();
  const keys = rows.map((row, i) => {
    const attempt = attempts.get(row.attempt_id);
    const scenario = scenById.get(attempt?.scenario_id);
    const key = soloKey(row, scenario?.tenants.find((t) => t.tenant === row.tenant));
    if (key !== null && scenario.setting === "alone" && scenario.n_tenants === "1" &&
        attempt.is_newest === "1" && attempt.final_status === "ok" && Number(row.req_finished) > 0 &&
        !row.run_id.includes("kvfp8")) {
      if (!index.has(key)) index.set(key, []);
      index.get(key).push(i);
    }
    return key;
  });
  rows.forEach((row, i) => {
    row.solo = [...(index.get(keys[i]) || [])].sort((a, b) => {
      const x = rows[a], y = rows[b];
      return Number(x.mem_util !== row.mem_util) - Number(y.mem_util !== row.mem_util) ||
        (x.attempt_id < y.attempt_id ? -1 : x.attempt_id > y.attempt_id ? 1 : Number(x.level) - Number(y.level));
    });
    delete row.solo_ttft_ratio;
    delete row.solo_ttft_ratio_lb;
    const baseline = rows[row.solo[0]];
    if (baseline?.ttft_p90_lb === 0 && baseline.ttft_p90_ms > 0 && Number.isFinite(row.ttft_p90_ms)) {
      row.solo_ttft_ratio = row.ttft_p90_ms / baseline.ttft_p90_ms;
      row.solo_ttft_ratio_lb = row.ttft_p90_lb;
    }
  });
}

export function loadNode(node) {
  if (D.nodes[node]) return Promise.resolve(D.nodes[node]);
  if (D.loading[node]) return D.loading[node];
  D.loading[node] = (async () => {
    const [sc, at, lv, gp] = await Promise.all([
      getJSON(`data/scenarios_${node}.json`), getJSON(`data/attempts_${node}.json`),
      getJSON(`data/levels_${node}.json`), getJSON(`data/gpu_${node}.json`)]);
    const attempts = new Map(at.attempts.map((a) => [a.attempt_id, a]));
    const byRun = new Map();
    for (const a of at.attempts) {
      if (!byRun.has(a.run_id)) byRun.set(a.run_id, []);
      byRun.get(a.run_id).push(a);
    }
    const rows = lv.rows.map((r) => {
      const o = {};
      lv.cols.forEach((c, k) => { if (r[k] !== null) o[c] = r[k]; });
      return o;
    });
    const lines = new Map();
    for (const o of rows) {
      if (o.solo_only) continue;
      if (!lines.has(o.attempt_id)) lines.set(o.attempt_id, []);
      lines.get(o.attempt_id).push(o);
    }
    const gpu = new Map();
    for (const r of gp.rows) {
      const o = {};
      gp.cols.forEach((c, k) => { o[c] = r[k]; });
      gpu.set(`${o.attempt_id}|${o.level}`, o);
    }
    const scenarios = sc.scenarios;
    const scenById = new Map(scenarios.map((s) => [s.scenario_id, s]));
    rebuildSolo(rows, attempts, scenById);
    const d = {
      node, scenarios, attempts, byRun, rows, gpu,
      scenById,
      lines: (a) => lines.get(a) || [],
    };
    D.nodes[node] = d;
    return d;
  })();
  return D.loading[node];
}

export function shown(v) {
  return String(v).replace(/\bD-0\d\d\s+/g, "");
}

export function cellText(v) {
  if (v === null || v === undefined) return "";
  if (Array.isArray(v)) return v.join(", ");
  return String(v);
}

// Published total parameter counts for models whose names omit them.
// Source: the model cards for microsoft/Phi-{mini,tiny}-MoE-instruct,
// ibm-granite/granite-4.0-h-tiny, inclusionAI/Ling-mini-2.0,
// MiniMaxAI/MiniMax-M2.7, and zai-org/GLM-4.5-Air.
const TOTAL_PARAMETERS = { "E-M": "7.6B", "E-M2": "7B", "E-M+": "16.26B", "E-S": "3.8B", "E-TP4": "229B", "E-XXL": "106B" };

function parameterCount(id, name) {
  if (id.startsWith("L-") || id === "SD-E-L-eagle") return undefined;
  return TOTAL_PARAMETERS[id] || name?.match(/(?:^|[-_])(\d+(?:\.\d+)?B)(?=$|[-_])/i)?.[1].toUpperCase();
}

export function groupModelOptions(options, models = D.models) {
  const groups = [
    ["Dense models", []],
    ["Mixture-of-experts (MoE) models", []],
    ["Adapters, draft models and other entries", []],
  ];
  for (const option of options) {
    const model = models?.[option[0]];
    const index = model?.kind === "dense" ? 0 : model?.kind === "MoE" ? 1 : 2;
    groups[index][1].push(option);
  }
  const size = (id) => {
    const model = models?.[id];
    const name = (model?.hf_name || model?.repo)?.split("/").at(-1);
    return parseFloat(parameterCount(id, name)) || Infinity;
  };
  for (const [, group] of groups) group.sort(([a], [b]) => size(a) - size(b) || natural(a, b));
  return groups.filter(([, group]) => group.length);
}

export function modelLabel(id, models = D.models) {
  const model = models?.[id];
  if (!model) return id;
  const name = (model.hf_name || model.repo)?.split("/").at(-1);
  if (!name) return id;
  const size = model.size_class === "TP4" ? "" : model.words;
  const architecture = { dense: "dense", MoE: "mixture of experts" }[model.kind];
  const parameters = parameterCount(id, name);
  const variant = id.startsWith("SD-") ? "draft model" : id.startsWith("L-") ? "LoRA adapter" : "";
  const description = [size, architecture, parameters, variant].filter(Boolean).join(" ");
  return description ? `${description[0].toUpperCase()}${description.slice(1)} (${name})` : name;
}

export function displayModelField(field, value) {
  return field?.split(".").at(-1) === "model_id" ? modelLabel(value) : value;
}

// render.label(): "subfamily; setting; A model planned / B model planned"
export function label(s, roleOf, formatModel = (id) => id) {
  const by = Object.fromEntries(s.tenants.map((t, k) => [t.tenant, k]));
  const parts = Object.keys(roleOf).sort().map((r) => {
    const k = by[roleOf[r]];
    return `${r} ${formatModel(s.tenants[k].model_id)} ${s.words.tenants[k].planned}`;
  });
  return `${s.subfamily.join(",") || "-"}; ${s.words.setting}; ${parts.join(" / ")}`;
}

export function tenantOf(s, letter) {
  const k = s.tenants.findIndex((t) => t.tenant === letter);
  return k < 0 ? null : { t: s.tenants[k], w: s.words.tenants[k] };
}

// render.value(): a scenario field, a role field ("A.model_id") from the level line or the tenant, label or node
export function fieldValue(item, d, field) {
  return shown(fieldValueRaw(item, d, field));
}

function fieldValueRaw(item, d, field) {
  if (!field || field === "none") return "";
  if (field === "node") return item.node;
  if (field === "label") return label(item.s, item.role_of);
  if (field === "setting") return item.s.words.setting;
  if (field === "role") return d && d.__role ? d.__role : "-";
  if (field === "run_id") return d && d.__run ? d.__run : "-";
  const dot = field.lastIndexOf(".");
  let role = dot < 0 ? "" : field.slice(0, dot);
  const f = dot < 0 ? field : field.slice(dot + 1);
  if (!role) {
    if (f in item.s && f !== "tenants") return cellText(item.s[f]);
    role = "A";
  }
  if (d && d[role] && d[role][f] !== undefined) return cellText(d[role][f]);
  const L = item.role_of[role];
  if (L) {
    const tw = tenantOf(item.s, L);
    if (tw && f in tw.t) return cellText(tw.t[f]);
  }
  return "-";
}

// A filter result regrouped per scenario: {node, s, role_of, runs, levels(by attempt and level), left}
export function items(res) {
  const key = (n, sid) => `${n}|${sid}`;
  const by = new Map();
  for (const x of res.scenarios)
    by.set(key(x.node, x.scenario_id), { node: x.node, s: x.scenario, role_of: x.role_of, added: x.added_by_include,
      runs: [], levels: [], left: [] });
  for (const r of res.runs) by.get(key(r.node, r.scenario_id)).runs.push(r);
  for (const x of res.levels) by.get(key(x.node, x.scenario_id)).levels.push(x);
  for (const x of res.left_out) by.get(key(x.node, x.scenario_id)).left.push(x);
  return [...by.values()];
}

// [{attempt_id, level, run_id, d: {role: line}}] of one item, in run order
export function byLevel(it) {
  const m = new Map();
  for (const x of it.levels) {
    const k = `${x.attempt_id}|${x.level}`;
    if (!m.has(k)) m.set(k, { attempt_id: x.attempt_id, level: x.level, run_id: x.run_id, d: {} });
    m.get(k).d[x.role !== "-" ? x.role : `tenant:${x.tenant}`] = x.line;
  }
  return [...m.values()];
}

export function counts(res) {
  const used = res.runs.filter((r) => r.included).length;
  const lv = new Set(res.levels.map((x) => `${x.node}|${x.attempt_id}|${x.level}`));
  return { scenarios: res.scenarios.length, runs: used, runsOut: res.runs.length - used, levels: lv.size,
    tenantLevels: res.levels.length, leftOut: res.left_out.length };
}

// Natural sort as catalog.natural: numbers by value, then text with numbers by value
export function natural(a, b) {
  const na = Number(a), nb = Number(b);
  const ia = a !== "" && !Number.isNaN(na), ib = b !== "" && !Number.isNaN(nb);
  if (ia && ib) return na - nb;
  if (ia) return -1;
  if (ib) return 1;
  return String(a).localeCompare(String(b), "en", { numeric: true });
}

// One metric value of a tenant-level (or its level's GPU row), in display units, with its lower-bound flag
export function metricValue(node, line, key) {
  const m = D.metric[key];
  const src = m.source === "gpu" ? D.nodes[node].gpu.get(`${line.attempt_id}|${line.level}`) : line;
  if (!src) return null;
  const v = src[key];
  if (v === null || v === undefined || typeof v !== "number") return null;
  return { v: v / (m.div || 1), lb: m.lb ? src[m.lb] === 1 : false };
}

export function fmt(v) {
  if (v === null || v === undefined || Number.isNaN(v)) return "-";
  const a = Math.abs(v);
  if (a >= 100) return v.toFixed(0);
  if (a >= 10) return v.toFixed(1);
  if (a >= 1) return v.toFixed(2);
  if (a >= 0.001 || v === 0) return v.toFixed(3);
  return v.toPrecision(2);
}

export function fmtMetric(mv) {
  return mv ? (mv.lb ? "≥" : "") + fmt(mv.v) : "-";
}

export function metricLabel(key) {
  const m = D.metric[key];
  return `${m.label} (${m.unit})`;
}

export function ruleText(key) {
  const m = D.metric[key];
  if (!m || !m.rule) return "";
  return m.rule === "d020" ? D.meta.rules.d020 : D.meta.rules.dec70b;
}

export function csv(rows) {
  const q = (v) => {
    const s = v === null || v === undefined ? "" : String(v);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return rows.map((r) => r.map(q).join(",")).join("\r\n") + "\r\n";
}

export function download(name, text, type = "text/csv") {
  const blob = new Blob([text], { type: `${type};charset=utf-8` });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}

export function parseCSV(text) {
  const out = [];
  let row = [], cur = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') {
        if (text[i + 1] === '"') { cur += '"'; i++; } else q = false;
      } else cur += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(cur); cur = ""; }
    else if (c === "\n") { row.push(cur.replace(/\r$/, "")); out.push(row); row = []; cur = ""; }
    else cur += c;
  }
  if (cur !== "" || row.length) { row.push(cur); out.push(row); }
  return out;
}

const callCache = new Map();
export async function loadCalls(node, shard) {
  const k = `${node}_${shard}`;
  if (!callCache.has(k)) {
    callCache.set(k, (async () => {
      const r = await fetch(`data/calls/${k}.csv`, { cache: "no-cache" });
      if (!r.ok) throw new Error(`calls ${k}: HTTP ${r.status}`);
      const rows = parseCSV(await r.text());
      const hdr = rows.shift();
      return { hdr, rows };
    })());
  }
  return callCache.get(k);
}
