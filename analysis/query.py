"""Layer 2: a filter spec in, matching scenarios, runs and tenant-levels out.

Filters, flags and attempt policies record their exclusions in Result.left_out with reasons.
"""
import fnmatch
import itertools
import json

from . import catalog as C

SPECIAL = ("node", "run_id_like", "include_run_ids", "exclude_run_ids", "exclude_flags", "attempts",
           "tenants", "tenants_ordered")
TENANT_RANGE = ("frac_min", "frac_max")
ATTEMPTS = ("newest_ok", "all_with_data")
ALIASES = {"families": "family", "subfamilies": "subfamily"}


class SpecError(ValueError):
    pass


def roles(n):
    return [chr(ord("A") + k) for k in range(n)]


def norm(v):
    """JSON value -> text as the catalogue writes it."""
    if isinstance(v, bool):
        return "1" if v else "0"
    if isinstance(v, int):
        return str(v)
    if isinstance(v, float):
        return repr(v)
    return str(v)


def wanted(v):
    """A spec value as a list of texts; None or [] means no filter."""
    if v is None:
        return []
    if isinstance(v, (list, tuple)):
        return [norm(x) for x in v]
    return [norm(v)]


def one_match(have, want):
    if any(ch in want for ch in "*?["):
        return fnmatch.fnmatchcase(have, want)
    if have == want:
        return True
    try:
        return float(have) == float(want)
    except ValueError:
        return False


def matches(have, wants):
    """have: text or list of texts (multi-valued: any element). wants: list of texts or globs."""
    if not wants:
        return True
    hs = have if isinstance(have, list) else [have]
    return any(one_match(norm(h), w) for h in hs for w in wants)


_FIELDS = {}


def fields():
    """Known field names per level, from both nodes: what a spec or `values` may use."""
    if _FIELDS:
        return _FIELDS
    out = {"scenario": set(), "tenant": set(), "run": set(), "level": set()}
    for node in C.NODES:
        cat = C.load(node)
        for s in cat.scenarios:
            out["scenario"].update(k for k in s if k != "tenants")
            for t in s["tenants"]:
                out["tenant"].update(t)
        if cat.runs:
            out["run"].update(cat.runs[0])
        out["level"].update(cat.tenants[0] if cat.tenants else {})
        out["level"].update(("load", "load_value", "role"))
        out["level"].update(k for k in out["tenant"] if k.startswith("pat_"))
    out["scenario"].update(("model", "engine", "family", "subfamily", "idlekv"))
    out["run"].add("flags")
    _FIELDS.update({k: sorted(v) for k, v in out.items()})
    return _FIELDS


def check_spec(spec):
    if not isinstance(spec, dict):
        raise SpecError("a spec is a JSON object")
    f = fields()
    for k in spec:
        k2 = ALIASES.get(k, k)
        if k2 not in SPECIAL and k2 not in f["scenario"]:
            raise SpecError("unknown spec key %r. Scenario keys: %s. Special keys: %s"
                            % (k, ", ".join(f["scenario"]), ", ".join(SPECIAL)))
    for n in wanted(spec.get("node")):
        if n not in C.NODES:
            raise SpecError("node must be H100 or A100, not %r" % n)
    if spec.get("attempts", "newest_ok") not in ATTEMPTS:
        raise SpecError("attempts must be one of %s" % ", ".join(ATTEMPTS))
    for ts in spec.get("tenants") or []:
        if not isinstance(ts, dict):
            raise SpecError("each entry of tenants is a JSON object")
        for k in ts:
            if k not in f["tenant"] and k not in TENANT_RANGE:
                raise SpecError("unknown tenant key %r. Tenant keys: %s" % (k, ", ".join(f["tenant"] + list(TENANT_RANGE))))


def tenant_ok(t, ts):
    for k, v in ts.items():
        if k in TENANT_RANGE:
            continue
        if not matches(t.get(k, ""), wanted(v)):
            return False
    lo, hi = ts.get("frac_min"), ts.get("frac_max")
    if lo is None and hi is None:
        return True
    if t["load_kind"] not in ("frac", "cfrac"):
        return False
    return any(in_range(v, lo, hi) for v in t["planned_values"])


