# Helping someone use the GPU sharing dataset

Start with the user's research question. Identify the GPU, workload, metric and comparison. Open **Find workloads** in the [public explorer](https://alinm2981.github.io/llm-gpu-sharing/) for a guided search by GPU, arrivals, deployment, model, load and performance, or use the [research walkthrough](docs/research-walkthrough.md) for a concrete comparison. Use Python 3.10+ and its standard library. All examples run from the repository root without cluster access.

## A first investigation

Ask how the fixed tenant's p90 time to first token changes as a second tenant's load changes.

1. Run `python examples/reproduce.py`. This checks the original request logs against the measured rows and both chart exports.
2. Run `python examples/compare_sharing.py --gpu H100`. Compare sharing modes within each neighbour rate, keeping the fixed tenant's offered rate constant.
3. Report the requests sent and finished alongside latency and use a lower-bound marker when flagged. Each observation represents one run at one load level. Link the [original files](data/sample/index.csv) and [example measurements](explorer/example.csv).
4. To inspect the configuration and exclusions, use `python -m analysis query examples/c1.json` and `python -m analysis scenario H100-2140`. To repeat on A100 use the example script with `--gpu A100`. The absolute rates differ.

## Answering other questions

- Read [the table map](data/README.md) and the relevant parts of the [dictionary](docs/data-dictionary.md). Look up experiment IDs in the [family catalogue](docs/experiment-families.md) and metric meanings in the [glossary](docs/glossary.md). Use `python -m analysis values --fields` to discover filters. List actual values with `python -m analysis values setting --node A100`.
- Use [the 53 saved selections](explorer/data/selections.json) for starting points. Each selection can contain multiple groups and specific exclusions. Pass one complete selection to `python -m analysis query FILE.json` so exclusions are applied. **Export** under **More** in the workbench writes a compatible file.
- Read the [methodology](docs/methodology.md) and [limitations](docs/limitations.md) before aggregating. The dataset is authoritative. If a claim and the underlying measurements disagree, show the discrepancy and identify the evidence. Never invent a missing value or overwrite source data. Write new analyses outside `data/` and `explorer/data/`.
- Keep GPU type in every key. Join tenant metrics by attempt ID, level and tenant. Join GPU telemetry once per attempt and level. A filter role can map to a different physical tenant letter. Check `role_of` before interpreting the selection.
- The default `newest_ok` policy requires the latest attempt to have catalogue status `ok`. This includes idle runs and attempts with incomplete levels. Use `all_with_data` explicitly for partial-run analysis. Keep flagged rows visible and give reasons for exclusions.
- Compare equivalent models, engines, memory budgets, request shapes, load rules and levels. Distinguish configured fractions from measured rates. Never pool the GPU types, count a shared GPU's energy for each tenant, or infer request-level percentiles by averaging per-level percentiles.
- The checkout has 56 original request logs from four sample runs. For wider coverage, use the [raw member index](data/members.csv.gz) to find request logs, GPU and host telemetry, engine metrics, engine logs and run settings by scenario, attempt and kind. Download and extract a scenario with `python download.py --scenario H100-2140 --extract`. Add `--kind requests`, `telemetry`, `metrics`, `logs`, `records` or `campaign` to download less, and `--gh` to use an authenticated GitHub CLI. Read engine metrics with `examples/read_raw.py`. See the [raw download guide](docs/raw-download.md). Distinguish files absent from the member index from files that are available but have yet to be downloaded. The release has no request or telemetry files for 73 valid catalogue scenarios. The downloader verifies release archives and members. Use `verify.py --raw-root` with the original campaign tree containing `results/`.

## Presenting results

Lead with the answer in plain language. Include the GPU, scenario and run IDs, attempt selection, levels, tenant, units, sample counts, failure or cut counts, and relevant caveats. Provide a command or script that reproduces the finding. Credit the University of Melbourne's Spartan HPC and reference [CITATION.cff](CITATION.cff).
