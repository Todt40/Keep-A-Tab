# Keep Normal Tab

Firefox-Erweiterung, die das Verhalten von „Don't Close Last Tab“ nachbildet:

Wenn in einem Fenster angepinnte Tabs vorhanden sind und der letzte **normale** Tab geschlossen wird, springt Firefox nicht auf einen angepinnten Tab. Stattdessen öffnet die Erweiterung sofort einen neuen, leeren normalen Tab hinter den angepinnten Tabs und aktiviert ihn.

- Funktioniert pro Fenster, auch mit mehreren Fenstern.
- Tut nichts, wenn das ganze Fenster geschlossen wird.
- Werden mehrere Tabs gleichzeitig geschlossen, entsteht trotzdem nur **ein** neuer Tab (die Prüfungen laufen pro Fenster nacheinander).
- Ohne angepinnte Tabs bleibt das Standardverhalten von Firefox unverändert.
- Braucht **keine Berechtigungen**: `tabs.query`, `tabs.create` und das Feld `pinned` funktionieren auch ohne die `tabs`-Berechtigung.
- Läuft auch in privaten Fenstern, wenn du die Erweiterung dort erlaubst (`about:addons` → Keep Normal Tab → „In privaten Fenstern ausführen“).

## Technik

- Manifest V3 mit `background.scripts`. Firefox führt das als Event-Page aus, die bei Bedarf gestartet wird. Die Listener werden auf oberster Ebene registriert, deshalb weckt jedes Tab-Ereignis die Seite zuverlässig auf.
- Mindestversion Firefox 142, wegen `data_collection_permissions`. Das Feld ist für neue Einreichungen bei AMO nötig.
- **Aufblitzen minimieren:** Ist nur noch ein normaler Tab übrig, setzt die Erweiterung ihm per `successorTabId` einen *schlafenden* angepinnten Tab als Nachfolger. Beim Schließen springt Firefox kurz auf diesen Tab, die Erweiterung öffnet den neuen Tab und legt den schlafenden sofort wieder schlafen (`tabs.discard`). Ein schlafender Tab zeigt dabei keinen Inhalt, deshalb sieht man kaum etwas. Sind alle angepinnten Tabs wach, bleibt Firefox beim Standard und zeigt kurz einen davon.
- **Tipp:** Lass einen angepinnten Tab schlafen (Rechtsklick → „Tab entladen“), dann fällt das Aufblitzen praktisch weg.
- Ganz verhindern lässt sich das kurze Aufblitzen nicht: Firefox wählt den nächsten Tab aus, bevor eine Erweiterung vom Schließen erfährt.
- Firefox liefert bei `tabs.query` in `tabs.onRemoved` den gerade geschlossenen Tab teilweise noch mit. Die Erweiterung filtert solche IDs deshalb heraus.

## Experiment: versteckter Reservetab (Branch `experiment/hidden-tab`)

In jedem Fenster mit angepinnten Tabs hält die Erweiterung einen versteckten **Reservetab** bereit. Das ist ein ganz normaler neuer Tab, so wie ihn Strg+T öffnet. Er zeigt also auch eine geänderte Startseite und ist per `tabs.hide` ausgeblendet und fertig geladen. Ist nur noch ein normaler Tab sichtbar, wird der Reservetab per `successorTabId` sein Nachfolger. Beim Schließen blendet Firefox den Reservetab ein, und er *ist* dann der neue Tab. Es gibt also nur einen Wechsel, wie beim normalen Schließen eines Tabs, und kein angepinnter Tab blitzt auf. Danach legt die Erweiterung im Hintergrund einen neuen Reservetab an.

- **Erkennung:** Der Reservetab trägt eine unsichtbare Markierung (`sessions.setTabValue`). Sie hängt am Tab, nicht an seiner URL, und übersteht auch einen Browser-Neustart. Deshalb funktioniert das mit jeder Startseite. Versteckte Tabs anderer Erweiterungen fasst die Erweiterung nicht an.
- **Schläft nie:** Der Reservetab ist mit `autoDiscardable: false` vom automatischen Entladen ausgenommen. Wird er trotzdem entladen, etwa nach einem Neustart oder durch eine andere Erweiterung, lädt die Erweiterung ihn sofort neu.
- **Schließen ist harmlos:** Schließt jemand den Reservetab, legt die Erweiterung nach spätestens etwa 3 Sekunden einen neuen an.
- **Berechtigungen:** `tabs` (Tabs abfragen), `tabHide` (Tabs verstecken; beim ersten Mal zeigt Firefox einen Hinweis) und `sessions` (Markierung des Reservetabs).
- Der Reservetab ist eine geladene Startseite und belegt etwas Speicher, einmal pro Fenster mit angepinnten Tabs.
- Deaktivierst oder entfernst du die Erweiterung, blendet Firefox die Reservetabs wieder ein. Du musst sie dann einmal von Hand schließen.

## Entwicklung

```sh
npm install
npm run lint    # web-ext lint
npm run build   # erzeugt dist/keep_normal_tab-<version>.zip
npm start       # web-ext run: startet Firefox mit temporär geladener Erweiterung
```

Zum schnellen Testen ohne `web-ext`: `about:debugging` → „Dieser Firefox“ → „Temporäres Add-on laden…“ → `extension/manifest.json` wählen. Die Erweiterung ist dann bis zum Neustart von Firefox geladen.

## Dauerhaft installieren (unlisted signieren)

Release-Firefox installiert nur signierte Erweiterungen. Wenn du sie „unlisted“ signierst, bekommst du eine signierte `.xpi`, die nicht öffentlich auf AMO erscheint.

1. Bei <https://addons.mozilla.org> mit einem Firefox-Konto anmelden.
2. API-Schlüssel erzeugen: <https://addons.mozilla.org/developers/addon/api/key/> → „Generate new credentials“. Du bekommst einen **JWT-Issuer** (z. B. `user:12345:67`) und ein **JWT-Secret**. Das Secret darfst du nicht committen.
3. Signieren (PowerShell):
   ```powershell
   $env:WEB_EXT_API_KEY = "user:12345:67"
   $env:WEB_EXT_API_SECRET = "<dein secret>"
   npm run sign
   ```
   Oder direkt: `npx web-ext sign --source-dir extension --channel=unlisted --api-key=... --api-secret=...`
4. AMO prüft die Erweiterung automatisch, meist innerhalb weniger Minuten. Danach liegt die signierte Datei in `dist/` (`*.xpi`).
5. Installieren: Die `.xpi` per Drag & Drop in Firefox ziehen, oder `about:addons` → Zahnrad → „Add-on aus Datei installieren…“.
6. Für ein Update `version` in `extension/manifest.json` erhöhen und Schritt 3 wiederholen. AMO lehnt eine Version ab, die schon einmal hochgeladen wurde.

## Manuelle Testfälle

| Ausgangslage | Aktion | Erwartet |
|---|---|---|
| 2 angepinnte + 1 normaler Tab | normalen Tab schließen | neuer leerer normaler Tab ist aktiv |
| 2 angepinnte + 3 normale Tabs | alle 3 normalen markieren (Strg+Klick) und schließen | genau ein neuer Tab |
| keine angepinnten Tabs | Tabs schließen | Standardverhalten von Firefox |
| beliebig | Fenster komplett schließen | kein Fehler, kein neues Fenster |
