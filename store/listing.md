# AMO listing: Keep A Tab

Copy these into the Developer Hub when submitting the listed version.
English is the default locale; German can be added under "Manage localizations".

---

## Name

Keep A Tab

## Summary (max. 250 characters)

**EN** (181 characters)

> Always keeps a normal tab open. When you close the last unpinned tab in a window with pinned tabs, a new tab takes its place instead of Firefox switching to one of your pinned tabs.

**DE** (201 characters)

> Hält immer einen normalen Tab offen. Schließt du in einem Fenster mit angepinnten Tabs den letzten normalen Tab, ersetzt ihn ein neuer Tab, statt dass Firefox zu einem deiner angepinnten Tabs wechselt.

## Description

**EN**

```
If you work with pinned tabs, closing your last normal tab makes Firefox jump to one of them. Keep A Tab stops that: a new, empty tab takes its place, and your pinned tabs stay where they are.

FEATURES
• Keep a normal tab open (on by default): closing the last unpinned tab in a window with pinned tabs opens a new tab instead of switching to a pinned tab. No pinned tab flashes up, and sleeping pinned tabs aren't woken up.
• Close duplicate empty new tabs (off by default): keeps only one empty new tab per window. The tab you're currently on is never closed.

Both features can be switched on or off by clicking Keep A Tab in the extensions menu. After installing, a short welcome page lets you pick the features you want.

HOW IT WORKS
In every window with pinned tabs, Keep A Tab keeps one hidden, preloaded new tab. When you close your last normal tab, Firefox shows this hidden tab instead of a pinned one, so the switch looks just like closing any other tab. A new hidden tab is then prepared in the background. It shows up as "New Tab" in "List all tabs".

• Works with multiple windows and in private windows (if allowed).
• Uses your normal new tab page, including custom ones.
• Without pinned tabs, Firefox behaves exactly as before.

PERMISSIONS
• Access browser tabs: to see which tabs are pinned and which are new tabs.
• Hide and show browser tabs: to keep the preloaded new tab hidden.
• Access recently closed tabs: to recognize the hidden tab after a browser restart.

PRIVACY
Keep A Tab doesn't collect or send any data. Only your settings are saved, locally in Firefox. It has no access to the content of web pages.

Open source (MIT): https://github.com/Todt40/Keep-A-Tab
```

**DE**

```
Wer mit angepinnten Tabs arbeitet, kennt das: Schließt man den letzten normalen Tab, springt Firefox zu einem angepinnten Tab. Keep A Tab verhindert das: Ein neuer, leerer Tab nimmt seinen Platz ein, und deine angepinnten Tabs bleiben, wo sie sind.

FUNKTIONEN
• Normalen Tab offen halten (standardmäßig an): Schließt du in einem Fenster mit angepinnten Tabs den letzten normalen Tab, öffnet sich ein neuer Tab, statt dass Firefox zu einem angepinnten Tab wechselt. Kein angepinnter Tab blitzt auf, und schlafende angepinnte Tabs werden nicht geweckt.
• Doppelte leere neue Tabs schließen (standardmäßig aus): Pro Fenster bleibt nur ein leerer neuer Tab offen. Der Tab, auf dem du gerade bist, wird nie geschlossen.

Beide Funktionen lassen sich mit einem Klick auf Keep A Tab im Erweiterungsmenü an- und ausschalten. Nach der Installation fragt eine kurze Willkommensseite, welche Funktionen du möchtest.

SO FUNKTIONIERT ES
In jedem Fenster mit angepinnten Tabs hält Keep A Tab einen versteckten, vorgeladenen neuen Tab bereit. Schließt du den letzten normalen Tab, zeigt Firefox diesen versteckten Tab statt eines angepinnten. Der Wechsel sieht also aus wie beim Schließen jedes anderen Tabs. Im Hintergrund wird danach ein neuer versteckter Tab vorbereitet. Er erscheint unter „Alle Tabs auflisten“ als „Neuer Tab“.

• Funktioniert mit mehreren Fenstern und in privaten Fenstern (wenn erlaubt).
• Nutzt deine normale Seite für neue Tabs, auch eine geänderte.
• Ohne angepinnte Tabs verhält sich Firefox wie gewohnt.

BERECHTIGUNGEN
• Auf Browsertabs zugreifen: um zu erkennen, welche Tabs angepinnt und welche neue Tabs sind.
• Browsertabs ausblenden und anzeigen: um den vorgeladenen neuen Tab versteckt zu halten.
• Auf kürzlich geschlossene Tabs zugreifen: um den versteckten Tab nach einem Neustart wiederzuerkennen.

DATENSCHUTZ
Keep A Tab sammelt und sendet keine Daten. Nur deine Einstellungen werden lokal in Firefox gespeichert. Es hat keinen Zugriff auf den Inhalt von Webseiten.

Open Source (MIT): https://github.com/Todt40/Keep-A-Tab
```

## Other fields

| Field | Value |
|---|---|
| Categories (Firefox) | Tabs |
| Tags | new tab (AMO only offers predefined tags) |
| License | MIT License |
| Icon | `store/icon-128.png` |
| Privacy policy | none needed (no data collection) |
| Homepage | https://github.com/Todt40/Keep-A-Tab |
| Support site | https://github.com/Todt40/Keep-A-Tab/issues |
| Support email | optional, leave empty |
| Requires payment / non-free services | No |
| Experimental | No |

## Screenshots (in `store/screenshots/`)

| File | Caption EN | Caption DE |
|---|---|---|
| `1-welcome.png` | Choose your features right after installing. | Wähle die Funktionen direkt nach der Installation. |
| `2-popup.png` | Switch features on or off from the extensions menu. | Funktionen im Erweiterungsmenü an- und ausschalten. |
| `3-how-it-works.png` | Closing the last normal tab opens a new tab instead of switching to a pinned tab. | Beim Schließen des letzten normalen Tabs öffnet sich ein neuer Tab statt eines angepinnten. |

## Source code question

"Do you need to submit source code?" → **No**. There is no build step, transpiling or minification; the uploaded files are the source.

## Notes to reviewer

```
Keep A Tab keeps a normal tab open in windows with pinned tabs.

How it works: in each window with pinned tabs it creates one regular new tab (tabs.create without a URL, i.e. the user's own new tab page) and hides it with tabs.hide. When only one visible normal tab is left, that tab's successorTabId is set to the hidden tab, so closing it reveals the hidden tab instead of activating a pinned tab. Then a new hidden tab is prepared.

Permissions:
- tabs: read pinned/hidden state and URLs (to recognize empty new tabs for the optional "close duplicate empty new tabs" feature).
- tabHide: hide the spare new tab.
- sessions: mark the spare tab with sessions.setTabValue so it is recognized after a browser restart.
- storage: save the two settings.

No remote code, no network requests, no data collection. No build step: the submitted files are the source (also on https://github.com/Todt40/Keep-A-Tab).

To test: pin a tab, keep one normal tab open, close the normal tab. A new tab should become active instead of the pinned tab. The hidden tab is visible in "List all tabs".
```

## Release notes for the first listed version

**EN**

```
First public release.
• Keeps a normal tab open in windows with pinned tabs, without a pinned tab flashing up.
• Optional: close duplicate empty new tabs.
• Settings in the extensions menu and a welcome page after installing.
```

**DE**

```
Erste öffentliche Version.
• Hält in Fenstern mit angepinnten Tabs einen normalen Tab offen, ohne dass ein angepinnter Tab aufblitzt.
• Optional: doppelte leere neue Tabs schließen.
• Einstellungen im Erweiterungsmenü und eine Willkommensseite nach der Installation.
```
