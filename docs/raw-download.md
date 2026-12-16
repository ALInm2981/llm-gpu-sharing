# Raw request logs and telemetry

The [v1.0.0 release](https://github.com/ALInm2981/llm-gpu-sharing/releases/tag/v1.0.0) groups 40,439 unchanged raw files into 43 tar archives totaling 2,981,416,960 bytes.

| Raw file type | Files |
| --- | ---: |
| Requests and events | 21,971 |
| NVML GPU telemetry | 6,455 |
| DCGM GPU telemetry | 6,005 |
| Host time series | 6,008 |

The request and event files cover 27,957,796 requests across recorded attempts and 1,939 hook events. The tar archives preserve each file's bytes, including existing gzip compression. The release excludes 43 empty files, engine and administrative logs, and whole campaign bundles.

Check the [raw member index](../data/members.csv.gz) for coverage by scenario, run, and attempt. There are 73 valid catalogue scenarios with no indexed raw files. The `member` field gives the path inside the release tar, and `source_file` points to the original campaign bundle or unfinished work file. The [original source inventory](../data/raw-sources.csv) identifies those source files.

Run these commands from the repository root with Python 3.10 or later. List the available assets, or see which parts and how many files match a scenario you want to investigate.

```sh
python download.py --list
python download.py --list --scenario H100-2140
```

Download the required public release parts and extract only the files associated with that scenario. The default download works without signing in.

```sh
python download.py --scenario H100-2140 --extract
```

Use the same workflow for a GPU type or download every part for offline use.

```sh
python download.py --gpu A100 --extract
python download.py --all
```

To use the authenticated GitHub CLI, run `gh auth login` and add `--gh` to the download command.

Asset selection works at whole-part granularity. A part can contain files from several scenarios, so a filtered download can be larger than the extracted subset. The command checks the byte count and SHA-256 of every downloaded or reused part against [the archive manifest](../data/archives.csv). Extraction verifies the matching members individually and preserves their indexed paths. Defaults are `downloads/` for archives and `raw/` for extracted files. Use `--download-dir` and `--output-dir` to select other directories. On Unix, these directories must support hard links. If a local file differs from its manifest, the command reports the mismatch and leaves the file in place. Verified files can be reused on a later run.

## Reuse downloaded assets

If you already have the release assets in a local directory, reuse them with `--download-dir`. The downloader checks each existing part against the manifest before extracting it. The example expects the assets in `dist/`.

```sh
python download.py --scenario H100-2140 --extract --download-dir dist
```

The downloader verifies release tars and extracted members against their respective indexes. Use `python verify.py --raw-root PATH` for the original campaign tree containing `results/` and the source containers listed in the source inventory. The extracted release has a different layout.
