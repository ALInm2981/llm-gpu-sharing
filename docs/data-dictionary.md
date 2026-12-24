# Data dictionary

Each catalogue and metrics table has an `_A100` and an `_H100` version. Keep the GPU suffix as part of the key when combining tables. Blank cells denote absent or inapplicable values. Preserve zero counts and zero flags. Ordered tenant tuples are generally pipe-delimited, in tenant letter order. Lists of runs and levels generally use semicolons. Parse the files with a CSV reader before interpreting compound fields.

| File | Row grain and join |
| --- | --- |
| `data/catalog/scenarios_<GPU>.csv` | One configuration per `scenario_id`. Join to runs using that ID within the same GPU. |
| `data/catalog/runs_<GPU>.csv` | One row per physical attempt or state-only record. Join using `attempt_id`. Attempt numbers can restart across harness batches. |
| `data/catalog/tenants_<GPU>.csv` | One row per `attempt_id, level, tenant`. Join to runs on the attempt and to level metrics on all three fields. |
| `data/catalog/checks_<GPU>.csv` | One diagnostic per reported inconsistency. Multiple diagnostics may apply to the same attempt. |
| `data/metrics/levels_<GPU>.csv` | One measurement summary per `attempt_id, level, tenant` with a request file. |
| `data/metrics/gpu_<GPU>.csv` | One measurement summary per `attempt_id, level`. Joining to all tenants repeats the same GPU measurement. |
| `data/metrics/calls_<GPU>.csv.gz` | One call record for exported session workloads. Read as gzip-compressed CSV. Join on attempt, level and tenant. |
| `data/metrics/hooks_<GPU>.csv` | One idle-policy hook invocation. Join on attempt, level and tenant. |

## Catalog

### Runs

- `node` is the GPU dataset label. `host` identifies the recorded host. `harn` identifies the harness batch. `source` is `bundle`, `work` or `state`, and `path` is provenance for the source record. `run_id` is the logical run, `attempt` is the local attempt number, `is_newest` marks the newest attempt, and `n_attempts` counts source-backed attempts for that run.
- `family` and `subfamily` identify the experiment series as run. See the [experiment catalogue](experiment-families.md) for meanings. `queue_files` and `queue_family` identify the planned queue entries. `base_id` groups ID variants, `repeat_tag` is the repeat or extension suffix, `rep` is the recorded repeat value, and `continues_run_id` links a supplementary light-load run to its base run.
- `final_status` is the catalog interpretation. `ok` qualifies an attempt for the default filter when it is the latest attempt of its run. It includes 14 idle runs with no request records and can include failed requests and incomplete levels. `failed` indicates a failed or unfinished attempt with records, `nodata` means no request records, `skipped` means the harness skipped it, and `unreadable` indicates a read failure. `bundle_status` is the harness verdict for the bundle. `done_status` and `done_history` hold the latest and historical campaign status. `fail_reason` and `levels_stop` record why an attempt failed or stopped running levels.
- `git_rev` identifies the recorded code revision. `t_start_utc` and `t_end_utc` are recorded UTC timestamps, and `wall_s` is their difference in seconds.
- `n_tenants` counts serving roles. `setting` classifies the sharing setup as `alone`, `time-slicing`, `MPS`, `MPS caps`, or `none` for multiple tenants without a designated sharing mechanism. `mech` is the raw mechanism label. `caps` are active-thread percentages, `prio` is MPS priority, and `pinmem` is the pinned device memory limit. `mem_util` is the engine memory-budget setting and `kv_tokens` is the reported KV cache capacity in tokens.
- `engines` and `engine_versions` identify engine aliases and recorded versions. `models`, `kinds`, and `sizes` identify model IDs, architecture classes and size classes. `ctx` is the configured context length. `in_tokens` and `out_tokens` are requested token lengths, and `patterns` and `contents` describe arrivals and input content.
- `load_spec` contains planned loads, and `load_rule` and `level_order` describe how to traverse them. `n_levels_planned`, `n_levels_run`, `levels_run`, and `n_levels_with_data` distinguish the plan, executed levels, and levels with request records. `dur_s` is the planned duration per level, while `window_s_min` and `window_s_max` are the shortest and longest measured windows. `walk_history` is the recorded search path and `backlog_cut_s` is the configured backlog cutoff.
- `start_order`, `knobs`, and `idlekv` describe launch order, engine options, and idle KV cache policy. `req_records` and `req_finished` are attempt-level request and completion counts. `queue_diff` lists differing queue fields, and `checks` lists diagnostic names.

### Tenants

