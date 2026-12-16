"""Check dataset files against their release manifest without writing to disk."""
import argparse
import csv
from hashlib import sha256
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent
MANIFEST = ROOT / "data/manifest.json"


def digest(path):
    h = sha256()
    with path.open("rb") as stream:
        for part in iter(lambda: stream.read(1024 * 1024), b""):
            h.update(part)
    return h.hexdigest()


def snapshot():
    for folder in ("data", "explorer/data"):
        for path in sorted((ROOT / folder).rglob("*")):
            if path.is_file() and path != MANIFEST and path.suffix != ".md":
                yield {"path": path.relative_to(ROOT).as_posix(), "bytes": path.stat().st_size,
                       "sha256": digest(path)}


def check_snapshot():
    manifest = json.loads(MANIFEST.read_text(encoding="utf8"))
    expected = {r["path"]: r for r in manifest["files"]}
    actual = {r["path"]: r for r in snapshot()}
    failures = sorted(p for p in expected.keys() | actual.keys() if expected.get(p) != actual.get(p))
    if failures:
        raise ValueError("Changed, missing or additional data: " + ", ".join(failures[:10]))
    return len(actual)


def raw_sources(scenario=None):
    with (ROOT / "data/raw-sources.csv").open(encoding="utf8", newline="") as stream:
        for row in csv.DictReader(stream):
            if not scenario or row["scenario_id"] == scenario:
                yield row


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--scenario", help="list input files for one scenario, e.g. H100-2140")
    parser.add_argument("--raw-root", type=Path, help="verify source files below this directory")
    args = parser.parse_args()
    print(f"Verified {check_snapshot()} dataset and explorer files.")
    if not args.scenario and not args.raw_root:
        return
    paths = list(raw_sources(args.scenario))
    if not paths:
        parser.error("no source files matched")
    if not args.raw_root:
        for record in paths:
            print(record["sha256"], record["path"])
        return
    folder = args.raw_root.resolve()
    for r in paths:
        path = (folder / r["path"]).resolve()
        if (not path.is_relative_to(folder) or not path.is_file()
                or path.stat().st_size != int(r["bytes"]) or digest(path) != r["sha256"]):
            parser.error(f"missing or mismatched source {r['path']}")
    print(f"Verified {len(paths)} raw source files.")


if __name__ == "__main__":
    main()
