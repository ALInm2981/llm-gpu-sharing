"""JSON-ready access to catalogue queries and measured metrics."""
import collections

from . import catalog as C
from . import query as Q


def where_to_spec(where):
    """{'pattern_kind': 'agent', 'B.model_id': 'D-M', 'family': 'S7b'} -> a filter spec.

    Plain scenario keys go to the top level; plain tenant keys to the first tenant filter (role A);
    'B.key' to the second tenant filter (role B), and so on. Values may be lists or comma-separated text.
    """
    f = Q.fields()
    spec, tens = {}, {}
    for k, v in sorted((where or {}).items()):
        if isinstance(v, str) and k != "attempts":
            v = [x for x in v.split(",") if x != ""] if v != "" else [""]
        role, _, key = k.rpartition(".")
        key2 = Q.ALIASES.get(key, key)
        if not role and (key2 in f["scenario"] or key2 in Q.SPECIAL):
            spec[key] = v if key not in ("tenants_ordered",) else v[0] in ("1", "true")
            continue
        if not role:
            role = "A"
        if len(role) != 1 or not role.isalpha():
            raise Q.SpecError("bad role prefix in %r (use A., B., ...)" % k)
        if key in Q.TENANT_RANGE:
            v = float(v[0])
        tens.setdefault(role.upper(), {})[key] = v
    if tens:
        n = max(ord(r) - ord("A") for r in tens) + 1
        spec["tenants"] = [tens.get(chr(ord("A") + k), {}) for k in range(n)]
    return spec


def field_level(field):
    f = Q.fields()
    if field in f["scenario"] or Q.ALIASES.get(field) in f["scenario"]:
        return "scenario"
    if field in f["tenant"]:
        return "tenant"
    if field in f["run"]:
        return "run"
    if field in f["level"]:
        return "level"
    raise Q.SpecError("unknown field %r. Use `values --fields` to list them." % field)


def elems(v):
    return v if isinstance(v, list) else [v]


def values(field, node=None, where=None, levels=False):
    """Distinct values of one field over the rows the where-filter selects, with counts per node.

    Returns {'field', 'level', 'counted', 'rows': [{'value', '<node>_scenarios', '<node>_runs', ...}]}.
    A tenant field counts the role-A tenant when the filter names a tenant key, else every tenant;
    prefix it with a role ('B.model_id') to count another role. levels=True counts the level lines
    of the used attempts (what ran) instead of the planned scenario fields.
    """
    spec = where_to_spec(where)
    if node:
        spec["node"] = [node]
    role, _, key = field.rpartition(".")
    level = field_level(Q.ALIASES.get(key, key))
    if levels:
        if key not in Q.fields()["level"]:
            raise Q.SpecError("%r is not a level field. Level fields: %s" % (key, ", ".join(Q.fields()["level"])))
        level = "level"
    explicit = bool(role) or bool(spec.get("tenants"))
    role = role or "A"
    if spec.get("tenants") and ord(role) - ord("A") >= len(spec["tenants"]):
        spec["tenants"] += [{}] * (ord(role) - ord("A") + 1 - len(spec["tenants"]))
    res = Q.select(spec)
    scen = collections.defaultdict(set)
    runs = collections.defaultdict(set)
    lines = collections.defaultdict(int)
    run_used = collections.defaultdict(set)
    for r in res.runs:
        if r["included"]:
            run_used[(r["node"], r["scenario_id"])].add(r["run_id"])
    for sx in res.scenarios:
        n, s, ro = sx["node"], sx["scenario"], sx["role_of"]
        k = (n, s["scenario_id"])
        vals = []
        if level == "scenario":
            vals = elems(s.get(Q.ALIASES.get(key, key), ""))
        elif level == "tenant":
            tens = [t for t in s["tenants"] if not explicit or t["tenant"] == ro.get(role)]
            for t in tens:
                vals += elems(t.get(key, ""))
        for v in vals:
            scen[(v, n)].add(k)
            runs[(v, n)].update(run_used[k])
    if level == "run":
        for r in res.runs:
            if not r["included"]:
                continue
            cat = C.load(r["node"])
            for a in r["attempt_ids"]:
                line = cat.run_by_att[a]
                if key == "flags":
                    vals = [f for f, _ in cat.attempt_flags(line)] or ["(none)"]
                else:
                    vals = [line.get(key, "")]
                for v in set(vals):
                    scen[(v, r["node"])].add((r["node"], r["scenario_id"]))
                    runs[(v, r["node"])].add(r["run_id"])
    if level == "level":
        for x in res.levels:
            if explicit and x["role"] != role:
                continue
            v = x.get(key, "")
            scen[(v, x["node"])].add((x["node"], x["scenario_id"]))
            runs[(v, x["node"])].add(x["run_id"])
            lines[(v, x["node"])] += 1
    nodes = [n for n in C.NODES if not node or n == node]
    rows = []
    for v in sorted({v for v, _ in scen}, key=C.natural):
        row = {"value": v}
        for n in nodes:
            row[n + "_scenarios"] = len(scen.get((v, n), ()))
            row[n + "_runs"] = len(runs.get((v, n), ()))
            if level == "level":
                row[n + "_tenant_levels"] = lines.get((v, n), 0)
        rows.append(row)
    counted = {"scenario": "scenarios", "tenant": "tenants of matching scenarios (role %s)" % role if explicit
               else "every tenant of matching scenarios", "run": "used attempts", "level": "tenant-levels of used attempts"}[level]
    return {"field": field, "level": level, "counted": counted, "spec": spec, "rows": rows}


