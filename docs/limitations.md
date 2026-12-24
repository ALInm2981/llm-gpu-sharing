# Limitations

## Coverage and comparable runs

The catalog covers a finite experimental campaign on A100 and H100 GPUs. Different models, engines, versions, workload shapes, arrival patterns, and load ranges were tested on each GPU. Adaptive searches and early stops also give different coverage across runs. Use matched conditions and observed levels when comparing configurations. Sparse or missing combinations cannot establish a general advantage for a sharing setting.

| Catalog coverage | A100 | H100 |
| --- | ---: | ---: |
| Run and attempt rows | 4,301 | 2,797 |
| State-only rows | 461 | 432 |
| Tenant-level rows | 13,230 | 9,397 |
| Scenarios | 3,493 | 2,151 |
| Diagnostic rows | 1,110 | 393 |

The checkout includes derived tables and [56 original request logs](../data/sample/index.csv) from four runs. The [raw download guide](raw-download.md) covers the release archives for the wider collection of request logs, telemetry, engine metrics, engine logs, run settings and campaign records. Consult the [member index](../data/members.csv.gz) for file-level coverage. There are 73 valid catalogue scenarios with no request or telemetry files. Empty files, summaries that repeat the raw data, and whole campaign bundles are left out. The [raw source inventory](../data/raw-sources.csv) records the original containers and unfinished work files.

Request logs support the included latency reproduction example. The derived tables also retain catalogue, workload and telemetry measures that depend on campaign metadata or clock alignment. Those inputs are in the `records` files of the release. The scripts that built the tables are not included. Session call records cover a subset of workloads. Timing per generated token and counts of cached prompt tokens were unavailable for the released metrics. TPOT describes the average post-first-token pace within a request. It cannot reveal individual inter-token stalls.

Time-window cuts, cuts caused by a neighbour, and client timeouts can leave only lower bounds on tail latency. An apparently low latency percentile alongside high error or cut counts can reflect a different set of eligible observations. Read latency alongside outcomes, service-level shares, and `_lb` flags.

## Catalog diagnostics

- `capacity_shape_differs` identifies 60 first-pass A100 S6e runs that used a 1,024-input/1,024-output reference for different workload shapes. Those nominal fractions misstate the load relative to the matching solo reference. Use `capacity_shape_match` to exclude or label the affected tenant-levels. The corresponding reruns use shape-matched capacity and have distinct scenario IDs.
- `queue_row_differs` and `not_in_queue` flag disagreements with the planned queue or IDs absent from it. Use the recorded configuration, including its actual load walk. `work_attempt` marks an attempt recovered from unfinished working files. `no_harness_done_line` indicates missing campaign state, and `status_disagrees` indicates a difference between the state and run records.
- A bundle can report `nodata` when one level has no records and other levels do. Treat `bundle_status`, `final_status`, and `level_status` at their respective grains. A cataloged attempt can contain useful measurements and still have incomplete levels.
- `tenants_tsv_window_is_timestamp` flags a harness summary that stored a clock timestamp in place of elapsed time. Catalog and metric windows use level measurement timing. `telemetry_count_differs` flags disagreement between the harness sample counts and counts aligned to the level window.
- Connection failures concentrate in some trace-driven runs and can leave realized engine input well below the nominal rate. Report `n_conn_err` or `req_conn_err` with those levels and check that observed request counts support the comparison. Context-length errors and prompt truncation can also affect which workload was actually served.

## Telemetry interpretation

Check sample counts and missing values before comparing device measurements. DCGM coverage is incomplete, and each reported activity field uses its available samples. Energy counter readings cover the span between available samples within the level window, so short windows can be especially sensitive to sampling cadence. GPU energy and memory measurements are shared across tenants on the same device. They do not identify the energy or memory cost of one tenant in isolation. On multi-GPU levels, the reported maximum power is a single-device sample and the memory summary sums per-device peaks that can occur at different times.
