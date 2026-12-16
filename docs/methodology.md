# Methodology

The experiments ran on the University of Melbourne's Spartan high-performance computing system. The release contains derived measurements and catalog metadata for A100 and H100 experiments in large language model inference. The campaign includes single-tenant baselines, GPU time-slicing, and NVIDIA CUDA Multi-Process Service (MPS) with and without active-thread caps. It also includes selected multi-GPU runs and workload-specific experiments. A tenant is a serving workload and its configured engine and model. A level is one executed load setting in a run.

## From experiments to tables

The catalog reads run manifests, executed level records, and request logs. It uses queue and campaign state records to cross-check what ran and to preserve state-only entries. When a planned queue entry differs from the recorded run, the recorded setup takes precedence. The metrics use per-request measurements and in-window telemetry. Idle-policy hooks are exported separately and excluded from request counts. Session call exports cover eligible agent, re-entry, and session workloads with session IDs.

Use `is_newest=1` and `final_status=ok` for a single analysis attempt per logical run with the default attempt policy. An `ok` attempt can contain failed requests and incomplete levels. The status also includes 14 idle runs without request records. Use the level outcomes and request counts to check eligibility for a comparison. The catalog retains earlier attempts and partially recorded work for analyses that explicitly include them. A scenario groups by configuration, and a logical run may have several attempts. Treat repeated observations, attempts, levels, and requests as different sampling units.

Fixed plans execute specified load levels. Adaptive plans can start at an intermediate level, move up or down based on the harness's usability verdict, or stop when an ascending level becomes unusable. Read `level_spec`, `levels_run`, `walk_pos`, and `levelok_why` to reconstruct the observed load series. Fractional rate levels are scaled to a measured solo reference. Match comparisons by GPU, model and format, engine, workload pattern, input/output shape, and observed load. Verify the solo reference and report contributing runs and levels.

## Request measurements

Time to first token (TTFT) measures from send time to the first output token. The latency summaries use the scheduled time when a send timestamp is absent. End-to-end (E2E) latency measures to recorded end. Time per output token (TPOT) is elapsed time from the first token to completion divided by output tokens after the first. The reported TPOT percentiles use eligible completed requests with at least two output tokens.

For TTFT and E2E, the published percentiles include timestamped interruptions and timeouts. A first token observed before interruption gives a measured TTFT. When the client stops before a first token, elapsed time to the stop is a lower bound. E2E times for unfinished requests are also lower bounds. The code substitutes these bound values and selects the sorted observation at the rounded index `q / 100 × (n − 1)`. If any censored observation lies at or below the resulting value, the corresponding `_lb` flag is 1. For example, a p90 of 12,000 ms with `_lb=1` means the p90 was **at least 12 seconds** over the eligible observations. Plot or report it as a bound. Connection failures, rejections, and other errors without meaningful latency are excluded from the latency quantiles and included in request outcome counts.

Both service-level shares divide qualifying completions by all recorded requests sent, including failed, cut and timed-out requests. Eligible completions need a recorded first token. For rule evaluation, a completion with at most one output token uses TPOT of zero.

| Rule | TTFT limit | TPOT limit |
| --- | ---: | ---: |
| `share_d020`, fixed rule | 5,000 ms | 200 ms |
| `share_dec70b`, proposed length-aware rule | 5,000 ms + 0.25 ms per sent input token | 200 ms |

The fixed rule's usability threshold is a share of at least 0.90. Keep the measured shares distinct from the recorded harness search verdict. When pooling request shares, sum the numerator `good_d020` or `good_dec70b` and divide by summed `n_sent`. Report per-run variation where repeat measurements exist. Tenant-level percentiles do not recover the pooled request latency distribution.

Delivered output includes partial output from cuts and timeouts. The measured window covers sending and draining. Use the same rate denominator across comparisons. Requested output is the target count, so the delivery share can also reflect completions that end below their target.

## GPU measurements and extraction checks

Telemetry summaries are aligned to recorded level windows using the NVML clock offset. Recomputing them requires window timestamps and clock alignment metadata in addition to the telemetry samples. The release preserves raw file timings, and the original campaign bundles retain additional alignment and extraction metadata. Energy uses the difference between first and last in-window NVML energy samples on each observed GPU. Each included GPU needs at least two valid counter readings. The device differences are summed for the level. Energy per output token uses the total delivered output from all tenants for that level.

A separate catalog extraction check re-read 91 bundles, selected across experiment families, subfamilies, and repeat types. It compared 1,375 values from 38 H100 bundles and 2,020 values from 53 A100 bundles, with zero disagreements in that sample. A separate metrics check against sampled bundles also reported zero disagreements on its comparisons. These checks verify the sampled derivations. See [Limitations](limitations.md) for research interpretation and coverage constraints.
