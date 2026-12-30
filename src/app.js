'use strict';
/* PellPad: live Markdown editor where saving is a Git commit. */

const T = window.__TAURI__;
const invoke = T.core.invoke;
const $ = (s) => document.querySelector(s);
const CDN = new URL('vendor/vditor', location.href).href.replace(/\/$/, '');

const DEFAULTS = {
  theme: 'system',          // light | dark | system
  autoSyncDelay: 20,        // seconds after a commit before pull+push (0 = only manual)
  periodicSync: 5,          // minutes between background syncs (0 = off)
  autoCommit: 0,            // seconds of typing pause before auto-commit (0 = off)
  askCommitMessage: false,  // Ctrl+S asks for a message (Ctrl+Shift+S does the opposite)
  watchRemote: true,        // look for changes by others every minute
  spellcheck: true,
  outline: false,
  recent: [],               // [{path, name}]
  lastFile: {},             // repo -> rel path
  tabs: {},                 // repo -> open files
  pushPaused: {},           // repo -> true: only upload on request (see workflows.js)
  sideWidth: 264,
};

/* Hydrate <i data-icon="name"> placeholders with Phosphor SVGs. */
function hydrateIcons(root = document) {
  root.querySelectorAll('i[data-icon]').forEach((el) => {
    const t = document.createElement('template');
    t.innerHTML = icon(el.dataset.icon);
    const svg = t.content.firstChild;
    if (el.getAttribute('style')) svg.setAttribute('style', el.getAttribute('style'));
    el.replaceWith(svg);
  });
}
hydrateIcons();

const state = {
  settings: { ...DEFAULTS },
  root: null,
  single: false,            // files outside of any repository, see single.js
  files: [],
  uncommitted: new Set(),
  openFolders: new Set(),
  current: null,            // rel path
  tabs: [],                 // open files, see tabs.js
  baseline: '',             // editor value as of last load/save (normalized)
  diskText: '',             // exact text on disk at load time
  dirty: false,
  linkBase: '',
  status: null,
  sync: { state: 'idle', message: '', at: null },
  syncing: false,
  syncTimer: null,
  retryTimer: null,
  periodicTimer: null,
  autoCommitTimer: null,
  historySel: null,
  editorReady: null,
};

let vditor = null;

/* ------------------------------------------------------------------ utils */

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const basename = (p) => p.split('/').pop();
const dirname = (p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

/* Writes to the log file (%LOCALAPPDATA%\PellPad\logs). Never pass file contents or secrets. */
function logMsg(level, msg) {
  try { window.__TAURI__.core.invoke('log_message', { level, message: String(msg) }).catch(() => {}); } catch {}
}
window.addEventListener('error', (e) => logMsg('error', `Oberfläche: ${e.message} (${(e.filename || '').split('/').pop()}:${e.lineno})`));
window.addEventListener('unhandledrejection', (e) => logMsg('error', `Oberfläche: ${errText(e.reason)}`));

async function openLogFolder() {
  const p = await invoke('log_file').catch(() => null);
  if (p) T.opener.revealItemInDir(p); else toast('Der Log-Ordner konnte nicht angelegt werden.', 'error');
}

function toast(msg, kind = '', ms = 3200) {
  if (kind === 'error') logMsg('error', msg);
  const el = document.createElement('div');
  el.className = 'toast ' + kind;
  el.textContent = msg;
  $('#toasts').appendChild(el);
  setTimeout(() => el.remove(), kind === 'error' ? Math.max(ms, 7000) : ms);
}

function errText(e) { return typeof e === 'string' ? e : (e && e.message) || String(e); }

function normPath(rel) {
  const parts = [];
  for (const p of rel.split('/')) {
    if (!p || p === '.') continue;
    if (p === '..') parts.pop(); else parts.push(p);
  }
  return parts.join('/');
}

function relTime(d) {
  if (!d) return '';
  const s = Math.round((Date.now() - d) / 1000);
  if (s < 45) return 'gerade eben';
  if (s < 3600) return `vor ${Math.round(s / 60)} min`;
  return `um ${d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}`;
}

/* ---------------------------------------------------------------- modals */

let closeModal = null; // answers the open dialog with "cancelled"
const modalOpen = () => !$('#modal-backdrop').hidden;
function modal({ title, body = '', ok = 'OK', cancel = 'Abbrechen', danger = false, wide = false, cls = '', onOpen }) {
  if (closeModal) closeModal(); // never leave an earlier dialog waiting forever
  return new Promise((resolve) => {
    $('#modal').className = [wide && 'wide', cls].filter(Boolean).join(' ');
    $('#modal-title').textContent = title;
    $('#modal-body').innerHTML = body;
    const okBtn = $('#modal-ok');
    okBtn.textContent = ok;
    okBtn.hidden = false;
    okBtn.className = danger ? 'danger' : 'primary';
    $('#modal-cancel').textContent = cancel;
    $('#modal-cancel').hidden = cancel === null;
    $('#modal-backdrop').hidden = false;
    const form = $('#modal');
    const done = (v) => {
      closeModal = null;
      $('#modal-backdrop').hidden = true;
      form.onsubmit = null; $('#modal-cancel').onclick = null; document.removeEventListener('keydown', onKey, true);
      resolve(v);
    };
    closeModal = () => done(null);
    const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(null); } };
    document.addEventListener('keydown', onKey, true);
    form.onsubmit = (e) => {
      e.preventDefault();
      const data = {};
      form.querySelectorAll('[name]').forEach((i) => {
        if (i.type === 'radio') { if (i.checked) data[i.name] = i.value; } else data[i.name] = i.type === 'checkbox' ? i.checked : i.value;
      });
      done(data);
    };
    $('#modal-cancel').onclick = () => done(null);
    const first = form.querySelector('#modal-body input, #modal-body select');
    setTimeout(() => { (first || okBtn).focus(); if (first && first.select) first.select(); onOpen && onOpen(form); }, 20);
  });
}

async function ask(title, text, ok = 'OK', danger = false) {
  return !!(await modal({ title, body: `<p>${esc(text)}</p>`, ok, danger }));
}

async function promptText(title, label, value = '', help = '') {
  const r = await modal({
    title,
    body: `<label>${esc(label)}</label><input type="text" name="v" value="${esc(value)}" spellcheck="false">${help ? `<div class="help">${esc(help)}</div>` : ''}`,
  });
  return r ? r.v.trim() : null;
}

/** Ask what to do with unsaved changes. Returns true if it is OK to continue. */
async function guardDirty(action = 'fortfahren', only = null) {
  const list = dirtyFiles().filter((f) => !only || only.includes(f));
  if (!list.length) return true;
  const r = await modal({
    title: 'Ungespeicherte Änderungen',
    body: list.length === 1 ? `<p>${esc(basename(list[0]))} hat Änderungen, die noch nicht ${state.single ? 'gespeichert' : 'committet'} sind.</p>`
      : `<p>${list.length} Dateien haben Änderungen, die noch nicht ${state.single ? 'gespeichert' : 'committet'} sind:</p><ul>${list.map((f) => `<li>${esc(f)}</li>`).join('')}</ul>`,
    ok: 'Speichern & ' + action,
    cancel: 'Abbrechen',
    onOpen: (form) => {
      const discard = document.createElement('button');
      discard.type = 'button'; discard.className = 'ghost'; discard.id = 'modal-discard';
      discard.textContent = 'Verwerfen';
      $('#modal-cancel').before(discard);
      discard.onclick = () => { discard.remove(); form.dataset.discard = '1'; form.requestSubmit(); };
    },
  });
  const form = $('#modal');
  const discard = form.dataset.discard === '1';
  delete form.dataset.discard;
  $('#modal-discard')?.remove();
  if (!r) return false;
  if (discard) {
    for (const f of list) {
      if (f === state.current) loadIntoEditor(state.diskText);
      else if (tabOf(f)) tabOf(f).buf = null;
    }
    renderTitle();
    return true;
  }
  return saveAll();
}

/** Save every file with unsaved changes. */
async function saveAll(files = dirtyFiles()) {
  for (const f of files) if (!(await saveFile(f, { quiet: true }))) return false;
  return true;
}

/* -------------------------------------------------------------- settings */

async function loadSettings() {
  try { state.settings = { ...DEFAULTS, ...(await invoke('get_settings')) }; } catch { /* defaults */ }
}
const persist = debounce(() => invoke('set_settings', { settings: state.settings }).catch(() => {}), 300);

function applyTheme() {
  const t = state.settings.theme;
  const dark = t === 'dark' || (t === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.body.classList.toggle('dark', dark);
  if (typeof applyAccent === 'function') applyAccent(dark);
  boardView?.setDark(dark);
  if (vditor) vditor.setTheme(dark ? 'dark' : 'classic', dark ? 'dark' : 'light', dark ? 'github-dark' : 'github');
  return dark;
}
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme);

