'use strict';
/* Drawings (Excalidraw). Two file types: .excalidraw is plain JSON, .excalidraw.svg is a normal picture
   that carries the editable drawing inside, so it also shows up in Markdown pages and on GitHub.
   Inside PellPad the value of a drawing is always its scene as JSON; only saving turns it into SVG.
   The library lives in vendor/excalidraw (build-board.mjs) and loads with the first drawing. */

const BOARD_EXT = /\.excalidraw(\.svg)?$/i;
const isBoard = (rel) => BOARD_EXT.test(rel || '');
const isPage = (rel) => /\.(md|markdown)$/i.test(rel || '');
/** File name as shown in the tree and in tabs. */
const shortName = (rel) => basename(rel).replace(BOARD_EXT, '');

let boardLib = null; let boardLoading = null; let boardView = null;
function loadBoardLib() {
  return (boardLoading ||= (async () => {
    window.EXCALIDRAW_ASSET_PATH = new URL('vendor/excalidraw/', location.href).href;
    const css = document.createElement('link');
    css.rel = 'stylesheet'; css.href = 'vendor/excalidraw/board.css';
    const styled = new Promise((resolve, reject) => { css.onload = resolve; css.onerror = reject; });
    document.head.prepend(css); // before style.css, which adapts the colours
    [boardLib] = await Promise.all([import('./vendor/excalidraw/board.js'), styled]);
  })().catch((e) => { boardLoading = null; throw e; }));
}

/** The editor for drawings. loadBoardLib() must have finished. */
function boardEditor() {
  if (!boardView) {
    boardView = boardLib.mount($('#board'), {
      onChange: () => { if (state.board && !state.dirty) { state.dirty = true; renderTitle(); } boardInput(); },
      onLink: (link) => openBoardLink(link),
      isPage: (link) => isPage(link) && !/^[a-z]+:/i.test(link),
      renderPage: renderPageCard,
    });
    boardView.setDark(document.body.classList.contains('dark'));
  }
  return boardView;
}
const boardInput = debounce(() => { if (state.board) onInput(); }, 300); // comparing a large drawing takes a moment

/** Scene (JSON) -> content of the file. */
const boardFile = async (rel, json) => { await loadBoardLib(); return /\.svg$/i.test(rel) ? boardLib.toSvgText(json, await cardPages(rel, json)) : json; };
/** Picture of a drawing for the history and for printing. */
const boardPicture = async (rel, json) => boardLib.toSvg(json, { embed: false, pages: await cardPages(rel, json) });
/** The pages on a drawing show their content in the saved picture, so Ctrl+S can also mean "bring them up to date". */
const hasCards = (json) => boardLib.cardLinks(json).length > 0;

/* ---------------------------------------------------- pages as cards */

const pageTitle = (rel) => shortName(rel).replace(/\.(md|markdown)$/i, '');
/** Text of a page, with unsaved changes if it is open. null if it does not exist. */
async function pageText(rel) {
  if (!rel) return null;
  if (rel === state.current) return editorValue();
  return tabOf(rel)?.buf?.value ?? invoke('read_file', { root: state.root, rel }).catch(() => null);
}

