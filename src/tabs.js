'use strict';
/* Open files as tabs, moving things in the file tree, and files opened from the Explorer.
   There is one editor. A tab in the background keeps its unsaved text in tab.buf:
   { value, diskText, baseline }, the same three values app.js holds for the current file. */

const tabOf = (rel) => state.tabs.find((t) => t.rel === rel);
const isDirty = (rel) => (rel === state.current ? state.dirty : !!tabOf(rel)?.buf);
const dirtyFiles = () => [...new Set([...state.tabs.map((t) => t.rel), state.current])].filter((f) => f && isDirty(f));

function editorScroller() {
  return state.board ? $('#board') : state.plain ? $('#plain') : state.code ? codeEditor().view.scrollDOM : document.querySelector('.vditor-ir pre.vditor-reset');
}

/** Remember text and position of the current file before another one takes the editor. */
function stashCurrent() {
  const t = state.current && tabOf(state.current);
  if (!t) return;
  clearTimeout(state.autoCommitTimer);
  t.scroll = editorScroller()?.scrollTop || 0;
  t.buf = state.dirty ? { value: editorValue(), diskText: state.diskText, baseline: state.baseline } : null;
  if (t.buf && state.settings.autoCommit > 0 && !state.single) setTimeout(() => saveFile(t.rel, { quiet: true }), 0);
}

function rememberTabs() {
  if (!state.root || state.single) return;
  (state.settings.tabs ||= {})[state.root] = state.tabs.map((t) => t.rel).slice(0, 30);
  persist();
}

