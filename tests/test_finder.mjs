import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { D, loadShared, loadNode, modelLabel, groupModelOptions } from "../explorer/js/data.js";
import { buildFinderRows, filterChoices, matchFinderRows } from "../explorer/js/finder.js";
import { select } from "../explorer/js/select.js";

// Run with node --experimental-default-type=module tests/test_finder.mjs.
globalThis.fetch = async (path) => ({
  ok: true,
  json: async () => JSON.parse(await readFile(new URL(`../explorer/${path}`, import.meta.url), "utf8")),
});
await loadShared();
await Promise.all(D.meta.nodes.map(loadNode));

const rows = buildFinderRows(D);
const keys = rows.map((r) => `${r.node}|${r.attempt_id}|${r.level}`);
assert.equal(keys.length, new Set(keys).size);
assert.ok(rows.every((r) => r.attempt.is_newest === "1" && r.attempt.final_status === "ok" && !(r.gpu?.n_gpus > 1)));

const base = { gpu: "H100", pattern: "agent", deployment: "any", model: "D-M", neighbour: "", shape: "",
  minRate: "", maxRate: "", agents: "4", maxTTFT: "", minService: "" };
const agents = matchFinderRows(rows, base).matches;
const alone = agents.find((r) => r.scenario_id === "H100-1592" && r.level === "1");
const shared = agents.find((r) => r.scenario_id === "H100-1595" && r.level === "1");
assert.equal(alone.gpu.dcgm_SMACT, 0.3112);
assert.equal(shared.gpu.dcgm_SMACT, 0.7891);
assert.equal(shared.totalRate, null);
assert.deepEqual(shared.lines.map((l) => l.n_sent), [18, 659]);
assert.ok(matchFinderRows(rows, { ...base, agents: "" }).matches.some((r) =>
  r.scenario_id === alone.scenario_id && r.gpu?.dcgm_SMACT === null && r.gpu?.dcgm_n === 0));
assert.ok(!matchFinderRows(rows, { ...base, deployment: "shared" }).matches.includes(alone));

const occasional = matchFinderRows(rows, { ...base, pattern: "occasional", model: "", agents: "" }).matches;
assert.ok(occasional.some((r) => r.lines.some((l) => l.pattern_kind === "sessions")));
assert.ok(occasional.some((r) => r.lines.some((l) => l.pattern_kind === "onoff")));
const rates = matchFinderRows(occasional, { ...base, pattern: "occasional", model: "", agents: "", minRate: "0", maxRate: "2" }).matches;
assert.ok(rates.length && rates.every((r) => Number.isFinite(r.totalRate) && r.totalRate <= 2));

const partial = occasional.filter((r) => r.lines.some((l) => l.pattern_kind === "partial"));
assert.ok(partial.length && partial.every((r) => r.totalRate === null));
const closed = matchFinderRows(rows, { ...base, pattern: "closed", model: "", agents: "", clients: "1" }).matches;
assert.ok(closed.length && closed.every((r) => r.lines.some((l) => l.pattern_kind === "closed" && l.rate === "closed:1")));
const singleShape = rows.find((r) => r.scenario_id === "H100-0023" && r.lines.some((l) => l.pattern_kind === "closed"));
assert.ok(singleShape);
const closedFilters = { ...base, pattern: "closed", model: "", agents: "", shape: "128/16" };
const prepared = filterChoices([singleShape], closedFilters, D.models);
assert.equal(prepared.answer.shape, "1024/1024");
assert.equal(prepared.options.shape.only, true);
assert.equal(closedFilters.shape, "");
assert.deepEqual(matchFinderRows([singleShape], prepared.answer).matches, [singleShape]);
const broadFilters = filterChoices(rows, { ...base, gpu: "any", pattern: "any", model: "", agents: "" }, D.models);
assert.equal(broadFilters.answer.shape, "");
const allScenarios = [...new Set(matchFinderRows(rows, broadFilters.answer).matches.map((r) => r.scenario_id))];
assert.ok(allScenarios.length > 5000);
assert.deepEqual(new Set(select({ scenario_id: allScenarios }, D.nodes, D.meta).scenarios.map((s) => s.scenario_id)), new Set(allScenarios));
assert.equal(modelLabel("D-M"), "Medium dense 8B (granite-4.2-8b)");
assert.equal(modelLabel("E-M"), "Medium mixture of experts 7.6B (Phi-mini-MoE-instruct)");
assert.deepEqual(groupModelOptions(["E-L", "D-M", "E-M2", "D-S", "E-S", "D-XS", "E-M"].map((id) => [id])), [
  ["Dense models", [["D-XS"], ["D-S"], ["D-M"]]],
  ["Mixture-of-experts (MoE) models", [["E-S"], ["E-M2"], ["E-M"], ["E-L"]]],
]);
const flag = rows.find((r) => r.lines.some((l) => l.ttft_p90_lb === 1 && l.ttft_p90_ms > 0));
const withFlag = { ...base, gpu: flag.node, pattern: "any", model: "", agents: "", maxTTFT: "1000000" };
assert.deepEqual(matchFinderRows([flag], withFlag).uncertain, [flag]);
const excludes = matchFinderRows([flag], { ...withFlag, maxTTFT: "0" });
assert.equal(excludes.load.length, 1);
assert.equal(excludes.matches.length + excludes.uncertain.length, 0);
console.log("Finder regression checks passed.");
