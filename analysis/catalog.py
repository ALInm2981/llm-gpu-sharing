"""Layer 1: load the scenario catalogue of one node and join it.

Reads data/catalog/{scenarios,runs,tenants,checks}_<node>.csv and
data/models.tsv. Adds the following derived fields:

  per scenario tenant: planned_role (rising/fixed/idle from the planned load spec), load_kind,
                       load_param (what the level value sets: agents, fanout, turns, frac, conc, ...),
                       planned_values, pattern_kind, trace_or_dataset, and every pattern parameter
                       as pat_<key> (pat_agents, pat_fanout, pat_gap, pat_time, ...)
  per scenario:        idlekv (from its runs), family / subfamily / engine / model lists
  per attempt:         flags (checks lines plus derived flags such as conn_err)
  per level line:      load (in words), load_value, pat_<key> from the level's own pattern

Fields whose value is a Python list are multi-valued: a filter matches when any element matches.
"""
import collections
import csv
import hashlib
import os
import re

DATA = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "data")
CAT = os.path.join(DATA, "catalog")
MODELS = os.path.join(DATA, "models.tsv")
NODES = ("H100", "A100")
TABLES = ("scenarios", "runs", "tenants", "checks")

SIZE_WORD = {"XS": "extra-small", "S": "small", "M": "medium", "M2": "medium", "M+": "medium-plus",
             "L": "large", "XL": "extra-large", "XL2": "extra-large", "XXL": "2x-extra-large"}

# scenario columns joined by "|" in tenant order A, B, ...
PIPE = {"models": "model_id", "hf_names": "hf_name", "kinds": "kind", "sizes": "size_class",
        "engines": "engine_alias", "engine_versions": "engine", "caps": "cap", "mem_util": "mem_util",
        "prio": "prio", "pinmem": "pinmem", "patterns": "pattern", "contents": "content",
        "in_tokens": "in_tokens", "out_tokens": "out_tokens", "load_spec": "planned_spec", "roles": "load_role"}
# scenario columns joined by ";" (lists)
SEMI = ("families", "subfamilies", "run_ids", "repeat_tags", "continues_scenarios", "git_revs", "hosts")
# taken from the first tenant line of the scenario when one exists
FROM_LINE = ("hf_name", "kind", "size_class", "size_gb", "engine", "pattern_kind", "trace_or_dataset",
             "tenant_opts", "workload_key", "capacity_shape", "capacity_run")

# derived per-attempt flags, in the order they are reported
DERIVED_FLAGS = {
    "stopped_early": "fewer levels ran than planned (not a D-055 search)",
    "bundle_status_<status>": "the harness's own row status is not ok (errors: some requests failed or were cut)",
    "capacity_shape_mismatch": "a fraction was taken from a capacity of another request shape",
    "conn_err": "client connection errors",
    "ctx_len_err": "prompts longer than the context",
    "timeout_err": "client timeouts",
}


def num(x):
    try:
        return int(x)
    except (TypeError, ValueError):
        try:
            return float(x)
        except (TypeError, ValueError):
            return 0


def fnum(x):
    """0.50 -> 0.5, 1 -> 1.0 (fractions as the specs write them); other text unchanged."""
    try:
        v = float(x)
    except (TypeError, ValueError):
        return x
    s = ("%.3f" % v).rstrip("0")
    return s + "0" if s.endswith(".") else s


def natural(v):
    """Sort key: numbers by value, then text with its numbers by value; lists by their first element."""
    if isinstance(v, list):
        v = v[0] if v else ""
    s = str(v)
    try:
        return (0, float(s), s)
    except ValueError:
        pass
    parts = re.split(r"(\d+(?:\.\d+)?)", s)
    return (1, tuple((0, float(p), "") if re.fullmatch(r"\d+(?:\.\d+)?", p) else (1, 0.0, p) for p in parts), s)


def spec_values(spec):
    """All values of a load spec in the order written: 'conc:4,8,16~2,1' -> ['4','8','16','2','1']."""
    if ":" not in spec:
        return []
    out = []
    for v in re.split(r"[,~]", spec.split(":", 1)[1]):
        if v and v not in out:
            out.append(v)
    return out


def planned_role(spec):
    """Role of one tenant from its planned load spec."""
    if spec.startswith("idle"):
        return "idle"
    kind, _, vals = spec.partition(":")
    if "~" in vals or kind == "plateau":
        return "rising"
    return "fixed" if len(set(vals.split(","))) == 1 else "rising"


