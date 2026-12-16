"""Recompute C1's p90 first-token times from the 56 original gzip members."""
import argparse
import csv
import gzip
import hashlib
import io
import json
from pathlib import Path

if __package__:
    from .compare_sharing import DATA, observations, table
else:
    from compare_sharing import DATA, observations, table


def latency(records):
    """The sample contains only completions and cuts. Reject unrecognised outcomes."""
    values = []
    finished = 0
    for request in records:
        error = request["err"]
        if request["status"] == 200 and not error:
            finished += 1
        elif error not in {"cut_at_window_end", "cut_neighbour_cut"}:
            raise ValueError(f"Unexpected outcome {error!r}")
        start = request["t_send_ns"] or request["sched_ns"]
        first = request["t_first_ns"]
        elapsed_ms = ((first or request["t_end_ns"]) - start) / 1_000_000
        values.append((elapsed_ms, not first))
    # Keep censored waits. A percentile is only a bound if a censored
    # value falls at or below that percentile before rounding.
    p90 = sorted(values)[round(0.90 * (len(values) - 1))][0]
    lower_bound = any(cut and ms <= p90 for ms, cut in values)
    return len(records), finished, round(p90, 3), int(lower_bound)


def check_sample():
    with (DATA / "sample/index.csv").open(encoding="utf8", newline="") as src:
        index = {r["file"]: r for r in csv.DictReader(src)}
    checked = set()
    requests = 0
    for gpu in ("H100", "A100"):
        metrics = {(m["attempt_id"], m["level"], m["tenant"]): m
                   for m in table("metrics/levels", gpu)}
        for point in observations(gpu):
            for tenant in ("A", "B"):
                name = f"req_{tenant}_{point['level']}.jsonl.gz"
                path = DATA / "sample" / point["scenario_id"] / name
                file = path.relative_to(DATA.parent).as_posix()
                meta = index[file]
                data = path.read_bytes()
                if (meta["attempt_id"] != point["attempt_id"] or meta["member"] != point["run_id"] + "/" + name
                        or meta["sha256"] != hashlib.sha256(data).hexdigest() or file in checked):
                    raise ValueError(f"Source mismatch in {file}")
                actual = latency([json.loads(line) for line in gzip.decompress(data).splitlines()])
                row = metrics[point["attempt_id"], point["level"], tenant]
                expected = (int(row["n_sent"]), int(row["n_finished"]),
                            float(row["ttft_p90_ms"]), int(row["ttft_p90_lb"]))
                if actual != expected or actual[0] != int(meta["records"]):
                    raise ValueError(f"Mismatch in {file}: raw {actual}, table {expected}")
                checked.add(file)
                requests += actual[0]
    if len(checked) != 56 or checked != set(index):
        raise ValueError("Expected four runs with two tenants at each of seven levels")
    return requests


def chart_files():
    rows = [r for gpu in ("H100", "A100") for r in observations(gpu)]
    csv_out = io.StringIO()
    writer = csv.DictWriter(csv_out, rows[0].keys(), lineterminator="\n")
    writer.writeheader()
    writer.writerows(rows)
    yield "example.csv", csv_out.getvalue()
    yield "example.js", "window.GPU_EXAMPLE = " + json.dumps(rows, indent=2) + ";\n"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--build-chart", action="store_true", help="regenerate the two derived chart files")
    args = parser.parse_args()
    total = check_sample()
    for name, text in chart_files():
        path = DATA.parent / "explorer" / name
        if args.build_chart:
            path.write_bytes(text.encode("utf8"))
        elif path.read_bytes() != text.encode("utf8"):
            raise ValueError(f"Stale chart file {name}")
    print(f"Verified {total:,} requests in 56 logs and 28 chart points.")


if __name__ == "__main__":
    main()
