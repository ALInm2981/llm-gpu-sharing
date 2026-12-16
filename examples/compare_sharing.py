"""Read C1 from the public CSVs and write matching observations to stdout."""
import argparse
import csv
from pathlib import Path
import sys

DATA = Path(__file__).resolve().parents[1] / "data"
RUNS = {"tq_s5_DMDM_mps_n30": "MPS", "tq_s5_DMDM_ts_n30": "time-slicing"}


def table(name, gpu):
    with (DATA / f"{name}_{gpu}.csv").open(encoding="utf-8", newline="") as src:
        yield from csv.DictReader(src)


def key(row):
    return row["attempt_id"], row["level"], row["tenant"]


def observations(gpu):
    """Select the fixed tenant at 30% of its solo capacity. Retain run order."""
    attempts = {r["attempt_id"] for r in table("catalog/runs", gpu)
                if r["run_id"] in RUNS and r["is_newest"] == "1" and r["final_status"] == "ok"}
    tenants = [t for t in table("catalog/tenants", gpu) if t["attempt_id"] in attempts]
    metrics = {key(m): m for m in table("metrics/levels", gpu) if m["attempt_id"] in attempts}
    neighbours = {(t["attempt_id"], t["level"]): t for t in tenants if t["load_role"] == "rising"}
    for t in tenants:
        if t["load_role"] != "fixed":
            continue
        partner = neighbours[t["attempt_id"], t["level"]]
        if (t["setting"] != RUNS[t["run_id"]] or float(t["load_frac"]) != 0.3
                or any(x["model_id"] != "D-M" or x["engine_alias"] != "vllm"
                       for x in (t, partner))):
            raise ValueError(f"Unexpected C1 configuration in {t['scenario_id']}")
        measured = metrics[key(t)]
        yield dict(gpu=gpu, scenario_id=t["scenario_id"], run_id=t["run_id"],
                   attempt_id=t["attempt_id"], level=t["level"], tenant=t["tenant"],
                   setting=t["setting"], rate=t["rate"], neighbour_rate=partner["rate"],
                   ttft_p90_ms=measured["ttft_p90_ms"], ttft_p90_lb=measured["ttft_p90_lb"],
                   n_sent=measured["n_sent"], n_finished=measured["n_finished"])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--gpu", choices=["H100", "A100"])
    parser.add_argument("--level", type=int, choices=range(1, 8))
    options = parser.parse_args()
    rows = [row for gpu in ([options.gpu] if options.gpu else ["H100", "A100"])
            for row in observations(gpu) if options.level is None or int(row["level"]) == options.level]
    if not rows:
        parser.error("no matching measurements")
    writer = csv.DictWriter(sys.stdout, rows[0].keys(), lineterminator="\n")
    writer.writeheader()
    writer.writerows(rows)


if __name__ == "__main__":
    main()
