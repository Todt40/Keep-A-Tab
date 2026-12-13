"use strict";

/*
 * Keep Normal Tab
 *
 * Ziel: Wird in einem Fenster mit angepinnten Tabs der letzte normale Tab
 * geschlossen, soll stattdessen ein neuer, leerer normaler Tab aktiv werden –
 * ohne dass kurz ein angepinnter Tab aufblitzt.
 *
 * Ablauf:
 *  - In jedem Fenster mit angepinnten Tabs hält die Erweiterung einen
 *    versteckten "Reserve-Tab": einen ganz normalen neuen Tab (so wie
 *    Strg+T ihn öffnet, also auch mit einer geänderten Startseite), der per
 *    tabs.hide ausgeblendet ist und fertig geladen bereitliegt.
 *  - Ist nur noch ein normaler Tab sichtbar, wird der Reserve-Tab per
 *    successorTabId als dessen Nachfolger gesetzt.
 *  - Beim Schließen blendet Firefox den Reserve-Tab ein und aktiviert ihn.
 *    Er IST damit der neue Tab – es gibt nur einen einzigen Wechsel.
 *  - Danach legt die Erweiterung im Hintergrund einen neuen Reserve-Tab an.
 *
 * Erkennung: Reserve-Tabs bekommen per sessions.setTabValue eine Markierung.
 * Die hängt am Tab selbst (nicht an seiner URL) und übersteht auch einen
 * Browser-Neustart. Deshalb funktioniert das mit jeder Startseite.
 *
 * Nie schlafen: Reserve-Tabs werden mit autoDiscardable = false vom
 * automatischen Entladen ausgenommen. Wird einer trotzdem entladen (z. B.
 * nach einem Neustart oder durch eine andere Erweiterung), lädt die
 * Erweiterung ihn sofort neu.
 *
 * Fallbacks:
 *  - Nimmt Firefox den Reserve-Tab nicht als Nachfolger, wird er (oder, falls
 *    keiner da ist, ein neuer Tab) aktiviert, und ein dabei geweckter
 *    schlafender angepinnter Tab wird wieder schlafen gelegt.
 *
 * Race-Condition-Schutz: Pro Fenster werden alle Prüfungen über eine
 * Promise-Kette serialisiert.
 */

const TAB_ID_NONE = browser.tabs.TAB_ID_NONE ?? -1;

/** Schlüssel der Markierung per sessions.setTabValue. */
const SPARE_KEY = "keepNormalTabSpare";

/** Hilfsseite einer früheren Experiment-Version; wird aufgeräumt. */
const LEGACY_HELPER_URL = browser.runtime.getURL("helper.html");

/** Mindestabstand zwischen zwei Reserve-Tab-Erstellungen pro Fenster. */
const SPARE_COOLDOWN_MS = 3000;

/** @type {Map<number, Promise<void>>} windowId -> laufende Kette */
const queues = new Map();

/**
 * Kürzlich geschlossene Tab-IDs. Firefox liefert bei tabs.query innerhalb
 * von tabs.onRemoved den gerade geschlossenen Tab teilweise noch mit zurück.
 * @type {Set<number>}
 */
const removedTabIds = new Set();

/** @type {Map<number, number>} windowId -> Zeitpunkt der letzten Erstellung */
const lastSpareCreate = new Map();

// ---------------------------------------------------------------------------
// Markierung der Reserve-Tabs

/** Zwischenspeicher: tabId -> ist Reserve-Tab. @type {Map<number, boolean>} */
const spareCache = new Map();

async function isMarkedSpare(tab) {
  if (tab.pinned) return false;
  if (spareCache.has(tab.id)) return spareCache.get(tab.id);
  let marked = false;
  try {
    marked = (await browser.sessions.getTabValue(tab.id, SPARE_KEY)) === true;
  } catch {
    // Tab weg o. Ä.
  }
  spareCache.set(tab.id, marked);
  return marked;
}

async function markSpare(tabId) {
  spareCache.set(tabId, true);
  try {
    await browser.sessions.setTabValue(tabId, SPARE_KEY, true);
  } catch {
    // egal
  }
}

async function unmarkSpare(tabId) {
  spareCache.set(tabId, false);
  try {
    await browser.sessions.removeTabValue(tabId, SPARE_KEY);
  } catch {
    // egal
  }
}

// ---------------------------------------------------------------------------

