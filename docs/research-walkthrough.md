# From a workload question to recorded measurements

Open the [public explorer](https://alinm2981.github.io/llm-gpu-sharing/) and choose **Find workloads**. To run the workbench locally, start a server from the repository root with Python 3.10 or later.

```sh
python -m http.server 8765 --bind 127.0.0.1
```

For the local server, open the [workbench](http://127.0.0.1:8765/explorer/workbench.html#start).

## Find recorded workloads

1. In **Find workloads**, choose one GPU. A100 and H100 have different tested configurations and absolute rates.
2. Choose the request arrival pattern and choose whether to look for solo or shared deployments. You can leave options open to see a wider range of runs.
3. Choose the model or model pairing and the load. Use requests per second for rate-driven traffic. Leave the rate blank to include session starts and concurrency. For **Clients waiting for each response**, choose a concurrent client count per service. For agent traces, choose an agent count and optional pause pattern.
4. Enter an optional maximum p90 time to first token, a minimum share of requests meeting the fixed latency limits, or both. Follow the results link, labeled **See results** or **See {count} measured levels**. Check levels marked **Performance unconfirmed** for missing values or inconclusive lower bounds.
5. Open a matching run and read its actual load, engine version, model format, request shape, result counts and attempt status. The finder uses measured levels from latest attempts marked OK, excludes levels with multiple observed GPUs and flags missing GPU counts. Record the scenario, attempt, level and tenant you use. Use **Chart** or **Compare** to explore selected configurations further, and **More → Export** to save a compatible selection.

For a first search, choose **H100** and **People making occasional calls**. Keep **Any setup** and leave the model, load and performance fields open. In the results, select **GPU compute activity, highest first** and compare the activity readings with the request counts and completion rates. The [glossary](glossary.md) explains the metrics, and the [experiment catalogue](experiment-families.md) explains the IDs in the results.

For a coding-agent search, choose **H100**, **Coding agents with pauses**, **Any setup** and the model `granite-4.2-8b`. Choose 4 under **Coding agents in the replay** and leave the performance limits blank. H100-1592 and H100-1595 are two available scenarios. Read the recorded trace and pause settings to determine whether they resemble your agent workload.

## Reproduce a neighbour-load comparison

Ask how p90 time to first token changes for a fixed tenant as another tenant's offered load changes. From the [overview](https://alinm2981.github.io/llm-gpu-sharing/), use the example chart and expand **View chart data**. The plotted tenant is one of two Granite 4.2 8B tenants on vLLM. The runs belong to the thesis neighbour-load sweep (`tq_s5`).

- Compare MPS and time-slicing within one GPU at the same neighbour offered rate and the same fixed-tenant rate. The fixed tenant serves 1.6557 requests/s on H100 and 0.7380 requests/s on A100. Each plotted point represents one run's measured load level.
- At H100 level 4, the neighbour rate is 2.7595 requests/s. The fixed tenant's p90 TTFT is 150.466 ms with MPS (H100-2140) and 877.172 ms with time-slicing (H100-2142), with 496 of 496 fixed-tenant requests finishing in each run.
- At H100 level 2, both points are lower bounds and each fixed tenant finished 495 of 496 requests. Report those p90 values as ≥162.641 ms for MPS and ≥137.646 ms for time-slicing. The lower bounds alone leave the ordering of the two actual percentiles unresolved.

Run these commands from the repository root to check the measurements, inspect the H100 selection and repeat the comparison on A100.

```sh
python examples/reproduce.py
python examples/compare_sharing.py --gpu H100
python -m analysis query examples/c1.json
python -m analysis scenario H100-2140
python examples/compare_sharing.py --gpu A100
```

The [example CSV](../explorer/example.csv) gives the exact plotted values. The [sample index](../data/sample/index.csv) maps the original logs to the four scenarios, each run's attempt, both tenants and all seven levels. Read the [methodology](methodology.md) for percentile and service-level definitions, and the [limitations](limitations.md) before extending a finding to other models or GPU setups.

## Save a reproducible result

Report the GPU, tenant role and letter, scenario and attempt IDs, attempt policy, levels, recorded loads, metric units, request counts and any lower-bound flags. Include the filters and exclusions, or save the complete selection from **More → Export**. Use **More → Copy link** to share the current workbench view and settings. The [data guide](../data/README.md) shows how to join the tables, and the [raw download guide](raw-download.md) shows how to retrieve original files for other runs.
