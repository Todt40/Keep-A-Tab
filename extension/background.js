"use strict";

/*
 * Keep Normal Tab
 *
 * 1. Wenn in einem Fenster nach dem Schließen eines Tabs nur noch angepinnte
 *    Tabs übrig sind, wird sofort ein neuer, leerer normaler Tab am Ende
 *    geöffnet und aktiviert.
 *
 * 2. Aufblitzen minimieren: Ist nur noch ein normaler Tab übrig, wird ihm
 *    per successorTabId ein SCHLAFENDER (discarded) angepinnter Tab als
 *    Nachfolger gesetzt. Beim Schließen springt Firefox kurz dorthin, die
 *    Erweiterung öffnet den neuen Tab und legt den schlafenden sofort wieder
 *    schlafen. Weil er dabei keinen Inhalt zeigt, sieht man kaum etwas.
 *
 * Race-Condition-Schutz: Pro Fenster werden alle Prüfungen über eine
 * Promise-Kette serialisiert. Werden mehrere Tabs gleichzeitig geschlossen,
 * läuft jede Prüfung erst, nachdem die vorherige (inkl. tabs.create) fertig
 * ist – sie sieht dann den bereits erzeugten neuen Tab und tut nichts.
 *
 * Der Code ist zustandslos (bis auf kurzlebige Hilfsdaten), damit es keine
 * Rolle spielt, wenn Firefox die Event-Page zwischendurch beendet.
 */

const TAB_ID_NONE = browser.tabs.TAB_ID_NONE ?? -1;

/** @type {Map<number, Promise<void>>} windowId -> laufende Kette */
const queues = new Map();

/**
 * Kürzlich geschlossene Tab-IDs. Firefox liefert bei tabs.query innerhalb
 * von tabs.onRemoved den gerade geschlossenen Tab teilweise noch mit zurück;
 * diese IDs werden bei der Prüfung ignoriert.
 * @type {Set<number>}
 */
const removedTabIds = new Set();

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

function schedule(windowId) {
  if (windowId == null || windowId === browser.windows.WINDOW_ID_NONE) return;
  enqueue(windowId, () => syncWindow(windowId));
}

async function syncWindow(windowId) {
  let tabs;
  try {
    tabs = await browser.tabs.query({ windowId });
  } catch {
    return; // Fenster existiert nicht mehr.
  }
  tabs = tabs.filter((t) => !removedTabIds.has(t.id));
  if (tabs.length === 0) return;

  const pinned = tabs.filter((t) => t.pinned);
  // Nur SICHTBARE normale Tabs zählen. Versteckte Tabs (z. B. Firefox View
  // "about:firefoxview" oder von anderen Erweiterungen ausgeblendete Tabs)
  // stehen nicht in der Tableiste und zählen nicht als normaler Tab.
  const allNormal = tabs.filter((t) => !t.pinned);
  const normal = allNormal.filter((t) => !t.hidden);
  if (pinned.length === 0) return; // Standardverhalten von Firefox.

  if (normal.length === 0) {
    await replaceLastNormalTab(windowId, tabs, pinned);
  } else if (normal.length === 1) {
    await setSuccessor(normal[0], pinned);
    await clearSuccessors(allNormal.filter((t) => t !== normal[0]), pinned);
  } else {
    await clearSuccessors(allNormal, pinned);
  }
}

/** Nur noch angepinnte Tabs: neuen normalen Tab öffnen. */
async function replaceLastNormalTab(windowId, tabs, pinned) {
  const wokenTab = tabs.find((t) => t.active && t.pinned);
  // Ist gerade ein versteckter Tab wie Firefox View aktiv, nicht wegspringen.
  const viewingHidden = tabs.some((t) => t.active && t.hidden);

  await browser.tabs.create({
    windowId,
    active: !viewingHidden,
    index: pinned.length, // direkt hinter den angepinnten Tabs
  });

  // Hat Firefox einen schlafenden Tab aktiviert, wieder schlafen legen.
  if (wokenTab && (wokenTab.discarded || wokenTab.status === "loading")) {
    try {
      await browser.tabs.discard(wokenTab.id);
    } catch {
      // Tab inzwischen geschlossen o. Ä. – egal.
    }
  }
}

/**
 * Letzter normaler Tab: Nachfolger auf einen SCHLAFENDEN angepinnten Tab
 * setzen. Der wird beim Schließen nur kurz aktiviert und sofort wieder
 * schlafen gelegt (siehe replaceLastNormalTab) – er zeigt dabei keinen
 * Inhalt, das Aufblitzen ist kaum sichtbar. Ein wacher Tab würde dagegen
 * kurz seinen Inhalt zeigen.
 */
async function setSuccessor(lastNormal, pinned) {
  const sleeping = pinned.filter((t) => t.discarded);
  if (sleeping.length === 0) {
    // Alle wach: Firefox-Standard lassen (zeigt kurz einen wachen Tab).
    if (pinned.some((t) => t.id === lastNormal.successorTabId)) {
      await updateSuccessor(lastNormal.id, TAB_ID_NONE);
    }
    return;
  }
  // Der rechteste schlafende angepinnte Tab liegt dem normalen Tab am nächsten.
  const target = sleeping[sleeping.length - 1];
  if (lastNormal.successorTabId !== target.id) {
    await updateSuccessor(lastNormal.id, target.id);
  }
}

/** Mehrere normale Tabs: eigene Nachfolger-Einträge wieder entfernen. */
async function clearSuccessors(normal, pinned) {
  const pinnedIds = new Set(pinned.map((t) => t.id));
  for (const t of normal) {
    if (pinnedIds.has(t.successorTabId)) {
      await updateSuccessor(t.id, TAB_ID_NONE);
    }
  }
}

async function updateSuccessor(tabId, successorTabId) {
  try {
    await browser.tabs.update(tabId, { successorTabId });
  } catch {
    // Tab inzwischen geschlossen o. Ä. – egal.
  }
}

browser.tabs.onRemoved.addListener((tabId, removeInfo) => {
  if (removeInfo.isWindowClosing) return;
  removedTabIds.add(tabId);
  setTimeout(() => removedTabIds.delete(tabId), 5000);
  schedule(removeInfo.windowId);
});

browser.tabs.onCreated.addListener((tab) => schedule(tab.windowId));

browser.tabs.onAttached.addListener((tabId, info) => schedule(info.newWindowId));

// Wird ein normaler Tab in ein anderes Fenster verschoben, kann das
// Quellfenster ebenfalls nur noch angepinnte Tabs enthalten.
browser.tabs.onDetached.addListener((tabId, info) => schedule(info.oldWindowId));

browser.tabs.onUpdated.addListener((tabId, changeInfo, tab) => schedule(tab.windowId), {
  properties: ["pinned", "discarded", "hidden"],
});

browser.windows.onRemoved.addListener((windowId) => {
  queues.delete(windowId);
});

// Beim Start (und jedem Aufwachen der Event-Page) alle Fenster abgleichen.
browser.windows.getAll().then((windows) => {
  for (const w of windows) schedule(w.id);
});
