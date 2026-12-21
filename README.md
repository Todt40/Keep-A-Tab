# Keep A Tab

<img src="extension/icons/icon.svg" width="72" align="right" alt="Keep A Tab icon">

A Firefox extension that always keeps a normal (unpinned) tab open, similar to the old "Don't Close Last Tab" extension.

When a window has pinned tabs and you close the last **normal** tab, Firefox switches to one of the pinned tabs. With this extension, a new, empty tab takes its place instead, without a pinned tab flashing up.

## Features

Both features can be turned on or off by clicking Keep A Tab in the extensions menu (puzzle icon) or in the add-on's settings (`about:addons`). After installing, a welcome page asks which ones you want.

- **Keep a normal tab open** (on by default): the behavior described above.
- **Close duplicate empty new tabs** (off by default): keeps only one empty new tab per window. The active tab is never closed.

Details:

- Works per window, including multiple windows and private windows (if allowed in `about:addons`).
- Closing several tabs at once still results in exactly one new tab.
- Closing a whole window works as usual.
- Without pinned tabs, Firefox behaves exactly as before.
- Respects your new tab page, including custom ones.
- Hidden tabs such as Firefox View don't count as normal tabs.

## How it works

In every window with pinned tabs, the extension keeps a hidden, fully loaded **spare tab**: a regular new tab, just like Ctrl+T opens it. When only one normal tab is left, the spare is set as its successor (`successorTabId`). When you close that tab, Firefox reveals the spare, so the switch looks exactly like closing any other tab. A new spare is then prepared in the background.

The spare is marked with `sessions.setTabValue`, so it is recognized after a browser restart. It is excluded from automatic tab unloading and reloaded if it gets unloaded anyway.

## Limitations

- When a new spare is prepared, it is visible at the bottom of the tab strip for a moment, because the WebExtensions API can't create hidden tabs directly.
- Each spare is a loaded new tab page and uses some memory (one per window with pinned tabs). It appears as "New Tab" in "List all tabs" and can't be renamed.
- "Close duplicate empty new tabs" recognizes Firefox's own new tab page and new tab pages provided by other extensions, but not new tabs that redirect to a regular website.
- If you disable or remove the extension, Firefox shows the hidden spare tabs again. Close them once by hand.

## Permissions

| Permission | Why |
|---|---|
| `tabs` | Read the tabs of a window. |
| `tabHide` | Hide the spare tab. Firefox shows a notice the first time. |
| `sessions` | Mark the spare tab so it's recognized after a restart. |
| `storage` | Save the settings. |

The extension doesn't collect or send any data.

## Development

Requires Node.js and Firefox 142 or later.

```sh
npm install
npm start       # starts Firefox with the extension loaded temporarily
npm run lint    # web-ext lint
npm run build   # creates dist/keep_a_tab-<version>.zip
```

Without `web-ext`: open `about:debugging` → "This Firefox" → "Load Temporary Add-on…" and pick `extension/manifest.json`. It stays loaded until Firefox restarts.

The extension uses Manifest V3 with an event page (`background.scripts`). The logic is in [`extension/background.js`](extension/background.js), the settings page (also used as the toolbar popup and the welcome page) in [`extension/options.html`](extension/options.html).

### Manual test cases

| Setup | Action | Expected |
|---|---|---|
| 2 pinned + 1 normal tab | close the normal tab | a new empty tab is active, no pinned tab flashes |
| 2 pinned + 3 normal tabs | select all 3 normal tabs (Ctrl+click) and close them | exactly one new tab |
| no pinned tabs | close tabs | default Firefox behavior |
| any | close the whole window | no error, no new window |
| pinned tabs + Firefox View open | close the last normal tab | a new tab anyway |
| pinned + 1 normal tab | open "List all tabs" | exactly one hidden "New Tab" per window |
| "Close duplicate empty new tabs" on | open several new tabs, switch to another tab | only one empty new tab remains |
| "Close duplicate empty new tabs" on | enter a slow URL in a new tab, open another new tab while it loads | the loading tab stays open |
| "Keep a normal tab open" off | close the last normal tab | default Firefox behavior, the hidden tab is gone |
| fresh install | install the add-on | welcome page with both options opens |
| any | click Keep A Tab in the extensions menu | compact popup with both options |

## License

[MIT](LICENSE) © Timo Schymczyk
