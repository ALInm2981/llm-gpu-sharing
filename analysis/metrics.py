"""Read measured tenant-level and GPU metrics from the published CSV tables."""

import collections
import csv
import os

from . import catalog as C

OUT = os.path.join(C.DATA, "metrics")


class Metrics:
    """The built tables of one node, keyed for the query layer."""

    def __init__(self, node):
        if node not in C.NODES:
            raise ValueError("node must be one of %s, got %r" % (", ".join(C.NODES), node))
        self.node = node
        self.level = {}
        self.gpu = {}
        self._solo = None
        p = os.path.join(OUT, "levels_%s.csv" % node)
        self.available = os.path.exists(p)
        if not self.available:
            return
        with open(p, encoding="utf-8", newline="") as f:
            for r in csv.DictReader(f):
                self.level[(r["attempt_id"], r["level"], r["tenant"])] = r
        with open(os.path.join(OUT, "gpu_%s.csv" % node), encoding="utf-8", newline="") as f:
            for r in csv.DictReader(f):
                self.gpu[(r["attempt_id"], r["level"])] = r

    def of(self, attempt_id, level, tenant):
        return self.level.get((attempt_id, str(level), tenant))

    def gpu_of(self, attempt_id, level):
        return self.gpu.get((attempt_id, str(level)))

    # -- solo references: the same model alone at the same load and shape

    def solo_index(self):
        if self._solo is not None:
            return self._solo
        cat = C.load(self.node)
        idx = collections.defaultdict(list)
        for t in cat.tenants:
            if (t["n_tenants"] != "1" or t["setting"] != "alone" or t["is_newest"] != "1"
                    or t["final_status"] != "ok" or C.num(t["req_finished"]) <= 0 or "kvfp8" in t["run_id"]):
                continue
            idx[solo_key(t)].append(t)
        for v in idx.values():
            v.sort(key=lambda t: (t["attempt_id"], C.num(t["level"])))
        self._solo = idx
        return idx

    def solo(self, line):
        """Alone tenant-levels matching one level line, preferring the same memory share."""
        hits = self.solo_index().get(solo_key(line), [])
        return sorted(hits, key=lambda t: (t["mem_util"] != line["mem_util"], t["attempt_id"], C.num(t["level"])))


def norm_pattern(p):
    return "" if p in ("", "-", "poisson") else p


def solo_key(t):
    """Model, engine, request shape, arrival pattern as run at the level, and the level's load."""
    spec = t["level_spec"]
    kind, _, v = spec.partition(":")
    if kind in ("frac", "cfrac"):
        spec = "%s:%s" % (kind, C.fnum(v))
    return (t["model_id"], t["engine_alias"], t["workload_key"], t["pattern_kind"], norm_pattern(t["pattern"]),
            t["tenant_opts"], spec)


_CACHE = {}


def load(node):
    if node not in _CACHE:
        _CACHE[node] = Metrics(node)
    return _CACHE[node]
