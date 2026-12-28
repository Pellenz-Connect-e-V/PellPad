'use strict';
/* GitHub Actions (also Gitea and Forgejo): completions / slash snippets for workflow files,
   and the paused push, so a new workflow does not run before the user wants it to. */

const isCi = (f) => /^\.(github|gitea|forgejo)\/.*\.ya?ml$/i.test(f || '');
const inWorkflows = (f) => /^\.(github|gitea|forgejo)\/workflows\//i.test((f || '') + '/');

/* --------------------------------------------------- paused push */

const pushPaused = () => !!(state.root && !state.single && state.settings.pushPaused?.[state.root]);

function setPushPaused(on) {
  const p = (state.settings.pushPaused ||= {});
  if (on) p[state.root] = true; else delete p[state.root];
  persist();
  if (on) renderSync(); else scheduleSync();
}

/** Call before files are created or moved. If they start the repo's workflow folder, automatic
    pushing stops first. Returns { done, undo }: exactly one of them must be called afterwards. */
async function guardWorkflowPush(paths) {
  const none = { done() {}, undo() {} };
  if (pushPaused() || !state.status?.has_remote || !paths.some(inWorkflows) || state.files.some(inWorkflows)) return none;
  setPushPaused(true);
  while (state.syncing) await new Promise((r) => setTimeout(r, 100)); // a running sync could still push the new commit
  return {
    done: () => toastAction('Automatischer Push ist für dieses Repo aus, damit der Workflow nicht ungewollt startet. Hochladen kannst du unten links mit einem Klick.', 'Wieder einschalten', () => setPushPaused(false)),
    undo: () => setPushPaused(false),
  };
}

/* --------------------------------------------------- completions */

const WF_USES = [
  ['actions/checkout@v7', 'Repository auschecken'],
  ['actions/setup-node@v7', 'Node.js einrichten'],
  ['actions/setup-python@v7', 'Python einrichten'],
  ['actions/cache@v6', 'Ordner zwischenspeichern'],
  ['actions/upload-artifact@v7', 'Artefakt hochladen'],
  ['actions/download-artifact@v8', 'Artefakt herunterladen'],
  ['lycheeverse/lychee-action@v2', 'Links prüfen'],
  ['docker/setup-buildx-action@v4', 'Docker Buildx einrichten'],
  ['docker/login-action@v4', 'Bei einer Registry anmelden'],
  ['docker/build-push-action@v7', 'Docker-Image bauen und hochladen'],
  ['actions/configure-pages@v6', 'GitHub Pages einrichten'],
  ['actions/upload-pages-artifact@v5', 'Seite für GitHub Pages hochladen'],
  ['actions/deploy-pages@v5', 'GitHub Pages veröffentlichen'],
];
const WF_RUNNERS = [
  ['ubuntu-latest', 'Linux'], ['windows-latest', 'Windows'], ['macos-latest', 'macOS'], ['self-hosted', 'Eigener Runner'],
];
const WF_CONTEXT = [
  ['github.ref', 'Voller Name von Branch oder Tag'], ['github.ref_name', 'Kurzer Name von Branch oder Tag'], ['github.sha', 'Commit'],
  ['github.actor', 'Wer den Lauf ausgelöst hat'], ['github.event_name', 'Auslöser'], ['github.repository', 'Besitzer/Repository'],
  ['github.run_number', 'Laufnummer'], ['github.workspace', 'Arbeitsordner'], ['github.token', 'Automatisches Token des Laufs'],
  ['secrets.', 'Geheimnis aus den Repo-Einstellungen'], ['vars.', 'Variable aus den Repo-Einstellungen'], ['inputs.', 'Eingabe beim manuellen Start'],
  ['env.', 'Umgebungsvariable'], ['matrix.', 'Wert der Matrix'], ['needs.', 'Ergebnis eines anderen Jobs'], ['steps.', 'Ergebnis eines Schritts'],
  ['runner.os', 'Betriebssystem des Runners'], ['success()', 'Alles davor war erfolgreich'], ['failure()', 'Etwas davor ist fehlgeschlagen'], ['always()', 'Immer ausführen'],
  ['hashFiles()', 'Prüfsumme von Dateien'],
];
const WF_EVENTS = [
  ['workflow_dispatch', 'Manuell starten'], ['push', 'Bei jedem Push'], ['pull_request', 'Bei Pull Requests'], ['schedule', 'Nach Zeitplan'],
  ['release', 'Bei einem Release'], ['workflow_call', 'Aus anderem Workflow aufrufen'], ['issues', 'Bei Issues'],
];
const WF_KEYS = [
  ['name', 'Anzeigename'], ['on', 'Auslöser'], ['permissions', 'Rechte des Tokens'], ['env', 'Umgebungsvariablen'], ['concurrency', 'Parallele Läufe begrenzen'],
  ['jobs', 'Liste der Jobs'], ['runs-on', 'Runner'], ['needs', 'Wartet auf andere Jobs'], ['if', 'Bedingung'], ['strategy', 'Matrix'], ['steps', 'Schritte des Jobs'],
  ['uses', 'Fertige Action'], ['with', 'Eingaben der Action'], ['run', 'Befehl ausführen'], ['id', 'Kennung des Schritts'], ['shell', 'Shell des Befehls'],
  ['working-directory', 'Arbeitsordner'], ['timeout-minutes', 'Zeitlimit'], ['continue-on-error', 'Bei Fehler weitermachen'], ['environment', 'Umgebung mit Freigabe'],
  ['outputs', 'Ausgaben des Jobs'], ['services', 'Dienste, z. B. Datenbank'], ['container', 'Im Container ausführen'], ['defaults', 'Vorgaben für run'],
];

