import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { D, byLevel, items, loadShared, loadNode } from "../explorer/js/data.js?v=4";
import { select } from "../explorer/js/select.js?v=4";
import { aggregate, build, defaultPivot, groupedCSV } from "../explorer/js/pivot.js?v=4";
import { averaged, chartPoints, findEvidence, levelsCSV, overlapCount, plottedRows } from "../explorer/js/app.js?v=4";

// Run with node --experimental-default-type=module tests/test_workbench.mjs.
globalThis.fetch = async (path) => ({
  ok: true,
  json: async () => JSON.parse(await readFile(new URL(`../explorer/${path}`, import.meta.url), "utf8")),
});
await loadShared();
await Promise.all(D.meta.nodes.map(loadNode));

const energy = { ...defaultPivot(), rows: ["node"], role: "both", vals: [{ m: "energy_J", agg: "sum" }] };
const single = select({ scenario_id: ["H100-2140"] }, D.nodes, D.meta);
assert.match(build({ ...energy, unit: "model" }, single).error, /GPU level/);
const energyCell = build(energy, single).rows[0].out.get("")[0];
assert.ok(Math.abs(energyCell.v - 1523780.649) < 1e-6, String(energyCell.v));
assert.equal(energyCell.refs.length, new Set(energyCell.refs.map((r) => `${r.attempt_id}/${r.level}`)).size);

const spec = { scenario_id: ["H100-2140", "H100-2142", "A100-3460", "A100-3462"],
  tenants: [{ planned_role: ["rising"] }, { planned_role: ["fixed"] }] };
const sample = select(spec, D.nodes, D.meta);
const config = { x: "rate@A", y: "ttft_p90_ms", role: "B", colour: "setting", facet: "node" };
const { pts } = chartPoints(sample, config);
assert.equal(pts.length, 28);
const bounded = pts.find((p) => p.ref.scenario_id === "H100-2140" && Number(p.ref.level) === 2);
assert.ok(Math.abs(bounded.y - 162.641) < 1e-12);
assert.equal(bounded.lb, true);
assert.equal(bounded.ref.tenant, "B");
assert.equal(D.metric[config.y].unit, "ms");
assert.match(D.metric.solo_ttft_ratio.label, /p90/);
const rows = plottedRows(pts, "rate (req/s)", D.metric[config.y]);
assert.equal(rows.length, 29);
assert.ok(rows.some((r) => r[4] === 162.641 && r[5] === 1 && r[10] === "H100-2140" && r[15] === "B"));
assert.equal(overlapCount([bounded, { ...bounded }, { ...bounded, facet: "different panel" }]), 1);
const sample2142 = pts.find((p) => p.ref.scenario_id === "H100-2142");
assert.equal(findEvidence(D.nodes, "h100-2142")[0].kind, "Scenario");
assert.ok(findEvidence(D.nodes, sample2142.ref.run_id).some((hit) => hit.kind === "Run" && hit.node === "H100"));
assert.ok(findEvidence(D.nodes, sample2142.ref.attempt_id.toUpperCase()).some((hit) => hit.kind === "Attempt" &&
  hit.scenario_id === "H100-2142" && hit.run_id === sample2142.ref.run_id));
assert.equal(D.nodes.H100.lines(sample2142.ref.attempt_id).filter((x) => x.level === sample2142.ref.level && x.tenant === sample2142.ref.tenant).length, 1);

const gpuCfg = { ...config, y: "energy_J" };
const before = chartPoints(sample, gpuCfg);
const gpuRef = before.pts.find((p) => p.ref.node === "H100").ref;
assert.equal(gpuRef.gpu_measurement, true);
assert.equal(gpuRef.tenant, undefined);
const gpuKey = `${gpuRef.attempt_id}|${gpuRef.level}`;
const gpuMeasure = D.nodes.H100.gpu.get(gpuKey);
D.nodes.H100.gpu.delete(gpuKey);
try {
  const after = chartPoints(sample, gpuCfg);
  assert.equal(after.missingGpu, before.missingGpu + 1);
  assert.equal(after.pts.length, before.pts.length - 1);
} finally {
  D.nodes.H100.gpu.set(gpuKey, gpuMeasure);
}
const byNodeLevel = build({ ...defaultPivot(), rows: ["node", "level"], role: "B", unit: "model",
  vals: [{ m: config.y, agg: "median" }] }, select({ ...spec, scenario_id: ["H100-2140"] }, D.nodes, D.meta));
const summary = byNodeLevel.rows.find((g) => g.keys[1] === "2").out.get("")[0];
assert.equal(summary.lb, true);
assert.match(groupedCSV(["node", "level", "latency [ms]", "levels", "runs"], [["H100", "2", summary, 1, 1]], 2),
  /162\.641,1,1,/);
assert.equal(aggregate([{ v: 162.641, lb: true }, { v: 160 }], "std"), null);
assert.equal(aggregate([{ v: 160 }], "std"), null);
assert.ok(chartPoints(sample, { ...config, x: `m:${config.y}` }).skippedXBound > 0);
const mean = averaged(pts, "mean");
assert.ok(mean.every((p) => p.ref === null && p.refs.length === p.n));
assert.equal(mean.reduce((n, p) => n + p.n, 0), 28);

const item = items(single)[0];
const original = item.levels[0];
const collision = { ...item, levels: [original, { ...original, role: "-", tenant: original.role,
  line: { ...original.line, tenant: original.role } }] };
assert.equal(Object.keys(byLevel(collision)[0].d).length, 2);
const exported = levelsCSV([collision]).trimEnd().split(/\r?\n/);
assert.equal(exported.length, 3);
assert.match(exported[2], /tenant:/);
console.log("Workbench regression checks passed.");
