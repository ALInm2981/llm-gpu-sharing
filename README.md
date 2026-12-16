# LLM GPU Sharing

**How much does a second language model change the latency, throughput and energy use of the first?** Explore 5,644 configurations measured on NVIDIA H100 and A100 GPUs. Compare time-slicing and NVIDIA Multi-Process Service (MPS), inspect the individual runs, or test your own hypothesis with the data.

[**Explore the data online**](https://alinm2981.github.io/llm-gpu-sharing/explorer/) · [Download tables](https://alinm2981.github.io/llm-gpu-sharing/explorer/dataset.html) · [Data guide](data/README.md) · [Methods](docs/methodology.md) · [Data dictionary](docs/data-dictionary.md) · [Limitations](docs/limitations.md)

![The fixed tenant's p90 first-token delay at seven neighbour rates on H100 and A100 GPUs. Open markers are lower bounds.](docs/c1.svg)

## A result you can check

Two vLLM engines each served Granite 4.2 8B on one H100. One tenant received 1.6557 requests/s while the other received 1.1038 requests/s. At this load, the fixed tenant's 90th percentile time to first token (TTFT) was lower under MPS.

| Sharing mode | First token, p90 | Finished / sent | Scenario |
| --- | ---: | ---: | --- |
| MPS | 93.32 ms | 496 / 496 | H100-2140 |
| Time-slicing | 154.61 ms | 496 / 496 | H100-2142 |

These are individual runs at level 7. The neighbour's load stepped **down** during this experiment. Other levels show different gaps and some percentiles are lower bounds. [Compare all seven levels on both GPUs](explorer/example.csv).

The [raw sample](data/sample/index.csv) contains the original request logs for both tenants in all four runs. Recompute the chart with Python 3.10 or later, using only the standard library.

```sh
python examples/reproduce.py
python examples/compare_sharing.py --gpu H100 --level 7
```

The first command checks 28,938 requests, including cut requests, and verifies every point against the measured tables and chart export.

## Explore with a browser

After downloading the repository, open `explorer/index.html` for the offline comparison. To use the complete research workbench, run this command at the repository root.

```sh
python -m http.server 8765 --bind 127.0.0.1
```

Visit [the local explorer](http://127.0.0.1:8765/explorer/). Choose **Findings** to follow a research question into the underlying measurements or **Browse runs** to start from a configuration. Workbench charts load Plotly from cdnjs. The CSVs, Python analysis and overview chart work offline.

## Build your own analysis

| Coverage across all recorded attempts | H100 | A100 |
| --- | ---: | ---: |
| Scenarios | 2,151 | 3,493 |
| Distinct run IDs within each GPU | 2,673 | 4,022 |
| Tenant-level metric rows | 9,132 | 12,879 |
| Request records | 17,525,008 | 10,432,788 |
| Finished requests | 14,949,090 | 8,577,269 |

Start with the [data guide](data/README.md) for join keys and coverage. The query engine uses the newest attempt of each run only if it succeeded. The totals above include earlier and partial attempts.

```sh
python -m analysis summary
python -m analysis values setting --node H100
python -m analysis scenario H100-2140
python -m analysis query examples/c1.json
python verify.py
python -m unittest discover -s tests
```

The [agent guide](AGENTS.md) includes a walkthrough for AI-assisted research. The [source inventory](data/raw-sources.csv) lists the original bundles and work files behind the catalogue. This checkout includes 56 raw request logs. The full archive is pending a distribution review.

## Research and attribution

Ali Nejadmalayeri, *Empirical Evaluation of Multi-Tenant LLM Inference under GPU Sharing*, University of Melbourne, 2026. The experiments used Spartan, the University of Melbourne's high-performance computing system.

When reporting a result, cite the [dataset](CITATION.cff), record the revision and include the GPU, scenario IDs, attempts, levels and filters. This research snapshot has no general reuse licence yet. Third-party models and workloads retain their own terms.