def in_range(v, lo, hi):
    try:
        x = float(v)
    except (TypeError, ValueError):
        return False
    return (lo is None or x >= float(lo) - 1e-9) and (hi is None or x <= float(hi) + 1e-9)


def assign(s, spec):
    """{role: tenant letter} for the first matching assignment, or None. Unmatched tenants get no role."""
    tspecs = spec.get("tenants") or []
    tens = s["tenants"]
    if not tspecs:
        return {t["tenant"]: t["tenant"] for t in tens}
    if len(tspecs) > len(tens):
        return None
    if spec.get("tenants_ordered"):
        perms = [tuple(range(len(tspecs)))]
    else:
        perms = itertools.permutations(range(len(tens)), len(tspecs))
    for p in perms:
        if all(tenant_ok(tens[j], ts) for ts, j in zip(tspecs, p)):
            return {r: tens[j]["tenant"] for r, j in zip(roles(len(tspecs)), p)}
    return None


def scenario_ok(s, spec):
    for k, v in spec.items():
        k2 = ALIASES.get(k, k)
        if k2 in SPECIAL:
            continue
        if not matches(s.get(k2, ""), wanted(v)):
            return False
    like = wanted(spec.get("run_id_like"))
    if like and not any(matches(r, like) for r in s["run_ids"]):
        return False
    return True


class Result:
    """Matching scenarios, runs and tenant-levels of one spec, over the nodes asked for."""

    def __init__(self):
        self.scenarios = []
        self.runs = []
        self.levels = []
        self.left_out = []

    def run_ids(self, node=None, included=None):
        return sorted({r["run_id"] for r in self.runs
                       if (node is None or r["node"] == node) and (included is None or r["included"] == included)})

    def to_json(self):
        def scen(x):
            s = dict(x["scenario"])
            return {"node": x["node"], "scenario_id": x["scenario_id"], "role_of": x["role_of"], "scenario": s}
        return {"scenarios": [scen(x) for x in self.scenarios], "runs": self.runs, "levels": self.levels,
                "left_out": self.left_out}


def pick_attempts(cat, s, rid, policy):
    """(used attempts, reason when none) for one run_id of one scenario."""
    mine = [r for r in cat.runs_by_id.get(rid, []) if r["scenario_id"] == s["scenario_id"] or r["source"] == "state"]
    if policy == "newest_ok":
        newest = [r for r in cat.runs_by_id.get(rid, []) if r["is_newest"] == "1"]
        used = [r for r in mine if r["is_newest"] == "1" and r["final_status"] == "ok"]
        if used:
            return used, ""
        if newest and newest[0]["scenario_id"] and newest[0]["scenario_id"] != s["scenario_id"]:
            return [], "newest attempt `%s` belongs to scenario %s" % (newest[0]["attempt_id"], newest[0]["scenario_id"])
        if newest:
            r = newest[0]
            why = "newest attempt `%s` is %s" % (r["attempt_id"], r["final_status"])
            if r["fail_reason"]:
                why += " (`%s`)" % r["fail_reason"]
            return [], why
        return [], "no attempt"
    used = [r for r in mine if r["source"] != "state" and r["final_status"] in ("ok", "failed")
            and C.num(r["req_records"]) > 0]
    return used, "" if used else "no attempt with request records"