/** Rendered Markdown -> plain blocks for the picture. */
function pageBlocks(html) {
  const out = []; const doc = new DOMParser().parseFromString(html, 'text/html');
  const flat = (n) => n.textContent.replace(/\s+/g, ' ').trim();
  const add = (kind, text, more) => { if (text) out.push({ kind, text, ...more }); };
  const walk = (parent, indent) => {
    for (const n of parent.children) {
      const tag = n.tagName;
      if (/^H[1-6]$/.test(tag)) add(['h1', 'h2'][tag[1] - 1] || 'h3', flat(n), { indent });
      else if (tag === 'UL' || tag === 'OL') {
        [...n.children].forEach((li, i) => {
          const box = li.querySelector(':scope > input, :scope > p > input');
          const own = li.cloneNode(true); own.querySelectorAll('ul, ol').forEach((x) => x.remove());
          add('text', flat(own) || ' ', { indent: indent + 1, mark: box ? (box.checked ? '☑' : '☐') : tag === 'OL' ? `${(n.start || 1) + i}.` : '•' });
          li.querySelectorAll(':scope > ul, :scope > ol').forEach((sub) => { const w = document.createElement('div'); w.append(sub.cloneNode(true)); walk(w, indent + 1); });
        });
      } else if (tag === 'PRE') n.textContent.trimEnd().split('\n').forEach((l) => add('code', l, { indent }));
      else if (tag === 'TABLE') n.querySelectorAll('tr').forEach((r) => add('text', [...r.children].map(flat).join('  |  '), { indent }));
      else if (tag === 'BLOCKQUOTE') walk(n, indent + 1);
      else if (tag === 'DIV') walk(n, indent);
      else add('text', flat(n), { indent });
    }
  };
  walk(doc.body, 0);
  return out;
}

async function cardPages(from, json) {
  const pages = {};
  for (const link of boardLib.cardLinks(json)) {
    const rel = linkTarget(from, link); const text = await pageText(rel);
    pages[link] = text === null ? { title: pageTitle(link), blocks: [{ kind: 'text', text: 'Diese Seite gibt es nicht mehr.' }] }
      : { title: pageTitle(rel), blocks: pageBlocks(await Vditor.md2html(text, { cdn: CDN, markdown: { autoSpace: false, fixTermTypo: false } })) };
  }
  return pages;
}

/** Puts a page on the open drawing, as high as its content needs. */
async function addCard(page, point) {
  const rel = state.current; const link = relLink(rel, page);
  const probe = document.createElement('div');
  probe.className = 'page-card probe'; probe.style.width = boardLib.CARD_WIDTH + 'px';
  document.body.append(probe);
  try {
    await renderPageCard(link, probe);
    if (rel === state.current) boardEditor().addPage(link, Math.max(120, Math.min(480, Math.ceil(probe.scrollHeight) + 8)), point);
  } finally { probe.remove(); }
  focusEditor();
}

/* ---------------------------------------------------------------- links */

