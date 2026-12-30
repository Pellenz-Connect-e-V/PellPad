'use strict';
/* Find and replace in the open file, and printing. Works on all three editors:
   Markdown: ranges in the page, painted with the CSS highlight API (the document is not touched).
   Code: CodeMirror decorations. Text: a layer of marks behind the textarea. */

const FIND = { open: false, cs: false, hits: [], cur: 0, expanded: null };
const mdRoot = () => document.querySelector('.vditor-ir pre.vditor-reset');

function findRe() {
  const q = $('#find-q').value;
  return q ? new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), FIND.cs ? 'g' : 'gi') : null;
}

function collectHits(re) {
  if (!re || state.board) return [];
  if (state.plain || state.code) return [...editorValue().matchAll(re)].map((m) => ({ a: m.index, b: m.index + m[0].length }));
  const out = [];
  for (const block of mdRoot().children) {
    const nodes = []; let text = '';
    const w = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
    while (w.nextNode()) {
      if (w.currentNode.parentElement.closest('.vditor-ir__preview')) continue; // rendered copy of a code block
      nodes.push([w.currentNode, text.length]); text += w.currentNode.data;
    }
    const at = (pos, end) => {
      for (let i = nodes.length - 1; i >= 0; i--) if (end ? nodes[i][1] < pos : nodes[i][1] <= pos) return [nodes[i][0], pos - nodes[i][1]];
    };
    for (const m of text.matchAll(re)) {
      const r = document.createRange();
      r.setStart(...at(m.index)); r.setEnd(...at(m.index + m[0].length, true));
      out.push(r);
    }
  }
  return out;
}

function paintHits() {
  const { hits, cur } = FIND;
  CSS.highlights.delete('find'); CSS.highlights.delete('find-cur');
  $('#plain-marks').hidden = !(FIND.open && state.plain);
  if (state.code) codeEditor().showHits(hits, cur);
  else if (state.plain) {
    if (FIND.open) {
      const v = editorValue(); let pos = 0;
      $('#plain-marks').innerHTML = hits.map((h, i) => { const s = esc(v.slice(pos, h.a)) + `<mark class="${i === cur ? 'hit-cur' : 'hit-all'}">${esc(v.slice(h.a, h.b))}</mark>`; pos = h.b; return s; }).join('') + esc(v.slice(pos)) + '\n';
      $('#plain-marks').style.width = $('#plain').clientWidth + 'px';
      $('#plain-marks').scrollTop = $('#plain').scrollTop;
    }
  } else if (hits.length) {
    CSS.highlights.set('find', new Highlight(...hits.filter((_, i) => i !== cur)));
    CSS.highlights.set('find-cur', new Highlight(hits[cur]));
  }
  const q = $('#find-q').value;
  $('#find-count').textContent = !q ? '' : hits.length ? `${cur + 1} von ${hits.length}` : 'Nichts gefunden';
  $('#find').classList.toggle('none', !!q && !hits.length);
  ['#find-prev', '#find-next', '#find-one', '#find-all'].forEach((s) => { $(s).disabled = !hits.length; });
}

function collapseHit() { FIND.expanded?.classList.remove('vditor-ir__node--expand'); FIND.expanded = null; }

function revealHit() {
  const h = FIND.hits[FIND.cur]; if (!h) return;
  if (state.code) return; // showHits scrolls
  if (state.plain) {
    const m = $('#plain-marks .hit-cur');
    if (m) $('#plain').scrollTop = m.offsetTop - $('#plain').clientHeight / 2;
    return;
  }
  collapseHit();
  const node = h.startContainer.parentElement?.closest('.vditor-ir__node'); // link targets and markers are hidden until expanded
  if (node && !node.classList.contains('vditor-ir__node--expand')) { node.classList.add('vditor-ir__node--expand'); FIND.expanded = node; }
  const pre = mdRoot(); const r = h.getBoundingClientRect(); const p = pre.getBoundingClientRect();
  if (r.top < p.top + 40 || r.bottom > p.bottom - 40) pre.scrollTop += r.top - p.top - p.height / 3;
}

function runFind({ keep = true, reveal = false } = {}) {
  if (!FIND.open || !state.current) return;
  FIND.hits = collectHits(findRe());
  FIND.cur = keep ? Math.max(0, Math.min(FIND.cur, FIND.hits.length - 1)) : 0;
  paintHits();
  if (reveal) revealHit();
}
const findRefresh = debounce(() => runFind(), 120);

function openFind(replace) {
  if (!state.current || state.board) return;
  const sel = state.plain ? $('#plain').value.slice($('#plain').selectionStart, $('#plain').selectionEnd)
    : state.code ? codeEditor().view.state.sliceDoc(codeEditor().view.state.selection.main.from, codeEditor().view.state.selection.main.to)
    : getSelection().toString();
  const inBar = document.activeElement?.closest?.('#find');
  FIND.open = true; $('#find').hidden = false;
  if (replace !== undefined) $('#find-rep').hidden = !replace;
  if (!inBar && sel && sel.length <= 100 && !sel.includes('\n')) $('#find-q').value = sel;
  $('#find-q').focus(); $('#find-q').select();
  runFind({ keep: false, reveal: true });
}

