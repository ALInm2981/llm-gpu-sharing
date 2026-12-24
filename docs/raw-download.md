# Raw data

The [GitHub releases](https://github.com/ALInm2981/llm-gpu-sharing/releases) hold the raw files behind this dataset: 97,958 files in 62 tar archives (7,005,255,680 bytes). Requests and telemetry are in [v1.0.0](https://github.com/ALInm2981/llm-gpu-sharing/releases/tag/v1.0.0). Every other kind is in [v1.1.0](https://github.com/ALInm2981/llm-gpu-sharing/releases/tag/v1.1.0). `download.py` picks the right release for you. Each kind of file has its own archives, so you can download only what you need.

| Kind | What it holds | Files | Archives | Download |
| --- | --- | ---: | ---: | ---: |
| `requests` | One JSON line per request or hook event | 21,971 | 43, shared with telemetry | 2.98 GB |
| `telemetry` | NVML and DCGM GPU samples, host samples | 18,468 | shared with requests | included above |
| `metrics` | Readings from each engine's own metrics endpoint | 9,487 | 14 | 3.40 GB |
| `logs` | Engine console logs | 9,641 | 2 | 478 MB |
| `records` | Settings, timings, per-process GPU use and system state of each attempt | 35,144 | 2 | 135 MB |
| `campaign` | Queues, MPS logs, campaign state and setup tests | 3,247 | 1 | 14 MB |

The request and event files cover 27,957,796 requests across recorded attempts and 1,939 hook events. Check the [raw member index](../data/members.csv.gz) for coverage by scenario, run, attempt and kind. There are 73 valid catalogue scenarios with no request or telemetry files. They still have other raw files, such as engine logs and settings.

## Download

Run these commands from the repository root with Python 3.10 or later. List the available assets, or see which parts and how many files match a scenario you want to investigate.

```sh
python download.py --list
python download.py --list --scenario H100-2140
```

Download the parts needed for a scenario and extract only its files. The default download works without signing in.

```sh
python download.py --scenario H100-2140 --extract
```

Add `--kind` to limit the selection. Repeat it for several kinds. Without it, every kind is selected.

```sh
python download.py --scenario H100-2140 --kind metrics --kind records --extract
python download.py --gpu A100 --kind requests --extract
python download.py --kind campaign --extract
```

Download every part for offline use.

```sh
python download.py --all
```

To use the authenticated GitHub CLI, run `gh auth login` and add `--gh` to the download command.

Selection works at whole-part granularity. A part can contain files from several scenarios, so a filtered download can be larger than the extracted subset. The command checks the byte count and SHA-256 of every downloaded or reused part against [the archive manifest](../data/archives.csv). Extraction verifies the matching members individually and preserves their indexed paths. Defaults are `downloads/` for archives and `raw/` for extracted files. Use `--download-dir` and `--output-dir` to select other directories. On Unix, these directories must support hard links. If a local file differs from its manifest, the command reports the mismatch and leaves the file in place. Verified files can be reused on a later run.

## Reuse downloaded assets

If you already have the release assets in a local directory, reuse them with `--download-dir`. The downloader checks each existing part against the manifest before extracting it. The example expects the assets in `dist/`.

```sh
python download.py --scenario H100-2140 --extract --download-dir dist
```

The downloader verifies release tars and extracted members against their respective indexes. Use `python verify.py --raw-root PATH` for the original campaign tree containing `results/` and the source containers listed in the source inventory. The extracted release has a different layout.

## What each attempt contains

Files are extracted to `raw/GPU/ATTEMPT_ID/`. The letter in a filename is the tenant and the number in a request filename is the load level. Names ending in `.gz` are gzip files and names ending in `.xz` are XZ files. Python's `gzip` and `lzma` modules read both.

| File | Kind | Contents |
| --- | --- | --- |
| `req_A_1.jsonl.gz` | requests | One request per line. The [data dictionary](data-dictionary.md#other-data-files) defines the fields |
| `nvml_g0.csv.gz`, `dcgm.txt.gz` | telemetry | GPU power, energy, memory, clocks, temperature and activity counters |
| `host.csv.gz` | telemetry | Host CPU and memory samples |
| `metrics_A.txt.xz` | metrics | Prometheus text. A `#T` line gives the time in nanoseconds and the readings taken then follow it |
| `engine_A.log.xz` | logs | Console output of the serving engine |
| `manifest.json.xz` | records | Settings (`kv`), GPUs, container images and level records. A few attempts have `manifest.kv.xz` in its place or beside it |
| `procs_g0.csv.gz` | records | GPU use and memory of each process over time |
| `client.json.xz` | records | Load-generator CPU time and wall time per level, warm-up and probe results, and client error output |
| `reset_snapshot.txt.xz`, `item.log.xz` | records | System state before the run (`reset_snapshot_2.txt.xz` is a second snapshot after a repeated reset), and the harness log of the run |
| `gpu_after.csv` | records | GPU state after the run |

Not every attempt has every file. Metrics depend on the engine. vLLM, SGLang, LMDeploy and llama.cpp report different names, and the TensorRT-LLM files hold few readings.

## Read engine metrics

[`examples/read_raw.py`](../examples/read_raw.py) reads an extracted attempt and lines its metrics up with the load levels. It needs the `metrics` and `records` kinds. List the metric names, then summarise one by level.

```sh
python examples/read_raw.py raw/H100/ATTEMPT_ID --tenant A
python examples/read_raw.py raw/H100/ATTEMPT_ID --tenant A --metric vllm:num_requests_waiting
```

Its functions can be imported for your own analysis. `settings(folder)` returns the recorded settings, `windows(settings)` returns the start and end of each level, and `metrics(folder, tenant)` yields the time, series and value of every reading. Values such as token totals are counters that grow over the run. Subtract the first reading in a window from the last.

## Line up the clocks

The `lvlN_t0_ns` and `lvlN_t1_ns` settings mark the start and end of level N in Unix time. Metrics, DCGM, host and process samples use Unix time as well. NVML samples use the machine's monotonic clock in seconds (`t_mono_s`). Multiply by 1,000,000,000 and add `clock_realtime_minus_mono_ns` from the settings to get Unix nanoseconds.

## Campaign files

Campaign files belong to no single attempt, so their scenario, run and attempt columns are blank. `GPU/campaign/` holds the queue, environment, reset, MPS and report files of each harness batch, engine logs of attempts that were later repeated, and the campaign state. `both/campaign/queues/` holds planned queues used for either GPU. `GPU/setup/` holds the checks made before the campaign, such as engine start tests and measurement-overhead tests.

## What was changed or left out

Request, telemetry, `procs` and `gpu_after.csv` files keep their original bytes. Metrics keep their exact text and were recompressed from gzip to XZ, which makes them about fifteen times smaller. In logs, settings and campaign files, the account name, home and project paths, private network addresses, internal host names and the API keys engines generated for local use are replaced with `USER`, `$HOME`, `$PROJECT` or `PROJECT`, `PRIVATE_IP`, `PRIVATE_HOST` and `REDACTED`. The lists of open network ports are omitted. `client.json` gathers values from several small client files.

These items are left out because they can be made from the files above or repeat them: per-level benchmark summaries, tenant and run summary tables, cut markers, copies of the settings, partial copies of finished metrics files, and the original campaign bundles. Empty files, compiled test programs and two NVIDIA Nsight Systems traces and one unreadable binary log from setup tests are also left out. So are the reports that quoted samples of the public workload datasets. Get those datasets from their publishers.