function enqueue(windowId, task) {
  const prev = queues.get(windowId) || Promise.resolve();
  const next = prev.then(task).catch((err) => {
    console.error("Keep Normal Tab:", err);
  });
  queues.set(windowId, next);
  next.then(() => {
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
  // Letzte Position in der Tableiste, INKLUSIVE gerade geschlossener Tabs:
  // Firefox hält einen geschlossenen Tab während der Schließ-Animation noch
  // kurz in der Leiste. Würde der neue Reserve-Tab ohne ihn berechnet, landete
  // er eine Position zu weit oben – über dem gerade eingeblendeten Tab.
  const lastIndex = Math.max(...tabs.map((t) => t.index));

  tabs = tabs.filter((t) => !removedTabIds.has(t.id));
  if (tabs.length === 0) return;

  // Hilfstabs der alten Experiment-Version entfernen.
  const legacy = tabs.filter((t) => t.url === LEGACY_HELPER_URL && !t.active);
  if (legacy.length > 0 && legacy.length < tabs.length) {
    await removeTabs(legacy);
    tabs = tabs.filter((t) => !legacy.includes(t));
  }

  // Reserve-Tabs bestimmen.
  const spares = [];
  for (const t of tabs) {
    if (!(await isMarkedSpare(t))) continue;
    if (t.hidden) {
      spares.push(t);
    } else if (t.active) {
      // Firefox hat ihn beim Schließen eingeblendet und aktiviert: Er ist
      // jetzt ein ganz normaler Tab. Sofort einen neuen Reserve-Tab erlauben.
      await unmarkSpare(t.id);
      lastSpareCreate.delete(windowId);
    } else {
      // Sichtbar, aber nicht aktiv (z. B. nach einem Neustart sichtbar
      // wiederhergestellt): wieder verstecken.
      await hideTab(t.id);
      spares.push({ ...t, hidden: true });
    }
  }
  const spareIds = new Set(spares.map((t) => t.id));

  const real = tabs.filter((t) => !spareIds.has(t.id));
  const pinned = real.filter((t) => t.pinned);
  // Nur SICHTBARE normale Tabs zählen. Versteckte Tabs (z. B. Firefox View
  // "about:firefoxview" oder von anderen Erweiterungen ausgeblendete Tabs)
  // stehen nicht in der Tableiste.
  const allNormal = real.filter((t) => !t.pinned);
  const normal = allNormal.filter((t) => !t.hidden);

  if (pinned.length === 0) {
    // Standardverhalten von Firefox; Reserve-Tabs werden nicht gebraucht.
    if (normal.length > 0) await removeTabs(spares);
    return;
  }

  if (normal.length === 0) {
    await recoverLastNormalTab(windowId, tabs, pinned, spares);
    return; // Die dadurch ausgelösten Events stoßen den nächsten Abgleich an.
  }

  const spare = await ensureSpare(windowId, spares, lastIndex + 1, pinned.length);

  if (normal.length === 1) {
    if (spare) await setSuccessor(normal[0], spare.id);
    await clearSuccessors(allNormal.filter((t) => t !== normal[0]), spare, pinned);
  } else {
    await clearSuccessors(allNormal, spare, pinned);
  }
}

/**
 * Fallback: Kein normaler Tab sichtbar (Firefox hat den Reserve-Tab nicht
 * genommen, oder es gab noch keinen). Reserve-Tab einblenden bzw. neuen Tab
 * öffnen.
 */
async function recoverLastNormalTab(windowId, tabs, pinned, spares) {
  const wokenTab = tabs.find((t) => t.active && t.pinned);
  // Ist gerade ein versteckter Tab wie Firefox View aktiv, nicht wegspringen.
  const viewingHidden = tabs.some(
    (t) => t.active && t.hidden && !spares.some((s) => s.id === t.id),
  );

  const [spare, ...extra] = spares;
  await removeTabs(extra);

  let done = false;
  if (spare) {
    try {
      await unmarkSpare(spare.id);
      await browser.tabs.show(spare.id);
      if (!viewingHidden) await browser.tabs.update(spare.id, { active: true });
      lastSpareCreate.delete(windowId);
      done = true;
    } catch {
      // dann eben neuen Tab öffnen
    }
  }
  if (!done) {
    await browser.tabs.create({
      windowId,
      active: !viewingHidden,
      index: pinned.length, // direkt hinter den angepinnten Tabs
    });
  }

  // Hat Firefox einen schlafenden angepinnten Tab aktiviert: wieder
  // schlafen legen.
  if (wokenTab && (wokenTab.discarded || wokenTab.status === "loading")) {
    try {
      await browser.tabs.discard(wokenTab.id);
    } catch {
      // egal
    }
  }
}

/** Genau einen versteckten, wachen Reserve-Tab pro Fenster sicherstellen. */
async function ensureSpare(windowId, spares, endIndex, homeIndex) {
  const [spare, ...extra] = spares;
  await removeTabs(extra);
  if (spare) {
    await moveSpareHome(spare, homeIndex);
    await keepAwake(spare);
    return spare;
  }

  const last = lastSpareCreate.get(windowId) ?? 0;
  const wait = last + SPARE_COOLDOWN_MS - Date.now();
  if (wait > 0) {
    // Schutz gegen Endlosschleifen; später erneut versuchen.
    setTimeout(() => schedule(windowId), wait + 50);
    return null;
  }
  lastSpareCreate.set(windowId, Date.now());

  let tab;
  try {
    // Ohne URL: Firefox öffnet seinen normalen neuen Tab (wie Strg+T).
    // Ganz ans Ende, damit er beim kurzen Auftauchen vor dem Verstecken
    // keine anderen Tabs in der Tableiste verschiebt.
    tab = await browser.tabs.create({ windowId, active: false, index: endIndex });
  } catch (err) {
    console.error("Keep Normal Tab: Reserve-Tab nicht erstellt:", err);
    return null;
  }
  await markSpare(tab.id);
  if (!(await hideTab(tab.id))) {
    // Verstecken nicht möglich: Tab wieder schließen, damit kein leerer
    // Tab herumsteht.
    await removeTabs([tab]);
    console.error("Keep Normal Tab: Reserve-Tab nicht versteckt.");
    return null;
  }
  // Erst jetzt, versteckt und damit unsichtbar, an seinen Platz schieben.
  await moveSpareHome(tab, homeIndex);
  await keepAwake(tab);
  return { ...tab, hidden: true };
}

/**
 * Der Reserve-Tab wohnt direkt hinter den angepinnten Tabs, also ÜBER allen
 * normalen Tabs. Wird der letzte normale Tab geschlossen, erscheint der
 * Reserve-Tab dadurch oberhalb des wegklappenden Tabs und bleibt still
 * stehen – genau wie beim Firefox-Standard, der auf den oberen Nachbarn
 * wechselt. Lag er darunter, rutschte er sichtbar nach oben, sobald der
 * geschlossene Tab weggeklappt war. Versteckte Tabs zu verschieben ist
 * unsichtbar.
 */
async function moveSpareHome(spare, homeIndex) {
  if (spare.index === homeIndex) return;
  try {
    await browser.tabs.move(spare.id, { index: homeIndex });
  } catch {
    // egal
  }
}

/** Reserve-Tab darf nie schlafen. */
async function keepAwake(tab) {
  if (tab.autoDiscardable !== false) {
    try {
      await browser.tabs.update(tab.id, { autoDiscardable: false });
    } catch {
      // egal
    }
  }
  if (tab.discarded) {
    try {
      await browser.tabs.reload(tab.id);
    } catch {
      // Lässt er sich nicht neu laden, durch einen frischen ersetzen.
      await removeTabs([tab]);
    }
  }
}

async function hideTab(tabId) {
  try {
    await browser.tabs.hide(tabId);
    return true;
  } catch {
    return false;
  }
}

async function setSuccessor(lastNormal, successorId) {
  if (lastNormal.successorTabId !== successorId) {
    await updateSuccessor(lastNormal.id, successorId);
  }
}

/** Eigene Nachfolger-Einträge (auf Reserve-Tab oder angepinnte) entfernen. */
async function clearSuccessors(tabs, spare, pinned) {
  const ours = new Set(pinned.map((t) => t.id));
  if (spare) ours.add(spare.id);
  for (const t of tabs) {
    if (ours.has(t.successorTabId)) await updateSuccessor(t.id, TAB_ID_NONE);
  }
}

async function updateSuccessor(tabId, successorTabId) {
  try {
    await browser.tabs.update(tabId, { successorTabId });
  } catch {
    // Tab inzwischen geschlossen o. Ä. – egal.
  }
}

async function removeTabs(tabs) {
  if (tabs.length === 0) return;
  tabs.forEach((t) => spareCache.delete(t.id));
  try {
    await browser.tabs.remove(tabs.map((t) => t.id));
  } catch {
    // egal
  }
}

// ---------------------------------------------------------------------------
// Events

browser.tabs.onRemoved.addListener((tabId, removeInfo) => {
  spareCache.delete(tabId);
  if (removeInfo.isWindowClosing) return;
  removedTabIds.add(tabId);
  setTimeout(() => removedTabIds.delete(tabId), 5000);
  schedule(removeInfo.windowId);
});

browser.tabs.onCreated.addListener((tab) => schedule(tab.windowId));
browser.tabs.onActivated.addListener((info) => schedule(info.windowId));
browser.tabs.onAttached.addListener((tabId, info) => schedule(info.newWindowId));
browser.tabs.onMoved.addListener((tabId, info) => schedule(info.windowId));
browser.tabs.onDetached.addListener((tabId, info) => schedule(info.oldWindowId));

browser.tabs.onUpdated.addListener((tabId, changeInfo, tab) => schedule(tab.windowId), {
  properties: ["pinned", "hidden", "discarded"],
});

browser.windows.onRemoved.addListener((windowId) => {
  queues.delete(windowId);
  lastSpareCreate.delete(windowId);
});

// Beim Start (und jedem Aufwachen der Event-Page) alle Fenster abgleichen.
browser.windows.getAll().then((windows) => {
  for (const w of windows) schedule(w.id);
});