/* ---------------------------------------------------------------- editor */

function previewOpts(dark) {
  return {
    delay: 0,
    hljs: { style: dark ? 'github-dark' : 'github', lineNumber: false },
    math: { engine: 'KaTeX', inlineDigit: true },
    theme: { current: dark ? 'dark' : 'light', path: CDN + '/dist/css/content-theme' },
    markdown: { linkBase: state.linkBase, autoSpace: false, fixTermTypo: false, toc: true, mark: true },
    actions: [],
  };
}

function initEditor() {
  const dark = applyTheme();
  state.editorReady = new Promise((resolve) => {
    vditor = new Vditor('editor', {
      mode: 'ir',
      lang: 'de_DE',
      cdn: CDN,
      height: '100%',
      width: '100%',
      value: '',
      placeholder: 'Schreib los …',
      theme: dark ? 'dark' : 'classic',
      icon: 'material',
      cache: { enable: false },
      toolbarConfig: { hide: true },
      // Hidden, but the items carry Vditor's formatting hotkeys (Ctrl+B, Ctrl+I, ...).
      toolbar: [...['headings', 'bold', 'italic', 'strike', 'link', 'list', 'ordered-list', 'check', 'outdent', 'indent', 'quote', 'line', 'code', 'inline-code', 'table'].map((name) => ({ name, hotkey: '' })), 'undo', 'redo'],
      counter: { enable: false },
      outline: { enable: state.settings.outline, position: 'right' },
      tab: '  ',
      preview: previewOpts(dark),
      hint: { emojiPath: CDN + '/dist/images/emoji', delay: 0, parse: true, extend: [{ key: '/', hint: slashHints }] },
      upload: {
        accept: 'image/*',
        multiple: true,
        handler: (files) => uploadImages(files),
      },
      input: onInput,
      after: () => {
        applySpellcheck();
        patchVditorHint(vditor.vditor);
        const pre = document.querySelector('.vditor-ir pre.vditor-reset');
        new MutationObserver(() => {
          pre.querySelectorAll('code, .vditor-ir__marker--pre, .vditor-ir__marker').forEach((el) => { el.spellcheck = false; });
          if (!pre.textContent.includes('\u2063')) return;
          if (/\u2063(image|board)/.test(pre.textContent)) { setTimeout(handleSlashImage, 0); return; }
          setTimeout(() => placeCaretAtMarker(pre), 0);
        }).observe(pre, { childList: true, subtree: true, characterData: true });
        resolve();
      },
    });
  });
}

/* ------------------------------------------------------- slash commands */

const today = () => new Date().toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' });
const SLASH = [
  ['h1', 'Überschrift 1', 'Großer Abschnittstitel', '# \u2063'],
  ['h2', 'Überschrift 2', 'Mittlerer Abschnittstitel', '## \u2063'],
  ['h3', 'Überschrift 3', 'Kleiner Abschnittstitel', '### \u2063'],
  ['liste', 'Aufzählung', 'Liste mit Punkten', '- \u2063'],
  ['nummer', 'Nummerierte Liste', 'Liste mit Zahlen', '1. \u2063'],
  ['aufgabe', 'Aufgabenliste', 'Liste zum Abhaken', '- [ ] \u2063'],
  ['zitat', 'Zitat', 'Eingerückter Zitatblock', '> \u2063'],
  ['code', 'Code-Block', 'Mit Syntax-Hervorhebung', '```\n\u2063\n```'],
  ['tabelle', 'Tabelle', '3 Spalten, 2 Zeilen', '| \u2063Spalte 1 | Spalte 2 | Spalte 3 |\n| --- | --- | --- |\n|  |  |  |\n|  |  |  |'],
  ['linie', 'Trennlinie', 'Horizontale Linie', '---\n'],
  ['formel', 'Formel', 'Mathe mit KaTeX', '$$\nE = mc^2\n$$'],
  ['diagramm', 'Diagramm', 'Mermaid-Flussdiagramm', '```mermaid\ngraph LR\n  A[Start] --> B[Ziel]\n```'],
  ['zeichnung', 'Zeichnung', 'Freie Fläche für Skizzen und Pläne', '\u2063board'],
  ['hinweis', 'Hinweis', 'Hervorgehobener Zitatblock', '> **Hinweis:** \u2063'],
  ['fussnote', 'Fußnote', 'Verweis mit Erklärung unten', '[^1]\n\n[^1]: \u2063'],
  ['inhalt', 'Inhaltsverzeichnis', 'Aus den Überschriften', '[toc]\n'],
  ['link', 'Link', 'Text mit Adresse', '[Text](https://)'],
  ['bild', 'Bild', 'Datei auswählen und ins Repo legen', '\u2063image'],
  ['datum', 'Datum', 'Heutiges Datum', () => today()],
];

function slashHints(key) {
  // Only offer commands when "/" starts a line or follows a space (Vditor checks
  // that) and the user is not inside a code block.
  const sel = getSelection();
  if (sel.anchorNode && sel.anchorNode.parentElement?.closest('pre code, .vditor-ir__marker--pre, code')) return [];
  return slashHintList(slashItems('md', SLASH, key), ({ rest: [value] }) => (typeof value === 'function' ? value() : value));
}

/* "Bild" and "Zeichnung" insert a marker; replace it with a file picker or a dialog. */
function handleSlashImage() {
  const pre = document.querySelector('.vditor-ir pre.vditor-reset');
  const kind = pre?.textContent.match(/\u2063(image|board)/)?.[1];
  if (!kind) return false;
  const walker = document.createTreeWalker(pre, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const n = walker.currentNode;
    const i = n.data.indexOf('\u2063' + kind);
    if (i > -1) {
      n.data = n.data.slice(0, i) + n.data.slice(i + 6);
      const r = document.createRange(); r.setStart(n, i); r.collapse(true);
      const s = getSelection(); s.removeAllRanges(); s.addRange(r);
      break;
    }
  }
  if (kind === 'board') { insertBoard(); return true; }
  const input = document.createElement('input');
  input.type = 'file'; input.accept = 'image/*'; input.multiple = true;
  input.onchange = () => input.files.length && uploadImages([...input.files]);
  input.click();
  return true;
}

/* Slash commands leave an invisible marker where the caret should go. */
function placeCaretAtMarker(pre) {
  const walker = document.createTreeWalker(pre, NodeFilter.SHOW_TEXT);
  let target = null;
  while (walker.nextNode()) {
    const n = walker.currentNode;
    const i = n.data.indexOf('\u2063');
    if (i > -1) { n.data = n.data.slice(0, i) + n.data.slice(i + 1); target = target || [n, i]; }
  }
  if (!target) return;
  const [n, i] = target;
  const r = document.createRange();
  const cell = n.parentElement?.closest('th, td');
  if (cell) {
    r.selectNodeContents(n); // select placeholder text so typing replaces it
  } else {
    if (n.data.trim() === '') n.data = ''; // avoid a stray leading space
    r.setStart(n, Math.min(i, n.data.length)); r.collapse(true);
  }
  const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r);
}

function applySpellcheck() {
  const el = document.querySelector('.vditor-ir pre.vditor-reset');
  if (el) { el.spellcheck = !!state.settings.spellcheck; el.lang = 'de'; }
}

function toggleOutline(force) {
  const on = force ?? !state.settings.outline;
  if (on) closePanels();
  state.settings.outline = on; persist();
  try {
    vditor.vditor.options.outline.enable = on;
    vditor.vditor.outline.toggle(vditor.vditor, on);
  } catch (e) { console.warn(e); }
  renderViews();
}

function editorValue() {
  if (state.plain) return $('#plain').value;
  if (state.board) return boardEditor().get();
  if (state.code) return codeEditor().get();
  let v = vditor.getValue().replace(/\u2063/g, '').replace(/^(\s*(?:[-*+]|\d+[.)]) \[[ xX]\]) {2,}/gm, '$1 ');
  if (state.linkBase) v = v.split(state.linkBase).join('');
  return v;
}

function setLinkBase() {
  if (!state.root || !state.current) { state.linkBase = ''; return; }
  const dir = dirname(state.current);
  const abs = state.root + (dir ? '/' + dir : '');
  state.linkBase = T.core.convertFileSrc(abs) + '/';
  try {
    vditor.vditor.options.preview.markdown.linkBase = state.linkBase;
    vditor.vditor.lute.SetLinkBase(state.linkBase);
  } catch { /* older Vditor */ }
}

function onInput() {
  if (!state.current) return;
  if (!state.plain && !state.code && !state.board && handleSlashImage()) return;
  const dirty = editorValue() !== state.baseline;
  if (dirty !== state.dirty) { state.dirty = dirty; renderTitle(); }
  updateWords(); findRefresh();
  clearTimeout(state.autoCommitTimer);
  if (dirty && state.settings.autoCommit > 0 && !state.single) {
    state.autoCommitTimer = setTimeout(() => saveCurrent({ quiet: true }), state.settings.autoCommit * 1000);
  }
}

