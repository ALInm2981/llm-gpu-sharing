# GPU sharing and metrics glossary

## Experiment setup

| Term | Meaning |
| --- | --- |
| Tenant | One serving workload with its own configured model, engine and load. Two tenants may serve the same model. |
| Neighbour | Another tenant sharing a GPU with the tenant being measured. In a neighbour-load sweep the measured tenant may stay fixed while the neighbour's rate changes. |
| Scenario, run, attempt and level | A scenario identifies a configuration on one GPU type. A run is a logical execution of that configuration and can have multiple attempts. A level is one executed load setting within an attempt. |
| Family and subfamily | Catalogue IDs describing the experimental design and the series of runs it belongs to. See the [experiment catalogue](experiment-families.md). |
| Solo or alone | One tenant runs on the GPU without a neighbouring workload. A solo reference supplies a baseline for a comparison. |
| Time-slicing | Separate GPU contexts take turns running work. |
| MPS | NVIDIA CUDA Multi-Process Service. It lets CUDA processes submit work to the GPU concurrently. |
| MPS cap | A configured active-thread percentage for an MPS client. Check the memory budget and any device memory limit separately. |
| Engine and model format | The serving software, such as vLLM or SGLang, and the representation of the model weights, such as FP8 or INT4. Compare both the recorded engine version and the loaded model format. |
| KV cache | Memory that holds attention keys and values already computed for a sequence. Prefix caching can reuse work when requests start with the same tokens. |
| Prefill and decode | Prefill processes the prompt. Decode generates the response token by token. Prompt-heavy and output-heavy workloads stress different parts of serving. |

## Workload and load

| Term | Meaning |
| --- | --- |
| Offered load | The load configured for the measured level. Read the request rate, concurrent user or agent count, or replay timing alongside actual sent, completed and failed requests. |
| Request shape | The configured prompt and output lengths in tokens. Recorded lengths can vary in trace-driven workloads or when requests finish early. |
| Fraction of solo capacity | The planned load relative to what the model can serve alone under its reference workload. A given fraction can correspond to a different absolute rate across GPUs, engines or request shapes. |
| Open-loop arrivals | New requests are scheduled by a rate or timing pattern independently of earlier request completions. |
| Closed-loop users | A fixed number of simulated users each wait for a response before making another request. |
| Partly-open sessions | The recorded rate counts session starts per second. Each session can produce several requests. New sessions start on a schedule, and requests within each session are ordered by the session logic. |
| Trace replay | Workload generated from recorded traffic or sessions. The configured replay can preserve original timing or scale it. |
| Agent session | A series of related calls separated by think time or tool time. Some traces include parallel calls. Agent concurrency counts simultaneous sessions and request rate counts calls per second. |

## Read a measurement

| Metric | What it measures |
| --- | --- |
| Time to first token (TTFT) | Time from send to the first output token, in milliseconds. The scheduled time is used if a send timestamp is absent. |
| Time per output token (TPOT) | Average time per token after the first, in milliseconds. Published percentiles use completed requests with at least two output tokens. |
| End-to-end latency (E2E) | Time from send to the recorded request end, in milliseconds. An interruption can make this a lower bound. |
| p50, p90 and p99 | The median, 90th and 99th percentiles of eligible measurements at a tenant-level. Higher percentiles describe the slow tail. To pool request percentiles across levels, recompute from request records. |
| Lower bound (≥) | The true value is at least the value shown. Check the corresponding `_lb` flag and the request outcomes before comparing two latency values. |
| TTFT relative to solo | Observed p90 TTFT divided by the matched solo p90 TTFT. A value above 1 indicates a longer first-token wait. Check the matching rate, workload and memory budget. |
| Requests sent and finished | Counts of logged requests and successful completions. Examine cuts, timeouts and errors alongside latency and throughput. |
| Service-level share | The fraction of all sent requests that finish within the chosen TTFT and TPOT limits. The fixed rule uses 5,000 ms TTFT and 200 ms TPOT. The length-aware rule adds 0.25 ms per input token to the fixed TTFT limit. |
| Output throughput | Delivered output tokens per second, including tokens from incomplete responses. Finished requests per second counts only successful completions. |
| Output delivery share | Delivered tokens divided by requested output tokens. Natural completion before the output target can also reduce this share. |
| GPU energy and power | Energy is the in-window counter change in joules, summed across observed GPUs. Power is in watts. Energy per output token divides by the output of all tenants at that level. |
| GPU activity and memory | Telemetry reports sampled device measurements such as streaming multiprocessor activity, memory activity and process memory peaks. Check telemetry coverage. One level's shared-device measurements apply to all the tenants together. |

[See the metric definitions and calculation details.](methodology.md) [Find CSV field names.](data-dictionary.md)