def parse_pattern(p):
    """'agent:trace=cc_traces,agents={v},gap=exp:2' -> {'trace': 'cc_traces', 'agents': '{v}', 'gap': 'exp:2'}."""
    if not p or p in ("-", "poisson") or ":" not in p:
        return {}
    out, last = {}, None
    for tok in p.split(":", 1)[1].split(","):
        if "=" in tok:
            k, v = tok.split("=", 1)
            out[k] = v
            last = k
        elif last:
            out[last] += "," + tok
        else:
            out["arg"] = tok
            last = "arg"
    return out


def kind_of_spec(spec):
    k = spec.split(":", 1)[0] if spec else "-"
    return "idle" if k.startswith("idle") else k


def pattern_kind_of(pattern, spec):
    if pattern and pattern not in ("-", "poisson"):
        return pattern.split(":", 1)[0]
    k = kind_of_spec(spec)
    if k in ("plateau", "sat", "conc", "cfrac"):
        return "closed"
    return "idle" if k == "idle" else "poisson"


def load_param_of(pattern, spec):
    """What one level value sets: the pattern parameter written {v}, else the load kind."""
    m = re.search(r"(\w+)=\{v\}", pattern or "")
    return m.group(1) if m else kind_of_spec(spec)


def load_words(spec, pattern, pattern_kind):
    """One level's load in words: 0.5 / idle / agents=4 / 1 closed-loop user / conc=2."""
    kind, _, v = spec.partition(":")
    if kind.startswith("idle"):
        return "idle"
    if kind in ("frac", "cfrac"):
        return fnum(v)
    if kind == "conc":
        m = re.search(r"(\w+)=\{v\}", pattern or "")
        if m:
            return "%s=%s" % (m.group(1), v)
        if pattern_kind == "reentry":
            return "%s closed-loop user%s" % (v, "" if v == "1" else "s")
        return "conc=%s" % v
    return spec


def read_csv(path):
    with open(path, encoding="utf-8", newline="") as f:
        return list(csv.DictReader(f))


def read_models():
    out = {}
    with open(MODELS, encoding="utf-8", newline="") as f:
        for r in csv.DictReader(f, delimiter="\t"):
            out[r["id"]] = r
    return out


