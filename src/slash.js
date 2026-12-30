'use strict';
/* The "/" menu. Markdown (Vditor) and the code editor (CodeMirror) bring their own popups;
   entries, categories and markup come from here, so both look the same. */

/* Category -> { command: icon }. The order here is the order in the menu. */
const SLASH_GROUPS = {
  md: [
    ['Überschriften', { h1: 'text-h-one', h2: 'text-h-two', h3: 'text-h-three' }],
    ['Listen', { liste: 'list-bullets', nummer: 'list-numbers', aufgabe: 'list-checks' }],
    ['Blöcke', { tabelle: 'table', code: 'code-block', zitat: 'quotes', hinweis: 'info', diagramm: 'graph', zeichnung: 'scribble-loop', formel: 'function', linie: 'minus' }],
    ['Einfügen', { link: 'link', bild: 'image', datum: 'calendar-blank', fussnote: 'note', inhalt: 'list-magnifying-glass' }],
  ],
  workflow: [
    ['Aufbau', { workflow: 'file-text', job: 'cube', matrix: 'grid-four' }],
    ['Auslöser', { manuell: 'cursor-click', eingabe: 'textbox', push: 'cloud-arrow-up', pullrequest: 'git-pull-request', zeitplan: 'clock' }],
    ['Schritte', { step: 'terminal-window', action: 'puzzle-piece' }],
    ['Fertige Schritte', { checkout: 'git-branch', node: 'package', python: 'package', cache: 'archive', artefakt: 'upload-simple', 'ansible-lint': 'shield-check', links: 'link', release: 'rocket-launch' }],
    ['Optionen', { bedingung: 'funnel', rechte: 'key', env: 'sliders', gleichzeitig: 'stack' }],
  ],
  ansible: [
    ['Aufbau', { play: 'play', task: 'check', handler: 'bell', block: 'stack', rolle: 'tree-structure', playbook: 'file-text' }],
    ['Optionen', { bedingung: 'funnel', schleife: 'repeat', become: 'key', vars: 'sliders', tags: 'tag' }],
    ['Pakete und Dienste', { package: 'package', apt: 'package', dnf: 'package', service: 'power', systemd: 'power', docker_container: 'cube' }],
    ['Dateien', { copy: 'copy', template: 'file-text', file: 'folder-simple', lineinfile: 'pencil-simple', blockinfile: 'pencil-simple', replace: 'swap', stat: 'magnifying-glass', get_url: 'download-simple', unarchive: 'archive', git: 'git-branch' }],
    ['System', { user: 'user', group: 'users', authorized_key: 'key', hostname: 'desktop', cron: 'clock', sysctl: 'sliders', ufw: 'shield-check', reboot: 'arrows-clockwise' }],
    ['Befehle und Ablauf', { command: 'terminal-window', shell: 'terminal-window', uri: 'globe', debug: 'bug', assert: 'check', set_fact: 'pencil-simple', wait_for: 'timer', include_tasks: 'file-plus', import_tasks: 'file-plus', include_role: 'tree-structure', import_role: 'tree-structure' }],
  ],
};

/** Entries ([id, label, sub, ...rest]) that match the query, sorted by category. "first" names categories to move up. */
function slashItems(kind, entries, query, first = []) {
  const q = query.toLowerCase();
  const groups = [...SLASH_GROUPS[kind]].sort((a, b) => first.includes(b[0]) - first.includes(a[0]));
  const out = [];
  groups.forEach(([group, icons], rank) => {
    for (const id of Object.keys(icons)) {
      const e = entries.find((x) => x[0] === id);
      if (e && (!q || id.startsWith(q) || e[1].toLowerCase().includes(q))) out.push({ id, label: e[1], sub: e[2], rest: e.slice(3), icon: icons[id], group, rank });
    }
  });
  return out;
}

const slashHtml = (it) => `<span class="slash"><span class="ico-box">${icon(it.icon)}</span><span class="slash-text"><b>${esc(it.label)}</b><small>${esc(it.sub)}</small></span><kbd>/${esc(it.id)}</kbd></span>`;

/** Entries as CodeMirror completions. template(item) returns the snippet. */
const slashOptions = (items, template) => items.map((it) => CM.snippetCompletion(template(it), {
  label: '/' + it.id, slash: it, section: { name: it.group, rank: it.rank },
}));
/** Called by CodeMirror for every completion; null = its normal look. */
function renderSlashOption(completion) {
  if (!completion.slash) return null;
  const t = document.createElement('template');
  t.innerHTML = slashHtml(completion.slash);
  return t.content.firstChild;
}

/** Entries as Vditor hints. Its arrow keys walk from button to button, so a category title sits inside the first button. */
const slashHintList = (items, value) => items.map((it, i) => ({
  value: value(it), slash: true,
  html: (it.group !== items[i - 1]?.group ? `<span class="slash-head">${esc(it.group)}</span>` : '') + slashHtml(it),
}));

/** Vditor shows 8 hints at most. For the slash menu, show all of them. */
function patchVditorHint(v) {
  const hint = v.hint; const original = hint.genHTML.bind(hint);
  hint.genHTML = (data, key, vd) => {
    const el = hint.element;
    el.classList.toggle('slash-menu', !!data[0]?.slash);
    if (!data[0]?.slash) { original(data, key, vd); return; }
    original(data.slice(0, 1), '', vd); // places the popup next to the caret, above it if there is no room below
    const caret = getSelection().rangeCount ? getSelection().getRangeAt(0).getBoundingClientRect() : null;
    const box = el.getBoundingClientRect();
    const line = parseInt(getComputedStyle(vd[vd.currentMode].element).lineHeight, 10) || 22;
    const top = parseFloat(el.style.top);
    const flipped = !!caret?.height && box.top < caret.top;
    const bottomAbove = flipped ? top + box.height : top - line; // lower edge when shown above the line
    const toPage = box.top - top;
    el.innerHTML = data.map((d, i) => `<button type="button" data-value="${encodeURIComponent(d.value)} "${i ? '' : ' class="vditor-hint--current"'}>${d.html}</button>`).join('');
    el.querySelectorAll('button').forEach((b) => { b.onclick = (e) => { hint.fillEmoji(b, vd); e.preventDefault(); }; });
    el.scrollTop = 0;
    if (!flipped && el.getBoundingClientRect().bottom <= innerHeight) return;
    // Above the line; if that does not fit either, as far down as the window allows.
    const h = el.offsetHeight; const up = bottomAbove - h;
    el.style.top = `${up + toPage >= 0 ? up : innerHeight - toPage - h - 8}px`;
  };
}
