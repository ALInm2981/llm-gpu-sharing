"""Download and verify raw GPU research release archives."""

import argparse
from contextlib import contextmanager
import csv
import gzip
import hashlib
import os
from pathlib import Path
import re
import subprocess
import tarfile
import tempfile
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parent
REPOSITORY = "ALInm2981/llm-gpu-sharing"
RELEASES = f"https://github.com/{REPOSITORY}/releases/download"
CHUNK_SIZE = 1024 * 1024
KINDS = ("requests", "telemetry", "metrics", "logs", "records", "campaign")


def release_tag(asset):
    """Return the release that holds an archive."""
    added = re.match(r"campaign-|(?:A100|H100)-(?:metrics|logs|records)-", asset)
    return "v1.1.0" if added else "v1.0.0"


def safe_parts(name):
    parts = name.split("/")
    for part in parts:
        if (
            not part or part in (".", "..") or part.endswith((".", " "))
            or re.search(r'[<>:"\\|?*\x00-\x1f]', part)
            or re.fullmatch(
                r"CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|(?:COM|LPT)[0-9¹²³]",
                part.split(".")[0].rstrip(), re.IGNORECASE
            )
        ):
            raise ValueError(f"Unsafe archive path: {name!r}")
    return parts


def expected_file(row):
    size = int(row["bytes"])
    digest = row["sha256"]
    if size < 0 or not re.fullmatch(r"[0-9a-f]{64}", digest):
        raise ValueError(f"Invalid manifest size or checksum: {row}")
    return size, digest


def select(data, scenario=None, gpu=None, kinds=None):
    with (data / "archives.csv").open(encoding="utf-8", newline="") as stream:
        archives = {}
        for row in csv.DictReader(stream):
            asset = row["asset"]
            if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]*\.tar", asset):
                raise ValueError(f"Invalid release asset name: {asset!r}")
            safe_parts(asset)
            if asset.lower() in archives:
                raise ValueError(f"Duplicate release asset: {asset}")
            archives[asset.lower()] = (asset, expected_file(row))
    selected = {}
    paths = set()
    with gzip.open(data / "members.csv.gz", "rt", encoding="utf-8", newline="") as stream:
        for row in csv.DictReader(stream):
            if scenario is not None and row["scenario_id"] != scenario:
                continue
            if gpu is not None and row["gpu"] not in (gpu, "both"):
                continue
            if kinds and row["kind"] not in kinds:
                continue
            asset, member = row["asset"], row["member"]
            if archives.get(asset.lower(), (None,))[0] != asset:
                raise ValueError(f"Unknown release asset: {asset}")
            safe_parts(member)
            if member.casefold() in paths:
                raise ValueError(f"Duplicate output path: {member}")
            paths.add(member.casefold())
            selected.setdefault(asset, {})[member] = expected_file(row)
    return [(asset, archives[asset.lower()][1], selected[asset])
            for asset in sorted(selected)]


def verify_stream(stream, expected, label, output=None):
    digest = hashlib.sha256()
    size = 0
    while chunk := stream.read(CHUNK_SIZE):
        size += len(chunk)
        if size > expected[0]:
            raise ValueError(f"Size exceeds manifest for {label}")
        digest.update(chunk)
        if output is not None:
            output.write(chunk)
    if (size, digest.hexdigest()) != expected:
        raise ValueError(f"Size or SHA-256 mismatch for {label}")


def reject_link(path):
    is_junction = getattr(path, "is_junction", lambda: False)
    if path.is_symlink() or is_junction():
        raise ValueError(f"Refusing linked path: {path}")
    # Python 3.10 on Windows lacks Path.is_junction().
    if os.name == "nt" and path.exists():
        if path.lstat().st_file_attributes & 0x400:
            raise ValueError(f"Refusing Windows reparse point: {path}")


def target_path(root, member):
    current = root
    reject_link(current)
    for part in safe_parts(member):
        current = current / part
        reject_link(current)
    return current


def reuse(path, expected):
    reject_link(path)
    if not path.exists():
        return False
    if not path.is_file():
        raise ValueError(f"Expected a regular file: {path}")
    with path.open("rb") as stream:
        verify_stream(stream, expected, path)
    return True


