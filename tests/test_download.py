import csv
import gzip
import hashlib
import io
from pathlib import Path
import tarfile
import tempfile
import unittest
from unittest.mock import MagicMock, patch

from download import RELEASES, REPOSITORY, extract, fetch, release_tag, safe_parts, select


def expected(payload):
    return len(payload), hashlib.sha256(payload).hexdigest()


class DownloadTests(unittest.TestCase):
    def setUp(self):
        stub = tempfile.TemporaryDirectory()
        self.addCleanup(stub.cleanup)
        self.root = Path(stub.name)
        self.payload = b"request record\n"
        self.member = "H100/H100-2140/requests.jsonl"
        self.asset = "h100-001.tar"
        self.other = "H100/H100-2141/telemetry.csv"
        stream = io.BytesIO()
        with tarfile.open(fileobj=stream, mode="w") as archive:
            for name in (self.member, self.other, "../outside"):
                entry = tarfile.TarInfo(name)
                entry.size = len(self.payload)
                archive.addfile(entry, io.BytesIO(self.payload))
        self.contents = stream.getvalue()
        self.downloads = self.root / "downloads"
        self.raw = self.root / "raw"
        with (self.root / "archives.csv").open("w", newline="", encoding="utf8") as manifest:
            writer = csv.writer(manifest)
            writer.writerow(("asset", "bytes", "sha256"))
            writer.writerow((self.asset, *expected(self.contents)))
        with gzip.open(self.root / "members.csv.gz", "wt", newline="", encoding="utf8") as manifest:
            writer = csv.writer(manifest)
            writer.writerow(("asset", "gpu", "scenario_id", "run_id", "attempt_id",
                             "member", "bytes", "sha256", "source_file", "kind"))
            for scenario, member, kind in (("H100-2140", self.member, "requests"),
                                           ("H100-2141", self.other, "telemetry")):
                writer.writerow((self.asset, "H100", scenario, "run", "attempt",
                                 member, *expected(self.payload), member, kind))

    def opener(self, url, timeout):
        self.assertEqual(url, f"{RELEASES}/v1.0.0/{self.asset}")
        return io.BytesIO(self.contents)

    def test_release_tag(self):
        for asset in ("H100-001.tar", "A100-020.tar"):
            self.assertEqual(release_tag(asset), "v1.0.0")
        for asset in ("H100-metrics-001.tar", "A100-logs-001.tar", "H100-records-001.tar", "campaign-001.tar"):
            self.assertEqual(release_tag(asset), "v1.1.0")

    def test_selection(self):
        item = (self.asset, expected(self.contents), {self.member: expected(self.payload)})
        self.assertEqual(select(self.root, scenario="H100-2140"), [item])
        self.assertEqual(len(select(self.root, gpu="H100")[0][2]), 2)
        self.assertEqual(select(self.root, gpu="A100"), [])
        self.assertEqual(select(self.root, kinds=["requests"]), [item])
        self.assertEqual(select(self.root, scenario="H100-2140", kinds=["telemetry"]), [])
        self.assertEqual(select(self.root), select(self.root, gpu="H100"))

    def test_offline_download_and_filtered_extraction(self):
        asset, digest, members = select(self.root, scenario="H100-2140")[0]
        path = fetch(asset, digest, self.downloads, self.opener)
        extract(path, members, self.raw)
        self.assertEqual((self.raw / self.member).read_bytes(), self.payload)
        self.assertFalse((self.raw / self.other).exists())
        self.assertFalse((self.root / "outside").exists())
        def no_download(*args, **kwargs):
            self.fail("Verified archives should be reused")
        self.assertEqual(fetch(asset, digest, self.downloads, no_download), path)
        extract(path, members, self.raw)
        (self.raw / self.member).write_bytes(b"local edits")
        with self.assertRaises(ValueError):
            extract(path, members, self.raw)
        self.assertEqual((self.raw / self.member).read_bytes(), b"local edits")

    def test_corrupt_download_is_not_saved(self):
        with self.assertRaises(ValueError):
            fetch(self.asset, expected(self.contents), self.downloads,
                  lambda *args, **kwargs: io.BytesIO(b"wrong"))
        self.assertEqual(list(self.downloads.iterdir()), [])

    @patch("download.subprocess.Popen")
    def test_authenticated_download(self, popen):
        process = MagicMock()
        popen.return_value.__enter__.return_value = process
        process.stdout = io.BytesIO(self.contents)
        process.wait.return_value = process.returncode = 1
        with self.assertRaisesRegex(ValueError, "GitHub CLI download failed"):
            fetch(self.asset, expected(self.contents), self.downloads, use_gh=True)
        self.assertEqual(list(self.downloads.iterdir()), [])
        popen.assert_called_once_with(
            ["gh", "release", "download", "v1.0.0", "-R", REPOSITORY,
             "-p", self.asset, "--output", "-"],
            stdout=-1,
        )
        process.stdout = io.BytesIO(self.contents)
        process.wait.return_value = process.returncode = 0
        path = fetch(self.asset, expected(self.contents), self.downloads, use_gh=True)
        self.assertEqual(path.read_bytes(), self.contents)

    def test_unsafe_paths(self):
        for name in ("../outside", "/absolute", "C:/escape", "raw\\escape",
                     "raw/NUL.csv", "raw/filename.", "raw/stream:ads"):
            with self.subTest(name=name), self.assertRaises(ValueError):
                safe_parts(name)

    def test_invalid_tar_members(self):
        path = self.root / self.asset
        self.contents = io.BytesIO()
        with tarfile.open(fileobj=self.contents, mode="w") as archive:
            entry = tarfile.TarInfo(self.member)
            entry.type = tarfile.SYMTYPE
            entry.linkname = "../outside"
            archive.addfile(entry)
        path.write_bytes(self.contents.getvalue())
        with self.assertRaisesRegex(ValueError, "Unexpected tar entry"):
            extract(path, {self.member: expected(self.payload)}, self.raw)
        with self.assertRaisesRegex(ValueError, "Missing tar entry"):
            extract(path, {self.other: expected(self.payload)}, self.raw)
        self.assertFalse(self.raw.exists())


if __name__ == "__main__":
    unittest.main()
