# Ansible-Beispiel

Ein kleines Projekt mit zwei Gruppen und zwei Rollen. Öffne [site.yml](site.yml) und blende mit **Strg+Alt+X** die Querverweise ein. Mehr dazu im [Wiki](../wiki/ansible.md).

Ausführen (auf einem Rechner mit Ansible):

```bash
ansible-playbook -i inventory/hosts.ini site.yml --check
```
