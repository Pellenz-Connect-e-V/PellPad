'use strict';
/* One registry for every action: keyboard shortcuts, the command palette (Ctrl+Shift+P),
   quick open (Ctrl+P) and the shortcut overview (F1) are all generated from it.
   Keys: k = e.key (letters, layout aware), c = e.code (digits/punctuation, layout independent). */

const fmt = (name) => () => {
  if (!needMd()) return;
  restoreEditorSelection();
  vditor.vditor.toolbar.elements[name]?.children[0].dispatchEvent(new CustomEvent('click'));
};
const needFile = () => !!state.current;
const needText = () => needFile() && !state.board;
const needMd = () => needText() && !state.plain;
const needBoard = () => needRepoFile() && state.board;
const needRepo = () => !!state.root && !state.single;
const needRepoFile = () => needRepo() && needFile();

const COMMANDS = [
  // Datei
  { id: 'save', g: 'Datei', label: 'Speichern (Commit)', keys: { ctrl: 1, k: 's' }, show: 'Strg+S', when: needFile, run: () => saveCurrent({ ask: !!state.settings.askCommitMessage }) },
  { id: 'save-msg', g: 'Datei', label: 'Speichern mit eigener Nachricht', keys: { ctrl: 1, shift: 1, k: 's' }, show: 'Strg+Shift+S', when: needRepoFile, run: () => saveCurrent({ ask: !state.settings.askCommitMessage }) },
  { id: 'quick-open', g: 'Datei', label: 'Datei öffnen', keys: { ctrl: 1, k: 'p' }, show: 'Strg+P', when: needRepo, run: () => openPalette('') },
  { id: 'prev-file', g: 'Datei', label: 'Zur vorherigen Datei', keys: { ctrl: 1, c: 'Tab' }, show: 'Strg+Tab', when: () => !!state.prevFile, run: () => openFile(state.prevFile) },
  { id: 'next-tab', g: 'Datei', label: 'Nächster Tab', keys: { ctrl: 1, c: 'PageDown' }, show: 'Strg+Bild↓', when: () => state.tabs.length > 1, run: () => stepTab(1) },
  { id: 'prev-tab', g: 'Datei', label: 'Vorheriger Tab', keys: { ctrl: 1, c: 'PageUp' }, show: 'Strg+Bild↑', when: () => state.tabs.length > 1, run: () => stepTab(-1) },
  { id: 'close-tab', g: 'Datei', label: 'Tab schließen', keys: { ctrl: 1, k: 'w' }, show: 'Strg+W', when: needFile, run: () => closeTab(state.current) },
  { id: 'save-all', g: 'Datei', label: 'Alle offenen Dateien speichern', when: () => dirtyFiles().length > 0, run: () => saveAll().then((ok) => ok && toast('Alles gespeichert')) },
  { id: 'find', g: 'Datei', label: 'In der Datei suchen', keys: { ctrl: 1, k: 'f' }, show: 'Strg+F', when: needText, run: () => openFind(false) },
  { id: 'replace', g: 'Datei', label: 'Suchen und ersetzen', keys: { ctrl: 1, k: 'h' }, show: 'Strg+H', when: needText, run: () => openFind(true) },
  { id: 'find-next', g: 'Datei', label: 'Nächster Treffer', keys: { c: 'F3' }, show: 'F3', when: needText, run: () => stepFind(1) },
  { id: 'find-prev', g: 'Datei', label: 'Vorheriger Treffer', keys: { shift: 1, c: 'F3' }, show: 'Shift+F3', when: needText, run: () => stepFind(-1) },
  { id: 'print', g: 'Datei', label: 'Drucken oder als PDF speichern', keys: { ctrl: 1, alt: 1, k: 'd' }, show: 'Strg+Alt+D', when: needFile, run: () => printFile() },
  { id: 'new', g: 'Datei', label: 'Neue Datei', keys: { ctrl: 1, k: 'n' }, show: 'Strg+N', when: needRepo, run: () => newFile() },
  { id: 'check-links', g: 'Datei', label: 'Links prüfen und reparieren', when: needRepo, run: () => checkLinks({ quiet: false }) },
  { id: 'new-folder', g: 'Datei', label: 'Neuer Ordner', keys: { ctrl: 1, shift: 1, k: 'n' }, show: 'Strg+Shift+N', when: needRepo, run: () => newFolder() },
  { id: 'new-board', g: 'Datei', label: 'Neue Zeichnung', when: needRepo, run: () => newBoard() },
  { id: 'template', g: 'Datei', label: 'Aus Vorlage anlegen (Ansible, Workflow)', when: needRepo, run: () => newFromTemplate() },
  { id: 'quick-note', g: 'Datei', label: 'Schnellnotiz', keys: { ctrl: 1, alt: 1, k: 'n' }, show: 'Strg+Alt+N', when: needRepo, run: () => quickNote() },
  { id: 'rename', g: 'Datei', label: 'Datei umbenennen oder verschieben', keys: { c: 'F2' }, show: 'F2', when: needRepoFile, run: () => renameFile(state.current) },
  { id: 'delete', g: 'Datei', label: 'Datei löschen', when: needRepoFile, run: () => deleteFile(state.current) },
  { id: 'history', g: 'Datei', label: 'Verlauf der Datei', keys: { ctrl: 1, shift: 1, k: 'h' }, show: 'Strg+Shift+H', when: needRepoFile, run: () => $('#view-history').click() },
  { id: 'reveal', g: 'Datei', label: 'Im Explorer zeigen', when: needFile, run: () => T.opener.revealItemInDir(state.root + '/' + state.current) },

  // Ansicht
  { id: 'palette', g: 'Ansicht', label: 'Befehlspalette', keys: { ctrl: 1, shift: 1, k: 'p' }, show: 'Strg+Shift+P', run: () => openPalette('>') },
  { id: 'search', g: 'Ansicht', label: 'In allen Dateien suchen', keys: { ctrl: 1, shift: 1, k: 'f' }, show: 'Strg+Shift+F', when: needRepo, run: () => { document.body.classList.remove('side-hidden'); $('#filter').focus(); $('#filter').select(); } },
  { id: 'sidebar', g: 'Ansicht', label: 'Seitenleiste ein/aus', keys: { ctrl: 1, shift: 1, k: 'e' }, show: 'Strg+Shift+E', run: () => document.body.classList.toggle('side-hidden') },
  { id: 'outline', g: 'Ansicht', label: 'Gliederung ein/aus', keys: { ctrl: 1, shift: 1, k: 'o' }, show: 'Strg+Shift+O', when: needMd, run: () => toggleOutline() },
  { id: 'shortcuts', g: 'Ansicht', label: 'Tastenkürzel ändern', keys: { c: 'F1' }, show: 'F1', run: () => showShortcuts() },
  { id: 'settings', g: 'Ansicht', label: 'Einstellungen', keys: { ctrl: 1, k: ',' }, show: 'Strg+,', run: () => openSettings() },
  { id: 'logfile', g: 'Ansicht', label: 'Logdatei im Explorer zeigen', run: () => openLogFolder() },
  { id: 'about', g: 'Ansicht', label: 'Über PellPad (Version, Lizenz)', run: () => openSettings('about') },
  { id: 'changelog', g: 'Ansicht', label: 'Änderungen in PellPad (Changelog)', run: () => showChangelog() },

  // Ansible
  { id: 'xref', g: 'Ansible', label: 'Querverweise ein/aus', keys: { ctrl: 1, alt: 1, k: 'x' }, show: 'Strg+Alt+X', when: () => !!state.ansible, run: () => toggleXref() },
  { id: 'ans-reload', g: 'Ansible', label: 'Inventory und Playbooks neu einlesen', when: () => !!state.ansible, run: () => loadAnsibleModel().then(() => toast('Neu eingelesen')) },

  { id: 'sample', g: 'Datei', label: 'Beispiel-Repo mit Anleitung öffnen', run: () => createSampleRepo().catch((e) => toast(errText(e), 'error')) },

  // Git
  { id: 'sync', g: 'Git', label: 'Jetzt synchronisieren', keys: { ctrl: 1, shift: 1, k: 'g' }, show: 'Strg+Shift+G', when: needRepo, run: () => doSync() },
  { id: 'push-pause', g: 'Git', label: 'Automatischen Push für dieses Repo aus/ein', when: () => needRepo() && !!state.status?.has_remote, run: () => { setPushPaused(!pushPaused()); toast(pushPaused() ? 'Automatischer Push ist aus' : 'Automatischer Push ist an'); } },
  { id: 'branch', g: 'Git', label: 'Branch-Menü', keys: { ctrl: 1, shift: 1, k: 'b' }, show: 'Strg+Shift+B', when: needRepo, run: () => $('#sb-branch').click() },
  { id: 'proposal', g: 'Git', label: 'Neuer Änderungsvorschlag', when: needRepo, run: () => newProposal() },
  { id: 'prs', g: 'Git', label: 'Vorschläge (Pull Requests)', keys: { ctrl: 1, alt: 1, k: 'p' }, show: 'Strg+Alt+P', when: needRepo, run: () => openPrPanel() },
  { id: 'git-manager', g: 'Git', label: 'Git-Verwaltung (Server, Identität, Anmeldung)', keys: { ctrl: 1, alt: 1, k: 'g' }, show: 'Strg+Alt+G', when: needRepo, run: () => openGitManager() },
  { id: 'repo-settings', g: 'Git', label: 'Repo-Einstellungen', when: needRepo, run: () => openRepoSettings() },
  { id: 'open-repo', g: 'Git', label: 'Repository öffnen', keys: { ctrl: 1, k: 'o' }, show: 'Strg+O', run: () => pickRepo() },
  { id: 'clone', g: 'Git', label: 'Repository klonen', run: () => cloneRepo() },

  // Format (Markdown only)
  { id: 'bold', g: 'Format', label: 'Fett', keys: { ctrl: 1, k: 'b' }, show: 'Strg+B', when: needMd, editor: 1, run: fmt('bold') },
  { id: 'italic', g: 'Format', label: 'Kursiv', keys: { ctrl: 1, k: 'i' }, show: 'Strg+I', when: needMd, editor: 1, run: fmt('italic') },
  { id: 'strike', g: 'Format', label: 'Durchgestrichen', keys: { ctrl: 1, shift: 1, k: 'x' }, show: 'Strg+Shift+X', when: needMd, editor: 1, run: fmt('strike') },
  { id: 'inline-code', g: 'Format', label: 'Code im Text', keys: { ctrl: 1, k: 'e' }, show: 'Strg+E', when: needMd, editor: 1, run: fmt('inline-code') },
  { id: 'link', g: 'Format', label: 'Link', keys: { ctrl: 1, k: 'k' }, show: 'Strg+K', when: needMd, editor: 1, run: fmt('link') },
  { id: 'h1', g: 'Format', label: 'Überschrift 1 bis 6', show: 'Strg+Alt+1 … 6', when: needMd, run: () => headingVia(1) },
  { id: 'ul', g: 'Format', label: 'Aufzählung', keys: { ctrl: 1, shift: 1, c: 'Digit8' }, show: 'Strg+Shift+8', when: needMd, editor: 1, run: fmt('list') },
  { id: 'ol', g: 'Format', label: 'Nummerierte Liste', keys: { ctrl: 1, shift: 1, c: 'Digit7' }, show: 'Strg+Shift+7', when: needMd, editor: 1, run: fmt('ordered-list') },
  { id: 'task', g: 'Format', label: 'Aufgabenliste', keys: { ctrl: 1, shift: 1, c: 'Digit9' }, show: 'Strg+Shift+9', when: needMd, editor: 1, run: fmt('check') },
  { id: 'quote', g: 'Format', label: 'Zitat', keys: { ctrl: 1, shift: 1, k: 'q' }, show: 'Strg+Shift+Q', when: needMd, editor: 1, run: fmt('quote') },
  { id: 'codeblock', g: 'Format', label: 'Code-Block', keys: { ctrl: 1, alt: 1, k: 'c' }, show: 'Strg+Alt+C', when: needMd, editor: 1, run: fmt('code') },
  { id: 'table', g: 'Format', label: 'Tabelle', keys: { ctrl: 1, alt: 1, k: 't' }, show: 'Strg+Alt+T', when: needMd, editor: 1, run: fmt('table') },
  { id: 'line', g: 'Format', label: 'Trennlinie', when: needMd, run: fmt('line') },

  // Zeichnung
  { id: 'board-card', g: 'Zeichnung', label: 'Seite als Karte einfügen', when: needBoard, run: () => boardAddPage() },
  { id: 'board-link', g: 'Zeichnung', label: 'Auswahl mit Seite verlinken', when: needBoard, run: () => boardLinkPage() },
  { id: 'board-embed', g: 'Zeichnung', label: 'Zeichnung in Seite einfügen', when: needBoard, run: () => boardIntoPage() },
  { id: 'slash', g: 'Format', label: 'Block einfügen (Slash-Menü)', show: '/ am Zeilenanfang', when: () => false, run: () => {} },
];

