'use strict';
/* Status bar: last change of the open file, word count (also of the selection) and the text statistics popup. */

/* ----------------------------------------------------------- last change */

function agoTime(d) {
  const s = Math.max(0, (Date.now() - d) / 1000);
  if (s < 60) return 'gerade eben';
  if (s < 3600) return `vor ${Math.floor(s / 60)} Min.`;
  const midnight = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate());
  const days = Math.round((midnight(new Date()) - midnight(d)) / 86400000); // calendar days, also across DST
  if (days <= 0) return `vor ${Math.floor(s / 3600)} Std.`;
  if (days === 1) return 'gestern';
  if (days < 7) return `vor ${days} Tagen`;
  return d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

let lastChange = null; // { root, rel, author, time, message }

function renderLast() {
  const btn = $('#sb-last');
  const c = lastChange;
  btn.hidden = !(c && state.root === c.root && state.current === c.rel);
  if (btn.hidden) return;
  const d = new Date(c.time * 1000);
  btn.innerHTML = `${icon('user')}<span class="l-who">${esc(c.author)}</span><span>${esc(agoTime(d))}</span>`;
  btn.title = `Zuletzt geändert von ${c.author} am ${d.toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' })}\n${c.message}\nKlicken für den Verlauf`;
}

const loadLast = debounce(async () => {
  const { root, current: rel } = state;
  if (!root || !rel || state.single) return;
  const c = await invoke('last_change', { root, rel }).catch(() => null);
  if (root !== state.root || rel !== state.current) return;
  lastChange = c && { ...c, root, rel };
  renderLast();
}, 150);

/** Hides a stale entry at once, then asks Git for the current one. */
function updateLast() { renderLast(); loadLast(); }

setInterval(renderLast, 30000);
$('#sb-last').onclick = () => $('#view-history').click();

/* ----------------------------------------------------------------- words */

const num = (n) => n.toLocaleString('de-DE');
const countWords = (text) => text.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;

/** Markdown without its markup: what a reader sees. */
function readable(md) {
  return md
    .replace(/^---\n[\s\S]*?\n---(\n|$)/, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/^\s*(```|~~~).*$/gm, '')
    .replace(/^\s*\|?(\s*:?-+:?\s*\|)+(\s*:?-+:?)?\s*$/gm, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s*(?:>\s*)*(?:#{1,6}\s+|(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?)?/gm, '')
    .replace(/<\/?[a-z][^>\n]*>/gi, '')
    .replace(/\*\*|__|~~|[*`]/g, '')
    .replace(/\|/g, ' ')
    .replace(/[ \t]+/g, ' ').replace(/^ | $/gm, '').replace(/\n{2,}/g, '\n').trim();
}

function textStats(src, markdown) {
  src = src.replace(/\r\n/g, '\n');
  const text = markdown ? readable(src) : src;
  const s = { words: countWords(text), chars: [...text.replace(/\n/g, '')].length, solid: [...text.replace(/\s/g, '')].length };
  if (!markdown) return { ...s, paragraphs: src.split(/\n\s*\n/).filter((b) => b.trim()).length };
  const body = src.replace(/^---\n[\s\S]*?\n---(\n|$)/, '').replace(/^\s*(```|~~~)[\s\S]*?^\s*\1.*$/gm, '')
    .replace(/^([^\s#>|\-*+].*)\n(=+|-+) *$/gm, '# $1');
  const heading = /^ {0,3}#{1,6}\s.*$/gm;
  return {
    ...s,
    headings: (body.match(heading) || []).length,
    paragraphs: body.replace(heading, '\n').split(/\n\s*\n/)
      .filter((b) => b.trim() && !/^\s*([-*+]\s|\d+[.)]\s|\||>|<|!\[[^\]]*\]\([^)]*\)\s*$|([-*_]\s*){3,}$)/.test(b)).length,
  };
}

/** Selected text in the editor, '' if there is none. */
function selectedText() {
  if (state.board) return '';
  if (state.plain) { const t = $('#plain'); return t.value.slice(t.selectionStart, t.selectionEnd); }
  const sel = getSelection();
  const pre = document.querySelector('.vditor-ir pre.vditor-reset');
  if (!pre || !sel.rangeCount || sel.isCollapsed || !pre.contains(sel.anchorNode) || !pre.contains(sel.focusNode)) return '';
  const frag = sel.getRangeAt(0).cloneContents();
  // The editor keeps the Markdown characters and a rendered copy of code blocks in the page.
  frag.querySelectorAll('.vditor-ir__preview, span.vditor-ir__marker, [data-type="yaml-front-matter"], img').forEach((x) => x.remove());
  frag.querySelectorAll('p, h1, h2, h3, h4, h5, h6, li, td, th, pre, div, blockquote, br').forEach((x) => { x.before('\n'); x.after('\n'); });
  return frag.textContent.replace(/[\u200b\u2063]/g, '');
}

let stats = null; // of the whole file, null for code files

function renderWords() {
  if (!stats) return;
  const part = Math.min(countWords(selectedText()), stats.words);
  $('#sb-words').textContent = part ? `${num(part)} von ${num(stats.words)} ${stats.words === 1 ? 'Wort' : 'Wörtern'}`
    : `${num(stats.words)} ${stats.words === 1 ? 'Wort' : 'Wörter'}`;
}

const updateWords = debounce(() => {
  const btn = $('#sb-words');
  stats = null;
  btn.disabled = !!(state.code || state.board);
  btn.title = btn.disabled ? '' : 'Textstatistik';
  if (!vditor || !state.current) btn.textContent = '';
  else if (state.board) btn.textContent = 'Zeichnung';
  else if (state.code) btn.textContent = `${{ yaml: 'YAML', jinja: 'Jinja', ini: 'INI' }[state.code]} · ${editorValue().split('\n').length} Zeilen`;
  else { stats = textStats(editorValue(), !state.plain); renderWords(); }
  if (statsOpen()) stats ? showStats() : hideMenu();
}, 250);

document.addEventListener('selectionchange', debounce(renderWords, 80));

/* ------------------------------------------------------ statistics popup */

const statsOpen = () => !$('#menu').hidden && !!$('#menu .m-stats');

function showStats() {
  const min = Math.round(stats.words / 200); // 200 words per minute
  const rows = [
    ['Wörter', num(stats.words)],
    ['Zeichen', num(stats.chars)],
    ['Ohne Leerzeichen', num(stats.solid)],
    ['Absätze', num(stats.paragraphs)],
    ...(stats.headings === undefined ? [] : [['Überschriften', num(stats.headings)]]),
    ['Lesezeit', !stats.words ? '-' : min < 1 ? 'unter 1 Min.' : `ca. ${num(min)} Min.`],
  ];
  showMenu(0, 0, []);
  const m = $('#menu');
  m.innerHTML = `<dl class="m-stats">${rows.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>`;
  const r = $('#sb-words').getBoundingClientRect();
  m.style.left = Math.max(8, Math.min(r.left, innerWidth - m.offsetWidth - 8)) + 'px';
  m.style.top = Math.max(8, r.top - m.offsetHeight - 6) + 'px';
}

let statsWereOpen = false;
$('#sb-words').addEventListener('mousedown', (e) => { e.preventDefault(); statsWereOpen = statsOpen(); }); // keep the selection
$('#sb-words').addEventListener('click', (e) => {
  if (stats && !(e.detail && statsWereOpen)) showStats(); // a mousedown outside the menu has already closed it
});
