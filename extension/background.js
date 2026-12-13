"use strict";

/*
 * Keep Normal Tab – EXPERIMENT: versteckter Hilfstab
 *
 * 1. Wenn in einem Fenster nach dem Schließen eines Tabs nur noch angepinnte
 *    Tabs übrig sind, wird sofort ein neuer, leerer normaler Tab direkt hinter
 *    den angepinnten Tabs geöffnet und aktiviert.
 *
 * 2. Aufblitzen minimieren: In jedem Fenster mit angepinnten Tabs hält die
 *    Erweiterung einen versteckten Hilfstab (leere Seite, tabs.hide). Ist nur
 *    noch ein normaler Tab übrig, wird der Hilfstab per successorTabId als
 *    sein Nachfolger gesetzt. Beim Schließen springt Firefox (hoffentlich)
 *    kurz auf die leere Hilfsseite statt auf einen angepinnten Tab; danach
 *    wird der neue Tab geöffnet und der Hilfstab wieder versteckt.
 *
 *    Fallback, falls Firefox den Hilfstab nicht als Nachfolger nimmt: Ein
 *    dabei aufgeweckter schlafender angepinnter Tab wird wieder schlafen
 *    gelegt.
 *
 * Race-Condition-Schutz: Pro Fenster werden alle Prüfungen über eine
 * Promise-Kette serialisiert.
 *
 * Der Code ist zustandslos (bis auf kurzlebige Hilfsdaten), damit es keine
 * Rolle spielt, wenn Firefox die Event-Page zwischendurch beendet. Der
 * Hilfstab wird an seiner URL erkannt.
 */

const TAB_ID_NONE = browser.tabs.TAB_ID_NONE ?? -1;
const HELPER_URL = browser.runtime.getURL("helper.html");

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
    if (queues.get(windowId) === next) queues.delete(windowId);
  });
  return next;
}

function schedule(windowId) {
  if (windowId == null || windowId === browser.windows.WINDOW_ID_NONE) return;
  enqueue(windowId, () => syncWindow(windowId));
}

/**
 * IDs selbst erstellter Hilfstabs. Direkt nach dem Erstellen meldet Firefox
 * als URL oft noch about:blank; ohne diese Liste würde der Hilfstab nicht
 * erkannt und immer wieder neu erstellt.
 * @type {Set<number>}
 */
const helperIds = new Set();

/** Zusätzliche Sicherung gegen Endlosschleifen: windowId -> Zeitpunkt. */
const lastHelperCreate = new Map();
const HELPER_COOLDOWN_MS = 5000;

const isHelper = (t) => t.url === HELPER_URL || helperIds.has(t.id);

async function syncWindow(windowId) {
  let tabs;
  try {
    tabs = await browser.tabs.query({ windowId });
  } catch {
    return; // Fenster existiert nicht mehr.
  }
  tabs = tabs.filter((t) => !removedTabIds.has(t.id));
  if (tabs.length === 0) return;

  const helpers = tabs.filter(isHelper);
  const real = tabs.filter((t) => !isHelper(t));
  const pinned = real.filter((t) => t.pinned);
  const normal = real.filter((t) => !t.pinned);

  if (pinned.length === 0) {
    // Standardverhalten von Firefox; Hilfstabs werden hier nicht gebraucht.
    // (Nicht entfernen, solange der Hilfstab der einzige Tab ist – sonst
    // würde das Fenster geschlossen.)
    if (normal.length > 0) await removeTabs(helpers.filter((t) => !t.active));
    return;
  }

  if (normal.length === 0) {
    await replaceLastNormalTab(windowId, tabs, pinned, helpers);
    return;
  }

  const helper = await ensureHelper(windowId, helpers);

  if (normal.length === 1) {
    if (helper) await setSuccessor(normal[0], helper.id);
  } else {
    await clearSuccessors(normal, helper, pinned);
  }
}

/** Nur noch angepinnte Tabs (+ Hilfstab): neuen normalen Tab öffnen. */
async function replaceLastNormalTab(windowId, tabs, pinned, helpers) {
  const wokenTab = tabs.find((t) => t.active && t.pinned);

  await browser.tabs.create({
    windowId,
    active: true,
    index: pinned.length, // direkt hinter den angepinnten Tabs
  });

  // Hilfstab(s) wieder verstecken, falls Firefox sie beim Aktivieren
  // eingeblendet hat; Duplikate entfernen.
  const [keep, ...extra] = helpers;
  await removeTabs(extra);
  if (keep) await hide(keep.id);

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

/** Genau einen versteckten Hilfstab pro Fenster sicherstellen. */
async function ensureHelper(windowId, helpers) {
  let [helper, ...extra] = helpers;
  await removeTabs(extra);

  if (!helper) {
    const last = lastHelperCreate.get(windowId) ?? 0;
    if (Date.now() - last < HELPER_COOLDOWN_MS) return null;
    lastHelperCreate.set(windowId, Date.now());
    try {
      helper = await browser.tabs.create({
        windowId,
        url: HELPER_URL,
        active: false,
      });
      helperIds.add(helper.id);
    } catch (err) {
      console.error("Keep Normal Tab: Hilfstab nicht erstellt:", err);
      return null;
    }
  }
  if (!helper.hidden && !helper.active) await hide(helper.id);
  return helper;
}

async function setSuccessor(lastNormal, successorId) {
  if (lastNormal.successorTabId !== successorId) {
    await updateSuccessor(lastNormal.id, successorId);
  }
}

/** Mehrere normale Tabs: eigene Nachfolger-Einträge wieder entfernen. */
async function clearSuccessors(normal, helper, pinned) {
  const ours = new Set(pinned.map((t) => t.id));
  if (helper) ours.add(helper.id);
  for (const t of normal) {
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

async function hide(tabId) {
  try {
    await browser.tabs.hide(tabId);
  } catch {
    // egal
  }
}

async function removeTabs(tabs) {
  if (tabs.length === 0) return;
  try {
    await browser.tabs.remove(tabs.map((t) => t.id));
  } catch {
    // egal
  }
}

browser.tabs.onRemoved.addListener((tabId, removeInfo) => {
  if (removeInfo.isWindowClosing) return;
  removedTabIds.add(tabId);
  setTimeout(() => removedTabIds.delete(tabId), 5000);
  helperIds.delete(tabId);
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
  lastHelperCreate.delete(windowId);
});

// Beim Start (und jedem Aufwachen der Event-Page) alle Fenster abgleichen.
browser.windows.getAll().then((windows) => {
  for (const w of windows) schedule(w.id);
});
