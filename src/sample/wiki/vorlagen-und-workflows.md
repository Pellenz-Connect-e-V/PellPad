# Vorlagen und Workflows

## Aus Vorlage anlegen

Klick oben in der Seitenleiste auf **+** und wähle **Aus Vorlage …**. PellPad zeigt vorher, welche Dateien entstehen, und speichert sie in einem Commit. Vorhandene Dateien bleiben unverändert.

| Vorlage | Legt an |
| --- | --- |
| Ansible-Projekt | Inventory, Variablen, Playbook und eine Beispielrolle |
| Ansible-Rolle | Tasks, Handler, Vorgaben, Template und Metadaten |
| Workflow | leer, Markdown-Links prüfen, Ansible-Lint oder Release |

## Workflows schreiben

Workflows sind YAML-Dateien unter `.github/workflows/`. GitHub führt sie aus, zum Beispiel bei jedem Push oder nach Zeitplan.

Tippe in einer leeren Zeile **/**:

- **/push**, **/pullrequest**, **/zeitplan** und **/manuell** legen fest, wann der Workflow startet.
- **/job**, **/step** und **/matrix** bauen ihn auf.
- **/checkout**, **/node**, **/python**, **/cache** und **/artefakt** fügen fertige Schritte ein.

Auch hinter `uses:`, `runs-on:` und in `${{ }}` macht PellPad Vorschläge.

## Push pausiert

Legst du in einem Repo den ersten Workflow an, schaltet PellPad dort den automatischen Push aus. So startet nichts, bevor du fertig bist. Änderungen von anderen holt PellPad weiterhin.

- **Hochladen:** Klick unten in der Statusleiste auf „Push pausiert“.
- **Wieder einschalten:** Rechtsklick darauf oder **Einstellungen > Synchronisation**.

Die Workflows aus den Vorlagen starten nur von Hand, bis du einen Auslöser wie **/push** ergänzt.

Weiter: [Einstellungen und Updates](einstellungen.md)