/* [id, label, detail, template, parent]. With a parent, the block is wrapped in it when it is
   inserted at the very left, e.g. "push:" becomes "on:\n  push:". */
const SLASH_WF = [
  ['workflow', 'Ganzer Workflow', 'Name, manueller Start, ein Job', 'name: ${Name}\n\non:\n  workflow_dispatch:\n\npermissions:\n  contents: read\n\njobs:\n  ${job}:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/checkout@v7\n      - name: ${Was passiert}\n        run: ${echo "Hallo"}'],
  ['manuell', 'Manuell starten', 'Knopf auf GitHub', 'workflow_dispatch:', 'on'],
  ['push', 'Push', 'Bei jedem Push auf main', 'push:\n  branches: [${main}]', 'on'],
  ['pullrequest', 'Pull Request', 'Bei Pull Requests nach main', 'pull_request:\n  branches: [${main}]', 'on'],
  ['zeitplan', 'Zeitplan', 'Cron in UTC, hier montags 3:17 Uhr', 'schedule:\n  - cron: "${17 3 * * 1}"', 'on'],
  ['eingabe', 'Manuell mit Eingabe', 'Fragt beim Start einen Wert ab', 'workflow_dispatch:\n  inputs:\n    ${version}:\n      description: ${Beschreibung}\n      required: true\n      type: string', 'on'],
  ['job', 'Job', 'Runner und Schritte', '${job}:\n  runs-on: ubuntu-latest\n  steps:\n    - uses: actions/checkout@v7\n    - name: ${Was passiert}\n      run: ${befehl}', 'jobs'],
  ['step', 'Schritt mit Befehl', 'name und run', '- name: ${Was passiert}\n  run: ${befehl}'],
  ['action', 'Schritt mit Action', 'name und uses', '- name: ${Was passiert}\n  uses: ${besitzer/action@v1}'],
  ['matrix', 'Matrix', 'Job mit mehreren Versionen', 'strategy:\n  matrix:\n    ${version}: [${"24", "26"}]'],
  ['bedingung', 'Bedingung', 'Nur auf main', 'if: ${github.ref == \'refs/heads/main\'}'],
  ['rechte', 'Rechte', 'Was das Token darf', 'permissions:\n  contents: ${read}'],
  ['env', 'Umgebungsvariable', 'Mit Geheimnis aus dem Repo', 'env:\n  ${NAME}: ${{ secrets.${NAME} }}'],
  ['gleichzeitig', 'Nur ein Lauf gleichzeitig', 'Bricht ältere Läufe ab', 'concurrency:\n  group: ${{ github.workflow }}-${{ github.ref }}\n  cancel-in-progress: ${true}'],
  ['checkout', 'Repository auschecken', 'actions/checkout', '- uses: actions/checkout@v7'],
  ['node', 'Node.js', 'Einrichten und Pakete installieren', '- uses: actions/setup-node@v7\n  with:\n    node-version: "26"\n    cache: npm\n- run: npm ci'],
  ['python', 'Python', 'actions/setup-python', '- uses: actions/setup-python@v7\n  with:\n    python-version: "3.x"'],
  ['cache', 'Cache', 'Ordner zwischenspeichern', '- uses: actions/cache@v6\n  with:\n    path: ${ordner}\n    key: ${{ runner.os }}-${{ hashFiles(\'${datei.lock}\') }}'],
  ['artefakt', 'Artefakt hochladen', 'Ergebnis zum Herunterladen', '- uses: actions/upload-artifact@v7\n  with:\n    name: ${name}\n    path: ${ordner}'],
  ['ansible-lint', 'Ansible-Lint', 'Playbooks und Rollen prüfen', '- uses: actions/setup-python@v7\n  with:\n    python-version: "3.x"\n- name: Ansible prüfen\n  run: |\n    pip install ansible-lint\n    ansible-lint'],
  ['links', 'Links prüfen', 'Links in Markdown-Dateien', '- uses: lycheeverse/lychee-action@v2\n  with:\n    args: --no-progress "./**/*.md"\n    fail: true'],
  ['release', 'Release anlegen', 'Braucht das Recht contents: write', '- name: Release anlegen\n  env:\n    GH_TOKEN: ${{ github.token }}\n  run: gh release create "${v1.0.0}" --target "$GITHUB_SHA" --generate-notes'],
];

