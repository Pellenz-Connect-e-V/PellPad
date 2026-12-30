# Changelog

Alle Änderungen an PellPad, die neueste Version zuerst. Der Abschnitt einer Version erscheint im Update-Dialog und nach dem Update unter „Was ist neu“.

## [0.1.9] - 2026-12-30

### Sicherheit

- Drei Pakete, die Excalidraw für Zeichnungen mitbringt, sind aktualisiert. Damit sind bekannte Sicherheitslücken darin geschlossen.
- Nicht benötigte Zugangsdaten für die Online-Dienste von Excalidraw sind entfernt. PellPad hat sie nie verwendet.

## [0.1.8] - 2026-12-30

### Neu

- Zeichnungen: „Neue Zeichnung“ im Plus-Menü öffnet eine freie Fläche für Skizzen und Pläne, mit Formen, Pfeilen, Stift, Text und Bildern. Strg+S speichert sie als Commit, der Verlauf zeigt ältere Stände. Grundlage ist Excalidraw, alles läuft ohne Internet.
- Zeichnungen und Seiten verbinden: „/zeichnung“ fügt eine Zeichnung als Bild in die Seite ein, ein Doppelklick darauf öffnet sie. Umgekehrt legst du Seiten als Karten auf eine Zeichnung, über das Link-Symbol oben rechts oder mit der Maus aus dem Dateibaum.
- Nach dem Umbenennen einer Datei oder eines Ordners schlägt PellPad vor, die Links darauf anzupassen. Bisher ging das nur beim Verschieben.
- Vorhandene Dateien mit der Endung `.excalidraw` und `.excalidraw.svg` lassen sich öffnen und bearbeiten.

## [0.1.7] - 2026-12-28

### Neu

- GitHub-Workflows: Dateien unter `.github/workflows` stehen jetzt in jedem Repo im Dateibaum. Mit „/“ fügst du Auslöser, Jobs und fertige Schritte ein, hinter `uses:`, `runs-on:` und in `${{ }}` gibt es Vorschläge. Das gilt auch für Gitea und Forgejo.
- „Aus Vorlage …“ im Plus-Menü legt Ordner und erste Dateien an: Ansible-Projekt, Ansible-Rolle oder Workflow. PellPad zeigt vorher alle Dateien und überschreibt nichts.
- Automatischer Push lässt sich pro Repo pausieren. Beim ersten Workflow in einem Repo schaltet PellPad ihn selbst aus, damit nichts ungewollt startet. Änderungen anderer kommen weiterhin an.

### Geändert

- Das Menü mit „/“ ist nach Kategorien sortiert und sieht in Markdown, Ansible und Workflows gleich aus, mit Symbol, Beschreibung und Kurzbefehl. In Markdown zeigt es jetzt alle Befehle statt nur acht.

### Behoben

- Lehnt der Server einen Push ab, etwa wegen einer Schutzregel oder fehlender Rechte für Workflows, nennt PellPad den richtigen Grund statt „neuere Änderungen“.

## [0.1.6] - 2026-12-28

### Neu

- Einzelne `.md`- und `.txt`-Dateien außerhalb eines Repositorys öffnen sich direkt, ohne Nachfrage. Strg+S speichert sie ganz normal, ohne Commit.
- Die Statusleiste zeigt, wer die offene Datei zuletzt geändert hat und wann. Ein Klick öffnet den Verlauf.
- Ist Text markiert, zählt die Statusleiste die Auswahl mit, zum Beispiel „24 von 173 Wörtern“.
- Ein Klick auf die Wortzahl zeigt Zeichen, Absätze, Überschriften und Lesezeit.
- Im Explorer steht unter „Neu“ ein Eintrag für eine leere Markdown-Datei. Wie er heißt, bestimmt das Standardprogramm für `.md`, bei PellPad „Markdown-Datei“.

### Geändert

- Aufgeräumter Aufbau: Gliederung, Verlauf und Querverweise sind Symbole rechts in der Tab-Zeile, es ist immer nur eine Ansicht offen. Die Einstellungen stehen unten in der Seitenleiste, der Dateiname nicht mehr in der Statusleiste.
- Die Wortzahl zählt nur noch lesbaren Text, ohne Linkadressen und Markdown-Zeichen. „E-Mail“ ist jetzt ein Wort.

## [0.1.5] - 2026-12-21

### Neu

