"use strict";

/*
 * Keeps a hidden, preloaded "spare" new tab in every window that has pinned
 * tabs. When only one normal tab is left, the spare becomes its successor, so
 * closing it reveals the spare instead of switching to a pinned tab.
 */

const TAB_ID_NONE = browser.tabs.TAB_ID_NONE ?? -1;
const SPARE_KEY = "keepNormalTabSpare"; // sessions tab value marking our spare
const SPARE_COOLDOWN_MS = 3000; // guards against creating spares in a loop

const ignore = () => {};

const queues = new Map(); // windowId -> promise chain, serializes work per window
const lastSpareCreate = new Map(); // windowId -> timestamp
const spareCache = new Map(); // tabId -> boolean

// tabs.query inside tabs.onRemoved may still return the closed tab.
const removedTabIds = new Set();

const DEFAULT_SETTINGS = { keepNormalTab: true, closeDuplicateNewTabs: false };
let settings = { ...DEFAULT_SETTINGS };
const settingsLoaded = browser.storage.local
  .get(DEFAULT_SETTINGS)
  .then((stored) => (settings = stored))
  .catch(ignore);

const NEW_TAB_URLS = new Set(["about:newtab", "about:home", "about:privatebrowsing"]);
let customNewTabUrl = null; // a new tab page provided by another extension

async function isSpare(tab) {
  if (tab.pinned) return false;
  if (!spareCache.has(tab.id)) {
    const value = await browser.sessions.getTabValue(tab.id, SPARE_KEY).catch(ignore);
    spareCache.set(tab.id, value === true);
  }
  return spareCache.get(tab.id);
}

function markSpare(tabId) {
  spareCache.set(tabId, true);
  return browser.sessions.setTabValue(tabId, SPARE_KEY, true).catch(ignore);
}

function unmarkSpare(tabId) {
  spareCache.set(tabId, false);
  return browser.sessions.removeTabValue(tabId, SPARE_KEY).catch(ignore);
}

function schedule(windowId) {
  if (windowId == null || windowId === browser.windows.WINDOW_ID_NONE) return;
  const next = (queues.get(windowId) || settingsLoaded)
    .then(() => syncWindow(windowId))
    .catch((err) => console.error("Keep A Tab:", err));
  queues.set(windowId, next);
  next.then(() => {
    if (queues.get(windowId) === next) queues.delete(windowId);
  });
}

async function syncWindow(windowId) {
  let tabs = await browser.tabs.query({ windowId }).catch(ignore);
  if (!tabs?.length) return;

  // Include tabs that are still animating closed, otherwise a new spare would
  // be inserted above the tab that was just revealed.
  const lastIndex = Math.max(...tabs.map((t) => t.index));
  tabs = tabs.filter((t) => !removedTabIds.has(t.id));
  if (tabs.length === 0) return;

  const spares = [];
  for (const t of tabs) {
    if (!(await isSpare(t))) continue;
    if (t.hidden) {
      spares.push(t);
    } else if (t.active) {
      // Firefox revealed it as successor: it is a regular tab now.
      await unmarkSpare(t.id);
      lastSpareCreate.delete(windowId);
    } else {
      // Restored visible after a browser restart.
      await hideTab(t.id);
      spares.push({ ...t, hidden: true });
    }
  }

  const spareUrl = spares.find((s) => s.url?.startsWith("moz-extension:"))?.url;
  if (spareUrl) customNewTabUrl = spareUrl;

  let others = tabs.filter((t) => !spares.some((s) => s.id === t.id));
  if (settings.closeDuplicateNewTabs) {
    const closed = await closeDuplicateNewTabs(others);
    others = others.filter((t) => !closed.includes(t));
  }
  const pinned = others.filter((t) => t.pinned);
  const allNormal = others.filter((t) => !t.pinned);
  // Hidden tabs (Firefox View, other extensions) are not in the tab strip.
  const normal = allNormal.filter((t) => !t.hidden);

  if (!settings.keepNormalTab || pinned.length === 0) {
    // Only remove spares if that doesn't empty (and thereby close) the window.
    if (pinned.length + normal.length > 0) await removeTabs(spares);
    await clearSuccessors(allNormal, spares, pinned);
    return;
  }

  if (normal.length === 0) {
    await recoverLastNormalTab(windowId, tabs, pinned, spares);
    return;
  }

  const spare = await ensureSpare(windowId, spares, lastIndex + 1, pinned.length);

  if (normal.length === 1) {
    if (spare && normal[0].successorTabId !== spare.id) {
      await setSuccessor(normal[0].id, spare.id);
    }
    await clearSuccessors(allNormal.filter((t) => t !== normal[0]), [spare], pinned);
  } else {
    await clearSuccessors(allNormal, [spare], pinned);
  }
}

// Keeps one empty new tab per window: the active one, otherwise the most
// recently used. The active tab is never closed, since its address bar may
// hold text the user is typing. Neither is a loading tab: until the entered
// page responds, its URL is still that of the new tab page.
async function closeDuplicateNewTabs(tabs) {
  const empty = tabs.filter(
    (t) =>
      !t.pinned &&
      !t.hidden &&
      t.status !== "loading" &&
      (NEW_TAB_URLS.has(t.url) || (customNewTabUrl && t.url === customNewTabUrl)),
  );
  if (empty.length < 2) return [];
  const keep = empty.find((t) => t.active) ?? empty.reduce((a, b) => (b.lastAccessed > a.lastAccessed ? b : a));
  const close = empty.filter((t) => t !== keep && !t.active);
  await removeTabs(close);
  return close;
}

