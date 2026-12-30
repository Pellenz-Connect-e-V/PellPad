<p align="center">
  <img src="src/logo.svg" width="96" height="96" alt="PellPad Logo">
</p>

<h1 align="center">PellPad</h1>

<p align="center">
  Live-Markdown-Editor für Wikis in Git-Repositories.<br>
  Schreiben wie in einem normalen Editor, Speichern ist ein Commit.
</p>

<p align="center">
  <a href="https://github.com/Pellenz-Connect-e-V/PellPad/releases/latest">Download für Windows</a>
  ·
  <a href="LICENSE">MIT-Lizenz</a>
</p>

![PellPad mit geöffnetem Wiki im dunklen Design](docs/bilder/dunkel.png)

## Worum es geht

Viele Teams pflegen ihr Wiki als Markdown-Dateien in einem Git-Repository. Das ist robust und nachvollziehbar, aber für Leute ohne Git-Erfahrung mühsam: Terminal, Commit, Push, Konflikte.

PellPad nimmt diese Arbeit ab. Du öffnest einen Ordner, schreibst, und **Strg+S legt einen Commit an**. Hochladen und Abgleichen mit dem Team laufen gebündelt im Hintergrund. Wer mehr will, bekommt Branches, Pull Requests, Verlauf und Tastenkürzel für alles.

PellPad ist ein Projekt von **Pellenz Connect e.V.** und als Open Source unter der MIT-Lizenz frei verfügbar.

## Funktionen

