import csv
import json
from pathlib import Path
import unittest

from examples.reproduce import check_sample, chart_files
from examples.figure import figure
from verify import check_snapshot, raw_sources

ROOT = Path(__file__).resolve().parents[1]


class ReleaseTests(unittest.TestCase):
    def test_integrity(self):
        self.assertGreater(check_snapshot(), 0)

    def test_chart_from_requests(self):
        self.assertEqual(check_sample(), 28938)
        self.assertEqual((ROOT / "docs/c1.svg").read_text(encoding="utf8"), "\n".join(figure()) + "\n")
        for name, actual in chart_files():
            self.assertEqual((ROOT / "explorer" / name).read_bytes(), actual.encode("utf8"))

    def test_raw_sources(self):
        sources = list(raw_sources())
        self.assertEqual(len({r["path"] for r in sources}), 7565)
        for gpu in ("A100", "H100"):
            with (ROOT / f"data/catalog/runs_{gpu}.csv").open(encoding="utf8", newline="") as f:
                runs = {r["attempt_id"]: r for r in csv.DictReader(f) if r["source"] != "state"}
            rows = [r for r in sources if r["gpu"] == gpu]
            self.assertEqual({r["attempt_id"] for r in rows}, set(runs))
            for r in rows:
                run = runs[r["attempt_id"]]
                for k in ("source", "scenario_id", "run_id"):
                    self.assertEqual(r[k], run[k])
                if r["source"] == "bundle":
                    self.assertEqual(r["path"], run["path"])
                else:
                    self.assertTrue(r["path"].startswith(run["path"] + "/"))
                self.assertRegex(r["sha256"], r"^[a-f0-9]{64}$")

    def test_explorer_matches_measurements(self):
        for gpu, extras in (("H100", 94), ("A100", 128)):
            export = json.loads((ROOT / f"explorer/data/levels_{gpu}.json").read_text(encoding="utf8"))
            def key(r):
                return (r["attempt_id"], str(r["level"]), r["tenant"])
            with (ROOT / f"data/metrics/levels_{gpu}.csv").open(encoding="utf8", newline="") as f:
                expected = {key(r): r for r in csv.DictReader(f)}
            empty = 0
            for cells in export["rows"]:
                row = dict(zip(export["cols"], cells))
                if row["n_sent"] is None:
                    self.assertEqual(int(row["req_records"]), 0)
                    empty += 1
                    continue
                match = expected.pop(key(row))
                for k in ("n_sent", "n_finished", "ttft_p90_ms", "ttft_p90_lb"):
                    self.assertEqual(row[k], float(match[k]) if match[k] else None)
            self.assertEqual(empty, extras)
            self.assertFalse(expected)
