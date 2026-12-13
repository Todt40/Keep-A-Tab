"use strict";

/*
 * Keep Normal Tab – EXPERIMENT: versteckter Reserve-Tab
 *
 * Ziel: Wird in einem Fenster mit angepinnten Tabs der letzte normale Tab
 * geschlossen, soll stattdessen ein neuer, leerer normaler Tab aktiv werden –
 * ohne dass kurz ein angepinnter Tab aufblitzt.
 *
 * Ablauf:
 *  - In jedem Fenster mit angepinnten Tabs hält die Erweiterung einen
 *    versteckten "Reserve-Tab": einen ganz normalen neuen Tab (Startseite),
 *    der per tabs.hide ausgeblendet ist und fertig geladen bereitliegt.
 *  - Ist nur noch ein normaler Tab sichtbar, wird der Reserve-Tab per
 *    successorTabId als dessen Nachfolger gesetzt.
 *  - Beim Schließen blendet Firefox den Reserve-Tab ein und aktiviert ihn.
 *    Er IST damit der neue Tab – es gibt nur einen einzigen Wechsel.
 *  - Danach legt die Erweiterung im Hintergrund einen neuen Reserve-Tab an.
 *
 * Fallbacks:
 *  - Nimmt Firefox den Reserve-Tab nicht als Nachfolger, wird er (oder, falls
 *    keiner da ist, ein neuer Tab) aktiviert, und ein dabei geweckter
 *    schlafender angepinnter Tab wird wieder schlafen gelegt.
 *
 * Erkennung der Reserve-Tabs: Ihre IDs werden in storage.session gespeichert
 * (überlebt das Beenden der Event-Page). Zusätzlich gilt jeder versteckte,
 * nicht angepinnte Tab mit einer Startseiten-URL als Reserve-Tab (z. B. nach
 * einem Browser-Neustart, wenn sich die Tab-IDs geändert haben).
 *
 * Race-Condition-Schutz: Pro Fenster werden alle Prüfungen über eine
 * Promise-Kette serialisiert.
 */

const TAB_ID_NONE = browser.tabs.TAB_ID_NONE ?? -1;

/** Hilfsseite einer früheren Experiment-Version; wird aufgeräumt. */
const LEGACY_HELPER_URL = browser.runtime.getURL("helper.html");

/** URLs, die ein frisch geöffneter neuer Tab haben kann. */
const NEWTAB_URLS = new Set([
  "about:newtab",
  "about:home",
  "about:blank",
  "about:privatebrowsing",
]);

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
// Reserve-Tab-IDs (in storage.session gesichert)

/** @type {Set<number>} */
const spareIds = new Set();

const spareIdsLoaded = browser.storage.session
  .get("spareIds")
  .then(({ spareIds: ids }) => (ids || []).forEach((id) => spareIds.add(id)))
  .catch(() => {});

function saveSpareIds() {
  browser.storage.session.set({ spareIds: [...spareIds] }).catch(() => {});
}

function addSpareId(id) {
  spareIds.add(id);
  saveSpareIds();
}

function forgetSpareId(id) {
  if (spareIds.delete(id)) saveSpareIds();
}

const isLegacyHelper = (t) => t.url === LEGACY_HELPER_URL;

const isSpare = (t) =>
  !t.pinned &&
  t.hidden &&
  (spareIds.has(t.id) || NEWTAB_URLS.has(t.url));

// ---------------------------------------------------------------------------

function enqueue(windowId, task) {
  const prev = queues.get(windowId) || spareIdsLoaded;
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
  tabs = tabs.filter((t) => !removedTabIds.has(t.id));
  if (tabs.length === 0) return;

  // Hilfstabs der alten Experiment-Version entfernen.
  const legacy = tabs.filter((t) => isLegacyHelper(t) && !t.active);
  if (legacy.length > 0 && legacy.length < tabs.length) {
    await removeTabs(legacy);
    tabs = tabs.filter((t) => !legacy.includes(t));
  }

  // Ein sichtbar gewordener Reserve-Tab ist jetzt ein ganz normaler Tab.
  // Er wurde regulär verbraucht, also darf sofort ein neuer erstellt werden.
  for (const t of tabs) {
    if (spareIds.has(t.id) && !t.hidden) {
      forgetSpareId(t.id);
      lastSpareCreate.delete(windowId);
    }
  }

  const spares = tabs.filter(isSpare);
  const real = tabs.filter((t) => !isSpare(t));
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

  const spare = await ensureSpare(windowId, spares);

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
  const viewingHidden = tabs.some((t) => t.active && t.hidden && !isSpare(t));

  const [spare, ...extra] = spares;
  await removeTabs(extra);

  let done = false;
  if (spare) {
    try {
      await browser.tabs.show(spare.id);
      if (!viewingHidden) await browser.tabs.update(spare.id, { active: true });
      forgetSpareId(spare.id);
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

/** Genau einen versteckten Reserve-Tab pro Fenster sicherstellen. */
async function ensureSpare(windowId, spares) {
  const [spare, ...extra] = spares;
  await removeTabs(extra);
  if (spare) return spare;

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
    // Ohne URL: Firefox öffnet seinen normalen neuen Tab (Startseite).
    tab = await browser.tabs.create({ windowId, active: false });
  } catch (err) {
    console.error("Keep Normal Tab: Reserve-Tab nicht erstellt:", err);
    return null;
  }
  addSpareId(tab.id);
  try {
    await browser.tabs.hide(tab.id);
  } catch (err) {
    // Verstecken nicht möglich: Tab wieder schließen, damit kein leerer
    // Tab herumsteht.
    forgetSpareId(tab.id);
    await removeTabs([tab]);
    console.error("Keep Normal Tab: Reserve-Tab nicht versteckt:", err);
    return null;
  }
  return { ...tab, hidden: true };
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
  tabs.forEach((t) => forgetSpareId(t.id));
  try {
    await browser.tabs.remove(tabs.map((t) => t.id));
  } catch {
    // egal
  }
}

// ---------------------------------------------------------------------------
// Events

browser.tabs.onRemoved.addListener((tabId, removeInfo) => {
  forgetSpareId(tabId);
  if (removeInfo.isWindowClosing) return;
  removedTabIds.add(tabId);
  setTimeout(() => removedTabIds.delete(tabId), 5000);
  schedule(removeInfo.windowId);
});

browser.tabs.onCreated.addListener((tab) => schedule(tab.windowId));
browser.tabs.onActivated.addListener((info) => schedule(info.windowId));
browser.tabs.onAttached.addListener((tabId, info) => schedule(info.newWindowId));
browser.tabs.onDetached.addListener((tabId, info) => schedule(info.oldWindowId));

browser.tabs.onUpdated.addListener((tabId, changeInfo, tab) => schedule(tab.windowId), {
  properties: ["pinned", "hidden"],
});

browser.windows.onRemoved.addListener((windowId) => {
  queues.delete(windowId);
  lastSpareCreate.delete(windowId);
});

// Beim Start (und jedem Aufwachen der Event-Page) alle Fenster abgleichen.
browser.windows.getAll().then((windows) => {
  for (const w of windows) schedule(w.id);
});