class Catalog:
    """Everything the query layer needs for one node, joined on attempt_id."""

    def __init__(self, node):
        if node not in NODES:
            raise ValueError("node must be one of %s, not %r" % (", ".join(NODES), node))
        self.node = node
        self.paths = {t: os.path.join(CAT, "%s_%s.csv" % (t, node)) for t in TABLES}
        h = hashlib.sha256()
        for t in TABLES:
            with open(self.paths[t], "rb") as f:
                h.update(f.read())
        self.fingerprint = h.hexdigest()[:12]
        self.models = read_models()
        self.runs = read_csv(self.paths["runs"])
        self.tenants = read_csv(self.paths["tenants"])
        self.checks = read_csv(self.paths["checks"])
        self.data_date = max((r["t_end_utc"] for r in self.runs if r["t_end_utc"]), default="")

        self.runs_by_id = collections.defaultdict(list)
        for r in self.runs:
            self.runs_by_id[r["run_id"]].append(r)
        self.run_by_att = {r["attempt_id"]: r for r in self.runs}
        self.ten_by_att = collections.defaultdict(list)
        for t in self.tenants:
            self.ten_by_att[t["attempt_id"]].append(t)
        for lst in self.ten_by_att.values():
            lst.sort(key=lambda t: (num(t["level"]), t["tenant"]))
        self.chk_by_att = collections.defaultdict(list)
        for c in self.checks:
            self.chk_by_att[c["attempt_id"]].append(c)

        self.scenarios = [self._scenario(s) for s in read_csv(self.paths["scenarios"])]
        self.scen_by_id = {s["scenario_id"]: s for s in self.scenarios}
        self._flags = {}

    # ------------------------------------------------------------- scenarios

    def scenario_attempts(self, s):
        """Attempts of the scenario's run_ids that belong to it (and state-only lines)."""
        out = []
        for rid in s["run_ids"]:
            for r in self.runs_by_id.get(rid, []):
                if r["scenario_id"] == s["scenario_id"] or r["source"] == "state":
                    out.append(r)
        return sorted(out, key=lambda r: r["attempt_id"])

    def _scenario(self, row):
        s = dict(row)
        for k in SEMI:
            s[k] = sorted(x for x in row[k].split(";") if x)
        s["family"] = s["families"]
        s["subfamily"] = s["subfamilies"]
        n = num(row["n_tenants"])
        letters = [chr(ord("A") + k) for k in range(n)]
        cols = {}
        for k in PIPE:
            parts = row[k].split("|")
            cols[k] = parts if len(parts) == n else [row[k]] * n
        atts = self.scenario_attempts(s)
        idle = [r["idlekv"] for r in atts if r["source"] != "state" and r["idlekv"]]
        s["idlekv"] = idle[0] if idle else ""
        first_line = {}
        for r in atts:
            for t in self.ten_by_att.get(r["attempt_id"], []):
                first_line.setdefault(t["tenant"], t)
        tens = []
        for k, L in enumerate(letters):
            t = {"tenant": L}
            for col, field in PIPE.items():
                t[field] = cols[col][k]
            line = first_line.get(L)
            spec = t["planned_spec"]
            t["pattern_kind"] = pattern_kind_of(t["pattern"], spec)
            for f in FROM_LINE:
                if line and line[f] != "":
                    t[f] = line[f]
                else:
                    t.setdefault(f, "")
            if not t["trace_or_dataset"]:
                pp = parse_pattern(t["pattern"])
                if t["pattern_kind"] == "agent" and "trace" in pp:
                    t["trace_or_dataset"] = "agent:" + pp["trace"]
                elif t["pattern_kind"] == "trace" and "name" in pp:
                    t["trace_or_dataset"] = "trace:" + pp["name"]
            m = self.models.get(t["model_id"], {})
            if not t.get("hf_name"):
                t["hf_name"] = m.get("repo", "")
            if not t.get("size_gb"):
                t["size_gb"] = m.get("size_gb", "")
            t["load_kind"] = (line["load_kind"] if line and line["load_kind"] not in ("", "-") else kind_of_spec(spec))
            t["planned_role"] = planned_role(spec)
            t["planned_values"] = spec_values(spec)
            t["load_param"] = load_param_of(t["pattern"], spec)
            for pk, pv in parse_pattern(t["pattern"]).items():
                t["pat_" + pk] = list(t["planned_values"]) if pv == "{v}" else pv
            tens.append(t)
        s["tenants"] = tens
        s["model"] = sorted({t["model_id"] for t in tens})
        s["engine"] = sorted({t["engine_alias"] for t in tens})
        return s

    # ------------------------------------------------------------- attempts

    def attempt_flags(self, r):
        """[(flag, detail)] for one attempt: its checks lines, then the derived flags."""
        key = r["attempt_id"]
        if key in self._flags:
            return self._flags[key]
        out = []
        for c in sorted(self.chk_by_att.get(key, []), key=lambda c: (c["check"], c["detail"])):
            out.append((c["check"], c["detail"]))
        lines = self.ten_by_att.get(key, [])
        if (r["source"] != "state" and num(r["n_levels_run"]) < num(r["n_levels_planned"])
                and r["load_rule"] != "search_D055"):
            why = "levels run %s of %s" % (r["n_levels_run"], r["n_levels_planned"])
            if r["fail_reason"]:
                why += "; stop `%s`" % r["fail_reason"]
            if r["levels_stop"]:
                why += "; levels_stop `%s`" % r["levels_stop"]
            out.append(("stopped_early", why))
        if r["source"] != "state" and r["bundle_status"] not in ("", "ok"):
            out.append(("bundle_status_" + r["bundle_status"], "the harness's row status is `%s`" % r["bundle_status"]))
        bad = sum(1 for t in lines if t["capacity_shape_match"] == "0")
        if bad:
            out.append(("capacity_shape_mismatch", "%d tenant-levels" % bad))
        for flag, col, word in (("conn_err", "req_conn_err", "connection errors"),
                                ("ctx_len_err", "req_ctx_len", "prompts longer than the context"),
                                ("timeout_err", "req_timeout", "client timeouts")):
            n = sum(num(t[col]) for t in lines)
            if n:
                out.append((flag, "%d %s" % (n, word)))
        self._flags[key] = out
        return out

    def level_lines(self, r, s):
        """Tenant lines of one attempt with derived fields (load in words, level pattern parameters)."""
        out = []
        pat_of = {t["tenant"]: t["pattern"] for t in s["tenants"]}
        for t in self.ten_by_att.get(r["attempt_id"], []):
            x = dict(t)
            spat = pat_of.get(t["tenant"], t["pattern"])
            x["load"] = load_words(t["level_spec"], spat, t["pattern_kind"])
            x["load_value"] = t["level_spec"].split(":", 1)[1] if ":" in t["level_spec"] else t["level_spec"]
            for pk, pv in parse_pattern(t["pattern"]).items():
                x["pat_" + pk] = pv
            out.append(x)
        return out


_CACHE = {}


def load(node):
    if node not in _CACHE:
        _CACHE[node] = Catalog(node)
    return _CACHE[node]


def model_words(t):
    return "%s %s" % (SIZE_WORD.get(t["size_class"], t["size_class"]), t["kind"])
