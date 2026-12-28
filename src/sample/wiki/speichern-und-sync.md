# Speichern und Synchronisieren

## Speichern ist ein Commit

**Strg+S** speichert die Datei und macht daraus einen Commit mit einer passenden Nachricht. Willst du die Nachricht selbst schreiben, nimm **Strg+Shift+S**. In den Einstellungen kannst du das auch umdrehen.

Optional committet PellPad automatisch, wenn du eine Weile nicht tippst.

## Hochladen und Holen

![Sync-Status und Verlauf](bilder/sync.png)

1. **Sync-Status**: „Synchronisiert“, „Nicht hochgeladen“ oder „Offline“. Ein Klick synchronisiert sofort, also Pull und Push.
2. **Verlauf**: jede gespeicherte Version der Datei. Wähle eine Version, um die Unterschiede zu sehen oder sie wiederherzustellen.

Unten rechts steht, wer die Datei zuletzt geändert hat und wann. Ein Klick darauf öffnet ebenfalls den Verlauf.

Mehrere Commits werden gesammelt und nach einer kurzen Pause gemeinsam hochgeladen. Wie lange PellPad wartet, stellst du unter **Einstellungen > Synchronisation** ein.

## Ohne Server

Ein Repo muss nicht mit einem Server verbunden sein. Dann steht unten „Nur lokal“: Alle Commits bleiben auf deinem Rechner. Über die **Git-Verwaltung** (Strg+Alt+G) verbindest du das Repo später mit GitHub, GitLab, Gitea oder Forgejo oder legst dort direkt ein neues Repo an.

## Konflikte

Haben zwei Leute dieselbe Stelle geändert, zeigt PellPad beide Fassungen nebeneinander. Du entscheidest, welche bleibt, oder führst sie zusammen.

Weiter: [Zusammenarbeit](zusammenarbeit.md)
