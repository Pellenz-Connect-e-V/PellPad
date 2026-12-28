# Ansible

Enthält ein Repo Ansible-Dateien wie `ansible.cfg`, `inventory`, `roles` oder `site.yml`, zeigt PellPad zusätzlich YAML-, Jinja- und INI-Dateien an und bearbeitet sie in einem Code-Editor.

![Ansible mit Querverweisen](bilder/ansible.png)

1. **Code-Editor** mit Hervorhebung. Kaputtes YAML wird rot unterstrichen.
2. **Querverweise**: Welche Hosts ein Play erreicht, welche Gruppen fehlen und welche Rollen benutzt werden.
3. **Querverweise ein- und ausblenden** mit Strg+Alt+X.

## Probier es aus

Öffne [ansible/site.yml](../ansible/site.yml):

- Fahre mit der Maus über `webserver`: PellPad zeigt, welche Hosts dazugehören.
- **Strg+Klick** auf `nginx` springt in die Rolle.
- Tippe in einer leeren Zeile **/** und wähle zum Beispiel **/package**: PellPad fügt einen fertigen Task ein.
- Hinter `hosts:` schlägt PellPad Gruppen und Hosts aus dem Inventory vor, in `{{ }}` die Variablen.

Ein neues Projekt oder eine neue Rolle legst du über **+ > Aus Vorlage …** an.

Weiter: [Vorlagen und Workflows](vorlagen-und-workflows.md)
