(() => {
  "use strict";

  const modes = ["auto", "light", "dark"];
  const system = matchMedia("(prefers-color-scheme: dark)");
  const root = document.documentElement;
  const valid = (mode) => modes.includes(mode) ? mode : "auto";
  let mode = "auto";
  try { mode = valid(localStorage.getItem("theme")); } catch { /* storage blocked */ }

  function apply() {
    const theme = mode === "auto" ? (system.matches ? "dark" : "light") : mode;
    const changed = root.dataset.theme !== theme;
    root.dataset.theme = theme;
    for (const button of document.querySelectorAll("[data-theme-control]")) {
      button.textContent = `Theme: ${mode[0].toUpperCase()}${mode.slice(1)}`;
    }
    if (changed) window.dispatchEvent(new Event("themechange"));
  }

  apply();
  document.addEventListener("DOMContentLoaded", () => {
    for (const button of document.querySelectorAll("[data-theme-control]")) {
      button.addEventListener("click", () => {
        mode = modes[(modes.indexOf(mode) + 1) % modes.length];
        try { localStorage.setItem("theme", mode); } catch { /* storage blocked */ }
        apply();
      });
    }
    apply();
  });
  system.addEventListener("change", apply);
  window.addEventListener("storage", (event) => {
    if (event.key !== "theme" && event.key !== null) return;
    mode = valid(event.newValue);
    apply();
  });
})();