- Tabs: Mehrere Dateien sind gleichzeitig offen. Ungespeicherter Text bleibt beim Wechseln erhalten, ein Punkt am Tab zeigt ihn an. Beim nächsten Start sind die Tabs wieder da. Strg+W schließt, Strg+Bild↑ und Strg+Bild↓ wechseln.
- Suchen und Ersetzen in der offenen Datei mit Strg+F und Strg+H, einzeln oder alles auf einmal.
- Ordner lassen sich im Rechtsklick-Menü umbenennen, verschieben und löschen, mit allen Dateien und Bildern darin.
- Dateien und Ordner im Baum mit der Maus verschieben, mit „Rückgängig“.
- Drucken oder als PDF speichern mit Strg+Alt+D, immer in heller Darstellung.
- Markdown-Dateien aus dem Explorer mit PellPad öffnen. Ist schon ein anderes Programm zugeordnet, bleibt es dabei, PellPad steht dann unter „Öffnen mit“.
- PellPad läuft nur noch einmal. Ein zweiter Start holt das offene Fenster nach vorn.
- Bilder lassen sich aus dem Explorer in den Editor ziehen.
- Über PellPad: Version, Copyright, Lizenz und „Versionsinfo kopieren“ für Fehlermeldungen, in den Einstellungen und in der Befehlspalette.

### Behoben

- Gleichzeitige Abrufe vom Server führen nicht mehr zu einem Sync-Fehler.
- Ein Klick auf einen Suchtreffer in der gerade offenen Datei verwirft keine ungespeicherten Änderungen mehr.
- Textdateien in alter Windows-Kodierung verlieren beim Bearbeiten keine Umlaute mehr. Beim Speichern werden sie zu UTF-8.
- „Diese Version übernehmen“ im Verlauf funktioniert jetzt auch bei YAML-, Konfigurations- und Textdateien.
- Speichern während eines laufenden Abgleichs kommt dem Abgleich nicht mehr in die Quere.
- Abgelehnte Anmeldungen und Zertifikatsprobleme werden nicht mehr als „Offline“ angezeigt.
- Umbenennen klappt auch, wenn sich nur Groß- und Kleinschreibung ändert oder die Datei Git noch nicht bekannt ist.
- Der Hinweis auf kaputte Links ersetzt keinen offenen Dialog mehr und fragt nach „Nicht jetzt“ nicht ständig erneut.
- PellPad blockiert beim Lesen des Status keine anderen Git-Programme mehr.

## [0.1.4] - 2026-12-21

### Neu

- Logdatei: PellPad protokolliert Fehler von Git, beim Synchronisieren, bei Updates und in der Oberfläche in `%LOCALAPPDATA%\PellPad\logs\pellpad.log`. Die Datei wird höchstens etwa 3 MB groß, Zugangsdaten werden ausgeblendet und Dateiinhalte nicht gespeichert.
- „Logdatei zeigen“ in den Einstellungen unter „Updates“, im Sync-Fehler-Dialog und in der Befehlspalette.

## [0.1.3] - 2026-12-20

### Neu

- Was ist neu: Nach einem Update zeigt PellPad einmal, was sich geändert hat. Wer Versionen übersprungen hat, sieht alle dazwischen.
- Alle Änderungen jederzeit nachlesen: in den Einstellungen unter „Updates“ oder in der Befehlspalette mit „Änderungen in PellPad“.

### Verbessert

- Der Update-Dialog zeigt die Neuerungen als übersichtliche Liste.

## [0.1.2] - 2026-12-20

### Neu

- Ordner anlegen: Das Plus über dem Dateibaum bietet jetzt „Neue Datei“ und „Neuer Ordner“, auch per Rechtsklick und mit Strg+Shift+N.
- Änderungen von außen: Was du im Explorer oder in einem anderen Programm anlegst, änderst, verschiebst oder löschst, erscheint sofort in PellPad. Ungespeicherte Änderungen bleiben erhalten.
- Kaputte Links reparieren: Nach dem Verschieben oder Umbenennen findet PellPad Links, die ins Leere zeigen, und schlägt den neuen Pfad vor. Von Hand über die Befehlspalette mit „Links prüfen und reparieren“.

### Verbessert

- Sync-Fehler: Ein Klick auf „Sync-Fehler“ zeigt die genaue Meldung von Git, eine Erklärung auf Deutsch und „Erneut versuchen“.

## [0.1.1] - 2026-12-20

### Behoben

- Die Anmeldung bei GitHub öffnete eine Fehlerseite. Sie läuft jetzt über github.com.

## [0.1.0] - 2026-12-20

### Neu

- Erste Version: Markdown-Editor für Git-Repositories. Speichern erzeugt einen Commit, der Abgleich mit dem Server läuft gebündelt im Hintergrund.
- Vorschläge (Pull Requests) für GitHub, GitHub Enterprise, Gitea und GitLab.
- Befehlspalette, Slash-Befehle, Schnellnotizen, Verlauf und Git-Verwaltung.
- Unterstützung für Ansible-Repositories.
- Signierte Updates und ein Installer, der Git mitbringt.