function closeFind() {
  FIND.open = false; $('#find').hidden = true; FIND.hits = []; FIND.cur = 0;
  collapseHit(); paintHits();
  if (state.current) focusEditor();
}

function stepFind(d) {
  if (!FIND.open) return openFind();
  runFind();
  const n = FIND.hits.length; if (!n) return;
  FIND.cur = (FIND.cur + d + n) % n;
  paintHits(); revealHit();
}

/** Types over the current selection, so undo works as if the user had typed it. */
const typeOver = (text) => (text ? document.execCommand('insertText', false, text) : document.execCommand('delete'));

async function replaceOne() {
  runFind();
  const h = FIND.hits[FIND.cur]; if (!h) return;
  const text = $('#find-r').value; const back = document.activeElement;
  if (state.code) codeEditor().replace([h], text);
  else if (state.plain) { const ta = $('#plain'); ta.focus(); ta.setSelectionRange(h.a, h.b); typeOver(text); }
  else {
    revealHit(); mdRoot().focus({ preventScroll: true });
    const s = getSelection(); s.removeAllRanges(); s.addRange(h); typeOver(text);
  }
  FIND.expanded = null;
  await new Promise((r) => setTimeout(r, 60)); // the Markdown editor redraws the block
  back?.focus({ preventScroll: true });
  if (findRe().test(text)) FIND.cur++; // do not find our own replacement again
  runFind({ reveal: true });
}

function replaceAll() {
  const re = findRe(); if (!re) return;
  const v = editorValue(); const text = $('#find-r').value;
  let n = 0; const out = v.replace(re, () => { n++; return text; });
  if (!n) return;
  const top = editorScroller().scrollTop;
  if (state.code) codeEditor().replace(collectHits(re), text);
  else if (state.plain) { const ta = $('#plain'); ta.focus(); ta.select(); typeOver(out); $('#find-r').focus(); }
  else { vditor.setValue(out); onInput(); }
  editorScroller().scrollTop = top;
  FIND.expanded = null;
  runFind({ keep: false });
  toast(n === 1 ? 'Eine Stelle ersetzt' : `${n} Stellen ersetzt`);
}

$('#find-q').addEventListener('input', () => runFind({ keep: false, reveal: true }));
$('#find').addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' || e.target.tagName !== 'INPUT') return;
  e.preventDefault();
  if (e.target.id === 'find-r') replaceOne(); else stepFind(e.shiftKey ? -1 : 1);
});
$('#find-next').onclick = () => stepFind(1);
$('#find-prev').onclick = () => stepFind(-1);
$('#find-close').onclick = closeFind;
$('#find-one').onclick = replaceOne;
$('#find-all').onclick = replaceAll;
$('#find-case').onclick = () => { FIND.cs = !FIND.cs; $('#find-case').classList.toggle('on', FIND.cs); $('#find-case').setAttribute('aria-pressed', FIND.cs); runFind({ keep: false, reveal: true }); };
$('#plain').addEventListener('scroll', () => { $('#plain-marks').scrollTop = $('#plain').scrollTop; });
window.addEventListener('resize', findRefresh);

/* ------------------------------------------------------------- print */

/** Fills #print with the current file, always in light colours. */
async function buildPrint() {
  const box = $('#print');
  box.innerHTML = '';
  if (state.board) {
    box.className = 'drawing'; box.append(await boardPicture(state.current, editorValue()));
    return;
  }
  if (state.plain || state.code) {
    box.className = 'raw'; box.textContent = editorValue();
    return;
  }
  box.className = 'vditor-reset';
  await Vditor.preview(box, editorValue(), { cdn: CDN, mode: 'light', ...previewOpts(false) });
  // Pictures, diagrams and formulas arrive later; wait for them, but not forever.
  const ready = () => [...box.querySelectorAll('img')].every((i) => i.complete) && [...box.querySelectorAll('.language-mermaid')].every((d) => d.querySelector('svg'));
  await new Promise((r) => setTimeout(r, 250));
  for (let i = 0; i < 40 && !ready(); i++) await new Promise((r) => setTimeout(r, 100));
}

async function printFile() {
  if (!state.current) return;
  const title = document.title;
  try {
    await buildPrint();
    document.title = basename(state.current).replace(/\.[^.]+$/, ''); // suggested PDF name
    window.addEventListener('afterprint', () => { $('#print').innerHTML = ''; document.title = title; }, { once: true });
    window.print();
  } catch (e) { toast('Drucken fehlgeschlagen:\n' + errText(e), 'error'); document.title = title; }
  applyTheme(); // the light preview switched the code colours
}
