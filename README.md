# LLM GPU Sharing

Explore measured latency, throughput, energy and GPU activity across 5,644 configurations on NVIDIA H100 and A100 GPUs. The campaign includes single-tenant baselines, time-slicing and NVIDIA CUDA Multi-Process Service (MPS).

[Open the explorer](https://alinm2981.github.io/llm-gpu-sharing/) | [Research walkthrough](docs/research-walkthrough.md) | [Download tables](data/README.md) | [Raw downloads](docs/raw-download.md)

## Explore with a browser

Open the [public explorer](https://alinm2981.github.io/llm-gpu-sharing/). To use a local checkout, open `explorer/index.html` for the offline comparison or run this command at the repository root for the research workbench.

```sh
python -m http.server 8765 --bind 127.0.0.1
```

Visit the [local explorer](http://127.0.0.1:8765/explorer/) if you started the server. Choose **Find workloads** to search measured levels by GPU, arrivals, deployment, model, load and performance. Use **Runs** to look up a scenario, run or attempt by ID, or filter directly. Check engine versions, model formats, workload shapes and actual offered rates before comparing. Use **Chart** to plot measurements and **Compare** to inspect configurations side by side. Under **More**, use **Copy link** to share your current view and settings. The same menu gives access to grouping, saved selections, exports and **Thesis context**. Open **Download data** for tables, sample logs and raw release parts.

The overview and Python tooling work offline. Workbench plots load Plotly from cdnjs.

[Research walkthrough](docs/research-walkthrough.md) | [Experiment families](docs/experiment-families.md) | [Glossary and metrics](docs/glossary.md) | [Methods](docs/methodology.md) | [Data dictionary](docs/data-dictionary.md) | [Limitations](docs/limitations.md)

## Reproduce a comparison

The [example measurements](explorer/example.csv) compare first-token latency at seven neighbour load levels for two vLLM tenants serving Granite 4.2 8B. Compare sharing modes within each GPU at matched observed rates. Check completion counts and treat marked percentiles as lower bounds. Each point describes a single run and level.

```sh
python examples/reproduce.py
python examples/compare_sharing.py --gpu H100
python examples/compare_sharing.py --gpu A100
```

The reproduction script uses Python 3.10+ and the standard library. It checks 28,938 requests against the measured rows and example exports. The [raw sample index](data/sample/index.csv) lists the original request logs for the four runs.

## Build your own analysis

| Coverage across all recorded attempts | H100 | A100 |
| --- | ---: | ---: |
| Scenarios | 2,151 | 3,493 |
| Distinct run IDs within each GPU | 2,673 | 4,022 |
| Tenant-level metric rows | 9,132 | 12,879 |
| Request records | 17,525,008 | 10,432,788 |
| Finished requests | 14,949,090 | 8,577,269 |

Start with the [data guide](data/README.md) for join keys and coverage. The query engine defaults to the latest attempt of each run when its catalogue status is `ok`. This includes idle and partially measured runs. The totals above include earlier and partial attempts.

```sh
python -m analysis summary
python -m analysis values setting --node H100
python -m analysis scenario H100-2140
python -m analysis query examples/c1.json
python verify.py
python -m unittest discover -s tests
```

The [agent guide](AGENTS.md) includes a walkthrough for AI-assisted research.

## Download raw measurements

The checkout includes [56 original request logs](data/sample/index.csv) for the four walkthrough runs. The [v1.0.0 GitHub release](https://github.com/ALInm2981/llm-gpu-sharing/releases/tag/v1.0.0) groups 40,439 unchanged files into 43 tar archives (2.98 GB). The release covers 27,957,796 requests across recorded attempts, 1,939 hook events, NVML and DCGM GPU telemetry, and host time series. Check the [member index](data/members.csv.gz) for file-level coverage. There are 73 valid catalogue scenarios with no indexed raw files.

Download the public release parts needed for a scenario and extract its files from the repository root.

```sh
python download.py --scenario H100-2140 --extract
```

Add `--gh` to use an authenticated GitHub CLI. The downloader verifies release archives and extracted members. Use `verify.py --raw-root` with the original campaign tree containing `results/`. See the [raw download guide](docs/raw-download.md) for other scopes and verification.

## Research and attribution

Ali Nejadmalayeri, *Empirical Evaluation of Multi-Tenant LLM Inference under GPU Sharing*, University of Melbourne, 2026. The experiments used Spartan, the University of Melbourne's high-performance computing system.

When reporting a result, cite the [dataset](CITATION.cff), record the revision and include the GPU, scenario IDs, attempts, levels and filters. This research snapshot has no general reuse licence yet. Third-party models and workloads retain their own terms.
