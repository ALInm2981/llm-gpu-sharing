"""Read raw files from an extracted attempt: run settings, load windows and engine metrics."""
import argparse
import gzip
import json
import lzma
from pathlib import Path


def open_raw(path):
    """Open a raw text file whether it is stored plain, as .gz or as .xz."""
    opener = {".gz": gzip.open, ".xz": lzma.open}.get(Path(path).suffix, open)
    return opener(path, "rt", encoding="utf-8", errors="replace")


def find(folder, name):
    for suffix in (".xz", ".gz", ""):
        path = Path(folder) / (name + suffix)
        if path.exists():
            return path
    raise FileNotFoundError(f"{name} is not in {folder}")


def settings(folder):
    """Return the recorded key-value settings of an attempt."""
    try:
        with open_raw(find(folder, "manifest.json")) as stream:
            return json.load(stream)["kv"]
    except FileNotFoundError:
        with open_raw(find(folder, "manifest.kv")) as stream:
            return dict(line.rstrip("\n").split("=", 1) for line in stream if "=" in line)


def windows(kv):
    """Return {level: (start_ns, end_ns)} for the measured load levels."""
    levels = {}
    for level in range(1, 100):
        start, end = kv.get(f"lvl{level}_t0_ns"), kv.get(f"lvl{level}_t1_ns")
        if start and end:
            levels[level] = (int(start), int(end))
    return levels


def metrics(folder, tenant):
    """Yield (time_ns, series, value) for every sample an engine reported."""
    time_ns = None
    with open_raw(find(folder, f"metrics_{tenant}.txt")) as stream:
        for line in stream:
            if line.startswith("#T "):
                time_ns = int(line.split()[1])
            elif time_ns is not None and line.strip() and not line.startswith("#"):
                series, _, value = line.rstrip().rpartition(" ")
                try:
                    yield time_ns, series, float(value)
                except ValueError:
                    continue


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path, help="extracted attempt folder, e.g. raw/H100/ATTEMPT_ID")
    parser.add_argument("--tenant", default="A")
    parser.add_argument("--metric", help="metric name. Omit to list the names")
    args = parser.parse_args()
    if not args.metric:
        names = sorted({series.split("{")[0] for _, series, _ in metrics(args.folder, args.tenant)})
        print("\n".join(names))
        return
    levels = windows(settings(args.folder))
    found = {}
    for time_ns, series, value in metrics(args.folder, args.tenant):
        if series.split("{")[0] == args.metric:
            for level, (start, end) in levels.items():
                if start <= time_ns <= end:
                    found.setdefault((series, level), []).append(value)
    print("level\tsamples\tfirst\tmean\tmax\tlast\tseries")
    for (series, level), values in sorted(found.items()):
        print(level, len(values), values[0], round(sum(values) / len(values), 4),
              max(values), values[-1], series, sep="\t")


if __name__ == "__main__":
    main()
