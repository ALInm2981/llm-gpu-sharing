(() => {
  "use strict";

  // These are display labels for the IDs in the run and scenario catalogues.
  const experiments = [
    [["S0.B1", "b1"], "Solo capacity and load", "One model serves requests alone. A concurrency sweep finds the throughput plateau, and other runs measure how performance changes with load."],
    [["S0.B1S", "b1s"], "Solo capacity by request length", "Measures solo capacity for exact prompt and output lengths used by shared request-shape and prefix-cache experiments."],
    [["S0.B1T", "b1t"], "Solo capacity by trace or dataset", "Measures solo capacity for a particular trace or prompt dataset so shared runs can scale their load to that workload."],
    [["S0.B1X"], "Extended solo capacity search", "Uses higher concurrency levels to extend capacity searches where throughput was still rising at the last tested level."],
    [["S0.B2", "b2"], "One tenant with a compute cap", "Runs one model alone with different MPS active-thread caps and loads referenced to uncapped solo capacity."],
    [["S0.B3", "b3"], "One tenant with a memory limit", "Runs one model alone with different GPU memory budgets to measure how the available memory affects serving."],
    [["S0.B4", "b4"], "Independent models on four GPUs", "Runs four copies of a model, one per GPU on the same host, to check for effects of concurrent work on separate devices."],
    [["S0.B5", "b5"], "Loaded model at idle", "Measures GPU power and memory with a model loaded and no requests arriving."],
    [["S0.B6", "b6"], "Solo arrival-pattern and trace baselines", "Runs one model alone under synthetic arrival patterns or recorded traces for comparison with shared workloads."],
    [["S0.B7", "b7"], "Serving engine versions", "Runs one model alone with different versions of a serving engine. Some comparisons deliberately reference the base version's capacity."],
    [["S0.B8", "b8"], "Solo requests from prompt datasets", "Runs one model alone on prompts drawn from datasets such as ShareGPT to measure performance with realistic prompt content."],
    [["S0.B9", "b9"], "Solo prompt and output lengths", "Varies input and output token counts for one model alone, using a grid of request shapes and selected workload profiles."],
    [["S1", "s1"], "Time-sliced pairs", "Two tenants share a GPU through time-slicing, with each tenant's load based on its own solo capacity."],
    [["S2", "s2"], "Pairs with uncapped MPS", "Two tenants share a GPU through NVIDIA CUDA Multi-Process Service without per-tenant active-thread caps."],
    [["S3", "s3"], "Pairs with MPS compute caps", "Two tenants share a GPU under MPS with different per-tenant active-thread caps. Some tested caps add up to more than 100%."],
    [["S3b", "s3b"], "MPS priorities and memory limits", "Tests MPS client priorities and per-client device memory limits for two tenants."],
    [["S3c", "s3c"], "GPU memory splits for pairs", "Changes how the GPU memory budget is divided between two tenants."],
    [["S4", "s4"], "Three or more tenants per GPU", "Runs multiple copies of a small model on one GPU under time-slicing or MPS, with caps in selected cases."],
    [["S5", "s5"], "One tenant's load changes", "In a pair, one tenant changes load across levels while the other stays at a fixed load or remains idle."],
    [["S6a", "s6a"], "Pairs with the same arrival pattern", "Both tenants use the same synthetic arrival pattern, such as steady or bursty traffic, across shared settings."],
    [["S6b", "s6b"], "Pairs replaying recorded traffic", "Tenants replay recorded request traces at their original timing or scaled to a target load."],
    [["S6c", "s6c"], "Pairs with different arrival patterns", "Pairs tenants with unlike traffic, such as steady, bursty, alternating active and quiet periods, or recorded traffic."],
    [["S6d", "s6d"], "Request rates versus concurrent users", "Compares open-loop arrivals, closed-loop users who wait for responses, and partly-open workloads that start short sessions at a specified rate."],
    [["S6e", "s6e"], "Long prompts and long outputs in pairs", "Pairs prompt-heavy and output-heavy requests. Check the workload-specific capacity reference, especially for the first A100 runs."],
    [["S7a", "s7a"], "Agent session traces on one tenant", "Replays agent session traces with different numbers of concurrent agents on a tenant running alone."],
    [["S7b", "s7b"], "Pauses between agent calls", "Varies think-time and tool-time gaps and agent counts, with agents alone or sharing the GPU with a neighbour."],
    [["S7c", "s7c"], "Memory policies during agent pauses", "Tests keeping, offloading or recomputing the KV cache and configured engine sleep policies while agents pause. Check hook outcomes to verify a policy took effect."],
    [["S7d", "s7d"], "Agents returning with long prompts", "Measures an agent session returning with a long prompt while a neighbour serves traffic at different loads."],
    [["S7e", "s7e"], "Parallel calls from agents", "Varies the number of parallel calls from an agent, including subagent calls, while a neighbour shares the GPU."],
    [["S7f", "s7f"], "Agents sharing with different neighbours", "Pairs agents with steady chat traffic, bursty chat traffic, another agent or a batch workload."],
    [["S7g", "s7g"], "Agent session length", "Varies the number of turns in synthetic sessions for an agent workload alone or sharing a GPU."],
    [["S8", "s8"], "Prompt prefix reuse and caching", "Changes the shared prefix length across requests and compares prefix caching on and off."],
    [["S9", "s9"], "Different serving engines on one GPU", "Pairs different serving engines, such as vLLM and SGLang, on the same device."],
    [["S10", "s10"], "Model and cache precision", "Tests lower-precision model weights, mixed-precision pairs and FP8 key-value caches in selected configurations."],
    [["S11", "s11"], "Parallel layouts for one large model", "Runs one large model alone across multiple GPUs with different ways to split the computation."],
    [["S12", "s12"], "A multi-GPU model with smaller neighbours", "Runs a large model across several GPUs while smaller tenants share one or more of those devices."],
    [["S13", "s13"], "Serving engine settings for pairs", "Varies settings such as prefix caching, chunked prompt processing, batching limits and speculative decoding in shared runs."],
    [["S14", "s14"], "CPU placement and thread counts", "Tests CPU placement relative to the GPU and the number of CPU threads used by the serving setup."],
    [["S15", "s15"], "Engine-managed sharing", "Tests sharing inside or managed by the serving stack, including LoRA adapters, alternating engine sleep and wake, and shared key-value cache storage, with MPS reference runs."],
    [["S18", "s18"], "Repeatability and launch setup", "Repeats selected runs and varies how serving starts, including tenant start order, warm-up and cache state."],
    [["S20", "s20"], "Cold versus warm engines", "Compares the first measured level after starting a fresh engine with the same load after the engine has warmed up."],
    [["SOLO"], "Supplementary solo baselines", "Adds single-tenant references for fixed neighbours, arrival patterns and trace workloads used in shared experiments."],
    [["TQ1"], "Thesis pair curves and solo baselines", "Measures selected time-sliced and uncapped MPS pairs, with solo baselines at full or pair-sized memory budgets."],
    [["TQ2"], "Thesis capped pairs and neighbour sweeps", "Extends the pair comparisons to 60/40 MPS caps, asymmetric neighbour loads, smaller models and another serving engine."],
    [["TQ3"], "Thesis repeats and targeted follow-ups", "Repeats selected pair measurements and tests mixed models, traffic patterns, long prompts and FP8 caches."],
    [["b5ref"], "Solo baseline at fixed neighbour load", "Measures a single model at the half-capacity load used for a fixed tenant in a shared comparison."],
    [["tq_pair"], "Thesis pair load curves", "Measures how two tenants perform as their offered loads change together, with selected time-slicing, uncapped MPS and capped MPS settings."],
    [["tq_solo"], "Thesis solo memory baselines", "Measures one tenant alone at a full solo memory budget or at the smaller memory budget it gets in a pair."],
    [["tq_s5"], "Thesis neighbour load sweep", "Changes the load of one tenant while keeping the other fixed, using a finer sweep of load levels."],
    [["tq_mix"], "Thesis mixed-model pairs", "Compares pairs of different models, including different sizes and dense or mixture-of-experts architectures."],
    [["tq_pat"], "Thesis arrival-pattern comparison", "Compares selected traffic patterns or a scaled trace with one tenant alone or in a shared pair."],
    [["tq_long"], "Thesis long-prompt comparison", "Tests long inputs for a mixture-of-experts model in solo and shared runs to examine memory pressure."],
    [["tq_kvfp8"], "Thesis FP8 cache comparison", "Stores the key-value cache in FP8 for selected solo and MPS runs to examine the effect of lower cache precision."],
    [["D-017 pilot"], "Serial versus parallel pilot", "Checks whether running experiments side by side on separate GPUs changes the measurements compared with running them sequentially."],
    [["followup"], "Pilot follow-up runs", "Checks pilot observations with additional controls for engine pairing, random seeds and CPU placement."],
    [["pilot"], "Initial pilot runs", "Early harness and serving checks carried out before the main experiment campaign."],
    [["rc"], "Pilot and recheck runs", "Rechecks selected configurations from the pilot or early campaign. Read the run configuration to identify the comparison."],
  ];
  const byCode = new Map();
  for (const [codes, title, help] of experiments) {
    for (const code of codes) byCode.set(code, { title, help });
  }

  window.experimentLabel = (code) => {
    const entry = byCode.get(code);
    return entry ? `${entry.title} (${code})` : code;
  };
  window.experimentHelp = (code) => byCode.get(code)?.help ?? "";
})();
