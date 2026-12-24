"use strict";
(() => {
  const meters = document.querySelectorAll("#system-usage [data-resource]");
  // CPU and GPU need two counter samples. The native cache holds a sample
  // for 750 ms. Take just one earlier follow-up after startup or resume.
  let timer, pending = false, warming = true;
  async function sample() {
    clearTimeout(timer);
    if (document.hidden || pending) return;
    pending = true;
    let readings;
    try {
      readings = await invoke("system_usage");
    } catch {
      // Keep the rest of the header usable if counters are unavailable.
    } finally {
      pending = false;
    }
    for (const meter of meters) {
      const value = readings?.[meter.dataset.resource];
      const valid = Number.isFinite(value) && value >= 0 && value <= 100;
      const text = valid ? Math.round(value) + "%" : "—";
      const label = meter.querySelector("b");
      if (label.textContent === text) continue;
      label.textContent = text;
      meter.style.setProperty("--used", valid ? text : "0%");
    }
    if (!document.hidden) {
      const delay = warming ? 800 : 2000;
      warming = false;
      timer = setTimeout(sample, delay);
    }
  }
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) warming = true;
    sample();
  });
  sample();
})();