// Fallback when only pinned tabs are visible: reveal the spare or open a tab.
async function recoverLastNormalTab(windowId, tabs, pinned, spares) {
  const wokenTab = tabs.find((t) => t.active && t.pinned);
  // Don't pull the user out of Firefox View.
  const viewingHidden = tabs.some(
    (t) => t.active && t.hidden && !spares.some((s) => s.id === t.id),
  );

  const [spare, ...extra] = spares;
  await removeTabs(extra);

  let revealed = false;
  if (spare) {
    try {
      await unmarkSpare(spare.id);
      await browser.tabs.show(spare.id);
      if (!viewingHidden) await browser.tabs.update(spare.id, { active: true });
      lastSpareCreate.delete(windowId);
      revealed = true;
    } catch {
      // fall through and open a new tab
    }
  }
  if (!revealed) {
    await browser.tabs.create({ windowId, active: !viewingHidden, index: pinned.length });
  }

  // Put a pinned tab that Firefox woke up back to sleep.
  if (wokenTab && (wokenTab.discarded || wokenTab.status === "loading")) {
    await browser.tabs.discard(wokenTab.id).catch(ignore);
  }
}

async function ensureSpare(windowId, spares, endIndex, homeIndex) {
  const [spare, ...extra] = spares;
  await removeTabs(extra);
  if (spare) {
    await moveTo(spare, homeIndex);
    await keepAwake(spare);
    return spare;
  }

  const wait = (lastSpareCreate.get(windowId) ?? 0) + SPARE_COOLDOWN_MS - Date.now();
  if (wait > 0) {
    setTimeout(() => schedule(windowId), wait + 50);
    return null;
  }
  lastSpareCreate.set(windowId, Date.now());

  // A tab can't be created hidden, so it is briefly visible: create it at the
  // end where it doesn't shift other tabs, and move it only once hidden.
  // Without a URL Firefox opens its regular new tab page.
  const tab = await browser.tabs
    .create({ windowId, active: false, index: endIndex })
    .catch((err) => console.error("Keep A Tab: could not create spare:", err));
  if (!tab) return null;

  await markSpare(tab.id);
  if (!(await hideTab(tab.id))) {
    await removeTabs([tab]);
    return null;
  }
  // Right after the pinned tabs, i.e. above the last normal tab: when that tab
  // closes, the spare appears above it and stays put while it collapses.
  await moveTo(tab, homeIndex);
  await keepAwake(tab);
  return { ...tab, hidden: true };
}

async function moveTo(tab, index) {
  if (tab.index !== index) await browser.tabs.move(tab.id, { index }).catch(ignore);
}

async function keepAwake(tab) {
  if (tab.autoDiscardable !== false) {
    await browser.tabs.update(tab.id, { autoDiscardable: false }).catch(ignore);
  }
  if (tab.discarded) {
    await browser.tabs.reload(tab.id).catch(() => removeTabs([tab]));
  }
}

function hideTab(tabId) {
  return browser.tabs.hide(tabId).then(() => true, () => false);
}

function setSuccessor(tabId, successorTabId) {
  return browser.tabs.update(tabId, { successorTabId }).catch(ignore);
}

// Remove successors that point at our spares or at pinned tabs.
async function clearSuccessors(tabs, spares, pinned) {
  const ours = new Set([...pinned, ...spares].filter(Boolean).map((t) => t.id));
  for (const t of tabs) {
    if (ours.has(t.successorTabId)) await setSuccessor(t.id, TAB_ID_NONE);
  }
}

async function removeTabs(tabs) {
  if (tabs.length === 0) return;
  tabs.forEach((t) => spareCache.delete(t.id));
  await browser.tabs.remove(tabs.map((t) => t.id)).catch(ignore);
}

browser.tabs.onRemoved.addListener((tabId, info) => {
  spareCache.delete(tabId);
  if (info.isWindowClosing) return;
  removedTabIds.add(tabId);
  setTimeout(() => removedTabIds.delete(tabId), 5000);
  schedule(info.windowId);
});
browser.tabs.onCreated.addListener((tab) => schedule(tab.windowId));
browser.tabs.onActivated.addListener((info) => schedule(info.windowId));
browser.tabs.onMoved.addListener((tabId, info) => schedule(info.windowId));
browser.tabs.onAttached.addListener((tabId, info) => schedule(info.newWindowId));
browser.tabs.onDetached.addListener((tabId, info) => schedule(info.oldWindowId));
browser.tabs.onUpdated.addListener(
  (tabId, changeInfo, tab) => {
    // URL and status only matter for finding duplicate new tabs.
    if ((changeInfo.url || changeInfo.status) && !settings.closeDuplicateNewTabs) return;
    schedule(tab.windowId);
  },
  { properties: ["pinned", "hidden", "discarded", "status", "url"] },
);
browser.windows.onRemoved.addListener((windowId) => {
  queues.delete(windowId);
  lastSpareCreate.delete(windowId);
});

browser.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  for (const [key, { newValue }] of Object.entries(changes)) {
    settings[key] = newValue ?? DEFAULT_SETTINGS[key];
  }
  scheduleAll();
});

// Let the user choose the features right after installing.
browser.runtime.onInstalled.addListener(({ reason }) => {
  if (reason === "install") browser.tabs.create({ url: "options.html?welcome" });
});

function scheduleAll() {
  browser.windows.getAll().then((windows) => windows.forEach((w) => schedule(w.id)));
}

// Runs on startup and whenever the event page wakes up.
scheduleAll();
