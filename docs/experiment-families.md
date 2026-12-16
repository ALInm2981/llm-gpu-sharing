# Experiment families and subfamilies

A **family** groups runs by experimental design. A **subfamily** is a more specific series, often identified by the first part of the run ID. For example, `TQ2` groups a set of thesis experiments and `tq_s5` picks out its neighbour-load sweeps. Some subfamily IDs occur in multiple families. A scenario can group several runs and therefore list several IDs.

The explorer shows the experiment name and its original ID. Use the IDs when filtering the CSVs or Python API. Check the specific GPU, attempt, level and tenant to establish what was measured. Family membership describes the design, and recorded attempts can have missing or failed levels.

## Single-tenant baselines

| Family | Subfamily | What it tests |
| --- | --- | --- |
| `S0.B1` | `b1`, `rc` | Solo capacity and load. Raise concurrency to find the throughput plateau, then test how performance changes with load. |
| `S0.B1S` | `b1s` | Solo capacity for exact prompt and output lengths used by other experiments. |
| `S0.B1T` | `b1t` | Solo capacity for a specific trace or prompt dataset. |
| `S0.B1X` | `b1`, `b1t` | Higher-concurrency extensions of solo capacity searches. |
| `S0.B2` | `b2` | One tenant with varying MPS active-thread caps. |
| `S0.B3` | `b3` | One tenant with varying engine memory budgets. |
| `S0.B4` | `b4` | Four independent copies, one per GPU on the same host. |
| `S0.B5` | `b5` | GPU power and memory with a model loaded and idle. |
| `S0.B6` | `b6` | Solo baselines for synthetic arrival patterns or recorded traces. |
| `S0.B7` | `b7` | Solo performance across versions of a serving engine. |
| `S0.B8` | `b8` | Solo workloads drawing real prompts from datasets. |
| `S0.B9` | `b9` | Solo experiments varying input and output token counts. |
| `SOLO` | `b5ref`, `b6` | Supplementary solo baselines. The `b5ref` runs match the half-capacity load of fixed neighbours and the `b6` runs cover arrival patterns and traces. |

## Sharing and serving configuration

| Family | Subfamily | What it tests |
| --- | --- | --- |
| `S1` | `s1` | Two tenants with GPU time-slicing. |
| `S2` | `s2` | Two tenants with MPS and no active-thread caps. |
| `S3` | `s3` | Two tenants with varying MPS active-thread caps. |
| `S3b` | `s3b` | MPS client priorities and per-client device memory limits. |
| `S3c` | `s3c` | Different GPU memory budgets for two tenants. |
| `S4` | `s4` | Three or more tenant copies sharing one GPU. |
| `S5` | `s5` | A changing load on one tenant next to a fixed or idle tenant. |
| `S8` | `s8` | Common prompt prefixes of different lengths with prefix caching on or off. |
| `S9` | `s9` | Different serving engines sharing a GPU. |
| `S10` | `s10` | Quantized weights, mixed-precision pairs and FP8 key-value caches. |
| `S11` | `s11` | Parallel layouts for serving one large model across GPUs. |
| `S12` | `s12` | A multi-GPU model with smaller tenants sharing its devices. |
| `S13` | `s13` | Serving engine settings such as prefix caching, chunked prompt processing and batching limits. |
| `S14` | `s14` | CPU placement relative to the GPU and CPU thread counts. |
| `S15` | `s15` | Engine-managed sharing with LoRA adapters, alternating sleep and wake, or shared key-value storage, with MPS references. |
| `S18` | `s18` | Run-to-run variation and sensitivity to start order, warm-up and cache state. |
| `S20` | `s20` | The same load just after starting an engine and after it has warmed up. |

## Arrival patterns and agent sessions

| Family | Subfamily | What it tests |
| --- | --- | --- |
| `S6a` | `s6a` | Pairs using the same synthetic arrival pattern. |
| `S6b` | `s6b` | Pairs replaying recorded traffic with original or scaled timing. |
| `S6c` | `s6c` | Pairs using different synthetic arrival patterns or traces. |
| `S6d` | `s6d` | Open-loop request rates, closed-loop concurrent users and partly-open short sessions. |
| `S6e` | `s6e` | Combinations of prompt-heavy and output-heavy tenants. Some first-pass A100 loads used a mismatched solo capacity reference. |
| `S7a` | `s7a` | Different numbers of concurrent agents replaying traces on a tenant running alone. |
| `S7b` | `s7b` | Pauses between agent calls and concurrent agent counts, alone or next to another tenant. |
| `S7c` | `s7c` | Key-value cache and engine sleep policies during agent pauses. Look for hook outcomes when assessing whether a policy took effect. |
| `S7d` | `s7d` | An agent returning with a long prompt while a neighbour serves requests. |
| `S7e` | `s7e` | Parallel calls, including subagent calls, from agents that share a GPU with a neighbour. |
| `S7f` | `s7f` | Agents next to steady chat, bursty chat, another agent or a batch workload. |
| `S7g` | `s7g` | Synthetic agent sessions of different lengths, measured in turns. |

## Thesis comparisons and pilots

| Family | Subfamily | What it tests |
| --- | --- | --- |
| `TQ1` | `tq_pair`, `tq_solo` | Detailed time-slicing and MPS pair load curves, with full and reduced memory solo baselines. |
| `TQ2` | `tq_pair`, `tq_s5` | More pair curves, including MPS caps, and finer sweeps that change one tenant's load. |
| `TQ3` | `tq_pair`, `tq_mix`, `tq_pat`, `tq_long`, `tq_kvfp8` | Repeated pair curves, different model pairings, traffic patterns, long prompts and FP8 key-value caches. |
| `D-017 pilot` | `rc` | Checks the effect of running experiments serially or in parallel on separate GPUs. |
| `followup` | `rc` | Rechecks selected pilot findings, including changes to engine combinations, random seeds or CPU placement. |

Runs with an empty family field can still have a subfamily, including `pilot` for early harness and serving tests. [See the field definitions](data-dictionary.md).