const linkText = (s) => s.split('/').map((x) => x.replace(/[%\s()<>#?]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0'))).join('/');
function relLink(from, to) {
  const d = dirname(from) ? dirname(from).split('/') : []; const t = to.split('/');
  let n = 0; while (n < d.length && n < t.length - 1 && d[n] === t[n]) n++;
  return linkText([...d.slice(n).map(() => '..'), ...t.slice(n)].join('/'));
}
/** File a relative link points to. After a move: the only file with the same name. */
function linkTarget(from, link) {
  let t = link.split('#')[0];
  try { t = decodeURIComponent(t); } catch { /* a lone % is part of the name */ }
  const rel = normPath((dirname(from) ? dirname(from) + '/' : '') + t);
  if (state.files.includes(rel) || state.single) return rel;
  const same = state.files.filter((f) => basename(f) === basename(t));
  return same.length === 1 ? same[0] : null;
}
function openBoardLink(link, from = state.current) {
  if (/^(https?:|mailto:)/i.test(link)) { T.opener.openUrl(link); return; }
  const rel = linkTarget(from, link);
  if (rel && (isPage(rel) || isBoard(rel) || state.files.includes(rel))) openFile(rel); else toast(`Link-Ziel nicht gefunden: ${link}`);
}

/** Page shown on a drawing: head with the name, below it the rendered Markdown. */
async function renderPageCard(link, el) {
  const from = state.current; const rel = linkTarget(from, link);
  el.innerHTML = `<div class="pc-head">${icon('file-text')}<span>${esc(pageTitle(rel || link))}</span></div><div class="pc-body vditor-reset"></div>`;
  const body = el.lastChild;
  const root = state.root; const text = await pageText(rel);
  if (typeof text !== 'string') { body.textContent = 'Diese Seite gibt es nicht mehr.'; return; }
  const dark = document.body.classList.contains('dark');
  const opts = previewOpts(dark);
  opts.markdown.linkBase = T.core.convertFileSrc(root + (dirname(rel) ? '/' + dirname(rel) : '')) + '/';
  await Vditor.preview(body, text, { cdn: CDN, mode: dark ? 'dark' : 'light', ...opts });
  refreshBoardImages(body);
  body.addEventListener('click', (e) => {
    const a = e.target.closest('a[href]'); if (!a) return;
    e.preventDefault(); e.stopPropagation();
    const href = a.getAttribute('href').replace(opts.markdown.linkBase, '');
    if (!href.startsWith('#')) openBoardLink(href, rel);
  });
}

/* --------------------------------------------------- create and connect */

async function createBoard(rel) {
  if (!(await ensureProposalBranch())) return false;
  try {
    const content = await boardFile(rel, (await loadBoardLib(), boardLib.parse('')));
    await invoke('create_file', { root: state.root, rel, content });
  } catch (e) { toast(errText(e), 'error'); return false; }
  await refreshFiles(); scheduleSync();
  return true;
}
const boardPath = (v) => { const p = normPath(v.trim().replace(/\\/g, '/')); return !p || isBoard(p) ? p : p + '.excalidraw.svg'; };

async function newBoard(dir = '') {
  if (!state.root || state.single) return;
  const base = dir || (state.current ? dirname(state.current) : '');
  const prefix = base ? base + '/' : '';
  setTimeout(() => { const i = $('#modal input'); if (i) i.setSelectionRange(prefix.length, i.value.length); }, 60);
  const v = await promptText('Neue Zeichnung', 'Pfad im Repository', prefix + 'Neue Zeichnung',
    'Wird als .excalidraw.svg gespeichert: ein normales Bild, das auch auf GitHub sichtbar ist und sich hier weiter bearbeiten lässt.');
  const rel = v && boardPath(v);
  if (rel && await createBoard(rel)) await openFile(rel);
}

/** Markdown that shows a drawing in a page. Plain .excalidraw files are no pictures, so they get a link. */
const boardMd = (page, rel) => `${/\.svg$/i.test(rel) ? '!' : ''}[${shortName(rel).replace(/[[\]]/g, '')}](${relLink(page, rel)})`;

/** "/zeichnung" in a page: a new drawing next to it, or one that exists. */
async function insertBoard() {
  const page = state.current;
  if (state.single) { toast('Zeichnungen in Seiten gibt es nur in einem Repository.'); return; }
  const boards = state.files.filter(isBoard);
  const stem = basename(page).replace(/\.[^.]+$/, '');
  let name = stem; for (let i = 2; boards.some((b) => shortName(b) === name); i++) name = `${stem} ${i}`;
  const r = await modal({
    title: 'Zeichnung einfügen', ok: 'Einfügen',
    body: `<label>Name der neuen Zeichnung</label><input type="text" name="name" value="${esc(name)}" spellcheck="false">
      ${boards.length ? `<label>Oder eine vorhandene nehmen</label><select name="have"><option value="">Neue Zeichnung anlegen</option>${boards.map((b) => `<option value="${esc(b)}">${esc(b.replace(BOARD_EXT, ''))}</option>`).join('')}</select>` : ''}`,
  });
  if (!r || state.current !== page) return;
  let rel = r.have;
  if (!rel) {
    rel = r.name.trim() && boardPath((dirname(page) ? dirname(page) + '/' : '') + r.name);
    if (!rel || !(await createBoard(rel)) || state.current !== page) return;
  }
  restoreEditorSelection();
  vditor.insertValue(boardMd(page, rel));
  onInput();
  if (!r.have) await openFile(rel);
}

/** Choose a Markdown page. Resolves to its path or null. */
async function pickPage(title, ok) {
  const pages = state.files.filter(isPage);
  if (!pages.length) { toast('In diesem Repository gibt es noch keine Markdown-Seite.'); return null; }
  const r = await modal({ title, ok, body: `<label>Seite</label><select name="page">${pages.map((p) => `<option value="${esc(p)}">${esc(p)}</option>`).join('')}</select>` });
  return r ? r.page : null;
}

async function boardAddPage() {
  const rel = state.current; const page = await pickPage('Seite auf die Zeichnung legen', 'Einfügen');
  if (page && rel === state.current) await addCard(page);
}
async function boardLinkPage() {
  const rel = state.current; const page = await pickPage('Auswahl mit einer Seite verlinken', 'Verlinken');
  if (page && rel === state.current) boardEditor().linkSelection(relLink(rel, page), pageTitle(page));
  focusEditor();
}
async function boardIntoPage() {
  const rel = state.current; const page = await pickPage('Zeichnung in eine Seite einfügen', 'Am Ende einfügen');
  if (!page || rel !== state.current) return;
  await openFile(page);
  if (state.current !== page) return;
  vditor.setValue(editorValue().replace(/\n*$/, '\n\n') + boardMd(page, rel) + '\n');
  onInput();
  const s = editorScroller(); s.scrollTop = s.scrollHeight;
  toast('Am Ende der Seite eingefügt. Mit Strg+S speichern.');
}

$('#view-pages').onclick = async (e) => {
  const r = e.currentTarget.getBoundingClientRect(); const rel = state.current;
  const hits = await invoke('search', { root: state.root, query: linkText(basename(rel)) }).catch(() => []);
  if (rel !== state.current) return;
  const used = [...new Set(hits.map((h) => h.file))].filter(isPage).slice(0, 8);
  showMenu(r.left, r.bottom + 4, [
    ['Seite als Karte einfügen', boardAddPage, '', '', 'file-text'],
    ['Auswahl mit Seite verlinken', boardLinkPage, '', '', 'link'],
    ['Zeichnung in Seite einfügen', boardIntoPage, '', '', 'image'],
    ...(used.length ? [null, ...used.map((f) => [`Eingebunden in ${basename(f)}`, () => openFile(f), '', '', 'article'])] : []),
  ]);
};

/** The web view keeps pictures by address, so a drawing changed since then would show its old state. */
function refreshBoardImages(box) {
  box.querySelectorAll('img[src*=".excalidraw"]').forEach((img) => {
    if (img.src.startsWith(T.core.convertFileSrc(''))) fetch(img.src, { cache: 'reload' }).then((r) => r.text()).then((svg) => {
      img.classList.toggle('photo', svg.includes('<image ')); // the dark design would turn photos into negatives
      img.src = img.src;
    }).catch(() => {});
  });
}

/* Double click on a drawing in a page opens it, Ctrl+click too. The first click makes the editor show the
   Markdown and moves the picture, so the second one counts by time and place, not by its target. */
let picked = null; let opened = 0; // { link, x, y } of the last mousedown on a drawing
document.addEventListener('mousedown', (e) => {
  if (e.button !== 0) return;
  const img = e.target.closest?.('#editor img, #history-preview img');
  const src = img && (img.getAttribute('src') || '').replace(state.linkBase, '');
  const link = src && isBoard(src) && !/^(https?|data):/i.test(src) ? src : null;
  const again = e.detail === 2 && picked && Math.hypot(e.clientX - picked.x, e.clientY - picked.y) < 6 ? picked.link : null;
  const open = again || (e.ctrlKey && link);
  picked = link ? { link, x: e.clientX, y: e.clientY } : null;
  if (!open) return;
  e.preventDefault(); e.stopPropagation(); picked = null; opened = Date.now();
  openBoardLink(open);
}, true);
// Vditor would show the picture full screen on a double click.
document.addEventListener('dblclick', (e) => { if (Date.now() - opened < 800) { e.preventDefault(); e.stopPropagation(); } }, true);
