import csv
import gzip
import json
from collections import defaultdict
from pathlib import Path
import unittest

from download import KINDS, expected_file, select


ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"


class ArchiveTests(unittest.TestCase):
    def test_manifest_provenance(self):
        with (DATA / "raw-sources.csv").open(encoding="utf-8", newline="") as stream:
            origins = {}
            for row in csv.DictReader(stream):
                self.assertNotIn(row["path"], origins)
                origins[row["path"]] = row

        expected_sizes = {}
        with (DATA / "archives.csv").open(encoding="utf-8", newline="") as stream:
            for row in csv.DictReader(stream):
                self.assertNotIn(row["asset"], expected_sizes)
                expected_sizes[row["asset"]] = expected_file(row)[0]

        scenario_assets = defaultdict(set)
        used_assets = set()
        source_members = set()
        campaign_members = 0
        with gzip.open(DATA / "members.csv.gz", "rt", encoding="utf-8", newline="") as stream:
            for row in csv.DictReader(stream):
                asset = row["asset"]
                used_assets.add(asset)
                self.assertIn(row["kind"], KINDS)
                if row["kind"] == "campaign":
                    # Campaign records belong to no single attempt.
                    self.assertEqual(row["scenario_id"] + row["run_id"] + row["attempt_id"], "")
                    campaign_members += 1
                    continue
                scenario_assets[row["scenario_id"]].add(asset)
                self.assertIn(row["source_file"], origins)
                source = origins[row["source_file"]]
                for field in ("gpu", "scenario_id", "run_id", "attempt_id"):
                    self.assertEqual(row[field], source[field], row["member"])
                parent, _, filename = row["member"].rpartition("/")
                self.assertEqual(parent, f"{row['gpu']}/{row['attempt_id']}")
                source_member = (row["source_file"], filename)
                self.assertNotIn(source_member, source_members)
                source_members.add(source_member)

        selected = select(DATA)
        self.assertTrue(selected)
        self.assertEqual(used_assets, expected_sizes.keys())
        self.assertEqual({asset: size for asset, (size, _), _ in selected}, expected_sizes)
        self.assertEqual(sum(len(members) for _, _, members in selected),
                         len(source_members) + campaign_members)
        sample_scenario = next(iter(scenario_assets))
        self.assertEqual(
            [asset for asset, _, _ in select(DATA, scenario=sample_scenario)],
            sorted(scenario_assets[sample_scenario]),
        )

        script = (ROOT / "explorer" / "archive-index.js").read_text(encoding="utf-8")
        prefix = "window.GPU_ARCHIVES = "
        self.assertTrue(script.startswith(prefix) and script.endswith(";\n"))
        self.assertEqual(json.loads(script[len(prefix):-2]), {
            "sizes": expected_sizes,
            "scenarios": {scenario: sorted(assets) for scenario, assets in scenario_assets.items()},
        })