function renderTabs() {
  const bar = $('#tabs');
  bar.hidden = !state.tabs.length;
  const names = state.tabs.map((t) => basename(t.rel).toLowerCase());
  bar.innerHTML = state.tabs.map((t, i) => {
    const twin = names.indexOf(names[i]) !== names.lastIndexOf(names[i]);
    const dir = twin ? basename(dirname(t.rel)) || basename(state.root || '') : '';
    const on = t.rel === state.current;
    return `<div class="tab${on ? ' active' : ''}${isDirty(t.rel) ? ' dirty' : ''}" role="tab" aria-selected="${on}" data-tab="${esc(t.rel)}" title="${esc(t.rel)}${isDirty(t.rel) ? '\nUngespeicherte Änderungen. ' + (state.single ? 'Strg+S speichert.' : 'Strg+S legt einen Commit an.') : ''}">${isBoard(t.rel) ? icon('scribble-loop') : ''}<span class="t-name">${esc(shortName(t.rel).replace(/\.(md|markdown)$/i, ''))}</span>${dir ? `<small>${esc(dir)}</small>` : ''}<button type="button" class="t-close" tabindex="-1" title="Schließen">${icon('x')}</button></div>`;
  }).join('');
  bar.querySelector('.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

async function closeTab(rel, { force = false } = {}) {
  if (!force && isDirty(rel) && !(await guardDirty('schließen', [rel]))) return false;
  const i = state.tabs.findIndex((t) => t.rel === rel);
  if (i < 0) return true;
  state.tabs.splice(i, 1);
  if (state.prevFile === rel) state.prevFile = null;
  if (state.current === rel) {
    clearTimeout(state.autoCommitTimer);
    state.current = null; state.dirty = false;
    // openFile drops a tab whose file is gone, so try the next neighbour then
    for (let n = state.tabs.length; n > 0 && !state.current && state.tabs.length; n--) await openFile((state.tabs[i] || state.tabs[state.tabs.length - 1]).rel);
    if (!state.current) { showEditor(false); closeHistory(); renderTree(); }
  }
  rememberTabs(); renderTitle();
  if (state.single && !state.current) await leaveSingle();
  return true;
}

async function closeOtherTabs(rel) {
  const others = state.tabs.map((t) => t.rel).filter((r) => r !== rel);
  if (!(await guardDirty('schließen', others))) return;
  if (rel && rel !== state.current) await openFile(rel);
  for (const r of others) await closeTab(r, { force: true });
}

function stepTab(d) {
  const n = state.tabs.length; if (n < 2) return;
  openFile(state.tabs[(state.tabs.findIndex((t) => t.rel === state.current) + d + n) % n].rel);
}

/** True if a file is really gone (the tree hides ignored files, so ask the disk). */
async function fileGone(rel) {
  if (state.files.includes(rel)) return false;
  return invoke('read_file', { root: state.root, rel }).then(() => false, () => true);
}

/** After a pull, a branch switch or changes from outside: check the tabs in the background. */
async function refreshTabs(where) {
  const root = state.root;
  for (const t of [...state.tabs]) {
    if (t.rel === state.current) continue;
    const text = await invoke('read_file', { root, rel: t.rel }).catch(() => null);
    if (root !== state.root) return;
    if (t.rel === state.current) continue;
    if (text === null && !t.buf) await closeTab(t.rel, { force: true });
    else if (text !== null && t.buf && text !== t.buf.diskText) {
      t.buf.diskText = text;
      if (where) toast(`„${basename(t.rel)}“ wurde ${where} geändert. Deine ungespeicherten Änderungen im Tab bleiben. Beim Speichern gewinnt deine Version${state.single ? '' : ', die andere bleibt im Verlauf'}.`, '', 9000);
    }
  }
  renderTabs();
}

$('#tabs').addEventListener('click', (e) => {
  const t = e.target.closest('.tab'); if (!t) return;
  if (e.target.closest('.t-close')) closeTab(t.dataset.tab); else openFile(t.dataset.tab);
});
$('#tabs').addEventListener('mousedown', (e) => { if (e.button === 1) e.preventDefault(); }); // no autoscroll
$('#tabs').addEventListener('auxclick', (e) => { const t = e.target.closest('.tab'); if (t && e.button === 1) closeTab(t.dataset.tab); });
$('#tabs').addEventListener('wheel', (e) => { if (!e.shiftKey) $('#tabs').scrollLeft += e.deltaY; }, { passive: true });
$('#tabs').addEventListener('contextmenu', (e) => {
  e.preventDefault();
  const rel = e.target.closest('.tab')?.dataset.tab; if (!rel) return;
  showMenu(e.clientX, e.clientY, [
    ['Schließen', () => closeTab(rel), '', 'Strg+W', 'x'],
    ...(state.tabs.length > 1 ? [['Andere schließen', () => closeOtherTabs(rel), '', '', 'x-circle'], ['Alle schließen', () => closeOtherTabs(null), '', '', 'x-circle']] : []),
    null,
    ...(state.single ? [] : [['Umbenennen oder verschieben', () => renameFile(rel), '', '', 'pencil-simple']]),
    ['Im Explorer zeigen', () => T.opener.revealItemInDir(state.root + '/' + rel), '', '', 'arrow-square-out'],
  ]);
});

/* ------------------------------------------- move, rename and delete */

/** Everything that remembers a path follows the file or folder to its new place. */
function remapPaths(from, to, isDir) {
  const map = (p) => (p === from ? to : isDir && p?.startsWith(from + '/') ? to + p.slice(from.length) : p);
  const cur = state.current && map(state.current) !== state.current;
  const value = cur ? editorValue() : null; // read with the old link base
  state.tabs.forEach((t) => { t.rel = map(t.rel); });
  state.prevFile = map(state.prevFile);
  state.recentFiles = (state.recentFiles || []).map(map);
  state.openFolders = new Set([...state.openFolders].map(map));
  if (!cur) return;
  const { diskText, baseline, dirty } = state;
  const top = editorScroller()?.scrollTop || 0;
  state.current = map(state.current);
  setEditorKind(state.current); setLinkBase();
  loadIntoEditor(value);
  Object.assign(state, { diskText, baseline: dirty ? baseline : state.baseline, dirty });
  editorScroller().scrollTop = top;
  state.settings.lastFile[state.root] = state.current; persist();
}

async function movePath(from, to, isDir, { undo = false } = {}) {
  if (!to || from === to) return false;
  if (!(await ensureProposalBranch())) return false;
  clearTimeout(state.autoCommitTimer);
  const guard = await guardWorkflowPush([to]);
  diskBusy = true; // our own move must not look like a deletion from outside
  try {
    await invoke(isDir ? 'rename_folder' : 'rename_file', { root: state.root, from, to });
    (moves[state.root] ||= []).push([from, to]);
    remapPaths(from, to, isDir);
    if (dirname(to)) dirname(to).split('/').reduce((acc, part) => { const p = acc ? acc + '/' + part : part; state.openFolders.add(p); return p; }, '');
    await refreshFiles(); rememberTabs(); renderTitle(); scheduleSync(); guard.done();
  } catch (e) { guard.undo(); toast(errText(e), 'error'); await refreshFiles(); return false; }
  finally { diskBusy = false; }
  if (undo) toastAction(`„${basename(from)}“ liegt jetzt in ${dirname(to) ? `„${dirname(to)}“` : 'der obersten Ebene'}`, 'Rückgängig', () => movePath(to, from, isDir));
  checkLinks();
  return true;
}

async function renameFolder(from) {
  const v = await promptText('Ordner umbenennen oder verschieben', 'Neuer Pfad im Repository', from, 'Alle Dateien im Ordner ziehen mit um.');
  if (v) await movePath(from, normPath(v.replace(/\\/g, '/')).replace(/\/+$/, ''), true);
}

async function deleteFolder(rel) {
  let info;
  try { info = await invoke('folder_info', { root: state.root, rel }); } catch (e) { toast(errText(e), 'error'); return; }
  const files = (n) => (n === 1 ? 'eine Datei' : `${n} Dateien`);
  const open = dirtyFiles().filter((f) => f.startsWith(rel + '/')).length;
  const lost = info.unsaved ? ` Achtung: Für ${files(info.unsaved)} darin gibt es Inhalte, die noch in keinem Commit stehen. Diese sind danach endgültig weg.` : '';
  const text = `„${rel}“ enthält ${files(info.files)}. Der Ordner wird gelöscht und die Löschung committet. Committete Stände bleiben in der Git-Historie erhalten.${lost}${open ? ' Ungespeicherte Änderungen in offenen Tabs gehen ebenfalls verloren.' : ''}`;
  if (!(await ask('Ordner löschen?', text, 'Löschen', true))) return;
  if (!(await ensureProposalBranch())) return;
  diskBusy = true;
  try {
    await invoke('delete_folder', { root: state.root, rel });
    const inside = state.tabs.filter((x) => x.rel.startsWith(rel + '/')).sort((a, b) => (a.rel === state.current) - (b.rel === state.current)); // current last
    for (const t of inside) await closeTab(t.rel, { force: true });
    scheduleSync();
  } catch (e) { toast(errText(e), 'error'); }
  finally { diskBusy = false; }
  await refreshFiles(); renderTitle();
}

/* Drag files and folders in the tree. */
let drag = null; let dragOpen = 0;
const treeEl = $('#tree');
function dropDir(e) {
  if (!drag || !e.target.closest('#tree')) return null;
  const n = e.target.closest('.node');
  const dir = n ? n.dataset.dir ?? dirname(n.dataset.file) : '';
  if (dir === dirname(drag.path) || (drag.isDir && (dir === drag.path || dir.startsWith(drag.path + '/')))) return null;
  return dir;
}
function clearDrop() { clearTimeout(dragOpen); treeEl.classList.remove('drop-root'); treeEl.querySelectorAll('.drop').forEach((x) => x.classList.remove('drop')); }
treeEl.addEventListener('dragstart', (e) => {
  const n = e.target.closest?.('.node'); if (!n) return;
  drag = { path: n.dataset.dir || n.dataset.file, isDir: !!n.dataset.dir };
  e.dataTransfer.effectAllowed = 'move';
  e.dataTransfer.setData('application/x-pellpad', drag.path);
});
treeEl.addEventListener('dragend', () => { drag = null; clearDrop(); });
let dropNow = null;
/** A page dragged from the tree onto the open drawing becomes a card there. */
const dropsOnBoard = (e) => !!drag && !drag.isDir && isPage(drag.path) && state.board && !!e.target.closest?.('#board');
treeEl.addEventListener('dragleave', (e) => { if (!treeEl.contains(e.relatedTarget)) { dropNow = null; clearDrop(); } });
document.addEventListener('dragover', (e) => {
  if (!drag) { // files from the Explorer: only the Markdown editor takes them (images)
    if (e.dataTransfer?.types.includes('Files') && !e.target.closest?.('.vditor-ir, #board')) { e.preventDefault(); e.dataTransfer.dropEffect = 'none'; }
    return;
  }
  if (dropsOnBoard(e)) { e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = 'move'; return; }
  const dir = dropDir(e);
  if (dir === null) { dropNow = null; clearDrop(); return; }
  e.preventDefault(); e.dataTransfer.dropEffect = 'move';
  const folder = e.target.closest('.node.folder');
  if (dir === dropNow) return;
  dropNow = dir; clearDrop();
  const el = dir && treeEl.querySelector(`.node[data-dir="${CSS.escape(dir)}"]`);
  if (el) el.classList.add('drop'); else treeEl.classList.add('drop-root');
  if (folder && !folder.classList.contains('open')) dragOpen = setTimeout(() => { state.openFolders.add(dir); folder.classList.add('open'); folder.nextElementSibling.hidden = false; }, 700);
}, true);
document.addEventListener('drop', (e) => {
  if (!drag) { if (!e.target.closest?.('.vditor-ir, #board')) e.preventDefault(); return; }
  e.preventDefault(); e.stopPropagation();
  if (dropsOnBoard(e)) addCard(drag.path, { x: e.clientX, y: e.clientY });
  const dir = dropDir(e); const d = drag;
  drag = null; dropNow = null; clearDrop();
  if (dir !== null) movePath(d.path, (dir ? dir + '/' : '') + basename(d.path), d.isDir, { undo: true });
}, true);

function toastAction(msg, label, fn) {
  const el = document.createElement('div');
  el.className = 'toast with-action';
  el.innerHTML = `<span>${esc(msg)}</span><button type="button">${esc(label)}</button>`;
  el.querySelector('button').onclick = () => { el.remove(); fn(); };
  $('#toasts').appendChild(el);
  setTimeout(() => el.remove(), 8000);
}

/* ------------------------------------------- opened from the Explorer */

async function openExternal(path) {
  try {
    const f = await invoke('locate_file', { path });
    if (!f.root) { await openSingle(f.dir, f.rel); return; }
    if (f.root !== state.root || state.single) await openRepo(f.root);
    if (f.root === state.root) await openFile(f.rel);
  } catch (e) { toast(errText(e), 'error'); }
}
T.event.listen('open-file', (e) => openExternal(e.payload));
