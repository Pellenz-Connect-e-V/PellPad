'use strict';
/* "Aus Vorlage ...": creates folder structures and first files for Ansible and workflows. */

const tplSlug = (s, sep) => s.toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
  .replace(/[^a-z0-9]+/g, sep).replace(new RegExp(`^${sep}+|${sep}+$`, 'g'), '');
const tplJoin = (...p) => normPath(p.join('/').replace(/\\/g, '/'));
const tplText = (...lines) => lines.join('\n') + '\n';
const yamlStr = (s) => JSON.stringify(s); // a JSON string is valid YAML

/** Folder of the Ansible project in this repo, '' for the top level, null if there is none. */
function ansibleDir() {
  const f = state.files.find((x) => /(^|\/)(ansible\.cfg|site\.ya?ml)$/i.test(x) && !isCi(x));
  return f ? dirname(f) : state.files.some((x) => /^(roles|playbooks|inventory|group_vars)\//.test(x)) ? '' : null;
}

function roleFiles(dir, name, { sample = false } = {}) {
  const v = name; const d = tplJoin(dir, name);
  const meta = tplText('---', 'galaxy_info:', `  author: ${yamlStr(state.branches?.user || 'Name')}`, `  description: ${yamlStr(sample ? 'Grundausstattung für alle Server' : `Rolle ${name}`)}`, '  license: MIT', '  min_ansible_version: "2.16"', '', 'dependencies: []');
  if (sample) return [
    [`${d}/tasks/main.yml`, tplText('---', '- name: Pakete installieren', '  ansible.builtin.package:', `    name: "{{ ${v}_pakete }}"`, '    state: present', '',
      '- name: Begrüßung beim Anmelden schreiben', '  ansible.builtin.template:', '    src: motd.j2', '    dest: /etc/motd', '    owner: root', '    group: root', '    mode: "0644"')],
    [`${d}/defaults/main.yml`, tplText('---', '# Vorgaben, überschreibbar in group_vars oder host_vars', `${v}_pakete:`, '  - curl', '  - vim')],
    [`${d}/templates/motd.j2`, tplText('{{ ansible_managed }}', 'Willkommen auf {{ inventory_hostname }}')],
    [`${d}/meta/main.yml`, meta],
  ];
  return [
    [`${d}/tasks/main.yml`, tplText('---', '- name: Paket installieren', '  ansible.builtin.package:', `    name: "{{ ${v}_paket }}"`, '    state: present', '',
      '- name: Konfiguration schreiben', '  ansible.builtin.template:', `    src: ${name}.conf.j2`, `    dest: "{{ ${v}_konfiguration }}"`, '    owner: root', '    group: root', '    mode: "0644"', '  notify: Dienst neu starten', '',
      '- name: Dienst starten', '  ansible.builtin.service:', `    name: "{{ ${v}_dienst }}"`, '    state: started', '    enabled: true')],
    [`${d}/handlers/main.yml`, tplText('---', '- name: Dienst neu starten', '  ansible.builtin.service:', `    name: "{{ ${v}_dienst }}"`, '    state: restarted')],
    [`${d}/defaults/main.yml`, tplText('---', '# Vorgaben, überschreibbar in group_vars oder host_vars', `${v}_paket: ${name}`, `${v}_dienst: ${name}`, `${v}_konfiguration: /etc/${name}.conf`)],
    [`${d}/templates/${name}.conf.j2`, tplText('# {{ ansible_managed }}')],
    [`${d}/meta/main.yml`, meta],
  ];
}

/** All workflow templates start by hand only: PellPad commits and may push right away. */
function workflowFile(name, { steps, inputs = [], write = false }) {
  return tplText(`name: ${yamlStr(name)}`, '', '# Startet nur von Hand (auf GitHub unter „Actions“). Weitere Auslöser fügst du unter',
    '# "on:" ein: in einer neuen Zeile / tippen, zum Beispiel /push oder /zeitplan.', 'on:', '  workflow_dispatch:', ...inputs, '',
    'permissions:', `  contents: ${write ? 'write' : 'read'}`, '', 'jobs:', `  ${tplSlug(name, '-') || 'job'}:`.replace(/^ {2}(\d)/, '  job-$1'), '    runs-on: ubuntu-latest', '    steps:',
    '      - uses: actions/checkout@v7', ...steps.map((l) => (l ? '      ' + l : l)));
}
const lintSteps = (dir) => ['- uses: actions/setup-python@v7', '  with:', '    python-version: "3.x"', '- name: Ansible-Lint installieren', '  run: pip install ansible-lint',
  '- name: Playbooks und Rollen prüfen', ...(dir ? [`  working-directory: ${yamlStr(dir)}`] : []), '  run: ansible-lint'];

const wfTemplate = (id, label, desc, name, opts) => ({
  id, label, desc, group: 'Workflow (GitHub Actions)', nameLabel: 'Name des Workflows', name, sep: '-', ci: true,
  files: (v) => [[`.github/workflows/${v.slug}.yml`, workflowFile(v.name, opts())]],
  open: (v) => `.github/workflows/${v.slug}.yml`,
});

const TEMPLATES = [
  {
    id: 'ansible', label: 'Ansible-Projekt', desc: 'Inventory, Variablen, Playbook und eine Beispielrolle', group: 'Ansible',
    dirLabel: 'Ordner im Repository', dirHelp: 'Leer lassen für die oberste Ebene.',
    dir: (at) => (at && !at.includes('/') ? at : state.files.length > 1 ? 'ansible' : ''),
    check: (v) => (v.dir.includes('/') ? 'Das Projekt muss ganz oben oder in einem Ordner der obersten Ebene liegen, sonst erkennt PellPad es nicht.' : ''),
    extra: 'Workflow für Ansible-Lint dazu anlegen',
    files: (v) => [
      [tplJoin(v.dir, 'README.md'), tplText('# Ansible', '', '| Datei | Zweck |', '| --- | --- |', '| `inventory/hosts.yml` | Server und Gruppen |', '| `group_vars/all.yml` | Variablen für alle Server |', '| `site.yml` | Welche Rolle auf welche Server kommt |', '| `roles/` | Rollen |', '',
        '## Ausführen', '', '```bash', 'ansible-playbook site.yml --check --diff   # nur anzeigen', 'ansible-playbook site.yml                  # ausführen', '```', '',
        '> **Hinweis:** Passwörter und Schlüssel gehören nicht im Klartext ins Repository. Verschlüssle sie mit `ansible-vault`.')],
      [tplJoin(v.dir, 'ansible.cfg'), tplText('[defaults]', 'inventory = inventory/hosts.yml', 'roles_path = roles')],
      [tplJoin(v.dir, 'inventory/hosts.yml'), tplText('---', 'all:', '  children:', '    server:', '      hosts:', '        server01:', '          ansible_host: 192.0.2.10 # Beispieladresse, bitte anpassen')],
      [tplJoin(v.dir, 'group_vars/all.yml'), tplText('---', '# Gilt für alle Server', 'ansible_user: ansible')],
      [tplJoin(v.dir, 'site.yml'), tplText('---', '- name: Server einrichten', '  hosts: server', '  become: true', '  roles:', '    - basis')],
      ...roleFiles(tplJoin(v.dir, 'roles'), 'basis', { sample: true }),
      ...(v.extra ? [['.github/workflows/ansible-lint.yml', workflowFile('Ansible-Lint', { steps: lintSteps(v.dir) })]] : []),
    ],
    open: (v) => tplJoin(v.dir, 'site.yml'),
  },
  {
    id: 'role', label: 'Ansible-Rolle', desc: 'Tasks, Handler, Vorgaben, Template und Metadaten', group: 'Ansible',
    nameLabel: 'Name der Rolle', name: 'neue_rolle', sep: '_', dirLabel: 'Ordner für Rollen',
    dir: (at) => (/(^|\/)roles$/.test(at) ? at : tplJoin(ansibleDir() ?? '', 'roles')),
    check: (v) => (/^\d/.test(v.slug) ? 'Der Name einer Rolle darf nicht mit einer Ziffer beginnen.'
      : !state.ansible && v.dir !== 'roles' ? 'In diesem Repo gibt es noch kein Ansible-Projekt. Nimm den Ordner „roles“ oder lege zuerst ein Projekt an.' : ''),
    files: (v) => roleFiles(v.dir, v.slug),
    open: (v) => tplJoin(v.dir, v.slug, 'tasks/main.yml'),
  },
  wfTemplate('wf-empty', 'Leerer Workflow', 'Ein Job mit einem Beispielschritt', 'Mein Workflow', () => ({ steps: ['- name: Beispiel', '  run: echo "Hallo"'] })),
  wfTemplate('wf-md', 'Markdown-Links prüfen', 'Findet tote Links in allen Markdown-Dateien', 'Links prüfen', () => ({
    steps: ['- name: Links in Markdown-Dateien prüfen', '  uses: lycheeverse/lychee-action@v2', '  with:', '    args: --no-progress "./**/*.md"', '    fail: true'],
  })),
  wfTemplate('wf-lint', 'Ansible-Lint', 'Prüft Playbooks und Rollen auf Fehler', 'Ansible-Lint', () => ({ steps: lintSteps(ansibleDir()) })),
  wfTemplate('wf-release', 'Release', 'Legt ein Release mit automatischen Notizen an', 'Release', () => ({
    write: true,
    inputs: ['    inputs:', '      version:', '        description: Version, zum Beispiel v1.0.0', '        required: true', '        type: string'],
    steps: ['- name: Release anlegen', '  env:', '    GH_TOKEN: ${{ github.token }}', '    VERSION: ${{ inputs.version }}', '  run: gh release create "$VERSION" --target "$GITHUB_SHA" --generate-notes'],
  })),
];

async function newFromTemplate(at = '') {
  if (!state.root || state.single) return;
  const groups = [...new Set(TEMPLATES.map((t) => t.group))];
  const first = inWorkflows(at) || /^\.github$/i.test(at) ? 'wf-empty' : /(^|\/)roles$/.test(at) ? 'role' : 'ansible';
  let seq = 0; let plan = null;
  const read = (form) => {
    const t = TEMPLATES.find((x) => x.id === form.querySelector('[name=tpl]:checked').value);
    const val = (n) => form.querySelector(`[name=${n}]`)?.value.trim() || '';
    const v = { name: val('name'), dir: tplJoin(val('dir')), extra: !!form.querySelector('[name=extra]')?.checked };
    v.slug = t.nameLabel ? tplSlug(v.name, t.sep) : '';
    return { t, v };
  };
  const preview = async (form) => {
    const my = ++seq; plan = null;
    const ok = $('#modal-ok'); ok.disabled = true;
    const { t, v } = read(form); const box = $('#tpl-files');
    const problem = t.nameLabel && !v.slug ? 'Bitte einen Namen eingeben.' : t.check?.(v) || '';
    if (problem) { box.innerHTML = `<p class="tpl-problem">${esc(problem)}</p>`; return; }
    const files = t.files(v);
    let taken;
    try { taken = new Set(await invoke('existing_paths', { root: state.root, rels: files.map(([rel]) => rel) })); }
    catch (e) { if (my === seq) box.innerHTML = `<p class="tpl-problem">${esc(errText(e))}</p>`; return; }
    if (my !== seq || !$('#tpl-files')) return;
    const fresh = files.filter(([rel]) => !taken.has(rel));
    box.innerHTML = `<ul>${files.map(([rel]) => `<li${taken.has(rel) ? ' class="taken"' : ''}>${icon(/\.md$/.test(rel) ? 'file-text' : 'code-block')}<span>${esc(rel)}</span>${taken.has(rel) ? '<em>gibt es schon, bleibt unverändert</em>' : ''}</li>`).join('')}</ul>`;
    if (!fresh.length) return;
    plan = { t, v, files: fresh };
    ok.disabled = false;
  };
  const fields = (form) => {
    const { t } = read(form);
    $('#tpl-fields').innerHTML = `${t.nameLabel ? `<label>${t.nameLabel}</label><input type="text" name="name" value="${esc(t.name)}" spellcheck="false">` : ''}
      ${t.dirLabel ? `<label>${t.dirLabel}</label><input type="text" name="dir" value="${esc(t.dir(at))}" spellcheck="false">${t.dirHelp ? `<div class="help">${t.dirHelp}</div>` : ''}` : ''}
      ${t.extra ? `<div class="checks"><label class="check"><input type="checkbox" name="extra"><span>${t.extra}<small>Startet nur von Hand, bis du einen Auslöser ergänzt.</small></span></label></div>` : ''}
      ${t.ci && state.forge?.kind === 'gitlab' ? '<div class="help">Dieses Repo liegt auf GitLab. GitLab führt GitHub-Workflows nicht aus.</div>' : ''}`;
    $('#tpl-fields').querySelectorAll('input').forEach((i) => { i.oninput = () => preview(form); });
    preview(form);
  };
  const r = await modal({
    title: 'Aus Vorlage anlegen', ok: 'Anlegen', wide: true, cls: 'tpl',
    body: `<div class="tpl-cols"><div class="tpl-list" role="radiogroup">${groups.map((g) => `<h5>${g}</h5>${TEMPLATES.filter((t) => t.group === g).map((t) => `
        <label class="check tpl-item"><input type="radio" name="tpl" value="${t.id}"${t.id === first ? ' checked' : ''}><span>${t.label}<small>${t.desc}</small></span></label>`).join('')}`).join('')}</div>
      <div><div id="tpl-fields"></div><h5>Diese Dateien entstehen</h5><div id="tpl-files"></div></div></div>`,
    onOpen: (form) => {
      form.querySelector('[name=tpl]:checked').focus();
      form.querySelectorAll('[name=tpl]').forEach((i) => { i.onchange = () => fields(form); });
      fields(form);
    },
  }).finally(() => { seq++; $('#modal-ok').disabled = false; });
  if (!r || !plan) return;
  await createFromPlan(plan);
}

async function createFromPlan({ t, v, files }) {
  if (!(await ensureProposalBranch())) return;
  const root = state.root;
  const guard = await guardWorkflowPush(files.map(([rel]) => rel));
  let made;
  try {
    made = await invoke('create_files', { root, files: files.map(([rel, content]) => ({ rel, content })), message: `${t.label}${v.slug ? ` ${v.name}` : ''} aus Vorlage angelegt` });
  } catch (e) { guard.undo(); toast(errText(e), 'error'); return; }
  for (const rel of made) {
    dirname(rel).split('/').reduce((acc, part) => { const p = acc ? acc + '/' + part : part; if (p) state.openFolders.add(p); return p; }, '');
  }
  state.ansible = await invoke('detect_ansible', { root }).catch(() => state.ansible);
  document.body.classList.toggle('ansible', state.ansible);
  await refreshFiles();
  const open = t.open(v);
  await openFile(made.includes(open) ? open : made[0]);
  scheduleSync();
  toast(made.length === 1 ? 'Datei angelegt' : `${made.length} Dateien angelegt`);
  guard.done();
}
