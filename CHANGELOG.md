# Changelog

Alle Änderungen an PellPad, die neueste Version zuerst. Der Abschnitt einer Version erscheint im Update-Dialog und nach dem Update unter „Was ist neu“.

## [0.1.5] - 2026-12-21

### Neu

- Über PellPad: Version, Copyright, Lizenz und „Versionsinfo kopieren“ für Fehlermeldungen, in den Einstellungen und in der Befehlspalette.

### Behoben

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
