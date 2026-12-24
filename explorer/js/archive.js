(() => {
  const get = (id) => document.getElementById(id);
  const form = get("archive-form");
  const input = get("archive-scenario");
  const status = get("archive-status");
  const results = get("archive-results");
  const parts = get("archive-parts");
  const index = window.GPU_ARCHIVES;
  const releases = "https://github.com/ALInm2981/llm-gpu-sharing/releases/download/";
  const tag = (asset) =>
    /^(?:campaign|(?:A100|H100)-(?:metrics|logs|records))-/.test(asset) ? "v1.1.0" : "v1.0.0";

  if (!index?.scenarios || !index?.sizes) {
    status.textContent = "The scenario lookup could not load its archive index.";
    return;
  }

  const ids = new Set(Object.keys(index.scenarios).filter((id) => /^(?:A100|H100)-[0-9]+$/.test(id)).sort());
  const options = document.createDocumentFragment();
  for (const id of ids) {
    const option = document.createElement("option");
    option.value = id;
    options.append(option);
  }
  get("archive-scenarios").append(options);
  form.hidden = false;

  function lookup() {
    const id = input.value.trim().toUpperCase();
    const assets = ids.has(id) ? index.scenarios[id] : [];
    const links = assets.filter((asset) =>
      /^[A-Za-z0-9][A-Za-z0-9._-]*\.tar$/.test(asset) &&
      Object.prototype.hasOwnProperty.call(index.sizes, asset)
    );
    parts.replaceChildren();
    if (!links.length) {
      results.hidden = true;
      status.textContent = "No raw archive files are indexed for that scenario ID.";
      return;
    }

    input.value = id;
    for (const asset of links) {
      const item = document.createElement("li");
      const link = document.createElement("a");
      const size = document.createElement("span");
      link.href = `${releases}${tag(asset)}/${encodeURIComponent(asset)}`;
      link.textContent = asset;
      size.textContent = `${(index.sizes[asset] / (1024 * 1024)).toLocaleString(undefined, { maximumFractionDigits: 1 })} MiB`;
      item.append(link, size);
      parts.append(item);
    }
    get("archive-list-command").textContent = `python download.py --list --scenario ${id}`;
    get("archive-extract-command").textContent = `python download.py --scenario ${id} --extract`;
    results.hidden = false;
    status.textContent = `${id} uses ${links.length} release ${links.length === 1 ? "part" : "parts"}.`;
  }

  input.addEventListener("input", () => {
    results.hidden = true;
    status.textContent = "";
  });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    lookup();
  });
  const prefill = new URLSearchParams(window.location.search).get("scenario");
  if (prefill) {
    input.value = prefill;
    lookup();
  }
})();