async function uploadImages(files) {
  if (!state.current) return 'Keine Datei geöffnet';
  for (const f of files) {
    try {
      const data = Array.from(new Uint8Array(await f.arrayBuffer()));
      const name = f.name && f.name !== 'image.png' ? f.name : `bild-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.png`;
      const rel = await invoke('save_asset', { root: state.root, mdRel: state.current, name, data, plain: state.single });
      vditor.insertValue(`![${name.replace(/\.[^.]+$/, '')}](${rel})`);
      scheduleSync();
    } catch (e) { toast('Bild konnte nicht gespeichert werden:\n' + errText(e), 'error'); }
  }
  return null;
}

/* ----------------------------------------------------------- repo & tree */

async function openRepo(path, { silent = false } = {}) {
  if (!(await guardDirty('wechseln'))) return;
  let root;
  try { root = await invoke('open_repo', { path }); }
  catch (e) {
    if (!silent && /kein Git-Repository/.test(errText(e))) {
      if (await ask('Kein Git-Repository', `„${basename(path)}“ ist noch nicht mit Git versioniert. Soll PellPad den Ordner als Repository einrichten? Vorhandene .md- und .txt-Dateien werden als erster Stand gespeichert. Mit einem Server verbinden kannst du ihn danach in der Git-Verwaltung.`, 'Einrichten')) {
        try { return openRepo(await invoke('init_repo', { path }), { silent }); }
        catch (e2) { toast(errText(e2), 'error'); }
      }
      return;
    }
    if (!silent) toast(errText(e), 'error');
    state.settings.recent = state.settings.recent.filter((r) => r.path !== path || !silent);
    persist();
    return;
  }
  state.root = root; setSingle(false);
  state.current = null; state.dirty = false; state.openFolders = new Set(); state.prevFile = null; state.recentFiles = [];
  state.settings.recent = [{ path: root, name: basename(root) }, ...state.settings.recent.filter((r) => r.path !== root)].slice(0, 12);
  state.settings.lastRepo = root;
  persist();

  document.body.classList.remove('no-repo');
  $('#repo-label').textContent = basename(root);
  closeHistory();
  showEditor(false);
  state.ansible = await invoke('detect_ansible', { root }).catch(() => false);
  document.body.classList.toggle('ansible', state.ansible);
  await refreshFiles();
  invoke('watch_repo', { root }).catch(() => {});
  if (state.ansible && typeof loadAnsibleModel === 'function') loadAnsibleModel();

  state.tabs = (state.settings.tabs?.[root] || []).filter((f) => state.files.includes(f)).map((rel) => ({ rel }));
  const last = state.settings.lastFile[root];
  if (last && state.files.includes(last)) await openFile(last);
  else if (state.files.length) {
    const readme = state.files.find((f) => /^readme\.md$/i.test(f));
    if (readme) await openFile(readme);
  }
  renderTitle();
  startPeriodic();
  doSync({ reason: 'open' });
  setTimeout(() => checkLinks(), 1500);
  initForge();
}

async function refreshFiles() {
  if (!state.root || state.single) return;
  try {
    const [files, st] = await Promise.all([
      invoke('list_files', { root: state.root, ansible: !!state.ansible }),
      invoke('status', { root: state.root }),
    ]);
    state.files = files;
    applyStatus(st);
  } catch (e) { toast(errText(e), 'error'); }
  renderTree();
  document.dispatchEvent(new Event('pellpad:files'));
}

function applyStatus(st) {
  if (!st) return;
  state.status = st;
  state.uncommitted = new Set(st.uncommitted);
  $('#branch').textContent = state.branches?.current || st.branch || '-';
  renderSync(); updateLast();
}

function buildTree(files) {
  const root = { dirs: new Map(), files: [] };
  for (const f of files) {
    const parts = f.split('/');
    let node = root; let acc = '';
    for (let i = 0; i < parts.length - 1; i++) {
      acc = acc ? acc + '/' + parts[i] : parts[i];
      if (!node.dirs.has(parts[i])) node.dirs.set(parts[i], { path: acc, dirs: new Map(), files: [] });
      node = node.dirs.get(parts[i]);
    }
    node.files.push(f);
  }
  return root;
}

const ICON_FILE = icon('file-text');
const ICON_CARET = icon('caret-right', 'caret');
const ICON_PLUS = icon('plus');
const ICON_CODE = icon('code-block');
const ICON_BOARD = icon('scribble-loop');

function renderTree() {
  const el = $('#tree');
  const tree = buildTree(state.files);
  const html = [];
  const walk = (node) => {
    const dirs = [...node.dirs.values()].sort((a, b) => a.path.localeCompare(b.path, 'de', { sensitivity: 'base' }));
    for (const d of dirs) {
      const open = state.openFolders.has(d.path) || (state.current && state.current.startsWith(d.path + '/'));
      if (open) state.openFolders.add(d.path);
      html.push(`<div class="node folder${open ? ' open' : ''}" data-dir="${esc(d.path)}" draggable="true">${ICON_CARET}<span class="name">${esc(basename(d.path))}</span><button class="node-add" title="Neue Datei in ${esc(basename(d.path))}" tabindex="-1">${ICON_PLUS}</button></div>`);
      html.push(`<div class="children"${open ? '' : ' hidden'}>`);
      walk(d);
      html.push('</div>');
    }
    for (const f of node.files.sort((a, b) => a.localeCompare(b, 'de', { sensitivity: 'base' }))) {
      const active = f === state.current ? ' active' : '';
      const badge = state.remoteChanged?.has(f) ? '<span class="badge remote" title="Auf dem Server von jemand anderem geändert">neu</span>'
        : state.uncommitted.has(f) ? '<span class="badge" title="Geändert, aber noch nicht committet">M</span>' : '';
      html.push(`<div class="node file${active}" data-file="${esc(f)}" draggable="true">${isBoard(f) ? ICON_BOARD : /\.(md|markdown|txt)$/i.test(f) ? ICON_FILE : ICON_CODE}<span class="name">${esc(shortName(f).replace(/\.(md|markdown)$/i, ''))}</span>${badge}</div>`);
    }
  };
  walk(tree);
  el.innerHTML = html.length ? html.join('') : '<p class="tree-empty">Noch keine Markdown-Dateien. Lege mit Strg+N die erste an.</p>';
}

$('#tree').addEventListener('click', (e) => {
  const n = e.target.closest('.node');
  if (!n) return;
  if (e.target.closest('.node-add')) { const r = e.target.closest('.node-add').getBoundingClientRect(); newMenu(r.left, r.bottom + 4, n.dataset.dir); return; }
  if (n.dataset.dir) {
    const p = n.dataset.dir;
    const open = !state.openFolders.has(p);
    open ? state.openFolders.add(p) : state.openFolders.delete(p);
    n.classList.toggle('open', open);
    n.nextElementSibling.hidden = !open;
  } else openFile(n.dataset.file);
});

$('#tree').addEventListener('contextmenu', (e) => {
  e.preventDefault();
  const n = e.target.closest('.node');
  if (n?.dataset.file) {
    const f = n.dataset.file;
    showMenu(e.clientX, e.clientY, [
      ['Öffnen', () => openFile(f), '', '', 'file-text'],
      ['Umbenennen oder verschieben', () => renameFile(f), '', '', 'pencil-simple'],
      ['Verlauf', async () => { await openFile(f); openHistory(); }, '', '', 'clock-counter-clockwise'],
      ['Im Explorer zeigen', () => T.opener.revealItemInDir(state.root + '/' + f), '', '', 'arrow-square-out'],
      null,
      ['Löschen', () => deleteFile(f), 'danger-text', '', 'trash'],
    ]);
  } else {
    const dir = n?.dataset.dir || '';
    showMenu(e.clientX, e.clientY, [
      ['Neue Datei hier', () => newFile(dir), '', '', 'plus'],
      ['Neue Zeichnung hier', () => newBoard(dir), '', '', 'scribble-loop'],
      ['Neuer Ordner hier', () => newFolder(dir), '', '', 'folder-simple'],
      ['Aus Vorlage …', () => newFromTemplate(dir), '', '', 'tree-structure'],
      ...(dir ? [['Im Explorer zeigen', () => T.opener.revealItemInDir(state.root + '/' + dir), '', '', 'arrow-square-out'],
        null,
        ['Ordner umbenennen oder verschieben', () => renameFolder(dir), '', '', 'pencil-simple'],
        ['Ordner löschen', () => deleteFolder(dir), 'danger-text', '', 'trash']] : []),
    ]);
  }
});

/* ----------------------------------------------------------- file actions */

