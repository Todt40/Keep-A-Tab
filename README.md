# Keep Normal Tab

<img src="extension/icons/icon.svg" width="64" align="right" alt="">

A Firefox extension that recreates the behavior of "Don't Close Last Tab":

When a window has pinned tabs and you close the last **normal** tab, Firefox doesn't switch to a pinned tab. A new, empty normal tab becomes active instead, so there is always at least one normal tab open.

- Works per window, including multiple windows.
- Does nothing when the whole window is closed.
- Closing several tabs at once still results in exactly **one** new tab.
- Without pinned tabs, Firefox behaves as usual.
- Hidden tabs such as Firefox View (`about:firefoxview`) don't count as normal tabs.
- Works in private windows if you allow the extension there (`about:addons` → Keep Normal Tab → "Run in Private Windows").

## How it works

In every window with pinned tabs, the extension keeps a hidden **spare tab**: a regular new tab, just like Ctrl+T opens it (including a custom new tab page), hidden with `tabs.hide` and fully loaded. When only one normal tab is left, the spare becomes its successor via `successorTabId`. On close, Firefox reveals the spare, so it *is* the new tab. There's a single switch, just like closing any other tab, and no pinned tab flashes up. The extension then creates the next spare in the background.

- **Position:** The spare sits right after the pinned tabs, above all normal tabs. When the last normal tab closes, the spare appears above it and stays put while the closed tab collapses.
- **Recognition:** The spare is marked with `sessions.setTabValue`. The marker belongs to the tab, not its URL, and survives browser restarts, so any new tab page works. Hidden tabs of other extensions are left alone.
- **Never sleeps:** The spare is excluded from automatic unloading (`autoDiscardable: false`). If it gets unloaded anyway, e.g. after a restart or by another extension, it is reloaded right away.
- **Fallback:** If there is no spare, a new tab is opened instead, and a pinned tab that Firefox woke up is put back to sleep.

### Limitations

- A new spare is briefly visible at the bottom of the tab strip before it can be hidden, because the WebExtensions API can't create hidden tabs.
- Each spare is a loaded new tab page and uses some memory (one per window with pinned tabs). It shows up as "New Tab" in "List all tabs". It can't be renamed, because extensions may not change the title of Firefox's internal pages.
- If you disable or remove the extension, Firefox shows the spare tabs again; close them once by hand.

### Permissions

- `tabs`: query tabs.
- `tabHide`: hide the spare tab. Firefox shows a notice the first time.
- `sessions`: mark the spare tab.

## Development

```sh
npm install
npm run lint    # web-ext lint
npm run build   # creates dist/keep_normal_tab-<version>.zip
npm start       # web-ext run: starts Firefox with the extension loaded temporarily
```

Without `web-ext`: `about:debugging` → "This Firefox" → "Load Temporary Add-on…" → pick `extension/manifest.json`. It stays loaded until Firefox restarts.

Manifest V3 with `background.scripts` (an event page in Firefox). Requires Firefox 142 or later because of `data_collection_permissions`, which AMO requires for new submissions.

## Permanent installation (unlisted signing)

Release builds of Firefox only install signed extensions. Signing as "unlisted" gives you a signed `.xpi` that isn't publicly listed on AMO.

1. Sign in at <https://addons.mozilla.org> with a Firefox account.
2. Create API credentials at <https://addons.mozilla.org/developers/addon/api/key/> → "Generate new credentials". You get a **JWT issuer** (e.g. `user:12345:67`) and a **JWT secret**. Never commit the secret.
3. Sign (PowerShell):
   ```powershell
   $env:WEB_EXT_API_KEY = "user:12345:67"
   $env:WEB_EXT_API_SECRET = "<your secret>"
   npm run sign
   ```
   Or directly: `npx web-ext sign --source-dir extension --channel=unlisted --api-key=... --api-secret=...`
4. AMO reviews the extension automatically, usually within a few minutes. The signed `.xpi` is then in `dist/`.
5. Install it by dragging the `.xpi` into Firefox, or via `about:addons` → gear icon → "Install Add-on From File…".
6. For updates, bump `version` in `extension/manifest.json` and repeat step 3. AMO rejects versions that were uploaded before.

## Manual test cases

| Setup | Action | Expected |
|---|---|---|
| 2 pinned + 1 normal tab | close the normal tab | a new empty normal tab is active |
| 2 pinned + 3 normal tabs | select all 3 normal tabs (Ctrl+click) and close them | exactly one new tab |
| no pinned tabs | close tabs | default Firefox behavior |
| any | close the whole window | no error, no new window |
| pinned tabs + Firefox View open | close the last normal tab | a new tab anyway |
| pinned + 1 normal tab | open "List all tabs" | exactly one hidden "New Tab" per window |
