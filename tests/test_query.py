"""Verify the offline query engine against the explorer's published parity fixture."""

import hashlib
import json
from pathlib import Path
import subprocess
import sys
import unittest

from analysis import query

ROOT = Path(__file__).resolve().parents[1]


def result_keys(result):
    """Canonical lines shared with the explorer parity fixture."""
    scenarios = []
    for row in result.scenarios:
        roles = ",".join(f"{role}={letter}" for role, letter in sorted(row["role_of"].items()))
        scenarios.append(f"{row['node']}|{row['scenario_id']}|{roles}|{int(row['added_by_include'])}")

    runs = []
    for row in result.runs:
        attempts = ",".join(row["attempt_ids"])
        flags = ",".join(row["flags"])
        runs.append(
            f"{row['node']}|{row['scenario_id']}|{row['run_id']}|{int(row['included'])}|"
            f"{attempts}|{flags}|{row['why']}"
        )

    levels = [
        f"{row['node']}|{row['attempt_id']}|{row['level']}|{row['tenant']}|{row['role']}"
        for row in result.levels
    ]
    exclusions = [
        f"{row['node']}|{row['scenario_id']}|{row['run_id']}|{row['attempt_id']}|{row['level']}|{row['reason']}"
        for row in result.left_out
    ]
    return {"scenarios": scenarios, "runs": runs, "levels": levels, "left_out": exclusions}


def digest(lines):
    return hashlib.sha256("".join(f"{line}\n" for line in sorted(lines)).encode("utf-8")).hexdigest()


class QueryTests(unittest.TestCase):
    def test_explorer_parity(self):
        fixture = ROOT / "explorer/data/parity.json"
        cases = json.loads(fixture.read_text(encoding="utf-8"))["cases"]
        self.assertTrue(cases)
        for case in cases:
            with self.subTest(case=case["name"]):
                result = query.select(case["spec"])
                query.apply_left_out(result, case["left_out"])
                actual = {
                    key: {"n": len(lines), "sha256": digest(lines)}
                    for key, lines in result_keys(result).items()
                }
                self.assertEqual(actual, case["expected"])

    def cli(self, *args):
        completed = subprocess.run(
            [sys.executable, "-B", "-m", "analysis", *args],
            cwd=ROOT,
            capture_output=True,
            check=True,
            encoding="utf-8",
        )
        return json.loads(completed.stdout)

    def test_cli_values(self):
        result = self.cli("values", "setting", "--node", "H100")
        self.assertEqual(result["spec"]["node"], ["H100"])
        alone = next(row for row in result["rows"] if row["value"] == "alone")
        self.assertGreater(alone["H100_scenarios"], 0)

    def test_cli_grouped_selection_applies_exclusions(self):
        run_id = "pilot_llamacpp_r1"
        spec = {"node": "H100", "scenario_id": "H100-0001", "run_id_like": run_id}
        base = self.cli("query", json.dumps(spec))
        self.assertTrue(any(run["included"] and run["run_id"] == run_id for run in base["runs"]))
        self.assertTrue(any(level["run_id"] == run_id for level in base["levels"]))
        selection = {
            "groups": [{"name": "Pilot runs", "spec": spec}],
            "left_out": [{"run_ids": [run_id], "why": "Example exclusion"}],
        }
        [group] = self.cli("query", json.dumps(selection))["groups"]
        self.assertEqual(group["name"], "Pilot runs")
        run = next(row for row in group["runs"] if row["run_id"] == run_id)
        self.assertFalse(run["included"])
        self.assertEqual(run["why"], "left out by the selection: Example exclusion")
        self.assertFalse(any(level["run_id"] == run_id for level in group["levels"]))