async function openFile(rel, { line = null } = {}) {
  if (rel === state.current) { if (line) jumpToLine(line); return; } // never reload: there may be unsaved text
  const root = state.root;
  let text = null;
  if (!tabOf(rel)?.buf) {
    try { text = await invoke('read_file', { root, rel }); }
    catch (e) {
      toast(errText(e), 'error');
      if (tabOf(rel) && rel !== state.current) { state.tabs = state.tabs.filter((t) => t.rel !== rel); renderTabs(); }
      return;
    }
  }
  await state.editorReady;
  if (isBoard(rel)) { // a broken file must not replace the open one
    try { await loadBoardLib(); if (text !== null) boardLib.parse(text); }
    catch (e) { toast(`„${basename(rel)}“ lässt sich nicht öffnen:\n` + errText(e), 'error'); return; }
  }
  if (root !== state.root || rel === state.current) return;
  stashCurrent();
  let tab = tabOf(rel);
  if (!tab) { // new tabs open next to the current one
    tab = { rel };
    state.tabs.splice(state.tabs.findIndex((t) => t.rel === state.current) + 1 || state.tabs.length, 0, tab);
  }
  const buf = tab.buf; tab.buf = null;
  if (state.current && state.current !== rel) state.prevFile = state.current;
  state.recentFiles = [rel, ...(state.recentFiles || []).filter((f) => f !== rel)].slice(0, 20);
  state.current = rel;
  setEditorKind(rel);
  setLinkBase();
  if (state.board && FIND.open) closeFind();
  showEditor(true);
  loadIntoEditor(buf ? buf.value : text);
  if (buf) { state.diskText = buf.diskText; state.baseline = buf.baseline; state.dirty = true; }
  if (tab.scroll && !line) { editorScroller().scrollTop = tab.scroll; requestAnimationFrame(() => { if (state.current === rel) editorScroller().scrollTop = tab.scroll; }); }
  if (!state.single) state.settings.lastFile[state.root] = rel;
  rememberTabs();
  renderTree();
  renderTitle();
  if (!$('#history').hidden) openHistory();
  if (typeof renderXref === 'function') renderXref();
  $('#view-xref').hidden = !(state.ansible && state.code) || isCi(rel);
  $('#view-outline').hidden = !!(state.code || state.plain || state.board);
  $('#view-pages').hidden = !state.board || state.single;
  if (line) jumpToLine(line);
  else focusEditor();
}

function loadIntoEditor(text) {
  if (state.plain) $('#plain').value = text;
  else if (state.board) {
    let scene;
    try { scene = boardLib.parse(text); }
    catch (e) { toast(`„${basename(state.current)}“ lässt sich nicht lesen. Im Editor bleibt der letzte Stand.\n` + errText(e), 'error'); return; }
    boardEditor().open(scene);
  } else if (state.code) { state.code = codeKind(state.current, text); codeEditor().set(text, state.code); }
  else { vditor.setValue(text, true); refreshBoardImages($('#editor')); }
  state.diskText = text;
  state.baseline = editorValue();
  state.dirty = false;
  updateWords(); findRefresh();
  const ir = document.querySelector('.vditor-ir pre.vditor-reset');
  if (ir) ir.scrollTop = 0;
  $('#plain').scrollTop = 0;
}

/* .txt files get a plain text editor; Markdown files get Vditor. */
function setEditorKind(rel) {
  if (state.board && !isBoard(rel)) boardEditor().clear();
  state.plain = /\.txt$/i.test(rel);
  state.board = isBoard(rel);
  state.code = codeKind(rel);
  $('#editor-wrap').classList.toggle('plain', state.plain);
  $('#editor-wrap').classList.toggle('code', !!state.code);
  $('#editor-wrap').classList.toggle('board', state.board);
  $('#plain').spellcheck = !!state.settings.spellcheck;
}
function focusEditor() { state.board ? boardEditor().focus() : state.plain ? $('#plain').focus() : state.code ? codeEditor().focus() : vditor.focus(); }

