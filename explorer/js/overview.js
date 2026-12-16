"use strict";

const canvas = document.querySelector("#chart");
const gpu = document.querySelector("#gpu");
const table = document.querySelector("#points");
const caption = document.querySelector("#table-caption");
const spotlight = document.querySelector("#spotlight");
const number = new Intl.NumberFormat("en", { maximumFractionDigits: 3 });
const latency = new Intl.NumberFormat("en", { minimumFractionDigits: 2, maximumFractionDigits: 3 });
const modes = [
  { name: "MPS", color: "#2256d2", marker: "circle" },
  { name: "Time-slicing", color: "#a84086", marker: "square" },
];

function series() {
  const selected = (window.GPU_EXAMPLE || []).filter((row) => row.gpu === gpu.value);
  return modes.map((mode) => ({
    ...mode,
    rows: selected.filter((row) => /^mps/i.test(row.setting) === (mode.name === "MPS"))
      .sort((a, b) => Number(a.neighbour_rate) - Number(b.neighbour_rate)),
  }));
}

function isBound(row) {
  return /^(true|1|yes)$/i.test(row.ttft_p90_lb);
}

function draw() {
  const context = canvas.getContext("2d");
  const { width, height } = canvas.getBoundingClientRect();
  const scale = window.devicePixelRatio || 1;
  canvas.width = width * scale;
  canvas.height = height * scale;
  context.scale(scale, scale);

  const groups = series();
  const rows = groups.flatMap((group) => group.rows);
  if (!rows.length) return;

  const frame = { left: 59, top: 15, right: width - 18, bottom: height - 26 };
  const peak = Math.max(...rows.map((row) => Number(row.ttft_p90_ms)));
  const maxRate = Math.max(...rows.map((row) => Number(row.neighbour_rate)));
  const roundedStep = (value) => {
    const magnitude = 10 ** Math.floor(Math.log10(value));
    return [1, 2, 2.5, 5, 10].find((step) => step * magnitude >= value) * magnitude;
  };
  const yStep = roundedStep(peak / 4);
  const xStep = roundedStep(maxRate / (width < 440 ? 4 : 7));
  const maxY = Math.ceil(peak / yStep) * yStep;
  const maxX = Math.ceil(maxRate / xStep) * xStep;
  const x = (value) => frame.left + (value / maxX) * (frame.right - frame.left);
  const y = (value) => frame.bottom - (value / maxY) * (frame.bottom - frame.top);

  context.font = '11px "Segoe UI", system-ui, sans-serif';
  context.fillStyle = "#495977";
  context.strokeStyle = "#dbe3f4";
  context.textAlign = "right";
  context.textBaseline = "middle";
  for (let i = 0; i <= Math.round(maxY / yStep); i++) {
    const value = i * yStep;
    context.beginPath();
    context.moveTo(frame.left, y(value));
    context.lineTo(frame.right, y(value));
    context.stroke();
    context.fillText(number.format(value), frame.left - 8, y(value));
  }
  context.textAlign = "center";
  context.textBaseline = "top";
  for (let i = 0; i <= Math.round(maxX / xStep); i++) {
    const value = i * xStep;
    context.fillText(number.format(value), x(value), frame.bottom + 8);
  }

  for (const group of groups) {
    context.strokeStyle = group.color;
    context.lineWidth = 2;
    context.beginPath();
    for (const [index, row] of group.rows.entries()) {
      const left = x(row.neighbour_rate);
      const top = y(row.ttft_p90_ms);
      if (index === 0) context.moveTo(left, top);
      else context.lineTo(left, top);
    }
    context.stroke();

    for (const row of group.rows) {
      const left = x(row.neighbour_rate);
      const top = y(row.ttft_p90_ms);
      context.beginPath();
      if (group.marker === "circle") context.arc(left, top, 4, 0, Math.PI * 2);
      else context.rect(left - 4, top - 4, 8, 8);
      context.fillStyle = isBound(row) ? "#f9fbff" : group.color;
      context.fill();
      context.stroke();
    }
  }
}

function formatLatency(row) {
  return (isBound(row) ? "\u2265 " : "") + latency.format(Number(row.ttft_p90_ms));
}

function render() {
  const groups = series();
  table.replaceChildren();
  caption.textContent = gpu.value + " measurements ordered by neighbour rate within each sharing mode";
  for (const group of groups) {
    for (const row of group.rows) {
      const tr = table.insertRow();
      for (const value of [row.level, group.name, row.rate, row.neighbour_rate, formatLatency(row), row.n_finished + " / " + row.n_sent]) {
        tr.insertCell().textContent = value;
      }
      const link = document.createElement("a");
      link.textContent = row.scenario_id;
      const state = { r: { node: row.gpu, run_id: row.run_id, focus: row.attempt_id + "|" + row.level } };
      link.href = "workbench.html#run&state=" + encodeURIComponent(JSON.stringify(state));
      tr.insertCell().append(link);
    }
  }

  const [mps, slicing] = groups.map((group) => group.rows[0]);
  if (mps && slicing) {
    const lead = document.createElement("strong");
    lead.textContent = gpu.value + " at the lowest neighbour rate in each mode.";
    spotlight.replaceChildren(lead, " Level " + mps.level + " under MPS measured " + formatLatency(mps) +
      " ms. Level " + slicing.level + " under time-slicing measured " + formatLatency(slicing) + " ms.");
  }
  draw();
}

gpu.addEventListener("change", render);
if (location.protocol === "file:") {
  const help = document.querySelector("#local-help");
  help.hidden = false;
  document.addEventListener("click", (event) => {
    const link = event.target.closest('a[href^="workbench.html"]');
    if (!link) return;
    event.preventDefault();
    const local = help.querySelector("a");
    local.href = "http://127.0.0.1:8765/explorer/" + link.getAttribute("href");
    local.textContent = "Continue to " + link.textContent.trim();
    help.focus();
    help.scrollIntoView({ block: "center" });
  });
}
new ResizeObserver(draw).observe(canvas);
render();