/* ------------------------------------------------------------ keys */

function matchKeys(spec, e) {
  if (!spec) return false;
  if (!!spec.ctrl !== e.ctrlKey || !!spec.shift !== e.shiftKey || !!spec.alt !== e.altKey) return false;
  if (spec.c) return e.code === spec.c;
  return e.key.toLowerCase() === spec.k || (spec.alt && e.code === 'Key' + spec.k.toUpperCase());
}

/* User overrides live in settings.keys: { commandId: spec | null }. null = no shortcut. */
const userKeys = () => (state.settings.keys ||= {});
const keyOf = (cmd) => (cmd.id in userKeys() ? userKeys()[cmd.id] : cmd.keys) || null;
const editable = (cmd) => !!cmd.keys || cmd.id in userKeys();
const CODE_LABEL = { Comma: ',', Period: '.', Minus: '-', Slash: '/', Backslash: '\\', Semicolon: ';', Quote: "'", BracketLeft: '[', BracketRight: ']', Equal: '=', Backquote: '^', IntlBackslash: '<', Space: 'Leertaste', Enter: 'Enter', Tab: 'Tab', ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', PageUp: 'Bild↑', PageDown: 'Bild↓', Home: 'Pos1', End: 'Ende', Insert: 'Einfg' };
function fmtKeys(spec) {
  if (!spec) return '';
  const key = spec.l || (spec.k ? (spec.k.length === 1 ? spec.k.toUpperCase() : spec.k)
    : /^Digit\d$/.test(spec.c) ? spec.c.slice(5) : /^Key[A-Z]$/.test(spec.c) ? spec.c.slice(3) : CODE_LABEL[spec.c] || spec.c);
  return [spec.ctrl && 'Strg', spec.alt && 'Alt', spec.shift && 'Shift', key].filter(Boolean).join('+');
}
const keyLabel = (cmd) => fmtKeys(keyOf(cmd)) || (!cmd.keys && !(cmd.id in userKeys()) ? cmd.show || '' : '');
let recordingKeys = false;

document.addEventListener('keydown', (e) => {
  // AltGr (= Ctrl+Alt on Windows) types { [ ] @ € ² ³ on German keyboards. Keep that
  // typing away from Vditor's Ctrl+Alt+digit shortcuts (heading / edit-mode switch).
  if (e.ctrlKey && e.altKey && e.key.length === 1 && !/[a-z0-9]/i.test(e.key)) { e.stopPropagation(); return; }
  if (e.ctrlKey && e.altKey && /^Digit[7-90]$/.test(e.code)) { e.stopPropagation(); e.preventDefault(); return; }
  // Browser reload would throw away unsaved text.
  if (e.key === 'F5' || (e.ctrlKey && e.key.toLowerCase() === 'r')) { e.preventDefault(); return; }

  if (recordingKeys) return;
  if (!$('#palette').hidden) return; // palette handles its own keys
  if (e.key === 'Escape') {
    hideMenu();
    if (!$('#modal-backdrop').hidden) return;
    if (FIND.open && !e.target.closest?.('#history, #prs, #xref')) { closeFind(); e.preventDefault(); }
    else if (!$('#prs').hidden) { closePrPanel(); e.preventDefault(); }
    else if (!$('#history').hidden) { closeHistory(); e.preventDefault(); }
    else if (!$('#xref').hidden) { toggleXref(false); e.preventDefault(); }
    return;
  }
  if (!$('#modal-backdrop').hidden) return;
  const cmd = COMMANDS.find((c) => matchKeys(keyOf(c), e));
  if (!cmd) return;
  // Formatting keys only apply while typing in the Markdown editor.
  if (cmd.editor && !e.target.closest?.('.vditor')) return;
  // Excalidraw has its own search.
  if (state.board && ['find', 'replace'].includes(cmd.id) && e.target.closest?.('#board')) return;
  e.preventDefault(); e.stopPropagation();
  if (!cmd.when || cmd.when()) cmd.run();
}, true);

/* Remember the caret so palette actions can format the text you were editing. */
let lastRange = null;
document.addEventListener('selectionchange', () => {
  const s = getSelection();
  if (s.rangeCount && s.anchorNode?.parentElement?.closest('.vditor-ir')) lastRange = s.getRangeAt(0).cloneRange();
});
function restoreEditorSelection() {
  if (document.activeElement?.closest?.('.vditor-ir')) return;
  vditor.focus();
  if (lastRange) { const s = getSelection(); s.removeAllRanges(); s.addRange(lastRange); }
}
function headingVia(n) {
  restoreEditorSelection();
  const pre = document.querySelector('.vditor-ir pre.vditor-reset');
  pre.dispatchEvent(new KeyboardEvent('keydown', { key: String(n), code: 'Digit' + n, ctrlKey: true, altKey: true, bubbles: true }));
}

/* ---------------------------------------------------------- palette */

let palItems = [];
let palSel = 0;

function openPalette(prefix) {
  hideMenu();
  $('#palette').hidden = false;
  const inp = $('#pal-input');
  inp.value = prefix;
  inp.focus();
  renderPalette();
}
function closePalette() { $('#palette').hidden = true; }

/* Subsequence match with a score: consecutive hits and word starts rank higher. */
function fuzzy(q, text) {
  if (!q) return { score: 0, hits: [] };
  const t = text.toLowerCase(); let ti = 0; let score = 0; let prev = -2; const hits = [];
  for (const ch of q.toLowerCase()) {
    if (ch === ' ') continue;
    const i = t.indexOf(ch, ti);
    if (i < 0) return null;
    score += i === prev + 1 ? 6 : 1;
    if (i === 0 || /[\s/\-_.]/.test(t[i - 1])) score += 4;
    hits.push(i); prev = i; ti = i + 1;
  }
  return { score: score - t.length * 0.02, hits };
}
const mark = (text, hits) => [...text].map((ch, i) => hits.includes(i) ? `<b>${esc(ch)}</b>` : esc(ch)).join('');

function renderPalette() {
  const raw = $('#pal-input').value;
  const cmdMode = raw.startsWith('>');
  const q = (cmdMode ? raw.slice(1) : raw).trim();
  $('#pal-input').placeholder = cmdMode ? 'Befehl suchen' : 'Datei suchen, > für Befehle';
  let items;
  if (cmdMode) {
    items = COMMANDS.filter((c) => c.id !== 'slash' && (!c.when || c.when()))
      .map((c) => ({ c, m: fuzzy(q, c.label) })).filter((x) => x.m)
      .sort((a, b) => b.m.score - a.m.score)
      .map(({ c, m }) => ({ html: `<span class="pal-g">${c.g}</span><span class="pal-l">${mark(c.label, m.hits)}</span>${keyLabel(c) ? `<kbd>${esc(keyLabel(c))}</kbd>` : ''}`, run: c.run }));
  } else {
    const recent = state.recentFiles || [];
    items = state.files.map((f) => {
      const m = fuzzy(q, f);
      if (!m) return null;
      const r = recent.indexOf(f);
      return { f, m, s: m.score + (r >= 0 ? 20 - r : 0) - (f === state.current ? 50 : 0) };
    }).filter(Boolean).sort((a, b) => b.s - a.s).slice(0, 60)
      .map(({ f, m }) => {
        const name = basename(f); const dir = dirname(f); const off = dir ? dir.length + 1 : 0;
        return {
          html: `${icon('file-text')}<span class="pal-l">${mark(name, m.hits.filter((i) => i >= off).map((i) => i - off))}</span><span class="pal-d">${esc(dir)}</span>`,
          run: () => openFile(f),
        };
      });
    if (q && !state.files.some((f) => f.toLowerCase() === q.toLowerCase() || basename(f).toLowerCase().replace(/\.(md|txt|markdown)$/, '') === q.toLowerCase())) {
      const target = /\.(md|txt|markdown)$/i.test(q) ? q : q + '.md';
      items.push({ html: `${icon('plus')}<span class="pal-l">Neu anlegen: ${esc(target)}</span>`, run: () => createAndOpen(target) });
    }
  }
  palItems = items; palSel = 0;
  $('#pal-list').innerHTML = items.length
    ? items.map((it, i) => `<li data-i="${i}"${i === 0 ? ' class="sel"' : ''}>${it.html}</li>`).join('')
    : '<li class="pal-empty">Nichts gefunden</li>';
}

function palMove(d) {
  if (!palItems.length) return;
  palSel = (palSel + d + palItems.length) % palItems.length;
  $('#pal-list').querySelectorAll('li').forEach((li, i) => li.classList.toggle('sel', i === palSel));
  $('#pal-list').children[palSel].scrollIntoView({ block: 'nearest' });
}
function palRun(i = palSel) { const it = palItems[i]; if (!it) return; closePalette(); it.run(); }

$('#pal-input').addEventListener('input', renderPalette);
$('#pal-input').addEventListener('keydown', (e) => {
  if (e.key === 'ArrowDown') { e.preventDefault(); palMove(1); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); palMove(-1); }
  else if (e.key === 'Enter') { e.preventDefault(); palRun(); }
  else if (e.key === 'Escape') { e.preventDefault(); closePalette(); if (state.current) focusEditor(); }
  else if (e.ctrlKey && e.key.toLowerCase() === 'p') { e.preventDefault(); $('#pal-input').value = e.shiftKey ? '>' : ''; renderPalette(); }
});
$('#pal-list').addEventListener('mousedown', (e) => { const li = e.target.closest('li[data-i]'); if (li) { e.preventDefault(); palRun(+li.dataset.i); } });
$('#palette').addEventListener('mousedown', (e) => { if (e.target.id === 'palette') closePalette(); });

