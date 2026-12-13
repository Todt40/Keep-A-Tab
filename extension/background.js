"use strict";

/*
 * Keep Normal Tab
 *
 * Wenn in einem Fenster nach dem Schließen eines Tabs nur noch angepinnte
 * Tabs übrig sind, wird sofort ein neuer, leerer normaler Tab am Ende
 * geöffnet und aktiviert.
 *
 * Race-Condition-Schutz: Pro Fenster werden alle Prüfungen über eine
 * Promise-Kette serialisiert. Werden mehrere Tabs gleichzeitig geschlossen,
 * läuft jede Prüfung erst, nachdem die vorherige (inkl. tabs.create) fertig
 * ist – sie sieht dann den bereits erzeugten neuen Tab und tut nichts.
 */

/** @type {Map<number, Promise<void>>} windowId -> laufende Kette */
const queues = new Map();

function enqueue(windowId, task) {
  const prev = queues.get(windowId) || Promise.resolve();
  const next = prev.then(task).catch((err) => {
    console.error("Keep Normal Tab:", err);
  });
  queues.set(windowId, next);
  next.then(() => {
    // Kette aufräumen, wenn nichts Neues angehängt wurde.
    if (queues.get(windowId) === next) queues.delete(windowId);
  });
  return next;
}

async function ensureNormalTab(windowId) {
  let tabs;
  try {
    tabs = await browser.tabs.query({ windowId });
  } catch {
    return; // Fenster existiert nicht mehr.
  }
  if (tabs.length === 0) return;
  if (!tabs.every((t) => t.pinned)) return;

  await browser.tabs.create({
    windowId,
    active: true,
    index: tabs.length, // hinter den angepinnten Tabs
  });
}

browser.tabs.onRemoved.addListener((tabId, removeInfo) => {
  if (removeInfo.isWindowClosing) return;
  enqueue(removeInfo.windowId, () => ensureNormalTab(removeInfo.windowId));
});

// Fallback: Wird ein normaler Tab in ein anderes Fenster verschoben, kann das
// Quellfenster ebenfalls nur noch angepinnte Tabs enthalten.
browser.tabs.onDetached.addListener((tabId, detachInfo) => {
  enqueue(detachInfo.oldWindowId, () => ensureNormalTab(detachInfo.oldWindowId));
});

browser.windows.onRemoved.addListener((windowId) => {
  queues.delete(windowId);
});