- **Live-Markdown:** Überschriften, Listen, Tabellen, Aufgaben, Code, Formeln und Diagramme erscheinen beim Tippen so, wie sie später aussehen. Die Datei bleibt sauberes Markdown.
- **Slash-Befehle:** Tippe `/` in einer leeren Zeile und füge Tabellen, Code-Blöcke, Bilder, Links und mehr ein.
- **Zeichnungen:** Freie Flächen mit [Excalidraw](https://github.com/excalidraw/excalidraw) für Skizzen und Pläne. Sie lassen sich in Seiten einbetten, und Seiten liegen als Karten auf der Zeichnung.
- **Git ohne Terminal:** Speichern ist ein Commit, Synchronisieren passiert gebündelt nach einer kurzen Pause oder per Klick. Konflikte zeigt PellPad nebeneinander an.
- **Zusammenarbeit:** Änderungen anderer werden automatisch geholt. Wer nicht direkt schreiben darf, arbeitet auf einem eigenen Branch und stellt einen Pull Request. Das klappt mit GitHub, GitHub Enterprise, GitLab, Gitea und Forgejo.
- **Verlauf:** Jede Datei hat ihre Versionen. Ältere Stände ansehen und mit einem Klick zurückholen.
- **Ansible:** Ansible-Repos bekommen Syntax-Hervorhebung, Querverweise zwischen Gruppen, Hosts, Rollen und Variablen, Strg+Klick zur Definition und Vorschläge für Tasks.
- **Tabs, Suchen und Ersetzen, PDF:** Mehrere Dateien gleichzeitig offen, Strg+H ersetzt in der Datei, Strg+Alt+D druckt oder speichert als PDF.
- **Ordnung im Baum:** Dateien und Ordner mit der Maus verschieben, umbenennen und löschen.
- **Befehlspalette und Tastenkürzel:** Strg+P öffnet Dateien, Strg+Shift+P alle Befehle. Jedes Kürzel lässt sich in den Einstellungen ändern.
- **Hell, dunkel, eigene Farbe:** Das Design folgt Windows oder wird fest eingestellt, die Akzentfarbe ist frei wählbar.
- **Git ist dabei:** Der Installer richtet Git mit ein, falls es noch fehlt. Administratorrechte sind nicht nötig.
- **Signierte Updates:** PellPad sucht selbst nach neuen Versionen und installiert nur Updates, die mit dem Schlüssel des Projekts signiert sind.
- **Beispiel zum Start:** Beim ersten Öffnen legt PellPad ein Beispiel-Repo mit Anleitung, Notizen, Rezepten und einem Ansible-Projekt an.

## Bilder

| | |
|---|---|
| ![Helles Design mit einem Rezept](docs/bilder/hell.png) | ![Verlauf einer Datei mit älterer Version](docs/bilder/verlauf.png) |
| Helles Design | Verlauf mit älteren Versionen |
| ![Ansible-Playbook mit Querverweisen](docs/bilder/ansible.png) | ![Befehlspalette mit Tastenkürzeln](docs/bilder/befehle.png) |
| Ansible mit Querverweisen | Befehlspalette |

## Installation

1. Lade unter [Releases](https://github.com/Pellenz-Connect-e-V/PellPad/releases/latest) die Datei `PellPad_<Version>_x64-setup.exe` herunter.
2. Starte sie. PellPad wird nur für deinen Windows-Benutzer installiert, ohne Administratorrechte.
3. Beim ersten Start öffnet sich das Beispiel-Repo in `Dokumente\PellPad`. Dort steht im Wiki, wie alles funktioniert.

Voraussetzungen: Windows 10 oder 11 (64 Bit). Die WebView2-Laufzeit ist bei aktuellen Windows-Versionen bereits vorhanden.

## Entwicklung

PellPad ist eine [Tauri 2](https://tauri.app)-App: das Backend ist in Rust geschrieben, die Oberfläche in schlichtem HTML, CSS und JavaScript ohne Framework.

Du brauchst:

- [Rust](https://rustup.rs) (stable, mit MSVC-Toolchain)
- [Node.js](https://nodejs.org) 20 oder neuer
- Git

```powershell
git clone https://github.com/Pellenz-Connect-e-V/PellPad.git
cd PellPad
npm install
.\scripts\fetch-git.ps1   # lädt das mitgelieferte PortableGit (einmalig, wird nicht committet)
npx tauri dev
```

### Aufbau

| Pfad | Inhalt |
|---|---|
| `src-tauri/src/main.rs` | Rust-Backend: Git-Aufrufe, Dateizugriff, Forge-APIs, Updater |
| `src-tauri/tauri.conf.json` | App-, Installer- und Updater-Konfiguration |
| `src-tauri/installer/` | NSIS-Hooks, die bei Bedarf Git mitinstallieren |
| `src/` | Oberfläche: `app.js` (Kern), `git.js`, `review.js` (Pull Requests), `ansible.js`, `commands.js`, `settings.js`, `update.js` |
| `src/vendor/excalidraw/` | Zeichnungen: [Excalidraw](https://github.com/excalidraw/excalidraw) (MIT), gebündelt mit `npm run build:board` aus `board-entry.jsx` |
| `src/vendor/vditor/` | Markdown-Editor [Vditor](https://github.com/Vanessa219/vditor) (MIT) |
| `src/lib/cm.js` | Gebündelter [CodeMirror](https://codemirror.net)-Editor für YAML und Ansible |
| `src/sample/` | Das Beispiel-Repo, das beim ersten Start angelegt wird |
| `scripts/` | Release-Skript und Download des mitgelieferten Git |

### Hilfsskripte

| Befehl | Wann |
|---|---|
| `npm run build:cm` | nach Änderungen an `cm-entry.js` (CodeMirror-Bundle) |
| `npm run build:icons` | nach neuen Icons in `build-icons.mjs` |
| `npm run build:sample` | nach Änderungen im Beispiel-Repo `src/sample` |
| `npx tauri icon icon.svg` | nach Änderungen am Logo |

## Mitmachen

Fehler und Ideen gerne als [Issue](https://github.com/Pellenz-Connect-e-V/PellPad/issues). Pull Requests sind willkommen. Bitte beschreibe kurz, was sich ändert und wie du es getestet hast. Was sich für Nutzer ändert, trag bitte oben in [CHANGELOG.md](CHANGELOG.md) ein.

## Lizenz

PellPad steht unter der [MIT-Lizenz](LICENSE). Copyright © 2026 Pellenz Connect e.V.

Mitgelieferte Bibliotheken behalten ihre eigenen Lizenzen, unter anderem Tauri (MIT/Apache-2.0), Vditor (MIT), CodeMirror (MIT), Excalidraw (MIT, alle Texte in [LICENSES.txt](src/vendor/excalidraw/LICENSES.txt)), Phosphor Icons (MIT), die Schrift Geist (OFL) und Git für Windows (GPL-2.0, als eigenständiges Programm mitgeliefert).