async function createAndOpen(rel) {
  rel = normPath(rel.replace(/\\/g, '/'));
  if (!(await ensureProposalBranch())) return;
  const guard = await guardWorkflowPush([rel]);
  try {
    await invoke('create_file', { root: state.root, rel, content: null });
    await refreshFiles(); await openFile(rel); scheduleSync(); guard.done();
  } catch (e) { guard.undo(); toast(errText(e), 'error'); }
}

/* ------------------------------------------------------- quick note */

const pad = (n) => String(n).padStart(2, '0');
function notePath(pattern, d = new Date()) {
  return pattern.replace(/YYYY|MM|DD|HH|mm|ss/g, (t) => ({
    YYYY: d.getFullYear(), MM: pad(d.getMonth() + 1), DD: pad(d.getDate()), HH: pad(d.getHours()), mm: pad(d.getMinutes()), ss: pad(d.getSeconds()),
  })[t]);
}
const quickNoteCfg = () => ({ folder: 'notizen', pattern: 'YYYY-MM-DD HHmm', ...(repoCfg().quickNote || {}) });

async function quickNote() {
  if (!(await ensureProposalBranch())) return;
  const { folder, pattern } = quickNoteCfg();
  const d = new Date();
  const name = notePath(pattern, d).replace(/[\\:*?"<>|]/g, '-');
  const dir = normPath(notePath(folder, d)).replace(/\/$/, '');
  let rel = (dir ? dir + '/' : '') + name + '.md';
  for (let i = 2; state.files.includes(rel); i++) rel = (dir ? dir + '/' : '') + `${name} ${i}.md`;
  const title = `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()}, ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  try {
    await invoke('create_file', { root: state.root, rel, content: `# Notiz ${title}\n\n` });
    await refreshFiles();
    await openFile(rel);
    // caret into an empty paragraph below the title (\u2063 = caret marker, see app.js)
    vditor.setValue(state.diskText.replace(/\n*$/, '\n\n\u2063'), true);
    state.baseline = editorValue(); state.dirty = false;
    scheduleSync();
  } catch (e) { toast(errText(e), 'error'); }
}

/* ------------------------------------------ shortcut overview & editor */

const RESERVED = [
  [{ ctrl: 1, k: 'c' }, 'Kopieren'], [{ ctrl: 1, k: 'v' }, 'Einfügen'], [{ ctrl: 1, k: 'x' }, 'Ausschneiden'],
  [{ ctrl: 1, k: 'a' }, 'Alles markieren'], [{ ctrl: 1, k: 'z' }, 'Rückgängig'], [{ ctrl: 1, k: 'y' }, 'Wiederholen'],
  [{ ctrl: 1, shift: 1, k: 'z' }, 'Wiederholen'], [{ ctrl: 1, k: 'r' }, 'gesperrt (Neu laden)'], [{ c: 'F5' }, 'gesperrt (Neu laden)'],
  ...[1, 2, 3, 4, 5, 6].map((n) => [{ ctrl: 1, alt: 1, c: 'Digit' + n }, 'Überschrift ' + n]),
];
const sameKeys = (a, b) => !!a && !!b && !!a.ctrl === !!b.ctrl && !!a.alt === !!b.alt && !!a.shift === !!b.shift
  && (a.c && b.c ? a.c === b.c : a.k && b.k ? a.k === b.k : (a.c || 'Key' + (a.k || '').toUpperCase()) === (b.c || 'Key' + (b.k || '').toUpperCase()));

/** Turn a keydown into a stored spec, or an error text. */
function specFromEvent(e) {
  if (['Control', 'Shift', 'Alt', 'Meta', 'AltGraph'].includes(e.key)) return null;
  const fkey = /^F\d{1,2}$/.test(e.code);
  if (!e.ctrlKey && !e.altKey && !fkey) return { error: 'Bitte mit Strg oder Alt kombinieren (oder eine F-Taste nehmen), sonst stört das Kürzel beim Schreiben.' };
  const spec = { ...(e.ctrlKey && { ctrl: 1 }), ...(e.altKey && { alt: 1 }), ...(e.shiftKey && { shift: 1 }) };
  const letter = /^Key[A-Z]$/.test(e.code);
  if (letter && /^[a-z]$/i.test(e.key)) spec.k = e.key.toLowerCase();
  else if (letter) spec.k = e.code.slice(3).toLowerCase();
  else spec.c = e.code;
  const hit = RESERVED.find(([r]) => sameKeys(r, spec));
  if (hit) return { error: `${fmtKeys(spec)} ist reserviert: ${hit[1]}.` };
  return spec;
}

function shortcutsBody() {
  const groups = {};
  for (const c of COMMANDS) if (keyLabel(c) || editable(c) || c.keys === undefined) (groups[c.g] ||= []).push(c);
  const extra = { Format: [{ label: 'Rückgängig / Wiederholen', show: 'Strg+Z / Strg+Y' }], Ansicht: [{ label: 'Panel oder Menü schließen', show: 'Esc' }] };
  const row = (c) => {
    if (!c.id || (!c.keys && !(c.id in userKeys()) && c.show)) {
      return `<div><dt>${esc(c.label)}</dt><dd>${(c.show || '').split(' / ').map((s) => `<kbd>${esc(s)}</kbd>`).join(' ')}</dd></div>`;
    }
    const custom = c.id in userKeys();
    const lab = fmtKeys(keyOf(c));
    return `<div data-cmd="${c.id}"><dt>${esc(c.label)}</dt><dd>
      ${custom ? `<button type="button" class="kb-reset" title="Auf Standard zurücksetzen (${esc(fmtKeys(c.keys) || 'keins')})">${icon('arrows-clockwise')}</button>` : ''}
      <button type="button" class="kb${custom ? ' custom' : ''}${lab ? '' : ' none'}" title="Klicken und neue Tasten drücken">${lab ? `<kbd>${esc(lab)}</kbd>` : 'nicht belegt'}</button></dd></div>`;
  };
  const body = Object.entries(groups).map(([g, list]) => `<section><h5>${g}</h5><dl>${[...list, ...(extra[g] || [])].map(row).join('')}</dl></section>`).join('');
  return `<p class="keys-intro">Die <b>Befehlspalette</b> mit <kbd>${esc(fmtKeys(keyOf(COMMANDS.find((x) => x.id === 'palette'))) || 'nicht belegt')}</kbd> findet jeden Befehl. Zum Ändern auf ein Kürzel klicken und die neuen Tasten drücken. Entf entfernt es, Esc bricht ab.</p>
      <div id="kb-msg" class="kb-msg" hidden></div>
      <div class="keys-grid">${body}</div>
      <div class="row"><button type="button" id="kb-reset-all" class="ghost"${Object.keys(userKeys()).length ? '' : ' disabled'}>Alle auf Standard zurücksetzen</button></div>`;
}

function showShortcuts() { return openSettings('keys'); }

function kbMessage(html, actions) {
  const m = $('#kb-msg'); if (!m) return;
  m.hidden = !html; m.innerHTML = html || '';
  if (actions) { m.querySelectorAll('[data-kb]').forEach((b) => { b.onclick = actions[b.dataset.kb]; }); }
}

function bindShortcutEditor(root = $('#modal-body')) {
  hydrateIcons(root);
  const rerender = () => { const sc = root.querySelector('.keys-grid').scrollTop; root.innerHTML = shortcutsBody(); bindShortcutEditor(root); root.querySelector('.keys-grid').scrollTop = sc; };
  const save = () => { persist(); rerender(); };
  root.querySelector('#kb-reset-all').onclick = () => { state.settings.keys = {}; save(); toast('Alle Kürzel auf Standard zurückgesetzt'); };
  root.querySelectorAll('[data-cmd]').forEach((rowEl) => {
    const cmd = COMMANDS.find((x) => x.id === rowEl.dataset.cmd);
    const reset = rowEl.querySelector('.kb-reset');
    if (reset) reset.onclick = () => { delete userKeys()[cmd.id]; save(); };
    rowEl.querySelector('.kb').onclick = (ev) => {
      const btn = ev.currentTarget;
      root.querySelectorAll('.kb.rec').forEach((b) => b.classList.remove('rec'));
      btn.classList.add('rec'); btn.innerHTML = 'Tasten drücken …';
      recordingKeys = true; kbMessage('');
      const stop = () => { window.removeEventListener('keydown', onKey, true); recordingKeys = false; };
      const onKey = (e) => {
        e.preventDefault(); e.stopPropagation();
        if (e.key === 'Escape') { stop(); rerender(); return; }
        if ((e.key === 'Delete' || e.key === 'Backspace') && !e.ctrlKey && !e.altKey) {
          stop(); if (cmd.keys) userKeys()[cmd.id] = null; else delete userKeys()[cmd.id]; save(); return;
        }
        const spec = specFromEvent(e);
        if (!spec) return; // only a modifier so far
        if (spec.error) { kbMessage(esc(spec.error)); return; }
        stop();
        const apply = () => {
          if (sameKeys(spec, cmd.keys)) delete userKeys()[cmd.id]; else userKeys()[cmd.id] = spec;
          save(); toast(`${cmd.label}: ${fmtKeys(spec)}`);
        };
        const other = COMMANDS.find((x) => x !== cmd && sameKeys(keyOf(x), spec));
        if (!other) return apply();
        btn.innerHTML = `<kbd>${esc(fmtKeys(spec))}</kbd>`;
        kbMessage(`<span>${icon('warning')}<b>${esc(fmtKeys(spec))}</b> ist schon „${esc(other.label)}“ zugewiesen.</span>
          <button type="button" data-kb="take" class="primary">Trotzdem übernehmen</button><button type="button" data-kb="cancel" class="ghost">Abbrechen</button>`, {
          take: () => { userKeys()[other.id] = null; apply(); toast(`„${other.label}“ hat jetzt kein Kürzel mehr`); },
          cancel: () => rerender(),
        });
        hydrateIcons($('#kb-msg'));
      };
      window.addEventListener('keydown', onKey, true);
    };
  });
}