/** Lines the cursor's line is nested in, innermost first. */
function wfParents(doc, line, indent) {
  const out = [];
  for (let n = line.number - 1, ind = indent; n >= 1 && ind > 0; n--) {
    const t = doc.line(n).text; const i = t.search(/\S/);
    if (i < 0 || i >= ind || t[i] === '#') continue;
    out.push(t.trim()); ind = i;
  }
  return out;
}

function workflowComplete(ctx) {
  const doc = ctx.state.doc;
  const line = doc.lineAt(ctx.pos);
  const before = line.text.slice(0, ctx.pos - line.from);
  const list = (re, options) => ({ from: (ctx.matchBefore(re) || { from: ctx.pos }).from, options });
  const plain = (items, type) => items.map(([label, detail]) => ({ label, detail, type }));
  let mm;

  if (/\$\{\{(?:(?!\}\}).)*$/.test(before)) return list(/[\w.]*/, plain(WF_CONTEXT, 'variable'));

  const indent = before.match(/^\s*/)[0].length;
  const parents = wfParents(doc, line, indent);
  if (parents.some((p) => /:\s*[|>][-+\d]*\s*(#.*)?$/.test(p))) return null; // script text below "run: |"

  // Slash commands: "/" at line start (after indentation or "- ").
  if ((mm = before.match(/^(\s*)(-\s+)?\/([\w-]*)$/))) {
    const p = parents[0] || '';
    const first = /^steps:/.test(p) ? ['Schritte', 'Fertige Schritte'] : /^(on|"on"|'on'):/.test(p) ? ['Auslöser'] : [];
    return {
      from: line.from + mm[1].length, filter: false,
      options: slashOptions(slashItems('workflow', indent ? SLASH_WF.filter(([id]) => id !== 'workflow') : SLASH_WF, mm[3], first),
        ({ rest: [tpl, parent] }) => (parent && !indent ? `${parent}:\n  ${tpl.replace(/\n/g, '\n  ')}` : tpl)),
    };
  }
  if (/^\s*(-\s+)?uses:\s*[\w./@-]*$/.test(before)) return list(/[\w./@-]*/, plain(WF_USES, 'function'));
  if (/^\s*runs-on:\s*[\w.-]*$/.test(before)) return list(/[\w.-]*/, plain(WF_RUNNERS, 'class'));
  if (/^\s*needs:\s*\[?[\w\s,-]*$/.test(before)) {
    let jobs = null;
    try { jobs = CM.YAML.parse(doc.toString())?.jobs; } catch { /* unfinished YAML: scan below */ }
    const names = jobs ? Object.keys(jobs) : [...doc.toString().matchAll(/^ {2}([\w-]+):\s*$/gm)].map((x) => x[1]);
    return list(/[\w-]*/, names.map((label) => ({ label, detail: 'Job', type: 'namespace' })));
  }
  if ((mm = before.match(/^\s*(-\s+)?([\w-]*)$/)) && (mm[2] || ctx.explicit)) {
    const keys = /^(on|"on"|'on'):/.test(parents[0] || '') ? WF_EVENTS : WF_KEYS;
    return list(/[\w-]*/, keys.map(([label, detail]) => ({ label, detail, apply: label + ': ', type: 'keyword' })));
  }
  return null;
}