def save_verified(stream, path, expected):
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = tempfile.NamedTemporaryFile(dir=path.parent, delete=False)
    temporary_path = Path(temp.name)
    try:
        with temp:
            verify_stream(stream, expected, path, temp)
        # Both operations publish a complete file and fail if the destination exists.
        try:
            if os.name == "nt":
                temporary_path.rename(path)
            else:
                os.link(temporary_path, path)
        except FileExistsError:
            if not reuse(path, expected):
                raise
    finally:
        temporary_path.unlink(missing_ok=True)


@contextmanager
def gh_stream(asset):
    command = ["gh", "release", "download", release_tag(asset), "-R", REPOSITORY,
               "-p", asset, "--output", "-"]
    with subprocess.Popen(command, stdout=subprocess.PIPE) as process:
        class CheckedStream:
            def read(self, size):
                chunk = process.stdout.read(size)
                if not chunk and process.wait():
                    raise ValueError(f"GitHub CLI download failed for {asset} (exit {process.returncode})")
                return chunk

        try:
            yield CheckedStream()
        finally:
            if process.poll() is None:
                process.terminate()


def fetch(asset, expected, directory, opener=urlopen, use_gh=False):
    path = target_path(directory, asset)
    if not reuse(path, expected):
        request = gh_stream(asset) if use_gh else opener(
            f"{RELEASES}/{release_tag(asset)}/{asset}", timeout=60)
        with request as stream:
            save_verified(stream, path, expected)
    return path


def extract(path, selected, directory):
    remaining = selected.copy()
    with tarfile.open(path, mode="r|") as archive:
        for entry in archive:
            if entry.name not in selected:
                continue
            if entry.name not in remaining or not entry.isfile():
                raise ValueError(f"Unexpected tar entry: {entry.name}")
            expected = remaining.pop(entry.name)
            if entry.size != expected[0]:
                raise ValueError(f"Tar entry size mismatch: {entry.name}")
            destination = target_path(directory, entry.name)
            with archive.extractfile(entry) as stream:
                if reuse(destination, expected):
                    verify_stream(stream, expected, entry.name)
                else:
                    save_verified(stream, destination, expected)
    if remaining:
        raise ValueError(f"Missing tar entry: {next(iter(remaining))}")


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    scope = parser.add_mutually_exclusive_group()
    scope.add_argument("--all", action="store_true", help="select all archived members")
    scope.add_argument("--gpu", choices=("A100", "H100"), help="select one GPU type")
    scope.add_argument("--scenario", help="select an exact scenario ID")
    parser.add_argument("--kind", action="append", choices=KINDS,
                        help="limit the selection to one kind of file (repeatable, default: every kind)")
    parser.add_argument("--list", action="store_true", help="print matching assets without downloading")
    parser.add_argument("--extract", action="store_true", help="write matching raw files under --output-dir")
    parser.add_argument("--gh", action="store_true", help="use the authenticated GitHub CLI")
    parser.add_argument("--download-dir", type=Path, default=Path("downloads"))
    parser.add_argument("--output-dir", type=Path, default=Path("raw"))
    args = parser.parse_args(argv)
    if not (args.list or args.all or args.gpu or args.scenario or args.kind):
        parser.error("choose --all, --gpu, --scenario, --kind, or --list")
    if args.list and args.extract:
        parser.error("--list cannot be combined with --extract")
    try:
        parts = select(ROOT / "data", args.scenario, args.gpu, args.kind)
        if not parts:
            raise ValueError("No raw archive members match the selection")
        for asset, expected, members in parts:
            print(f"{asset}\t{expected[0]} bytes\t{len(members)} matching files", flush=True)
            if not args.list:
                path = fetch(asset, expected, args.download_dir, use_gh=args.gh)
                if args.extract:
                    extract(path, members, args.output_dir)
    except (OSError, EOFError, ValueError, KeyError, csv.Error, tarfile.TarError) as error:
        parser.exit(1, f"download.py: {error}\n")


if __name__ == "__main__":
    main()
