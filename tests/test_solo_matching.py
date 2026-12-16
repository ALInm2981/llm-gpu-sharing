"""Regression tests for matched solo references and query options."""

import unittest

from analysis import api, catalog, metrics, query


class SoloMatchingTests(unittest.TestCase):
    def test_pilot_nominal_fraction_does_not_match_different_rate(self):
        cat = catalog.load("H100")
        subject = next(t for t in cat.tenants if t["scenario_id"] == "H100-0005" and t["tenant"] == "A")
        reference = next(t for t in cat.tenants if t["scenario_id"] == "H100-0008")
        self.assertNotEqual(metrics.solo_key(subject), metrics.solo_key(reference))
        self.assertEqual(metrics.load("H100").solo(subject), [])

    def test_recorded_load_and_conditions_determine_match(self):
        cat = catalog.load("A100")
        subject = next(t for t in cat.tenants if t["scenario_id"] == "A100-2046"
                       and t["tenant"] == "A" and t["level"] == "2")
        baseline = metrics.load("A100").solo(subject)[0]
        self.assertEqual(baseline["scenario_id"], "A100-0714")
        raw = metrics.load("A100").of(baseline["attempt_id"], baseline["level"], baseline["tenant"])
        self.assertEqual(raw["ttft_p90_lb"], "1")
        self.assertEqual(metrics.solo_key(subject), metrics.solo_key(dict(subject, rate="0.077", level_spec="rps:0.077")))
        for change in ({"rate": ""}, {"rate": "0.0771"}, {"engine": "other"}, {"workload_key": ""},
                       {"capacity_shape": "other"}, {"tenant_opts": "other"}):
            with self.subTest(change=change):
                self.assertNotEqual(metrics.solo_key(subject), metrics.solo_key(dict(subject, **change)))
        closed = dict(subject, rate="closed:8")
        self.assertIsNotNone(metrics.solo_key(closed))
        self.assertNotEqual(metrics.solo_key(closed), metrics.solo_key(dict(closed, rate="8")))
        self.assertIsNone(metrics.solo_key(dict(closed, rate="closed:8.5")))

    def test_explicit_include_with_more_tenants_than_the_filter(self):
        wanted = "tq_s5_DMDM_mps_n30"
        result = query.select({"node": "H100", "n_tenants": "1", "tenants": [{"model_id": "D-XS"}],
                               "include_run_ids": [wanted]})
        self.assertEqual(len([row for row in result.levels if row["run_id"] == wanted]), 14)

    def test_where_preserves_scalar_attempt_policy(self):
        result = api.values("setting", node="H100", where={"attempts": "all_with_data"})
        self.assertEqual(result["spec"]["attempts"], "all_with_data")
        self.assertTrue(result["rows"])