/* Ansible / YAML / Jinja / INI files use CodeMirror (src/lib/cm.js). */
function codeKind(rel, text = '') {
  if (!rel || isBoard(rel) || /\.(md|markdown|txt)$/i.test(rel)) return null;
  if (/\.ya?ml$/i.test(rel)) return 'yaml';
  if (/\.j2$/i.test(rel)) return 'jinja';
  if (/\.(cfg|ini)$/i.test(rel)) return 'ini';
  return /^(---|all:|\s*\w+:\s*$)/m.test(text) && !/^\[/m.test(text) ? 'yaml' : 'ini'; // extensionless inventory
}
let cmInstance = null;
function codeEditor() {
  if (!cmInstance) {
    cmInstance = CM.create($('#code'), {
      kind: 'yaml',
      onChange: () => onInput(),
      complete: (ctx) => (isCi(state.current) ? workflowComplete(ctx) : ansibleComplete(ctx)),
      renderOption: renderSlashOption,
      onCtrlClick: (w) => (typeof ansibleCtrlClick === 'function' ? ansibleCtrlClick(w) : false),
      hover: (w) => (typeof ansibleHover === 'function' ? ansibleHover(w) : null),
    });
  }
  return cmInstance;
}
$('#plain').addEventListener('input', () => onInput());
$('#plain').addEventListener('keydown', (e) => {
  if (e.key === 'Tab' && !e.ctrlKey && !e.altKey) { e.preventDefault(); document.execCommand('insertText', false, '\t'); }
});

function jumpToLine(line) {
  if (state.board) return;
  const lines = state.diskText.split('\n');
  if (state.code) { codeEditor().gotoLine(line); return; }
  if (state.plain) {
    const ta = $('#plain'); const pos = lines.slice(0, line - 1).join('\n').length + (line > 1 ? 1 : 0);
    ta.focus(); ta.setSelectionRange(pos, pos + (lines[line - 1] || '').length);
    ta.blur(); ta.focus(); return;
  }
  const needle = (lines[line - 1] || '').replace(/^[#>\-*+\s\d.]+/, '').trim().slice(0, 40);
  const pre = document.querySelector('.vditor-ir pre.vditor-reset');
  if (!needle || !pre) return;
  for (const block of pre.children) {
    if (block.textContent.includes(needle)) {
      block.scrollIntoView({ block: 'center' });
      block.animate([{ background: 'var(--accent-soft)' }, { background: 'transparent' }], { duration: 1400 });
      break;
    }
  }
}

const saveCurrent = (opts) => (state.current ? saveFile(state.current, opts) : Promise.resolve(true));

/* Saves one open file. The user may switch tabs meanwhile, so the result goes to wherever
   the file is then: the editor or its tab in the background. */
async function saveFile(rel, { ask: askMsg = false, quiet = false } = {}) {
  const here = rel === state.current;
  const src = here ? { value: editorValue(), diskText: state.diskText, baseline: state.baseline } : tabOf(rel)?.buf;
  if (!src) return true;
  if (here) clearTimeout(state.autoCommitTimer);
  let message = null;
  const { value, diskText, baseline } = src;
  const settle = (content) => {
    if (rel === state.current) {
      state.diskText = content; state.baseline = value;
      state.dirty = editorValue() !== value;
    } else {
      const t = tabOf(rel);
      if (t?.buf) t.buf = t.buf.value === value ? null : { ...t.buf, diskText: content, baseline: value };
    }
    renderTitle();
  };
  // Nothing edited: keep the file byte-for-byte (no reformatting churn).
  // Keep Windows line endings if the file had them (the editors work with \n).
  const crlf = diskText.includes('\r\n');
  let content;
  try {
    if (isBoard(rel) && /\.svg$/i.test(rel) && value === baseline && !quiet && hasCards(value)) { // the pages on it may have changed
      const fresh = await boardFile(rel, value);
      content = fresh === diskText.replace(/\r\n/g, '\n') ? diskText : fresh;
    } else content = value === baseline ? diskText : isBoard(rel) ? await boardFile(rel, value) : crlf ? value.replace(/\r?\n/g, '\r\n') : value; }
  catch (e) { toast('Speichern fehlgeschlagen:\n' + errText(e), 'error'); return false; }
  if (content === diskText && !state.uncommitted.has(rel)) {
    if (!quiet) toast('Keine Änderungen');
    settle(content);
    return true;
  }
  if (!state.single && !(await ensureProposalBranch())) return false;
  if (askMsg && !state.single) {
    message = await promptText('Commit', 'Was hast du geändert?', `Update ${basename(rel)}`, 'Wird als Commit-Nachricht gespeichert.');
    if (message === null) return false;
  }
  try {
    const r = await invoke('save_file', { root: state.root, rel, content, message, plain: state.single });
    settle(content);
    document.dispatchEvent(new Event('pellpad:files'));
    if (r.committed) {
      if (!quiet) toast(`Committet: ${basename(rel)}`);
      scheduleSync();
    } else if (state.single && !quiet) toast(`Gespeichert: ${basename(rel)}`);
    await refreshStatus();
    renderTree();
    return true;
  } catch (e) {
    toast('Speichern fehlgeschlagen:\n' + errText(e), 'error');
    return false;
  }
}

async function newFile(dir = '') {
  if (!state.root) return;
  const base = dir || (state.current ? dirname(state.current) : '');
  const prefix = base ? base + '/' : '';
  setTimeout(() => { const i = $('#modal input'); if (i) i.setSelectionRange(prefix.length, prefix.length + 'Neue Notiz'.length); }, 60);
  let rel = await promptText('Neue Datei', 'Pfad im Repository', prefix + 'Neue Notiz.md',
    'Ordner werden automatisch angelegt. Endung .txt ergibt eine reine Textdatei.');
  if (!rel) return;
  rel = normPath(rel.replace(/\\/g, '/'));
  if (isBoard(rel)) { if (await createBoard(rel)) await openFile(rel); return; }
  if (!/\.(md|markdown|txt|ya?ml|j2|cfg|ini)$/i.test(rel) && !(state.ansible && /(^|\/)(hosts|inventor(y|ies)\/[^.]+)$/.test(rel))) rel += '.md';
  if (!(await ensureProposalBranch())) return;
  const guard = await guardWorkflowPush([rel]);
  try { await invoke('create_file', { root: state.root, rel }); }
  catch (e) { guard.undo(); toast(errText(e), 'error'); return; }
  await refreshFiles();
  await openFile(rel);
  scheduleSync();
  guard.done();
}

/* Git keeps no empty folders, so a new folder starts with a README.md the user can rename. */
async function newFolder(dir = '') {
  if (!state.root) return;
  const prefix = dir ? dir + '/' : '';
  setTimeout(() => { const i = $('#modal input'); if (i) i.setSelectionRange(prefix.length, i.value.length); }, 60);
  let folder = await promptText('Neuer Ordner', 'Ordner im Repository', prefix + 'Neuer Ordner',
    'Git speichert keine leeren Ordner. PellPad legt darin eine README.md an, die du umbenennen kannst.');
  if (!folder) return;
  folder = normPath(folder.replace(/\\/g, '/'));
  if (!folder) return;
  if (state.files.some((f) => f.startsWith(folder + '/'))) { toast(`„${folder}“ gibt es schon.`, 'error'); return; }
  if (!(await ensureProposalBranch())) return;
  const rel = folder + '/README.md';
  const guard = await guardWorkflowPush([rel]);
  try {
    await invoke('create_file', { root: state.root, rel, content: `# ${basename(folder)}\n` });
    guard.done();
    let acc = '';
    for (const part of folder.split('/')) { acc = acc ? acc + '/' + part : part; state.openFolders.add(acc); }
    await refreshFiles();
    await openFile(rel);
    scheduleSync();
  } catch (e) { guard.undo(); toast(errText(e), 'error'); }
}

function newMenu(x, y, dir = '') {
  showMenu(x, y, [
    ['Neue Datei', () => newFile(dir), '', dir ? '' : 'Strg+N', 'file-text'],
    ['Neue Zeichnung', () => newBoard(dir), '', '', 'scribble-loop'],
    ['Neuer Ordner', () => newFolder(dir), '', '', 'folder-simple'],
    null,
    ['Aus Vorlage …', () => newFromTemplate(dir), '', '', 'tree-structure'],
  ]);
}

async function renameFile(from) {
  let to = await promptText('Umbenennen / Verschieben', 'Neuer Pfad', from);
  if (!to || to === from) return;
  to = normPath(to.replace(/\\/g, '/'));
  const ext = from.match(BOARD_EXT)?.[0]; // the two kinds of drawings have different contents
  if (ext) to = to.replace(BOARD_EXT, '') + ext;
  else if (!/\.(md|markdown|txt|ya?ml|j2|cfg|ini)$/i.test(to)) to += '.md';
  await movePath(from, to, false);
}

async function deleteFile(rel) {
  if (!(await ask('Datei löschen?', `„${rel}“ wird gelöscht und die Löschung committet. Frühere Versionen bleiben in der Git-Historie erhalten.`, 'Löschen', true))) return;
  if (!(await ensureProposalBranch())) return;
  try {
    await invoke('delete_file', { root: state.root, rel });
    await closeTab(rel, { force: true });
    await refreshFiles(); renderTitle(); scheduleSync();
  } catch (e) { toast(errText(e), 'error'); }
}

function showEditor(on) {
  $('#editor-col').hidden = !on;
  $('#topbar').hidden = !on;
  $('#empty-state').hidden = on;
  if (!on) { $('#sb-words').textContent = ''; }
}

function renderTitle() {
  renderTabs(); updateLast();
  const name = state.root ? basename(state.root) : '';
  const file = state.current ? state.current : '';
  const title = ['PellPad', name, file && (state.dirty ? '● ' : '') + basename(file)].filter(Boolean).join('  ·  ');
  document.title = title;
  T.window.getCurrentWindow().setTitle(title).catch(() => {});
}

/* -------------------------------------------------------------- git sync */

async function refreshStatus() {
  if (state.single) return;
  try { applyStatus(await invoke('status', { root: state.root })); } catch { /* ignore */ }
}

function scheduleSync(delaySec = state.settings.autoSyncDelay) {
  if (state.single) return;
  clearTimeout(state.syncTimer);
  if (delaySec > 0) state.syncTimer = setTimeout(() => doSync({ reason: 'auto' }), delaySec * 1000);
  renderSync();
}

function startPeriodic() {
  clearInterval(state.periodicTimer);
  const min = state.settings.periodicSync;
  if (min > 0) state.periodicTimer = setInterval(() => { if (!state.dirty) doSync({ reason: 'periodic' }); }, min * 60000);
}

/* reason 'manual' and 'push' always upload. Everything else only fetches while the push is paused. */
async function doSync({ reason = 'manual', strategy = null, push = !pushPaused() || (!strategy && ['manual', 'push'].includes(reason)) } = {}) {
  if (!state.root || state.syncing || state.single) return;
  if (reason === 'manual' && !(await saveAll())) return;
  clearTimeout(state.syncTimer); clearTimeout(state.retryTimer);
  state.syncing = true; renderSync();
  const root = state.root;
  let r;
  try { r = await invoke('sync', { root, strategy, push }); }
  catch (e) { r = { state: 'error', message: errText(e), conflicts: [], pulled: false, status: null }; }
  state.syncing = false;
  if (root !== state.root) return;
  state.sync = { state: r.state, message: r.message, at: new Date() };
  applyStatus(r.status);

  if (r.state === 'conflict') showConflict(r.conflicts);
  else hideConflict();

  if (r.state === 'offline' && (r.status?.ahead > 0)) {
    state.retryTimer = setTimeout(() => doSync({ reason: 'retry' }), 60000);
  }
  if (reason === 'manual' || strategy) {
    if (r.state === 'ok') toast(r.pulled ? 'Synchronisiert, neue Änderungen geladen' : 'Synchronisiert');
    else if (r.state === 'offline') toast('Offline. Deine Commits warten und werden automatisch hochgeladen.');
  }
  if (r.state === 'auth') toast('Anmeldung beim Server fehlgeschlagen.\nPrüfe deine Git-Zugangsdaten (z. B. einmal „git push“ im Terminal ausführen).', 'error');
  else if (r.state === 'error' && /couldn't find remote ref|no such ref/i.test(r.message) && !onDefault()) {
    state.branchPr = state.branchPr || { state: 'merged' }; renderBranchUi();
    toast('Der Branch existiert auf dem Server nicht mehr, der Vorschlag wurde wohl zusammengeführt. Klicke unten auf „Zusammengeführt, zurück“.');
  } else if (r.state === 'error' && reason !== 'periodic') toast('Synchronisieren fehlgeschlagen. Klicke unten auf „Sync-Fehler“ für Details.', 'error');

  if (r.pulled) await afterPull();
  if (r.state === 'ok') { state.remoteChanged = new Set(); hideIncoming(); renderTree(); }
  renderSync();
  if (diskAgain) { diskAgain = false; onDiskChange(); }
}

async function afterPull(where = 'auf dem Server') {
  await refreshFiles();
  await refreshTabs(where);
  if (!state.current) return;
  if (await fileGone(state.current)) {
    toast(`„${state.current}“ wurde ${where} gelöscht oder verschoben.`);
    if (!state.dirty) await closeTab(state.current, { force: true });
    return;
  }
  const rel = state.current;
  const text = await invoke('read_file', { root: state.root, rel }).catch(() => null);
  if (text === null || rel !== state.current) return;
  if (text === state.diskText) { if (vditor && !state.board && !state.code && !state.plain) refreshBoardImages($('#editor')); return; }
  if (state.dirty) {
    toast(`„${basename(state.current)}“ wurde ${where} geändert. Deine ungespeicherten Änderungen bleiben im Editor. Beim Speichern gewinnt deine Version${state.single ? '' : ', die andere bleibt im Verlauf'}.`, '', 9000);
    state.diskText = text;
  } else {
    loadIntoEditor(text);
  }
}

function renderSync() {
  const btn = $('#sb-sync');
  const st = state.status || {}; const s = state.sync;
  let cls = ''; let ic = 'cloud-check'; let label = ''; let title = 'Jetzt synchronisieren (Strg+Shift+G)';
  const waiting = st.ahead > 0 ? `${st.ahead} Commit${st.ahead === 1 ? '' : 's'}` : '';
  if (state.syncing) { cls = 'busy'; ic = 'arrows-clockwise'; label = 'Synchronisiere'; }
  else if (!st.has_remote && state.status) { ic = 'cloud-slash'; label = 'Nur lokal'; title = 'Mit keinem Server verbunden. Klicken für die Git-Verwaltung.'; }
  else if (s.state === 'conflict') { cls = 'error'; ic = 'warning'; label = 'Konflikt lösen'; }
  else if (s.state === 'offline') { cls = 'pending'; ic = 'cloud-slash'; label = waiting ? `Offline, ${waiting} warten` : 'Offline'; title = 'Server nicht erreichbar. Neuer Versuch automatisch.'; }
  else if (s.state === 'auth') { cls = 'error'; ic = 'warning'; label = 'Anmeldung fehlgeschlagen'; title = 'Klicken für Details'; }
  else if (s.state === 'error') { cls = 'error'; ic = 'warning'; label = 'Sync-Fehler'; title = 'Klicken für Details'; }
  else if (pushPaused()) { cls = 'pending'; ic = 'cloud-arrow-up'; label = waiting ? `Push pausiert, ${waiting}` : 'Push pausiert'; title = 'PellPad lädt in diesem Repo nichts von selbst hoch. Klicken lädt jetzt hoch, Rechtsklick schaltet den automatischen Push wieder ein.'; }
  else if (st.ahead > 0) { cls = 'pending'; ic = 'cloud-arrow-up'; label = `${waiting} warten`; }
  else if (st.behind > 0) { cls = 'pending'; ic = 'cloud-arrow-down'; label = `${st.behind} neu auf dem Server`; }
  else if (s.state === 'ok') { cls = 'ok'; label = `Synchronisiert ${relTime(s.at)}`; }
  else { label = 'Bereit'; }
  btn.dataset.state = cls;
  btn.innerHTML = icon(ic) + `<span id="sync-text">${esc(label)}</span>`;
  btn.title = title;
}
setInterval(renderSync, 30000);

/* Plain-language explanation for common Git failures; the raw message stays visible below it. */
function syncHint(msg = '') {
  const m = msg.toLowerCase();
  if (/index\.lock|unable to create .*\.lock/.test(m)) return 'Ein anderes Programm arbeitet gerade im selben Repository, zum Beispiel ein Terminal oder GitHub Desktop. Kurz warten und erneut versuchen.';
  if (/refusing to allow .*workflow|without .?workflows?.? (scope|permission)/.test(m)) return 'Deine Anmeldung darf keine Workflow-Dateien hochladen. Bei einem eigenen Token auf GitHub das Recht „workflow“ ergänzen (bei feingranularen Token „Workflows: Read and write“), dann in der Git-Verwaltung neu anmelden.';
  if (/secret|gh009/.test(m) && /push|declined|reject/.test(m)) return 'Der Server hat den Push abgelehnt, weil ein Commit ein Passwort, Token oder einen Schlüssel enthält. Entferne die Stelle, speichere neu und versuche es erneut.';
  if (/gh013|repository rule|protected branch|cannot force-push|ruleset/.test(m)) return 'Eine Schutzregel auf dem Server lehnt den Push ab. Arbeite mit einem Vorschlag (Branch und Pull Request) oder bitte jemanden mit Admin-Rechten, die Regeln zu prüfen.';
  if (/repository not found|not found/.test(m)) return 'Das Repository wurde auf dem Server nicht gefunden, oder dir fehlt der Zugriff darauf.';
  if (/would be overwritten|unstaged changes|uncommitted changes|your local changes/.test(m)) return 'Nicht gespeicherte Änderungen im Ordner stehen dem Abgleich im Weg. Speichere oder verwirf sie und versuche es erneut.';
  if (/non-fast-forward|fetch first|rejected|neuere änderungen/.test(m)) return 'Auf dem Server gibt es neuere Änderungen. Erneut versuchen holt sie zuerst und lädt dann deine hoch.';
  if (/authentication|permission denied|403|anmeldung/.test(m)) return 'Der Server hat die Anmeldung abgelehnt. Melde dich in der Git-Verwaltung neu an oder trage ein Token ein.';
  if (/detached/.test(m)) return 'Es ist kein Branch ausgecheckt. Wechsle über das Branch-Menü unten links auf einen Branch.';
  return '';
}

async function showSyncError() {
  const s = state.sync || {};
  const msg = (s.message || '').trim() || 'Git hat keine Meldung geliefert.';
  const hint = syncHint(msg);
  const ok = await modal({
    title: s.state === 'auth' ? 'Anmeldung fehlgeschlagen' : 'Synchronisieren fehlgeschlagen',
    wide: true, ok: 'Erneut versuchen', cancel: 'Schließen',
    body: `${hint ? `<p class="sync-hint">${esc(hint)}</p>` : ''}
      <div class="help">Meldung von Git${s.at ? `, ${esc(relTime(s.at))}` : ''}</div>
      <pre class="sync-err">${esc(msg)}</pre>
      <div class="sync-err-actions">
        <button type="button" class="ghost" id="se-copy">${icon('article')}Meldung kopieren</button>
        <button type="button" class="ghost" id="se-git">${icon('git-branch')}Git-Verwaltung</button>
        <button type="button" class="ghost" id="se-log">${icon('file-text')}Logdatei</button>
      </div>`,
    onOpen: (f) => {
      f.querySelector('#se-copy').onclick = () => navigator.clipboard.writeText(msg).then(() => toast('Meldung kopiert'));
      f.querySelector('#se-log').onclick = () => openLogFolder();
      f.querySelector('#se-git').onclick = () => { $('#modal-cancel').click(); openGitManager(); };
    },
  });
  if (ok) doSync();
}

/* ------------------------------------------- changes by other people */

let incomingFor = null; // { file, hashes } currently shown in the banner
let incomingDismissed = '';

async function checkRemote() {
  if (!state.root || state.syncing || !state.settings.watchRemote || !state.status?.has_remote) return;
  const root = state.root;
  try { applyStatus(await invoke('fetch', { root })); }
  catch { return; } // offline: try again next minute
  if (root !== state.root || !(state.status.behind > 0)) { hideIncoming(); return; }
  const commits = await invoke('incoming', { root }).catch(() => []);
  // Mark files in the tree that others changed.
  state.remoteChanged = new Set(commits.flatMap((c) => c.files));
  renderTree();
  const mine = state.current && commits.filter((c) => c.files.includes(state.current));
  if (!mine || !mine.length) {
    // Nothing touches the open file: pull quietly unless the user is mid-edit.
    if (!state.dirty) doSync({ reason: 'periodic' });
    return;
  }
  if (!state.dirty) { doSync({ reason: 'periodic' }); return; } // reloads the file
  const key = mine.map((c) => c.hash).join();
  if (key === incomingDismissed) return;
  const authors = [...new Set(mine.map((c) => c.author))];
  const when = relTime(new Date(Math.max(...mine.map((c) => c.time)) * 1000));
  incomingFor = { file: state.current, key };
  $('#incoming-text').textContent = `${authors.join(', ')} ${authors.length > 1 ? 'haben' : 'hat'} diese Datei ${when} geändert. Speichere jetzt, dann werden beide Fassungen zusammengeführt.`;
  $('#incoming-load').textContent = 'Speichern & laden';
  $('#incoming').classList.add('warn');
  $('#incoming').hidden = false;
}
function hideIncoming() { $('#incoming').hidden = true; incomingFor = null; }
$('#incoming-load').onclick = async () => { hideIncoming(); await doSync({ push: !pushPaused() }); };
$('#incoming-dismiss').onclick = () => { incomingDismissed = incomingFor?.key || ''; hideIncoming(); };
setInterval(checkRemote, 60000);

let conflictFiles = [];
function showConflict(files) {
  conflictFiles = files;
  $('#conflict-files').innerHTML = (files.length ? files : ['(Details siehe Git)']).map((f) => `<li>${esc(f)}</li>`).join('');
  $('#conflict').hidden = false;
}
function hideConflict() { $('#conflict').hidden = true; }
$('#cf-mine').onclick = () => { hideConflict(); doSync({ strategy: 'mine' }); };
$('#cf-theirs').onclick = async () => {
  if (!(await ask('Server-Version übernehmen?', 'Bei widersprüchlichen Stellen gewinnt die Version vom Server. Deine Fassung bleibt im Verlauf abrufbar.', 'Übernehmen'))) return;
  hideConflict(); doSync({ strategy: 'theirs' });
};
$('#cf-later').onclick = hideConflict;

/* --------------------------------------------------------------- history */

async function openHistory() {
  if (!state.current) { toast('Keine Datei geöffnet'); return; }
  closePrPanel(); $('#xref').hidden = true;
  $('#history').hidden = false;
  $('#history-preview-wrap').hidden = true;
  const list = $('#history-list');
  list.innerHTML = '<li class="hl-meta">Lade …</li>';
  const rel = state.current;
  const entries = await invoke('file_history', { root: state.root, rel }).catch(() => []);
  if (rel !== state.current) return;
  list.innerHTML = entries.length
    ? entries.map((e) => `<li data-hash="${esc(e.hash)}"><div class="hl-msg">${esc(e.message)}</div><div class="hl-meta">${esc(e.date)} · ${esc(e.author)} · <span class="hl-hash">${esc(e.hash)}</span></div></li>`).join('')
    : '<li class="hl-meta">Noch keine Commits für diese Datei.</li>';
}
function closeHistory() { $('#history').hidden = true; state.historySel = null; }

$('#history-list').addEventListener('click', async (e) => {
  const li = e.target.closest('li[data-hash]');
  if (!li) return;
  document.querySelectorAll('#history-list li').forEach((x) => x.classList.toggle('sel', x === li));
  const hash = li.dataset.hash;
  try {
    const text = await invoke('file_at', { root: state.root, rel: state.current, hash });
    state.historySel = { hash, text };
    $('#history-preview-label').textContent = `Stand ${li.querySelector('.hl-meta').textContent.split(' · ')[0]}`;
    $('#history-preview-wrap').hidden = false;
    const dark = document.body.classList.contains('dark');
    const plainText = !!(state.plain || state.code);
    $('#history-preview').classList.toggle('raw', plainText);
    if (state.board) $('#history-preview').replaceChildren(await boardPicture(state.current, boardLib.parse(text)));
    else if (plainText) $('#history-preview').textContent = text;
    else Vditor.preview($('#history-preview'), text, { cdn: CDN, mode: dark ? 'dark' : 'light', ...previewOpts(dark) });
  } catch (err) { toast(errText(err), 'error'); }
});
$('#history-restore').onclick = () => {
  if (!state.historySel) return;
  const text = state.historySel.text.replace(/\r\n/g, '\n');
  if (state.plain) $('#plain').value = text;
  else if (state.board) boardEditor().open(boardLib.parse(text));
  else if (state.code) codeEditor().set(text, state.code);
  else vditor.setValue(text, true);
  onInput();
  toast('Alte Version eingesetzt. Mit Strg+S als neuen Commit speichern.');
};
$('#history-close').onclick = closeHistory;
$('#view-history').onclick = () => ($('#history').hidden ? openHistory() : closeHistory());

/* ---------------------------------------------------------------- search */

const runSearch = debounce(async (q) => {
  const box = $('#search-results');
  if (!q) { box.hidden = true; $('#tree').hidden = false; return; }
  const ql = q.toLowerCase();
  const nameHits = state.files.filter((f) => f.toLowerCase().includes(ql)).slice(0, 30);
  let content = [];
  if (q.length >= 2) content = await invoke('search', { root: state.root, query: q }).catch(() => []);
  if ($('#filter').value.trim() !== q) return;
  const mark = (s) => esc(s).replace(new RegExp(esc(q).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), (m) => `<mark>${m}</mark>`);
  box.innerHTML =
    (nameHits.length ? `<div class="results-label">Dateien</div>` + nameHits.map((f) => `<div class="hit" data-file="${esc(f)}"><div class="h-file">${mark(basename(f))}</div><div class="h-text">${esc(dirname(f) || '/')}</div></div>`).join('') : '') +
    (content.length ? `<div class="results-label">Inhalt</div>` + content.map((h) => `<div class="hit" data-file="${esc(h.file)}" data-line="${h.line}"><div class="h-file">${esc(basename(h.file))} <span style="color:var(--muted);font-weight:400">: ${h.line}</span></div><div class="h-text">${mark(h.text)}</div></div>`).join('') : '') ||
    '<p style="color:var(--muted);padding:8px">Nichts gefunden.</p>';
  box.hidden = false; $('#tree').hidden = true;
}, 180);

$('#filter').addEventListener('input', (e) => runSearch(e.target.value.trim()));
$('#filter').addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { e.target.value = ''; runSearch(''); vditor?.focus(); }
  if (e.key === 'Enter') { $('#search-results .hit')?.click(); }
});
$('#search-results').addEventListener('click', (e) => {
  const h = e.target.closest('.hit');
  if (h) openFile(h.dataset.file, { line: h.dataset.line ? +h.dataset.line : null });
});

/* ------------------------------------------------------------- menus etc */

function showMenu(x, y, items) {
  const m = $('#menu');
  m.innerHTML = '';
  for (const it of items) {
    if (!it) { m.appendChild(document.createElement('hr')); continue; }
    const [label, fn, cls, hint, ic] = it;
    const b = document.createElement('button');
    b.type = 'button';
    b.innerHTML = `${ic ? icon(ic) : ''}<span class="m-label">${esc(label)}</span>${hint ? `<span class="m-hint">${esc(hint)}</span>` : ''}`;
    if (cls) b.className = cls;
    b.onclick = () => { hideMenu(); fn(); };
    m.appendChild(b);
  }
  m.hidden = false;
  const r = m.getBoundingClientRect();
  m.style.left = Math.min(x, innerWidth - r.width - 8) + 'px';
  m.style.top = Math.min(y, innerHeight - r.height - 8) + 'px';
}
function hideMenu() { $('#menu').hidden = true; }
document.addEventListener('mousedown', (e) => { if (!e.target.closest('#menu')) hideMenu(); });

$('#repo-switch').onclick = (e) => {
  const r = e.currentTarget.getBoundingClientRect();
  const recent = state.settings.recent.filter((x) => x.path !== state.root).slice(0, 8);
  showMenu(r.left, r.bottom + 4, [
    ...recent.map((x) => [x.name, () => openRepo(x.path), '', x.path, 'folder-simple']),
    ...(recent.length ? [null] : []),
    ['Repository öffnen', pickRepo, '', 'Strg+O', 'folder-open'],
    ['Repository klonen', cloneRepo, '', '', 'git-fork'],
    ['Im Explorer zeigen', () => T.opener.revealItemInDir(state.root), '', '', 'arrow-square-out'],
    null,
    ['Repository schließen', closeRepo, '', '', 'x'],
  ]);
};

async function closeRepo() {
  if (!(await guardDirty('schließen'))) return;
  state.root = null; setSingle(false); state.current = null; state.dirty = false; state.tabs = [];
  invoke('watch_repo', { root: null }).catch(() => {});
  clearInterval(state.periodicTimer); clearTimeout(state.syncTimer); clearTimeout(state.retryTimer);
  state.settings.lastRepo = null; persist();
  document.body.classList.add('no-repo');
  renderRecent(); renderTitle();
}

async function pickRepo() {
  const dir = await T.dialog.open({ directory: true, title: 'Ordner oder Git-Repository öffnen' });
  if (dir) openRepo(dir);
}

async function cloneRepo() {
  const r = await modal({
    title: 'Repository klonen',
    body: `<label>URL</label><input type="text" name="url" placeholder="https://github.com/name/notizen.git" spellcheck="false">
           <div class="help">Anmeldung läuft über dein installiertes Git (Credential Manager / SSH-Schlüssel).</div>`,
    ok: 'Zielordner wählen …',
  });
  if (!r || !r.url.trim()) return;
  const parent = await T.dialog.open({ directory: true, title: 'Wohin soll das Repository geklont werden?' });
  if (!parent) return;
  toast('Klone …');
  try {
    const root = await invoke('clone_repo', { url: r.url, parent });
    await openRepo(root);
  } catch (e) { toast('Klonen fehlgeschlagen:\n' + errText(e), 'error'); }
}

$('#view-outline').onclick = () => toggleOutline();
$('#btn-settings').onclick = $('#sb-settings').onclick = () => openSettings();
$('#sb-sync').onclick = () => (!state.status?.has_remote ? openGitManager()
  : ['auth', 'error'].includes(state.sync.state) && !state.syncing ? showSyncError()
  : state.sync.state === 'conflict' && $('#conflict').hidden ? showConflict(conflictFiles) : doSync());
$('#sb-sync').addEventListener('contextmenu', (e) => {
  e.preventDefault();
  if (!state.status?.has_remote) return;
  showMenu(e.clientX, e.clientY, [
    ['Jetzt synchronisieren', () => doSync(), '', '', 'arrows-clockwise'],
    pushPaused() ? ['Automatischen Push einschalten', () => setPushPaused(false), '', '', 'cloud-arrow-up'] : ['Automatischen Push pausieren', () => setPushPaused(true), '', '', 'cloud-slash'],
  ]);
});
$('#sb-branch').onclick = () => toast(state.status?.upstream ? `Branch ${state.status.branch} folgt ${state.status.upstream}` : `Branch ${state.status?.branch || '-'} (kein Upstream)`);
$('#btn-new').onclick = (e) => { const r = e.currentTarget.getBoundingClientRect(); newMenu(r.left, r.bottom + 4); };
$('#btn-open').onclick = pickRepo;
$('#btn-clone').onclick = cloneRepo;

function renderRecent() {
  const list = state.settings.recent;
  $('#recent-empty').hidden = !!list.length;
  $('#recent').innerHTML = list.map((r) => `<li data-path="${esc(r.path)}">${icon('folder-simple')}<div style="min-width:0"><div class="r-name">${esc(r.name)}</div><div class="r-path">${esc(r.path)}</div></div><button class="icon r-remove" title="Aus Liste entfernen">${icon('x')}</button></li>`).join('');
}
$('#recent').addEventListener('click', (e) => {
  const li = e.target.closest('li'); if (!li) return;
  if (e.target.closest('.r-remove')) {
    state.settings.recent = state.settings.recent.filter((r) => r.path !== li.dataset.path);
    persist(); renderRecent(); return;
  }
  openRepo(li.dataset.path);
});

/* Links inside the editor: Ctrl+click opens them. */
document.addEventListener('keydown', (e) => document.body.classList.toggle('ctrl', e.ctrlKey));
document.addEventListener('keyup', (e) => document.body.classList.toggle('ctrl', e.ctrlKey));
document.addEventListener('click', (e) => {
  const a = e.target.closest('#editor [data-type="a"], #history-preview a, #editor a');
  if (!a) return;
  const href = a.tagName === 'A' ? a.getAttribute('href') : a.querySelector('.vditor-ir__marker--link')?.textContent;
  if (a.tagName === 'A') e.preventDefault();
  if (!href || (!e.ctrlKey && a.tagName !== 'A')) return;
  e.preventDefault();
  let target = href.replace(state.linkBase, '');
  if (/^(https?:|mailto:)/i.test(target)) { T.opener.openUrl(target); return; }
  target = target.split('#')[0];
  try { target = decodeURI(target); } catch { /* a lone % is part of the name */ }
  const rel = normPath((dirname(state.current || '') ? dirname(state.current) + '/' : '') + target);
  if (state.files.includes(rel) || (state.single && (isBoard(rel) || /\.(md|markdown|txt)$/i.test(rel)))) openFile(rel);
  else toast(`Link-Ziel nicht gefunden: ${target}`);
}, true);

/* Sidebar resizing */
(() => {
  const rz = $('#resizer');
  rz.addEventListener('pointerdown', (e) => {
    rz.setPointerCapture(e.pointerId); rz.classList.add('drag');
    const move = (ev) => {
      const w = Math.max(180, Math.min(520, ev.clientX));
      document.documentElement.style.setProperty('--side-w', w + 'px');
      state.settings.sideWidth = w;
    };
    const up = () => { rz.classList.remove('drag'); rz.removeEventListener('pointermove', move); persist(); };
    rz.addEventListener('pointermove', move);
    rz.addEventListener('pointerup', up, { once: true });
  });
})();

/* Keyboard shortcuts */
/* Keyboard shortcuts live in commands.js. */

/* Window close guard */
T.window.getCurrentWindow().onCloseRequested(async (ev) => {
  if (!dirtyFiles().length) return;
  ev.preventDefault();
  if (await guardDirty('beenden')) T.window.getCurrentWindow().destroy();
});

/* Links that point nowhere after files were moved or renamed. The backend knows the renames made
   in PellPad (moves); otherwise it finds the file with the same name elsewhere in the repo. The user picks which links to rewrite. */
const moves = {}; // repo -> [[from, to], ...] renamed in this session, oldest first
const linksDismissed = new Set(); // "Nicht jetzt" counts until PellPad is restarted
const linkKey = (f) => [state.root, f.file, f.old, f.new].join('|');
let linkTimer = 0;
async function checkLinks({ quiet = true } = {}) {
  if (!state.root || state.single) return;
  let fixes = await invoke('broken_links', { root: state.root, moves: moves[state.root] || [] }).catch(() => []);
  fixes = fixes.filter((f) => !isDirty(f.file));
  if (quiet) fixes = fixes.filter((f) => !linksDismissed.has(linkKey(f)));
  if (!fixes.length) { if (!quiet) toast('Alle Links zeigen auf vorhandene Dateien.'); return; }
  if (quiet && modalOpen()) { clearTimeout(linkTimer); linkTimer = setTimeout(() => checkLinks(), 3000); return; } // do not replace an open dialog
  const files = new Set(fixes.map((f) => f.file)).size;
  const rows = fixes.map((f, i) => `<label class="check link-fix"><input type="checkbox" name="f${i}" checked><span><b>${esc(f.file)}</b>, Zeile ${f.line}<small><s>${esc(f.old)}</s><br>${esc(f.new)}</small></span></label>`).join('');
  const r = await modal({
    title: fixes.length === 1 ? 'Ein Link zeigt ins Leere' : `${fixes.length} Links zeigen ins Leere`,
    wide: true, ok: 'Links anpassen', cancel: 'Nicht jetzt',
    body: `<p>Nach dem Verschieben oder Umbenennen zeigen Links in ${files === 1 ? 'einer Datei' : `${files} Dateien`} auf alte Orte. PellPad hat die Dateien hier gefunden:</p><div class="link-fixes">${rows}</div><div class="help">Die Änderung wird als ein Commit gespeichert.</div>`,
  });
  fixes.forEach((f, i) => { if (!r || !r['f' + i]) linksDismissed.add(linkKey(f)); });
  if (!r) return;
  const pick = fixes.filter((_, i) => r['f' + i]);
  if (!pick.length) return;
  try {
    const changed = await invoke('fix_links', { root: state.root, fixes: pick });
    toast(`${pick.length} Link${pick.length === 1 ? '' : 's'} in ${changed.length} Datei${changed.length === 1 ? '' : 'en'} angepasst`);
    await afterPull('außerhalb von PellPad');
    scheduleSync();
  } catch (e) { toast(errText(e), 'error'); }
}

/* Changes from outside (Explorer, another editor, a terminal): the backend watches the repo
   folder and sends "repo-changed". Reload the tree and the open file; unsaved edits stay. */
let diskBusy = false; let diskAgain = false;
async function onDiskChange() {
  if (!state.root) return;
  if (state.syncing) { diskAgain = true; return; } // doSync picks it up when it is done
  if (diskBusy) { diskAgain = true; return; }
  diskBusy = true;
  try { await afterPull('außerhalb von PellPad'); await checkLinks(); } catch {}
  diskBusy = false;
  if (diskAgain) { diskAgain = false; onDiskChange(); }
}
window.__TAURI__.event.listen('repo-changed', () => onDiskChange());

/* Save before the user leaves the app for a while? No: commits only on Ctrl+S
   (or the optional auto-commit). Re-check remote when the window regains focus. */
window.addEventListener('focus', debounce(() => {
  onDiskChange();
  if (state.root && !state.syncing && !state.single) invoke('fetch', { root: state.root }).then(applyStatus).catch(() => {});
}, 1000));

/* --------------------------------------------------------------- startup */

(async function start() {
  await loadSettings();
  document.documentElement.style.setProperty('--side-w', (state.settings.sideWidth || 260) + 'px');
  initEditor();
  renderRecent();
  await state.editorReady;
  renderViews();
  const external = await invoke('startup_file').catch(() => null); // double click in the Explorer
  if (external) await openExternal(external);
  if (!state.root && state.settings.lastRepo) await openRepo(state.settings.lastRepo, { silent: true });
  if (!state.root && !state.settings.sampleDone) await firstRun();
  if (!state.root) { document.body.classList.add('no-repo'); renderRecent(); }
  await showWhatsNew();
  autoCheckUpdate();
})();

/* Keep the highlighted slash-menu entry visible while arrowing through it. */
document.addEventListener('keydown', (e) => {
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
  setTimeout(() => document.querySelector('.vditor-hint .vditor-hint--current')?.scrollIntoView({ block: 'nearest' }), 0);
}, true);
