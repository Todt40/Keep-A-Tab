"use strict";

const DEFAULT_SETTINGS = { keepNormalTab: true, closeDuplicateNewTabs: false };

if (new URLSearchParams(location.search).has("welcome")) {
  document.body.classList.add("welcome");
  document.getElementById("done").addEventListener("click", async () => {
    const tab = await browser.tabs.getCurrent();
    browser.tabs.remove(tab.id);
  });
}

browser.storage.local.get(DEFAULT_SETTINGS).then((settings) => {
  for (const [key, value] of Object.entries(settings)) {
    const box = document.getElementById(key);
    box.checked = value;
    box.addEventListener("change", () => browser.storage.local.set({ [key]: box.checked }));
  }
});
