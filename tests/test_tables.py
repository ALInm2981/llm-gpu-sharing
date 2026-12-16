"""Check identifiers, coverage and joins in the published tabular dataset."""

from collections import Counter
import csv
import gzip
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[1] / "data"
TENANT_KEY = ("attempt_id", "level", "tenant")
GPU_KEY = TENANT_KEY[:2]

BASELINE = {
    "H100": {
        "scenarios": 2151, "runs": 2673, "tenants": 9397, "checks": 393,
        "bundle": 2353, "work": 12, "state": 432,
        "levels": 9132, "gpu": 6707, "hooks": 1072, "calls": 183194,
        "call_tenants": 1082, "req_records": 17525008, "req_finished": 14949090,
    },
    "A100": {
        "scenarios": 3493, "runs": 4022, "tenants": 13230, "checks": 1110,
        "bundle": 3803, "work": 37, "state": 461,
        "levels": 12879, "gpu": 8833, "hooks": 867, "calls": 122416,
        "call_tenants": 1177, "req_records": 10432788, "req_finished": 8577269,
    },
}


def read_table(folder, name, node):
    filename = f"{name}_{node}.csv"
    if name == "calls":
        source = gzip.open(ROOT / folder / f"{filename}.gz", "rt", encoding="utf-8", newline="")
    else:
        source = (ROOT / folder / filename).open(encoding="utf-8", newline="")
    with source:
        yield from csv.DictReader(source)


def key(row, columns):
    return tuple(row[column] for column in columns)


class TableTests(unittest.TestCase):
    def index(self, rows, columns):
        result = {}
        for row in rows:
            identifier = key(row, columns)
            self.assertTrue(all(identifier), columns)
            self.assertNotIn(identifier, result)
            result[identifier] = row
        return result

    def assert_distinct_rows(self, rows):
        self.assertEqual(len(rows), len({tuple(row.values()) for row in rows}))

    def test_tabular_release(self):
        with (ROOT / "models.tsv").open(encoding="utf-8", newline="") as source:
            models = {model_id for (model_id,) in self.index(csv.DictReader(source, delimiter="\t"), ("id",))}
        for node, baseline in BASELINE.items():
            with self.subTest(node=node):
                self.check_node(node, baseline, models)

    def check_node(self, node, baseline, models):
        scenarios = list(read_table("catalog", "scenarios", node))
        attempts = list(read_table("catalog", "runs", node))
        tenants = list(read_table("catalog", "tenants", node))
        checks = list(read_table("catalog", "checks", node))
        levels = list(read_table("metrics", "levels", node))
        gpu = list(read_table("metrics", "gpu", node))
        hooks = list(read_table("metrics", "hooks", node))
        for name, rows in (
            ("scenarios", scenarios), ("tenants", tenants), ("checks", checks),
            ("levels", levels), ("gpu", gpu), ("hooks", hooks),
        ):
            self.assertEqual(len(rows), baseline[name], name)
        self.assertEqual(len({row["run_id"] for row in attempts}), baseline["runs"])
        self.assertEqual(Counter(row["source"] for row in attempts),
                         {source: baseline[source] for source in ("bundle", "work", "state")})
        for rows in (scenarios, attempts, tenants, checks):
            self.assertEqual({row["node"] for row in rows}, {node})

        self.index(scenarios, ("scenario_id",))
        self.assertLessEqual({model for row in scenarios for model in row["models"].split("|")}, models)
        self.assertLessEqual({row["model_id"] for row in tenants}, models)
        attempt_index = self.index(attempts, ("attempt_id",))
        tenant_index = self.index(tenants, TENANT_KEY)
        level_index = self.index(levels, TENANT_KEY)
        gpu_index = self.index(gpu, GPU_KEY)
        self.assert_distinct_rows(checks)
        self.assert_distinct_rows(hooks)

        planned = {(row["scenario_id"], run_id) for row in scenarios for run_id in row["run_ids"].split(";")}
        observed = set()
        for row in attempts:
            if row["source"] == "state":
                self.assertEqual(row["scenario_id"], "")
                self.assertEqual(int(row["req_records"] or 0), 0)
            else:
                observed.add((row["scenario_id"], row["run_id"]))
        self.assertEqual(observed, planned)

        for field in ("req_records", "req_finished"):
            for rows in (attempts, tenants):
                self.assertEqual(sum(int(row[field] or 0) for row in rows), baseline[field])
        for row in tenants:
            attempt = attempt_index[(row["attempt_id"],)]
            self.assertEqual(row["scenario_id"], attempt["scenario_id"])
            self.assertNotEqual(attempt["source"], "state")
        for rows in (tenants, checks, levels, gpu):
            for row in rows:
                self.assertEqual(row["run_id"], attempt_index[(row["attempt_id"],)]["run_id"])

        # Some catalogue levels lack measured rows. Every request-bearing tenant has one.
        request_keys = {identifier for identifier, row in tenant_index.items() if int(row["req_records"] or 0)}
        self.assertLessEqual(request_keys, level_index.keys())
        self.assertLessEqual(level_index.keys(), tenant_index.keys())
        self.assertLessEqual(gpu_index.keys(), {identifier[:2] for identifier in tenant_index})
        for row in hooks:
            self.assertIn(key(row, TENANT_KEY), tenant_index)
            self.assertTrue(row["hook"])

        # Call timestamps and logical turn IDs can repeat. Check exact duplicates.
        call_rows = set()
        call_tenants = set()
        for row in read_table("metrics", "calls", node):
            identifier = key(row, TENANT_KEY)
            self.assertIn(identifier, tenant_index)
            values = tuple(row.values())
            self.assertNotIn(values, call_rows)
            call_rows.add(values)
            call_tenants.add(identifier)
        self.assertEqual(len(call_rows), baseline["calls"])
        self.assertEqual(len(call_tenants), baseline["call_tenants"])