def select(spec):
    """Run one filter spec. Returns a Result."""
    check_spec(spec)
    res = Result()
    nodes = wanted(spec.get("node")) or list(C.NODES)
    include = set(wanted(spec.get("include_run_ids")))
    exclude = set(wanted(spec.get("exclude_run_ids")))
    xflags = set(wanted(spec.get("exclude_flags")))
    like = wanted(spec.get("run_id_like"))
    policy = spec.get("attempts", "newest_ok")
    tspecs = spec.get("tenants") or []
    for node in [n for n in C.NODES if n in nodes]:
        cat = C.load(node)
        for s in cat.scenarios:
            role_of = assign(s, spec) if scenario_ok(s, spec) else None
            added = False
            if role_of is None:
                if not include.intersection(s["run_ids"]):
                    continue
                role_of = {t["tenant"]: t["tenant"] for t in s["tenants"]}
                added = True
            letter_role = {L: r for r, L in role_of.items()}
            res.scenarios.append({"node": node, "scenario_id": s["scenario_id"], "role_of": role_of,
                                  "added_by_include": added, "scenario": s})
            for rid in s["run_ids"]:
                base = {"node": node, "scenario_id": s["scenario_id"], "run_id": rid}
                reason = ""
                if rid in exclude:
                    reason = "listed in exclude_run_ids"
                elif like and not matches(rid, like) and rid not in include:
                    reason = "run_id does not match run_id_like"
                used, why = pick_attempts(cat, s, rid, policy)
                if not reason and not used:
                    reason = why
                kept = []
                for r in used:
                    hit = [(f, d) for f, d in cat.attempt_flags(r) if f in xflags]
                    if hit and not reason:
                        res.left_out.append(dict(base, attempt_id=r["attempt_id"], level="",
                                                 reason="flag %s" % "; ".join("%s: %s" % fd for fd in hit)))
                    else:
                        kept.append(r)
                if not reason and not kept:
                    reason = "every attempt left out by exclude_flags"
                run = dict(base, included=not reason, why=reason,
                           attempt_ids=[r["attempt_id"] for r in kept] if not reason else [],
                           flags=sorted({f for r in (kept or used) for f, _ in cat.attempt_flags(r)}),
                           added_by_include=added)
                res.runs.append(run)
                if reason:
                    res.left_out.append(dict(base, attempt_id=";".join(r["attempt_id"] for r in used), level="",
                                             reason=reason))
                    continue
                for r in kept:
                    by_level = {}
                    for x in cat.level_lines(r, s):
                        by_level.setdefault(C.num(x["level"]), []).append(x)
                    for lv in sorted(by_level):
                        lines = by_level[lv]
                        why_lv = level_reason(lines, letter_role, tspecs)
                        if why_lv:
                            res.left_out.append(dict(base, attempt_id=r["attempt_id"], level=lv, reason=why_lv))
                            continue
                        for x in lines:
                            x["node"] = node
                            x["role"] = letter_role.get(x["tenant"], "-")
                            res.levels.append(x)
    return res


def level_reason(lines, letter_role, tspecs):
    for x in lines:
        r = letter_role.get(x["tenant"])
        if r is None or ord(r) - ord("A") >= len(tspecs):
            continue
        ts = tspecs[ord(r) - ord("A")]
        lo, hi = ts.get("frac_min"), ts.get("frac_max")
        if (lo is not None or hi is not None) and not in_range(x["load_frac"], lo, hi):
            return "role %s load %s outside frac_min/frac_max" % (r, x["level_spec"])
    return ""


def reason_kind(reason):
    """Short class of a left-out reason, for the summary counts."""
    for prefix, kind in (("listed in exclude_run_ids", "exclude_run_ids"), ("run_id does not match", "run_id_like"),
                         ("flag ", "exclude_flags"), ("every attempt left out", "exclude_flags"),
                         ("role ", "frac_min/frac_max"), ("left out by the selection", "selection left_out"),
                         ("newest attempt `", "attempt policy"), ("no attempt", "attempt policy")):
        if reason.startswith(prefix):
            if kind == "attempt policy" and "belongs to scenario" in reason:
                return "newest attempt in another scenario"
            if kind == "attempt policy" and " is " in reason:
                return "newest attempt " + reason.split(" is ", 1)[1].split(" ")[0]
            return kind
    return "other"


def apply_left_out(res, left_out):
    """Move the run_ids a selection leaves out by hand from included to left out, with its reason."""
    why_of = {}
    for item in left_out or []:
        for rid in item.get("run_ids", []):
            why_of[rid] = item.get("why", "")
    if not why_of:
        return res
    drop = set()
    for r in res.runs:
        if r["run_id"] in why_of and r["included"]:
            reason = "left out by the selection: %s" % why_of[r["run_id"]]
            res.left_out.append({"node": r["node"], "scenario_id": r["scenario_id"], "run_id": r["run_id"],
                                 "attempt_id": ";".join(r["attempt_ids"]), "level": "", "reason": reason})
            drop.update(r["attempt_ids"])
            r.update(included=False, why=reason, attempt_ids=[])
    res.levels = [x for x in res.levels if x["attempt_id"] not in drop]
    return res


def load_json(path):
    with open(path, encoding="utf-8") as f:
        return json.load(f)
