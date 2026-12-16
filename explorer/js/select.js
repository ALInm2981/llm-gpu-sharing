// Apply the selection rules to the published data.
// Only the attempt policy (pick_attempts) is not redone here: the export holds its answer per run_id.

export class SpecError extends Error {}

const GLOB = /[*?[]/;

// Python float(): optional sign, digits with single underscores, inf/infinity/nan. Anything else -> null.
const PYNUM = /^[+-]?(?:(?:\d(?:_?\d)*)?\.?\d(?:_?\d)*(?:[eE][+-]?\d(?:_?\d)*)?|\d(?:_?\d)*\.)$/;
export function pyFloat(s) {
  const t = String(s).trim();
  if (/^[+-]?(inf|infinity)$/i.test(t)) return t[0] === "-" ? -Infinity : Infinity;
  if (/^[+-]?nan$/i.test(t)) return NaN;
  if (!PYNUM.test(t)) return null;
  return Number(t.replace(/_/g, ""));
}

// JSON value -> text as the catalogue writes it (query.norm). JSON has no int/float split; matching
// falls back to numeric equality, so 2 and 2.0 select the same rows as in Python.
export function norm(v) {
  if (v === true) return "1";
  if (v === false) return "0";
  return String(v);
}

export function wanted(v) {
  if (v === null || v === undefined) return [];
  if (Array.isArray(v)) return v.map(norm);
  return [norm(v)];
}

// fnmatch.translate of Python 3.12, as one anchored RegExp.
const reCache = new Map();
export function globRe(pat) {
  if (reCache.has(pat)) return reCache.get(pat);
  const res = [];
  let i = 0;
  const n = pat.length;
  const esc = (c) => c.replace(/[.*+?^${}()|[\]\\\/-]/g, "\\$&");
  while (i < n) {
    const c = pat[i++];
    if (c === "*") {
      if (!res.length || res[res.length - 1] !== ".*") res.push(".*");
    } else if (c === "?") {
      res.push(".");
    } else if (c === "[") {
      let j = i;
      if (j < n && pat[j] === "!") j++;
      if (j < n && pat[j] === "]") j++;
      while (j < n && pat[j] !== "]") j++;
      if (j >= n) {
        res.push("\\[");
      } else {
        let stuff = pat.slice(i, j);
        if (!stuff.includes("-")) {
          stuff = stuff.replace(/\\/g, "\\\\");
        } else {
          const chunks = [];
          let k = pat[i] === "!" ? i + 2 : i + 1;
          for (;;) {
            k = pat.indexOf("-", k);
            if (k < 0 || k >= j) break;
            chunks.push(pat.slice(i, k));
            i = k + 1;
            k = k + 3;
          }
          const chunk = pat.slice(i, j);
          if (chunk) chunks.push(chunk);
          else chunks[chunks.length - 1] += "-";
          for (let m = chunks.length - 1; m > 0; m--) {
            const a = chunks[m - 1], b = chunks[m];
            if (a[a.length - 1] > b[0]) {
              chunks[m - 1] = a.slice(0, -1) + b.slice(1);
              chunks.splice(m, 1);
            }
          }
          stuff = chunks.map((s) => s.replace(/\\/g, "\\\\").replace(/-/g, "\\-")).join("-");
        }
        stuff = stuff.replace(/([&~|])/g, "\\$1");
        i = j + 1;
        if (!stuff) res.push("(?!)");
        else if (stuff === "!") res.push(".");
        else {
          if (stuff[0] === "!") stuff = "^" + stuff.slice(1);
          else if (stuff[0] === "^" || stuff[0] === "[") stuff = "\\" + stuff;
          res.push("[" + stuff + "]");
        }
      }
    } else {
      res.push(esc(c));
    }
  }
  const re = new RegExp("^(?:" + res.join("") + ")$", "s");
  reCache.set(pat, re);
  return re;
}

export function oneMatch(have, want) {
  if (GLOB.test(want)) return globRe(want).test(have);
  if (have === want) return true;
  const a = pyFloat(have), b = pyFloat(want);
  return a !== null && b !== null && a === b;
}

export function matches(have, wants) {
  if (!wants.length) return true;
  const hs = Array.isArray(have) ? have : [have];
  return hs.some((h) => wants.some((w) => oneMatch(norm(h), w)));
}

export function checkSpec(spec, meta) {
  if (spec === null || typeof spec !== "object" || Array.isArray(spec)) throw new SpecError("a spec is a JSON object");
  const f = meta.fields;
  for (const k of Object.keys(spec)) {
    const k2 = meta.aliases[k] || k;
    if (!meta.special.includes(k2) && !f.scenario.includes(k2)) throw new SpecError(`unknown spec key "${k}"`);
  }
  for (const n of wanted(spec.node)) if (!meta.nodes.includes(n)) throw new SpecError(`node must be H100 or A100, not "${n}"`);
  if (!meta.attempts.includes(spec.attempts ?? "newest_ok")) throw new SpecError("attempts must be newest_ok or all_with_data");
  for (const ts of spec.tenants || []) {
    if (ts === null || typeof ts !== "object" || Array.isArray(ts)) throw new SpecError("each entry of tenants is a JSON object");
    for (const k of Object.keys(ts))
      if (!f.tenant.includes(k) && !meta.tenant_range.includes(k)) throw new SpecError(`unknown tenant key "${k}"`);
  }
}

export function inRange(v, lo, hi) {
  if (v === null || v === undefined) return false;
  const x = pyFloat(v);
  if (x === null) return false;
  const has = (b) => b !== null && b !== undefined;
  return (!has(lo) || x >= Number(lo) - 1e-9) && (!has(hi) || x <= Number(hi) + 1e-9);
}

export function tenantOk(t, ts) {
  for (const [k, v] of Object.entries(ts)) {
    if (k === "frac_min" || k === "frac_max") continue;
    if (!matches(t[k] ?? "", wanted(v))) return false;
  }
  const lo = ts.frac_min, hi = ts.frac_max;
  if ((lo === null || lo === undefined) && (hi === null || hi === undefined)) return true;
  if (t.load_kind !== "frac" && t.load_kind !== "cfrac") return false;
  return t.planned_values.some((v) => inRange(v, lo, hi));
}

function* permutations(n, k) {
  // itertools.permutations(range(n), k), in the same order
  const used = new Array(n).fill(false), cur = [];
  function* rec() {
    if (cur.length === k) { yield cur.slice(); return; }
    for (let j = 0; j < n; j++) {
      if (used[j]) continue;
      used[j] = true; cur.push(j);
      yield* rec();
      cur.pop(); used[j] = false;
    }
  }
  yield* rec();
}

export const roles = (n) => Array.from({ length: n }, (_, k) => String.fromCharCode(65 + k));

export function assign(s, spec) {
  const tspecs = spec.tenants || [];
  const tens = s.tenants;
  if (!tspecs.length) return Object.fromEntries(tens.map((t) => [t.tenant, t.tenant]));
  if (tspecs.length > tens.length) return null;
  const perms = spec.tenants_ordered ? [tspecs.map((_, k) => k)] : permutations(tens.length, tspecs.length);
  const rs = roles(tspecs.length);
  for (const p of perms) {
    if (tspecs.every((ts, k) => tenantOk(tens[p[k]], ts)))
      return Object.fromEntries(rs.map((r, k) => [r, tens[p[k]].tenant]));
  }
  return null;
}

export function scenarioOk(s, spec, meta) {
  for (const [k, v] of Object.entries(spec)) {
    const k2 = meta.aliases[k] || k;
    if (meta.special.includes(k2)) continue;
    if (!matches(s[k2] ?? "", wanted(v))) return false;
  }
  const like = wanted(spec.run_id_like);
  if (like.length && !s.run_ids.some((r) => matches(r, like))) return false;
  return true;
}

function levelReason(lines, letterRole, tspecs) {
  for (const x of lines) {
    const r = letterRole[x.tenant];
    if (r === undefined || !tspecs.length) continue;
    const ts = tspecs[r.charCodeAt(0) - 65];
    if (!ts) continue;
    const lo = ts.frac_min, hi = ts.frac_max;
    const has = (b) => b !== null && b !== undefined;
    if ((has(lo) || has(hi)) && !inRange(x.load_frac, lo, hi))
      return `role ${r} load ${x.level_spec} outside frac_min/frac_max`;
  }
  return "";
}

function pyNum(x) {
  // catalog.num(): int, else float, else 0
  const v = pyFloat(x);
  return v === null || Number.isNaN(v) ? 0 : v;
}

// data[node] = {scenarios, attempts: Map(id -> {flags}), lines(attempt_id) -> [line objects in export order]}
export function select(spec, data, meta) {
  checkSpec(spec, meta);
  const res = { scenarios: [], runs: [], levels: [], left_out: [] };
  const nodes = wanted(spec.node).length ? wanted(spec.node) : meta.nodes;
  const include = new Set(wanted(spec.include_run_ids));
  const exclude = new Set(wanted(spec.exclude_run_ids));
  const xflags = new Set(wanted(spec.exclude_flags));
  const like = wanted(spec.run_id_like);
  const policy = spec.attempts ?? "newest_ok";
  const tspecs = spec.tenants || [];
  const { scenario_id, ...otherFields } = spec;
  const scenarioIds = wanted(scenario_id);
  const exactIds = scenarioIds.length && scenarioIds.every((id) => !GLOB.test(id) && pyFloat(id) === null)
    ? new Set(scenarioIds) : null;
  for (const node of meta.nodes.filter((n) => nodes.includes(n))) {
    const d = data[node];
    if (!d) throw new SpecError(`data for ${node} is not loaded`);
    for (const s of d.scenarios) {
      const passesScenario = exactIds ? exactIds.has(norm(s.scenario_id ?? "")) && scenarioOk(s, otherFields, meta) : scenarioOk(s, spec, meta);
      let roleOf = passesScenario ? assign(s, spec) : null;
      let added = false;
      if (roleOf === null) {
        if (!s.run_ids.some((r) => include.has(r))) continue;
        roleOf = Object.fromEntries(s.tenants.map((t) => [t.tenant, t.tenant]));
        added = true;
      }
      const letterRole = Object.fromEntries(Object.entries(roleOf).map(([r, L]) => [L, r]));
      res.scenarios.push({ node, scenario_id: s.scenario_id, role_of: roleOf, added_by_include: added, scenario: s });
      for (const rid of s.run_ids) {
        const base = { node, scenario_id: s.scenario_id, run_id: rid };
        let reason = "";
        if (exclude.has(rid)) reason = "listed in exclude_run_ids";
        else if (like.length && !matches(rid, like) && !include.has(rid)) reason = "run_id does not match run_id_like";
        const [usedIds, why] = s.policy[rid][policy];
        const used = usedIds.map((a) => d.attempts.get(a));
        if (!reason && !used.length) reason = why;
        const kept = [];
        for (const r of used) {
          const hit = r.flags.filter(([f]) => xflags.has(f));
          if (hit.length && !reason) {
            res.left_out.push({ ...base, attempt_id: r.attempt_id, level: "",
              reason: "flag " + hit.map(([f, dd]) => `${f}: ${dd}`).join("; ") });
          } else kept.push(r);
        }
        if (!reason && !kept.length) reason = "every attempt left out by exclude_flags";
        const flagSet = new Set();
        for (const r of kept.length ? kept : used) for (const [f] of r.flags) flagSet.add(f);
        res.runs.push({ ...base, included: !reason, why: reason,
          attempt_ids: reason ? [] : kept.map((r) => r.attempt_id),
          flags: [...flagSet].sort(pyCmp), added_by_include: added });
        if (reason) {
          res.left_out.push({ ...base, attempt_id: used.map((r) => r.attempt_id).join(";"), level: "", reason });
          continue;
        }
        for (const r of kept) {
          const byLevel = new Map();
          for (const x of d.lines(r.attempt_id)) {
            const lv = pyNum(x.level);
            if (!byLevel.has(lv)) byLevel.set(lv, []);
            byLevel.get(lv).push(x);
          }
          for (const lv of [...byLevel.keys()].sort((a, b) => a - b)) {
            const lines = byLevel.get(lv);
            const whyLv = levelReason(lines, letterRole, tspecs);
            if (whyLv) {
              res.left_out.push({ ...base, attempt_id: r.attempt_id, level: lv, reason: whyLv });
              continue;
            }
            for (const x of lines)
              res.levels.push({ node, scenario_id: s.scenario_id, run_id: rid, attempt_id: x.attempt_id,
                level: x.level, tenant: x.tenant, role: letterRole[x.tenant] ?? "-", line: x });
          }
        }
      }
    }
  }
  return res;
}

// query.apply_left_out: a selection's hand-made left_out list
export function applyLeftOut(res, leftOut) {
  const whyOf = new Map();
  for (const item of leftOut || []) for (const rid of item.run_ids || []) whyOf.set(rid, item.why || "");
  if (!whyOf.size) return res;
  const drop = new Set();
  for (const r of res.runs) {
    if (whyOf.has(r.run_id) && r.included) {
      const reason = `left out by the selection: ${whyOf.get(r.run_id)}`;
      res.left_out.push({ node: r.node, scenario_id: r.scenario_id, run_id: r.run_id,
        attempt_id: r.attempt_ids.join(";"), level: "", reason });
      r.attempt_ids.forEach((a) => drop.add(a));
      r.included = false; r.why = reason; r.attempt_ids = [];
    }
  }
  res.levels = res.levels.filter((x) => !drop.has(x.attempt_id));
  return res;
}

// Python's default string order (code points), used for sorted() of flag names
export function pyCmp(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

// The canonical lines of export_ui.result_keys, for the parity check against select()
export function resultKeys(res) {
  const sc = res.scenarios.map((x) => `${x.node}|${x.scenario_id}|${Object.entries(x.role_of).sort((a, b) => pyCmp(a[0], b[0]))
    .map(([k, v]) => `${k}=${v}`).join(",")}|${x.added_by_include ? 1 : 0}`);
  const runs = res.runs.map((r) => `${r.node}|${r.scenario_id}|${r.run_id}|${r.included ? 1 : 0}|${r.attempt_ids.join(",")}|${r.flags.join(",")}|${r.why}`);
  const lv = res.levels.map((x) => `${x.node}|${x.attempt_id}|${x.level}|${x.tenant}|${x.role}`);
  const lo = res.left_out.map((x) => `${x.node}|${x.scenario_id}|${x.run_id}|${x.attempt_id}|${x.level}|${x.reason}`);
  const srt = (a) => a.sort(pyCmp);
  return { scenarios: srt(sc), runs: srt(runs), levels: srt(lv), left_out: srt(lo) };
}
