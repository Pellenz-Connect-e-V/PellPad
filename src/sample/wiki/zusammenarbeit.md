# Zusammenarbeit

PellPad ist für Wikis gedacht, an denen mehrere Leute schreiben.

## Änderungen anderer

PellPad schaut regelmäßig nach, ob andere etwas hochgeladen haben. Offene Dateien werden automatisch aktualisiert, solange du dort nichts Ungespeichertes hast. Im Dateibaum markiert ein Punkt, welche Dateien sich auf dem Server geändert haben.

## Branches und Pull Requests

Ist der Hauptzweig geschützt oder willst du Änderungen erst prüfen lassen, arbeitest du im **Vorschlagsmodus**:

1. Du schreibst wie gewohnt. PellPad legt beim ersten Speichern einen eigenen Branch an.
2. Mit **Vorschlag einreichen** entsteht ein Pull Request auf GitHub, GitLab, Gitea oder Forgejo.
3. Andere sehen die Änderungen, kommentieren sie und nehmen sie an.

PellPad erkennt anhand deiner Rechte, ob du direkt schreiben darfst. Pro Repo kannst du den Modus unter **Branch-Menü > Repo-Einstellungen** festlegen.

## Anmeldung

Die Anmeldung läuft über den Git Credential Manager von Windows. Tokens landen nur im Windows-Anmeldespeicher, nie in einer Datei.

Weiter: [Tastenkürzel](tastenkuerzel.md)
