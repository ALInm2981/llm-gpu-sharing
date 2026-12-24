# Working with the data

Choose one GPU first. In the tables below, each **H100** or **A100** link opens an individual file. The catalogue describes the experiments and records inconsistencies. The metrics tables contain the measured outcomes.

| Table | What one row means | Files |
| --- | --- | --- |
| Scenarios | One tested configuration | [H100](catalog/scenarios_H100.csv) · [A100](catalog/scenarios_A100.csv) |
| Runs | One attempt or state-only entry | [H100](catalog/runs_H100.csv) · [A100](catalog/runs_A100.csv) |
| Tenants | One model at one executed load level | [H100](catalog/tenants_H100.csv) · [A100](catalog/tenants_A100.csv) |
| Checks | One recorded discrepancy | [H100](catalog/checks_H100.csv) · [A100](catalog/checks_A100.csv) |
| Levels | Per-tenant requests, latency, throughput and service limits | [H100](metrics/levels_H100.csv) · [A100](metrics/levels_A100.csv) |
| GPU | Shared energy, power, memory and activity for a level | [H100](metrics/gpu_H100.csv) · [A100](metrics/gpu_A100.csv) |
| Calls | A session call with timing and outcome, gzip CSV | [H100](metrics/calls_H100.csv.gz) · [A100](metrics/calls_A100.csv.gz) |
| Hooks | A recorded workload control event | [H100](metrics/hooks_H100.csv) · [A100](metrics/hooks_A100.csv) |

The [model catalogue](models.tsv) contains 24 metadata entries. The tenant records reference 16 distinct model IDs. Use the actual tenant's `model_repo_run`, `model_fmt`, `engine` and request shape to match workloads.

## How the tables fit together

1. Select a GPU and a `scenario_id` in **scenarios**. Look up its attempts in **runs**. An experiment may have retries, and the same run ID may be used on both GPUs.
2. Use `attempt_id` to find **tenants**. Match **levels** on `attempt_id`, `level` and `tenant`. The level number describes execution order. Use `rate` or `level_spec` to interpret the actual offered load.
3. Match **GPU** on `attempt_id` and `level` only. Sum energy once per device-level record before joining it to tenants.
4. Look up **checks** before drawing a conclusion. Keep missing values distinct from zeros and show a ≥ marker when the corresponding latency flag ends in `_lb` and equals 1.

The catalogue has 22,627 tenant-level rows. The metrics have 22,011 rows. The 616 catalogue rows without a metrics row all have zero recorded requests. The browser snapshot contains all measured keys and 222 additional rows without request records. These totals describe different coverage.

## Trace a point to the original records

Use [the sample index](sample/index.csv) to locate the 56 unmodified gzip files. Each line in a decompressed file is a JSON request. Filenames encode the tenant and level. For H100-2140, [tenant B at level 7](sample/H100-2140/req_B_7.jsonl.gz) is the fixed tenant from the overview. The file contains 496 requests.

```sh
python examples/reproduce.py
python verify.py --scenario H100-2140
```

For other runs, consult [the raw download guide](../docs/raw-download.md). The release archives contain request and event logs, GPU and host telemetry, engine metrics, engine logs, run settings and campaign records. The guide says which files keep their original bytes and which were recompressed or had private details replaced. The [archive manifest](archives.csv) identifies the downloadable parts, and the [member index](members.csv.gz) maps their contents to the run catalogue and original source paths. Check the member index for raw coverage. There are 73 valid catalogue scenarios with no request or telemetry files.

The [raw source inventory](raw-sources.csv) maps 6,156 bundles and 1,409 files from 49 unfinished attempts to their SHA-256 fingerprints. The `path` column is relative to the original campaign root. State-only rows have no corresponding request bundle. Use this inventory to trace the original campaign containers and unfinished work files. If you hold the original campaign data, run `python verify.py --raw-root PATH` with the directory that contains `results/`. Add `--scenario H100-2140` to restrict the raw check. The extracted release uses paths from the member index. Use the downloader to verify those files. A standalone `--scenario` on `verify.py` prints original source paths and digests after checking the snapshot.

The [snapshot manifest](manifest.json) covers the data files and the explorer's browser exports. Run `python verify.py` from the repository root to check them. See [methods](../docs/methodology.md), [field definitions](../docs/data-dictionary.md) and [limitations](../docs/limitations.md) for interpretation.