def select(spec):
    return Q.select(spec).to_json()


def scenario(scenario_id):
    """One scenario with its tenants and every attempt (with flags)."""
    node = scenario_id.split("-", 1)[0]
    cat = C.load(node)
    s = cat.scen_by_id.get(scenario_id)
    if s is None:
        raise KeyError("no scenario %s" % scenario_id)
    atts = []
    for r in cat.scenario_attempts(s):
        atts.append(dict(r, flags=["%s: %s" % fd for fd in cat.attempt_flags(r)]))
    return {"node": node, "scenario": s, "attempts": atts}


def run(run_id, node=None):
    """Every attempt of one run_id (per node) with its level lines, checks and flags."""
    out = {}
    for n in C.NODES:
        if node and n != node:
            continue
        cat = C.load(n)
        atts = []
        for r in sorted(cat.runs_by_id.get(run_id, []), key=lambda r: r["attempt_id"]):
            atts.append(dict(r, flags=["%s: %s" % fd for fd in cat.attempt_flags(r)],
                             levels=cat.ten_by_att.get(r["attempt_id"], [])))
        if atts:
            out[n] = atts
    if not out:
        raise KeyError("no run_id %s" % run_id)
    return out


def metrics(node, attempt_id, level, tenant):
    """Measured values of one tenant-level and its level's GPU row (metrics.py tables)."""
    from . import metrics as M
    m = M.load(node)
    return {"level": m.of(attempt_id, level, tenant), "gpu": m.gpu_of(attempt_id, level)}


def solo(node, attempt_id, level, tenant):
    """Solo references for one tenant-level: the same model alone at the same load and shape, with metrics."""
    from . import metrics as M
    cat = C.load(node)
    line = next((t for t in cat.ten_by_att.get(attempt_id, [])
                 if t["level"] == str(level) and t["tenant"] == tenant), None)
    if line is None:
        raise KeyError("no tenant line %s level %s tenant %s" % (attempt_id, level, tenant))
    m = M.load(node)
    return [{"attempt_id": t["attempt_id"], "run_id": t["run_id"], "level": t["level"], "tenant": t["tenant"],
             "mem_util": t["mem_util"], "metrics": m.of(t["attempt_id"], t["level"], t["tenant"])}
            for t in m.solo(line)]


def calls(node, attempt_id):
    """Per-call rows of one attempt (S7 agent, re-entry and session tenants)."""
    import csv
    import gzip
    import os
    from . import metrics as M
    with gzip.open(os.path.join(M.OUT, "calls_%s.csv.gz" % node), "rt", encoding="utf-8", newline="") as f:
        return [r for r in csv.DictReader(f) if r["attempt_id"] == attempt_id]