- Attempt metadata and setup fields carry the meanings above. `level` is the executed level index and `tenant` is the serving role letter. `model_id` joins to `models.tsv:id`. `hf_name` is the base repository, `model_repo_run` is the recorded repository actually loaded, `model_fmt` is the model format, and `kind`, `size_class`, `size_gb` describe architecture and size. `engine_alias` is the short engine name, `engine` is the recorded engine version, and `tenant_opts` holds tenant-specific options. `cap`, `prio`, `pinmem`, `mem_util`, and `kv_tokens` describe this tenant's resource settings.
- `pattern_kind` is the workload category and `pattern_detail` its parameters. `trace_or_dataset` identifies input provenance. `pattern` and `content` give the recorded specifications. `in_tokens` and `out_tokens` give the requested shape, with observed means for finished requests in `in_tok_mean_finished` and `out_tok_mean_finished`.
- `planned_spec` describes the full load plan, and `level_spec` describes the executed level. `load_kind` distinguishes solo request-rate fraction (`frac`), solo concurrency fraction (`cfrac`), direct concurrency (`conc`), requests per second (`rps`), capacity search (`plateau`), and `idle`. `load_frac` gives the fraction when applicable. `rate` is the recorded rate or a label such as `closed:8` or `idle`.
- `solo_capacity_req_s` and `capacity_conc` are reference throughput and concurrency. `capacity_run` identifies the reference run. `capacity_shape` identifies its workload and `workload_key` describes the current workload. `capacity_shape_match` compares these shapes for `frac` loads (1 match, 0 mismatch). `load_role` is `rising` when the load changes across executed levels, or `fixed`, `single`, or `idle`.
- `level_status` and `overloaded` are the harness level verdict and overload flag. `walk_pos` identifies the position in the search. `levelok_pass` and `levelok_why` carry the harness usability verdict and reason. `window_target_s` is the planned send duration, `window_s` is the measured send-and-drain duration, and `send_s` is the span from first to last send.
- `req_records` and `req_finished` count requests and completions. The `req_cut_window`, `req_cut_neighbour`, and `req_cut_nofirst` counts identify window-end cuts, cuts triggered by a neighbouring tenant's cut, and cuts before a first token. `req_timeout`, `req_ctx_len`, `req_conn_err`, and `req_other_err` record client timeouts, context-length errors, connection failures, and other errors.
- `prompt_cut` counts prompts shorter than the trace input, and `sessions` counts distinct sessions. `bench_sent`, `bench_ok`, and `bench_errors` are the client's summary counts. `nvml_n`, `dcgm_n`, and `host_n` count samples inside the measured window. The `harness_*` counterparts give harness-reported counts.

### Scenarios and checks

- A scenario row summarizes one setup. `families` and `subfamilies` list its experiment labels. Model, engine, sharing, workload, and timing columns have the same meanings as in the run and tenant tables. `hf_names` are base model repositories, `capacity_shapes` are the reference workloads, and `roles` summarize how each tenant's load changes.
- `levels_run_union` lists the observed level specs, and `n_runs`, `n_runs_newest_ok`, and `n_attempts` count distinct runs, runs whose newest attempt is `ok`, and attempts. `run_ids`, `attempts` (with status), `repeat_tags`, `continues_scenarios`, `git_revs`, and `hosts` describe membership and provenance. `description` is a generated display summary. Use structured fields for filtering.
- Each check row supplies `node`, `check` (diagnostic type), `run_id`, `attempt_id`, `path` (source provenance), and `detail` (the specific finding). See [Limitations](limitations.md) for interpretation.

## Metrics

