# Helping someone use the GPU sharing dataset

Start with the user's research question. Identify the GPU, workload, metric and comparison. If they are unsure, offer the walkthrough below. Use Python 3.10+ and its standard library. All examples run from the repository root without cluster access.

## A first investigation

Ask how the fixed tenant's p90 time to first token changes as a second tenant's load changes.

1. Run `python examples/reproduce.py`. This checks the original request logs against the measured rows and both chart exports.
2. Run `python examples/compare_sharing.py --gpu H100 --level 7`. The fixed tenant B received 1.6557 requests/s, beside tenant A at 1.1038 requests/s. Look for 93.32 ms under MPS and 154.61 ms under time-slicing. Both B rows finished 496 of 496 requests.
3. Repeat without `--level 7`. Compare within each neighbour rate, show ≥ for lower bounds and describe how the difference changes with load. Report these as single runs. Point to the [original files](data/sample/index.csv) and [chart data](explorer/example.csv).
4. To inspect the configuration and exclusions, use `python -m analysis query examples/c1.json` and `python -m analysis scenario H100-2140`. To repeat on A100 use the example script with `--gpu A100`. The absolute rates differ.

## Answering other questions

- Read [the table map](data/README.md) and just the relevant parts of the [dictionary](docs/data-dictionary.md). Use `python -m analysis values --fields` to discover filters. List actual values with `python -m analysis values setting --node A100`.
- Use [the 53 saved selections](explorer/data/selections.json) for starting points. Each selection can contain multiple groups and specific exclusions. Pass one complete selection to `python -m analysis query FILE.json` so exclusions are applied. The explorer's Export tab writes a compatible file.
- Read the [methodology](docs/methodology.md) and [limitations](docs/limitations.md) before aggregating. The dataset is authoritative. If a claim and the underlying measurements disagree, show the discrepancy and identify the evidence. Never invent a missing value or overwrite source data. Write new analyses outside `data/` and `explorer/data/`.
- Keep GPU type in every key. Join tenant metrics by attempt ID, level and tenant. Join GPU telemetry once per attempt and level. A filter role can map to a different physical tenant letter. Check `role_of` before interpreting the selection.
- The default `newest_ok` policy uses the latest attempt only if successful. It never falls back to an earlier success. Use `all_with_data` explicitly for partial-run analysis. Keep flagged rows visible and give reasons for exclusions.
- Compare equivalent models, engines, memory budgets, request shapes, load rules and levels. Distinguish configured fractions from measured rates. Never pool the GPU types, count a shared GPU's energy for each tenant, or infer request-level percentiles by averaging per-level percentiles.
- The checkout has 56 original request logs from four sample runs. For wider coverage, use the [raw member index](data/members.csv.gz) to find request and event logs, GPU telemetry and host time series by scenario and attempt. Download and extract a scenario with `python download.py --scenario H100-2140 --gh --extract` using an authenticated GitHub CLI while the repository is private. See the [raw download guide](docs/raw-download.md). Distinguish files absent from the member index from files that are available but have yet to be downloaded.

## Presenting results

Lead with the answer in plain language. Include the GPU, scenario and run IDs, attempt selection, levels, tenant, units, sample counts, failure or cut counts, and relevant caveats. Provide a command or script that reproduces the finding. Credit the University of Melbourne's Spartan HPC and reference [CITATION.cff](CITATION.cff).