The [glossary](glossary.md#read-a-measurement) explains the metrics and their interpretation.

### Tenant-level metrics

- `n_sent` counts logged requests and `n_finished` counts successful completions. `n_cut` sums `n_cut_window`, `n_cut_neighbour`, and `n_cut_nofirst`. `n_timeout`, `n_conn_err`, `n_ctx_len`, and `n_error_other` are separate outcome counts. `n_hook_calls` and `n_hook_ok` count all and successful hook invocations.
- `ttft_p50_ms`, `ttft_p90_ms`, and `ttft_p99_ms` summarize time to first token. `e2e_p50_ms` and `e2e_p90_ms` summarize end-to-end time. The corresponding `_lb` flags mark lower bounds (1) or resolved percentiles of recorded observations (0). `ttft_n_censored` counts observations with only a bound on first-token latency. `tpot_p50_ms` and `tpot_p90_ms` summarize average time per output token after the first token for eligible completions.
- `share_d020` and `share_dec70b` are fractions of sent requests meeting the fixed and length-aware latency rules. `good_d020` and `good_dec70b` are their numerators. See [Methodology](methodology.md) for the exact rules.
- `out_tok_finished` counts output from completions. `out_tok_cut` includes partial output from cuts and timeouts. `out_tok_all` adds both. `out_tok_requested` totals known request output targets, with workload defaults used where available. `out_delivered_share` divides delivered output by requested output. `in_tok_mean` averages available sent input counts with target counts as a fallback.
- `window_s` is the measured level duration. `out_tok_s` and `fin_req_s` divide output tokens and completions by that duration. `tok_s_all_client` uses the client record span instead, from earliest send (or schedule) to latest finished end, or latest recorded end when there were no completions. `n_sessions` counts sessions and `calls_per_session` is the reported calls per session.

The published `explorer/data/levels_<GPU>.json` files contain legacy `solo`, `solo_ttft_ratio` and `solo_ttft_ratio_lb` values. The workbench rebuilds these fields in memory using the recorded request rate or closed-loop concurrency and matching model, engine version, request shape, arrival pattern and tenant options. It prefers the same memory share among comparable baselines. It omits the ratio when the first comparable baseline has a missing or censored p90 TTFT and retains a lower-bound flag when the measured numerator is censored.

For offline comparisons, call `analysis.api.solo(node, attempt_id, level, tenant)` to find comparable baselines. Check `ttft_p90_lb` on the baseline and measured rows before interpreting a ratio.

### GPU metrics

- `n_gpus` counts devices represented by NVML, falling back to DCGM. `window_s` is the level duration. `energy_J` sums each observed GPU's in-window NVML counter change. `power_mean_W` sums device sample means and `power_max_W` is the largest individual device sample. `out_tok_all` totals tenant output for the level and `J_per_out_tok` divides energy by that total.
- `mem_used_max_MiB` sums per-device peaks in sampled process memory. `sm_clock_mean_MHz` is the mean sampled streaming multiprocessor clock, and `temp_max_C` is the highest sampled GPU temperature. `power_cap_frac`, `thermal_frac`, `hw_slowdown_frac`, and `power_brake_frac` are fractions of sampled NVML reason flags.
- `dcgm_GRACT`, `dcgm_SMACT`, `dcgm_SMOCC`, `dcgm_TENSO`, and `dcgm_DRAMA` average available graphics-engine activity, SM activity, SM occupancy, tensor-pipe activity, and DRAM activity counters. `nvml_n`, `dcgm_n`, and `procs_n` count NVML, usable DCGM, and process-memory observations respectively.

### Call and hook metrics

- Calls include `sess` (session ID, local to the tenant-level), `turn`, `group` (fan-out group), `kind` (call type), and `outcome` (completion, cut, timeout, or error category). `in_tok`, `in_target`, and `in_trace` are sent, target, and original trace input tokens. `out_tok` and `out_target` are delivered and requested output tokens.
- Call `t_rel_s` is the elapsed time from level measurement start to the call's send or scheduled start. `pause_ms` measures the gap from the latest earlier end in the same session at or before this call's scheduled start. `ttft_ms` is first-token latency or a bound when `ttft_censored=1`. `tpot_ms` is the available post-first-token average and `e2e_ms` is elapsed time to the recorded end, which can be an interruption.
- Hook rows give the `hook` name, response `code`, `t_rel_s` from the measurement start to the hook start, and `dur_ms` elapsed during the hook.

## Other data files

`data/models.tsv` is the model lookup. It lists the model `id`, base `repo`, nominal `size_gb`, experiment configuration indicators `all_versions` and `ctx128k`, configured long context `ctx_long`, minimum GPUs `gpus_min`, and the `trust` setting for remote model code. `fp8`, `awq`, `gptq`, `gguf_q8`, and `gguf_q4` identify configured variants. The `?` placeholder denotes an unspecified entry. Use the tenant catalog to determine the variant actually run.

`explorer/data/selections.json` contains curated explorer selections. The CSVs provide the configuration and measurement records behind the selections.

[The original source inventory](../data/raw-sources.csv) lists one original campaign container or unfinished work file per row. The GPU and attempt ID link it to the run catalogue. Each bundled attempt has a single archive. Each unfinished work attempt can have multiple files. Use the original relative path, byte count and SHA-256 digest to identify an exact copy.

[The release archive manifest](../data/archives.csv) lists one downloadable tar part per row. `asset` is the release asset filename, `bytes` is its size and `sha256` is its checksum.

[The release member index](../data/members.csv.gz) lists one raw file per row. `asset` joins to the archive manifest. `gpu`, `scenario_id`, `run_id` and `attempt_id` identify the recorded attempt. `member` is the path inside the release archive and the relative path used on extraction. `bytes` and `sha256` describe the member's stored bytes, including the gzip or XZ wrapper where present. `source_file` records the original campaign source path. `kind` is `requests`, `telemetry`, `metrics`, `logs`, `records` or `campaign`. Campaign rows have blank scenario, run and attempt columns, and `gpu` is `both` for queues used on either GPU. See the [raw download guide](raw-download.md).

`data/sample/index.csv` links a request file in this checkout to its original archive member, scenario, attempt and record count. The compressed bytes match the member's SHA-256 digest. In each JSON line, `sched_ns`, `t_start_ns`, `t_send_ns`, `t_first_ns` and `t_end_ns` are timestamps in nanoseconds. Subtract the relevant timestamps to obtain durations. A missing first-token event can be recorded as zero. `in_tok`, `out_tok` and `n_chunks` are counts. `status` is the recorded response status and `err` indicates whether a request was interrupted. A request with HTTP 200 can still be cut short.
