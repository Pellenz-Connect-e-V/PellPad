'use strict';
/* Ansible support: reads inventory, playbooks, roles and variables of the open repository
   and offers cross-references (panel, hover, Ctrl+click) and completions / slash snippets. */

const ANS = { model: null, texts: new Map(), loading: null };

/* ------------------------------------------------------------ files */

const isYaml = (f) => /\.ya?ml$/i.test(f);
const varsOf = (f) => {
  const m = f.match(/(?:^|\/)(group|host)_vars\/([^/]+?)(?:\.ya?ml)?(?:\/.*)?$/i);
  return m ? { kind: m[1].toLowerCase(), name: m[2] } : null;
};
const roleOf = (f) => { const m = f.match(/(?:^|\/)roles\/([^/]+)\//); return m ? m[1] : null; };
const isInventory = (f) => !varsOf(f) && !roleOf(f)
  && (/(^|\/)inventor(y|ies)\//i.test(f) || /(^|\/)hosts(\.(ini|ya?ml))?$/i.test(f) || (/\.ini$/i.test(f) && !/ansible\.cfg$/i.test(f)));
const lineAt = (text, offset) => text.slice(0, offset).split('\n').length;

/* ------------------------------------------------------------ model */

function emptyModel() {
  return { groups: new Map(), hosts: new Map(), roles: new Map(), vars: new Map(), playbooks: new Map(), templates: [], files: [] };
}
const group = (m, name) => {
  if (!m.groups.has(name)) m.groups.set(name, { name, hosts: new Set(), children: new Set(), parents: new Set(), defs: [], varsFiles: [], usedBy: [] });
  return m.groups.get(name);
};
const host = (m, name) => {
  if (!m.hosts.has(name)) m.hosts.set(name, { name, groups: new Set(), defs: [], varsFiles: [] });
  return m.hosts.get(name);
};
const role = (m, name) => {
  if (!m.roles.has(name)) m.roles.set(name, { name, files: [], usedBy: [], entry: null });
  return m.roles.get(name);
};
const addVar = (m, name, loc) => { if (!m.vars.has(name)) m.vars.set(name, { name, defs: [], uses: [] }); m.vars.get(name).defs.push(loc); };

function parseIniInventory(m, file, text) {
  let sec = null; let type = 'hosts';
  text.split(/\r?\n/).forEach((raw, i) => {
    const line = raw.replace(/[;#].*$/, '').trim();
    if (!line) return;
    const h = line.match(/^\[([^\]:]+)(?::(\w+))?\]$/);
    if (h) { sec = h[1]; type = h[2] || 'hosts'; group(m, sec).defs.push({ file, line: i + 1 }); return; }
    const name = line.split(/\s+/)[0];
    if (type === 'children' && sec) { group(m, sec).children.add(name); group(m, name).parents.add(sec); }
    else if (type === 'vars') { if (sec) addVar(m, name.split('=')[0], { file, line: i + 1, scope: 'Gruppe ' + sec, value: line.split('=').slice(1).join('=') }); }
    else {
      const g = sec || 'ungrouped';
      host(m, name).groups.add(g); host(m, name).defs.push({ file, line: i + 1 });
      group(m, g).hosts.add(name);
    }
  });
}

function parseYamlInventory(m, file, text) {
  const { YAML } = CM;
  let doc;
  try { doc = YAML.parseDocument(text); } catch { return; }
  const walk = (gname, node) => {
    const g = group(m, gname);
    if (!YAML.isMap(node)) return;
    for (const p of node.items) {
      const key = String(p.key?.value ?? '');
      if (key === 'hosts' && YAML.isMap(p.value)) {
        for (const hp of p.value.items) {
          const hn = String(hp.key?.value ?? ''); if (!hn) continue;
          g.hosts.add(hn); host(m, hn).groups.add(gname); host(m, hn).defs.push({ file, line: lineAt(text, hp.key.range[0]) });
        }
      } else if (key === 'children' && YAML.isMap(p.value)) {
        for (const cp of p.value.items) {
          const cn = String(cp.key?.value ?? ''); if (!cn) continue;
          g.children.add(cn); group(m, cn).parents.add(gname); group(m, cn).defs.push({ file, line: lineAt(text, cp.key.range[0]) });
          walk(cn, cp.value);
        }
      } else if (key === 'vars' && YAML.isMap(p.value)) {
        for (const vp of p.value.items) addVar(m, String(vp.key?.value ?? ''), { file, line: lineAt(text, vp.key.range[0]), scope: 'Gruppe ' + gname, value: String(vp.value?.toJSON?.() ?? '') });
      }
    }
  };
  if (YAML.isMap(doc.contents)) {
    for (const p of doc.contents.items) {
      const gn = String(p.key?.value ?? ''); if (!gn) continue;
      group(m, gn).defs.push({ file, line: lineAt(text, p.key.range[0]) });
      walk(gn, p.value);
    }
  }
}

/** Top-level keys of a vars file (group_vars, host_vars, role defaults/vars). */
function parseVarsFile(m, file, text, scope) {
  text.split(/\r?\n/).forEach((l, i) => {
    const k = l.match(/^([A-Za-z_][\w]*):\s*(.*)$/);
    if (k) addVar(m, k[1], { file, line: i + 1, scope, value: k[2].slice(0, 80) });
  });
}

/** Line-based scan of playbooks and task files: plays, targets, roles, imports, variable uses. */
function scanYaml(m, file, text) {
  const lines = text.split(/\r?\n/);
  const plays = [];
  let rolesIndent = -1; let incRoleIndent = -1;
  lines.forEach((l, i) => {
    const ln = i + 1;
    const ind = l.search(/\S/);
    if (ind < 0 || /^\s*#/.test(l)) return;
    let mm;
    if ((mm = l.match(/^\s*-?\s*hosts:\s*['"]?([^'"#]+?)['"]?\s*(#.*)?$/))) {
      const pattern = mm[1].trim();
      const play = { line: ln, pattern, targets: [] };
      for (const part of pattern.split(/[:,]/)) {
        const name = part.trim().replace(/^[!&~]/, '');
        if (!name || /[*?[]/.test(name)) continue;
        play.targets.push({ name, exclude: part.trim().startsWith('!') });
        if (!m.hosts.has(name)) group(m, name).usedBy.push({ file, line: ln });
        else m.hosts.get(name).usedBy = [...(m.hosts.get(name).usedBy || []), { file, line: ln }];
      }
      plays.push(play);
    }
    if ((mm = l.match(/^\s*-?\s*(?:ansible\.builtin\.)?import_playbook:\s*['"]?([^'"#\s]+)/))) plays.push({ line: ln, imports: mm[1] });
    if (/^\s*-?\s*roles:\s*$/.test(l)) { rolesIndent = ind; return; }
    if (rolesIndent >= 0) {
      if (ind <= rolesIndent && !/^\s*-/.test(l.slice(rolesIndent))) rolesIndent = -1;
      else if ((mm = l.match(/^\s*-\s*(?:role:\s*)?['"]?([\w.\-]+)['"]?\s*$/)) || (mm = l.match(/^\s*-?\s*role:\s*['"]?([\w.\-]+)/))) {
        role(m, mm[1]).usedBy.push({ file, line: ln });
      }
    }
    if (/^\s*-?\s*(?:ansible\.builtin\.)?(?:include|import)_role:\s*$/.test(l)) { incRoleIndent = ind; return; }
    if (incRoleIndent >= 0) {
      if (ind <= incRoleIndent) incRoleIndent = -1;
      else if ((mm = l.match(/^\s*name:\s*['"]?([\w.\-]+)/))) { role(m, mm[1]).usedBy.push({ file, line: ln }); incRoleIndent = -1; }
    }
    for (const u of l.matchAll(/\{\{\s*([A-Za-z_]\w*)/g)) {
      if (!m.vars.has(u[1])) m.vars.set(u[1], { name: u[1], defs: [], uses: [] });
      m.vars.get(u[1]).uses.push({ file, line: ln });
    }
    if ((mm = l.match(/^\s*register:\s*([A-Za-z_]\w*)/))) addVar(m, mm[1], { file, line: ln, scope: 'register' });
    if ((mm = l.match(/^\s*-?\s*set_fact:\s*$/))) { /* keys follow; picked up as plain keys is too noisy */ }
  });
  if (plays.length) m.playbooks.set(file, plays);
}

async function loadAnsibleModel() {
  if (!state.root || !state.ansible) return;
  const root = state.root;
  const files = state.files.filter((f) => !/\.(md|markdown|txt)$/i.test(f));
  const wanted = files.filter((f) => !/\.j2$/i.test(f));
  // Read changed files only (cache by path; current editor text wins).
  const reads = await Promise.all(wanted.map((f) => (f === state.current && state.code ? Promise.resolve(editorValue())
    : invoke('read_file', { root, rel: f }).catch(() => ''))));
  if (root !== state.root) return;
  ANS.texts = new Map(wanted.map((f, i) => [f, reads[i]]));
  const m = emptyModel();
  m.files = files;
  m.templates = files.filter((f) => /\.j2$/i.test(f) || /(^|\/)(templates|files)\//.test(f));
  group(m, 'all');
  for (const f of files) { const r = roleOf(f); if (r) { role(m, r).files.push(f); if (/\/tasks\/main\.ya?ml$/.test(f)) role(m, r).entry = f; } }
  // Pass 1: inventory and vars, so pass 2 knows which names are hosts and which are groups.
  const later = [];
  for (const [f, text] of ANS.texts) {
    const v = varsOf(f);
    if (v) {
      if (v.kind === 'group') group(m, v.name).varsFiles.push(f); else host(m, v.name).varsFiles.push(f);
      parseVarsFile(m, f, text, (v.kind === 'group' ? 'Gruppe ' : 'Host ') + v.name);
      continue;
    }
    if (isInventory(f)) {
      if (isYaml(f) || /^(---|all:)/m.test(text)) parseYamlInventory(m, f, text); else parseIniInventory(m, f, text);
      continue;
    }
    const r = roleOf(f);
    if (r && /\/(defaults|vars)\/[^/]+\.ya?ml$/.test(f)) parseVarsFile(m, f, text, 'Rolle ' + r);
    if (isYaml(f)) later.push([f, text]);
  }
  for (const [f, text] of later) scanYaml(m, f, text);
  for (const g of m.groups.values()) if (g.name !== 'all' && !g.parents.size) g.parents.add('all');
  ANS.model = m;
  renderXref();
}
const reloadAnsible = debounce(() => loadAnsibleModel(), 700);

/* --------------------------------------------------------- queries */

/** All hosts of a group, including child groups. */
function hostsOf(name, seen = new Set()) {
  const m = ANS.model; const g = m?.groups.get(name);
  if (!g || seen.has(name)) return new Set();
  seen.add(name);
  if (name === 'all') return new Set(m.hosts.keys());
  const out = new Set(g.hosts);
  for (const c of g.children) for (const h of hostsOf(c, seen)) out.add(h);
  return out;
}
const loc = (l) => `<a href="#" class="xr-loc" data-file="${esc(l.file)}" data-line="${l.line}">${esc(l.file)}<span>:${l.line}</span></a>`;
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

function describe(word) {
  const m = ANS.model; if (!m) return null;
  const w = word.replace(/^['"]|['"]$/g, '');
  if (m.groups.has(w) && (m.groups.get(w).defs.length || m.groups.get(w).usedBy.length || w === 'all')) {
    const g = m.groups.get(w); const hs = hostsOf(w);
    return { type: 'group', name: w, short: `Gruppe <b>${esc(w)}</b> · ${plural(hs.size, 'Host', 'Hosts')}${g.usedBy.length ? ` · in ${plural(g.usedBy.length, 'Play', 'Plays')}` : ''}`, target: g.defs[0] || (g.varsFiles[0] && { file: g.varsFiles[0], line: 1 }) };
  }
  if (m.hosts.has(w)) {
    const h = m.hosts.get(w);
    return { type: 'host', name: w, short: `Host <b>${esc(w)}</b> · in ${[...h.groups].map(esc).join(', ') || 'keiner Gruppe'}`, target: h.defs[0] };
  }
  const rname = w.split('/').pop();
  if (m.roles.has(rname) && m.roles.get(rname).files.length) {
    const r = m.roles.get(rname);
    return { type: 'role', name: rname, short: `Rolle <b>${esc(rname)}</b> · ${plural(r.files.length, 'Datei', 'Dateien')} · ${plural(r.usedBy.length, 'Verwendung', 'Verwendungen')}`, target: r.entry ? { file: r.entry, line: 1 } : { file: r.files[0], line: 1 } };
  }
  if (m.vars.has(w) && m.vars.get(w).defs.length) {
    const v = m.vars.get(w); const d = v.defs[0];
    return { type: 'var', name: w, short: `Variable <b>${esc(w)}</b>${d.value ? ` = <code>${esc(d.value)}</code>` : ''} <span class="muted">(${esc(d.scope || d.file)}${v.defs.length > 1 ? `, ${v.defs.length}× definiert` : ''})</span>`, target: d };
  }
  const tpl = m.templates.find((f) => f.endsWith('/' + w) || f === w);
  if (tpl) return { type: 'file', name: w, short: `Datei <b>${esc(tpl)}</b>`, target: { file: tpl, line: 1 } };
  const file = m.files.find((f) => f === w || f.endsWith('/' + w));
  if (file) return { type: 'file', name: w, short: `Datei <b>${esc(file)}</b>`, target: { file, line: 1 } };
  return null;
}

function ansibleHover(w) {
  if (!state.ansible) return null;
  const d = describe(w.word);
  return d ? `${d.short}${d.target ? '<div class="muted">Strg+Klick springt hin</div>' : ''}` : null;
}

async function gotoLoc(l) {
  if (!l) return false;
  if (l.file !== state.current) await openFile(l.file);
  if (state.current === l.file) jumpToLine(l.line);
  return true;
}
function ansibleCtrlClick(w) {
  if (!state.ansible) return false;
  const d = describe(w.word);
  if (!d?.target) return false;
  gotoLoc(d.target);
  return true;
}

/* ------------------------------------------------------- xref panel */

function toggleXref(force) {
  const on = force ?? $('#xref').hidden;
  if (on) { closeHistory(); closePrPanel(); }
  $('#xref').hidden = !on;
  if (on) renderXref();
}

function renderXref() {
  const el = $('#xref-body'); if (!el || $('#xref').hidden) return;
  const m = ANS.model; const f = state.current;
  if (!m) { el.innerHTML = '<div class="pr-loading"><div></div><div></div><div></div></div>'; return; }
  const sec = (title, inner) => (inner ? `<h5>${title}</h5>${inner}` : '');
  const chips = (names, kind, excluded = []) => names.map((n) => `<button type="button" class="xr-chip${excluded.includes(n) ? ' ex' : ''}" data-word="${esc(n)}"${excluded.includes(n) ? ' title="ausgeschlossen"' : ''}>${icon(kind === 'role' ? 'tree-structure' : kind === 'host' || m.hosts.has(n) ? 'user' : 'folder-simple')}${esc(n)}</button>`).join('');
  const locs = (list) => (list.length ? `<ul class="xr-locs">${list.map((l) => `<li>${loc(l)}</li>`).join('')}</ul>` : '');
  let html = '';
  const v = f && varsOf(f); const r = f && roleOf(f); const plays = f && m.playbooks.get(f);
  if (v && v.kind === 'group') html += groupCard(v.name);
  else if (v) html += hostCard(v.name);
  if (r) {
    const ro = m.roles.get(r);
    html += `<div class="xr-card"><div class="xr-h">${icon('tree-structure')}Rolle <b>${esc(r)}</b></div>
      ${sec('Verwendet in', locs(ro.usedBy) || '<p class="xr-empty">Keine Verwendung gefunden.</p>')}
      ${sec('Variablen der Rolle', varList((x) => x.scope === 'Rolle ' + r))}</div>`;
  }
  if (plays) {
    for (const p of plays) {
      if (p.imports) { html += `<div class="xr-card"><div class="xr-h">${icon('file-text')}Importiert <button type="button" class="xr-chip" data-word="${esc(p.imports)}">${esc(p.imports)}</button></div></div>`; continue; }
      const hs = new Set(); p.targets.filter((t) => !t.exclude).forEach((t) => (m.hosts.has(t.name) ? hs.add(t.name) : hostsOf(t.name).forEach((h) => hs.add(h))));
      const unknown = p.targets.filter((t) => !m.hosts.has(t.name) && !(m.groups.get(t.name)?.defs.length) && t.name !== 'all');
      html += `<div class="xr-card"><div class="xr-h">${icon('list-bullets')}Play in Zeile <a href="#" class="xr-loc" data-file="${esc(f)}" data-line="${p.line}">${p.line}</a></div>
        <div class="xr-row"><span>Ziel</span><code>${esc(p.pattern)}</code></div>
        <div class="xr-chips">${chips(p.targets.map((t) => t.name), 'group', p.targets.filter((t) => t.exclude).map((t) => t.name))}</div>
        ${unknown.length ? `<p class="xr-warn">${icon('warning')}Nicht im Inventory: ${unknown.map((t) => esc(t.name)).join(', ')}</p>` : ''}
        ${sec(`Erreicht ${plural(hs.size, 'Host', 'Hosts')}`, hs.size ? `<div class="xr-chips">${chips([...hs].slice(0, 40), 'host')}</div>` : '')}</div>`;
    }
    const rolesHere = [...m.roles.values()].filter((ro) => ro.usedBy.some((u) => u.file === f));
    if (rolesHere.length) html += `<div class="xr-card"><div class="xr-h">${icon('tree-structure')}Rollen in dieser Datei</div><div class="xr-chips">${chips(rolesHere.map((x) => x.name), 'role')}</div></div>`;
  }
  if (f && isInventory(f)) {
    const gs = [...m.groups.values()].filter((g) => g.defs.some((d) => d.file === f));
    html += `<div class="xr-card"><div class="xr-h">${icon('folder-simple')}Inventory</div>${gs.map((g) => `
      <div class="xr-inv"><button type="button" class="xr-chip" data-word="${esc(g.name)}">${icon('folder-simple')}${esc(g.name)}</button>
      <span>${plural(hostsOf(g.name).size, 'Host', 'Hosts')}${g.children.size ? ` · Untergruppen: ${[...g.children].map(esc).join(', ')}` : ''}</span>
      <span class="xr-used">${g.usedBy.length ? `in ${plural(g.usedBy.length, 'Play', 'Plays')}` : '<i>von keinem Play genutzt</i>'}${g.varsFiles.length ? ' · hat group_vars' : ''}</span></div>`).join('')}</div>`;
  }
  if (!html) {
    html = `<div class="xr-card"><div class="xr-h">${icon('info')}Projekt</div>
      <div class="xr-stats"><span><b>${m.groups.size - 1}</b> Gruppen</span><span><b>${m.hosts.size}</b> Hosts</span><span><b>${m.playbooks.size}</b> Playbooks</span><span><b>${[...m.roles.values()].filter((x) => x.files.length).length}</b> Rollen</span></div>
      ${sec('Playbooks', locs([...m.playbooks.keys()].map((p) => ({ file: p, line: 1 }))))}</div>`;
  }
  html += `<p class="xr-tip">Tipp: Strg+Klick auf Gruppe, Host, Rolle, Variable oder Template springt zur Definition. Mit der Maus darüber zeigt PellPad Details.</p>`;
  el.innerHTML = html;
  hydrateIcons(el);

  function groupCard(name) {
    const g = m.groups.get(name); if (!g) return '';
    const hs = [...hostsOf(name)];
    return `<div class="xr-card"><div class="xr-h">${icon('folder-simple')}Gruppe <b>${esc(name)}</b></div>
      ${sec(`${plural(hs.length, 'Host', 'Hosts')}`, hs.length ? `<div class="xr-chips">${chips(hs.slice(0, 40), 'host')}</div>` : '<p class="xr-empty">Keine Hosts.</p>')}
      ${g.children.size ? sec('Untergruppen', `<div class="xr-chips">${chips([...g.children], 'group')}</div>`) : ''}
      ${sec('Definiert in', locs(g.defs))}
      ${sec('Genutzt von Plays', locs(g.usedBy) || '<p class="xr-empty">Kein Play zielt direkt auf diese Gruppe.</p>')}</div>`;
  }
  function hostCard(name) {
    const h = m.hosts.get(name); if (!h) return '';
    return `<div class="xr-card"><div class="xr-h">${icon('user')}Host <b>${esc(name)}</b></div>
      ${sec('Gruppen', `<div class="xr-chips">${chips([...h.groups], 'group')}</div>`)}${sec('Definiert in', locs(h.defs))}</div>`;
  }
  function varList(pred) {
    const vs = [...m.vars.values()].filter((x) => x.defs.some(pred));
    return vs.length ? `<ul class="xr-vars">${vs.map((x) => { const d = x.defs.find(pred); return `<li><button type="button" class="xr-var" data-word="${esc(x.name)}">${esc(x.name)}</button><code>${esc(d.value || '')}</code><span>${x.uses.length ? plural(x.uses.length, 'Verwendung', 'Verwendungen') : 'ungenutzt'}</span></li>`; }).join('')}</ul>` : '';
  }
}

$('#xref-close').onclick = () => toggleXref(false);
$('#xref-body').addEventListener('click', (e) => {
  const a = e.target.closest('.xr-loc');
  if (a) { e.preventDefault(); gotoLoc({ file: a.dataset.file, line: +a.dataset.line }); return; }
  const c = e.target.closest('[data-word]');
  if (c) { const d = describe(c.dataset.word); if (d?.target) gotoLoc(d.target); }
});
$('#view-xref').onclick = () => toggleXref();

/* --------------------------------------------------- completions */

const MODULES = [
  ['ansible.builtin.package', 'Paket installieren (distributionsneutral)', 'name: ${paket}\nstate: present'],
  ['ansible.builtin.apt', 'Paket (Debian/Ubuntu)', 'name: ${paket}\nstate: present\nupdate_cache: true'],
  ['ansible.builtin.dnf', 'Paket (RHEL/Fedora)', 'name: ${paket}\nstate: present'],
  ['ansible.builtin.copy', 'Datei kopieren', 'src: ${quelle}\ndest: ${/ziel}\nmode: "0644"'],
  ['ansible.builtin.template', 'Jinja-Template ausrollen', 'src: ${vorlage.j2}\ndest: ${/ziel}\nmode: "0644"'],
  ['ansible.builtin.file', 'Datei, Ordner, Link', 'path: ${/pfad}\nstate: ${directory}\nmode: "0755"'],
  ['ansible.builtin.lineinfile', 'Zeile in Datei sicherstellen', 'path: ${/etc/datei}\nregexp: "${^muster}"\nline: "${zeile}"'],
  ['ansible.builtin.blockinfile', 'Textblock in Datei', 'path: ${/etc/datei}\nblock: |\n  ${inhalt}'],
  ['ansible.builtin.service', 'Dienst steuern', 'name: ${dienst}\nstate: started\nenabled: true'],
  ['ansible.builtin.systemd', 'systemd-Unit steuern', 'name: ${dienst}\nstate: restarted\ndaemon_reload: true'],
  ['ansible.builtin.user', 'Benutzer anlegen', 'name: ${benutzer}\ngroups: ${sudo}\nappend: true\nshell: /bin/bash'],
  ['ansible.builtin.group', 'Gruppe anlegen', 'name: ${gruppe}\nstate: present'],
  ['ansible.builtin.command', 'Befehl ausführen', 'cmd: ${befehl}\ncreates: ${/pfad}'],
  ['ansible.builtin.shell', 'Shell-Befehl', 'cmd: ${befehl}'],
  ['ansible.builtin.git', 'Git-Repo auschecken', 'repo: ${https://...}\ndest: ${/opt/app}\nversion: main'],
  ['ansible.builtin.get_url', 'Datei herunterladen', 'url: ${https://...}\ndest: ${/tmp/datei}\nmode: "0644"'],
  ['ansible.builtin.unarchive', 'Archiv entpacken', 'src: ${datei.tar.gz}\ndest: ${/opt}\nremote_src: true'],
  ['ansible.builtin.uri', 'HTTP-Anfrage', 'url: ${https://...}\nmethod: GET\nstatus_code: 200'],
  ['ansible.builtin.debug', 'Wert ausgeben', 'msg: "${Text}"'],
  ['ansible.builtin.set_fact', 'Variable setzen', '${name}: ${wert}'],
  ['ansible.builtin.assert', 'Bedingung prüfen', 'that:\n  - ${bedingung}\nfail_msg: "${Meldung}"'],
  ['ansible.builtin.stat', 'Datei prüfen', 'path: ${/pfad}\nregister: ${ergebnis}'],
  ['ansible.builtin.cron', 'Cronjob', 'name: ${beschreibung}\nminute: "0"\nhour: "3"\njob: ${befehl}'],
  ['ansible.builtin.wait_for', 'Auf Port/Datei warten', 'port: ${80}\ntimeout: 60'],
  ['ansible.builtin.reboot', 'Neustart', 'reboot_timeout: 600'],
  ['ansible.builtin.include_tasks', 'Tasks einbinden', 'file: ${datei.yml}'],
  ['ansible.builtin.import_tasks', 'Tasks importieren', 'file: ${datei.yml}'],
  ['ansible.builtin.include_role', 'Rolle einbinden', 'name: ${rolle}'],
  ['ansible.builtin.import_role', 'Rolle importieren', 'name: ${rolle}'],
  ['ansible.builtin.replace', 'Text ersetzen', 'path: ${/pfad}\nregexp: "${muster}"\nreplace: "${ersatz}"'],
  ['ansible.builtin.hostname', 'Hostname setzen', 'name: ${name}'],
  ['ansible.posix.authorized_key', 'SSH-Schlüssel hinterlegen', 'user: ${benutzer}\nkey: "${ssh-ed25519 AAAA...}"'],
  ['ansible.posix.sysctl', 'Kernel-Parameter', 'name: ${net.ipv4.ip_forward}\nvalue: "1"'],
  ['community.general.ufw', 'Firewall (ufw)', 'rule: allow\nport: "${22}"\nproto: tcp'],
  ['community.docker.docker_container', 'Docker-Container', 'name: ${name}\nimage: ${image:tag}\nstate: started\nrestart_policy: unless-stopped'],
];
const TASK_KEYS = [
  ['name', 'Beschreibung des Tasks'], ['when', 'Bedingung'], ['loop', 'Schleife über Liste'], ['become', 'Mit Root-Rechten'],
  ['notify', 'Handler auslösen'], ['register', 'Ergebnis speichern'], ['tags', 'Tags'], ['vars', 'Variablen'],
  ['ignore_errors', 'Fehler ignorieren'], ['changed_when', 'Wann gilt als geändert'], ['failed_when', 'Wann gilt als Fehler'],
  ['delegate_to', 'Auf anderem Host ausführen'], ['run_once', 'Nur einmal'], ['no_log', 'Ausgabe verbergen'], ['block', 'Gruppe von Tasks'],
  ['hosts', 'Ziel des Plays'], ['tasks', 'Tasks des Plays'], ['handlers', 'Handler'], ['roles', 'Rollen'], ['gather_facts', 'Fakten sammeln'], ['pre_tasks', 'Vorab-Tasks'], ['post_tasks', 'Nachlauf-Tasks'],
];

const SLASH_ANS = [
  ['play', 'Neues Play', 'Hosts, become, Tasks', '- name: ${Beschreibung}\n  hosts: ${all}\n  become: true\n  tasks:\n    - name: ${Erster Task}\n      ansible.builtin.debug:\n        msg: "${Hallo}"'],
  ['task', 'Task', 'Name und Modul', '- name: ${Was passiert}\n  ${modul}:\n    ${}'],
  ...MODULES.map(([mod, desc, body]) => [mod.split('.').pop(), desc, mod, `- name: ${'${' + desc + '}'}\n  ${mod}:\n    ${body.replace(/\n/g, '\n    ')}`]),
  ['handler', 'Handler + notify', 'Dienst neu starten', '- name: ${dienst} neu starten\n  ansible.builtin.service:\n    name: ${dienst}\n    state: restarted'],
  ['block', 'Block mit Fehlerbehandlung', 'block / rescue / always', '- name: ${Beschreibung}\n  block:\n    - ${}\n  rescue:\n    - name: Fehler melden\n      ansible.builtin.debug:\n        msg: "Fehlgeschlagen"\n  always:\n    - ${}'],
  ['schleife', 'Schleife', 'loop über Liste', 'loop:\n  - ${eintrag}\n'],
  ['bedingung', 'Bedingung', 'when', 'when: ${ansible_facts[\'os_family\'] == "Debian"}'],
  ['become', 'Root-Rechte', 'become: true', 'become: true'],
  ['tags', 'Tags', 'tags', 'tags:\n  - ${tag}'],
  ['vars', 'Variablen', 'vars-Block', 'vars:\n  ${name}: ${wert}'],
  ['playbook', 'Playbook importieren', 'import_playbook', '- ansible.builtin.import_playbook: ${datei.yml}'],
  ['rolle', 'Rolle einbinden', 'include_role', '- name: Rolle ${rolle}\n  ansible.builtin.include_role:\n    name: ${rolle}'],
];

function ansibleComplete(ctx) {
  if (!state.ansible && state.code !== 'yaml') return null;
  const line = ctx.state.doc.lineAt(ctx.pos);
  const before = line.text.slice(0, ctx.pos - line.from);
  const m = ANS.model || emptyModel();
  let mm;

  // Slash commands: "/" at line start (after indentation or "- ").
  if ((mm = before.match(/^(\s*)(-\s+)?\/([\w-]*)$/))) {
    const q = mm[3].toLowerCase();
    const from = line.from + mm[1].length; // replaces an already typed "- " as well
    return {
      from, filter: false,
      options: SLASH_ANS
        .filter(([id, label]) => !q || id.startsWith(q) || label.toLowerCase().includes(q))
        .map(([id, label, detail, tpl]) => CM.snippetCompletion(tpl, { label: '/' + id, detail: label, info: detail, type: 'text', boost: id === 'task' || id === 'play' ? 2 : 0 })),
    };
  }
  // hosts: <group|host>
  if ((mm = before.match(/^\s*-?\s*hosts:\s*(?:['"]?)((?:[\w.\-]+[:,&!]?)*)$/))) {
    const word = (ctx.matchBefore(/[\w.\-]*/) || { from: ctx.pos });
    return {
      from: word.from,
      options: [
        ...[...m.groups.values()].filter((g) => g.defs.length || g.name === 'all').map((g) => ({ label: g.name, detail: `Gruppe · ${plural(hostsOf(g.name).size, 'Host', 'Hosts')}`, type: 'class' })),
        ...[...m.hosts.keys()].map((h) => ({ label: h, detail: 'Host', type: 'variable' })),
      ],
    };
  }
  // Role names
  if (/^\s*(-\s*)?(role:\s*|name:\s*)?[\w.\-]*$/.test(before) && roleContext(ctx, line)) {
    const word = (ctx.matchBefore(/[\w.\-]*/) || { from: ctx.pos });
    return { from: word.from, options: [...m.roles.values()].filter((r) => r.files.length).map((r) => ({ label: r.name, detail: 'Rolle', type: 'namespace' })) };
  }
  // Variables inside {{ }}
  if (/\{\{\s*[\w]*$/.test(before)) {
    const word = (ctx.matchBefore(/\w*/) || { from: ctx.pos });
    return { from: word.from, options: [...m.vars.values()].filter((v) => v.defs.length).map((v) => ({ label: v.name, detail: v.defs[0].scope || 'Variable', info: v.defs[0].value || undefined, type: 'variable' })) };
  }
  // src: for template/copy
  if ((mm = before.match(/^\s*src:\s*['"]?([\w.\-/]*)$/))) {
    const word = (ctx.matchBefore(/[\w.\-/]*/) || { from: ctx.pos });
    return { from: word.from, options: m.templates.map((f) => ({ label: f.replace(/^.*\/(templates|files)\//, ''), detail: f, type: 'text' })) };
  }
  // Module or task keyword in key position
  if ((mm = before.match(/^(\s*)(-\s+)?([\w.]*)$/)) && (mm[3] || ctx.explicit)) {
    const word = (ctx.matchBefore(/[\w.]*/) || { from: ctx.pos });
    const ind = ' '.repeat(mm[1].length + (mm[2] ? mm[2].length : 0) + 2);
    return {
      from: word.from,
      options: [
        ...MODULES.map(([mod, desc, body]) => CM.snippetCompletion(`${mod}:\n${ind}${body.replace(/\n/g, '\n' + ind)}`, { label: mod, detail: desc, type: 'function', boost: 1 })),
        ...MODULES.map(([mod, desc, body]) => CM.snippetCompletion(`${mod}:\n${ind}${body.replace(/\n/g, '\n' + ind)}`, { label: mod.split('.').pop(), detail: desc + ' (' + mod + ')', type: 'function' })),
        ...TASK_KEYS.map(([k, d]) => ({ label: k, apply: k + ': ', detail: d, type: 'keyword' })),
      ],
    };
  }
  return null;
}

/** Is the cursor inside a roles: list or an include_role/import_role block? */
function roleContext(ctx, line) {
  const ind = line.text.search(/\S|$/);
  if (/^\s*-?\s*role:/.test(line.text)) return true;
  for (let n = line.number - 1; n >= Math.max(1, line.number - 20); n--) {
    const t = ctx.state.doc.line(n).text; const i = t.search(/\S/);
    if (i < 0) continue;
    if (i < ind || (i === ind && !/^\s*-/.test(t))) return /^\s*-?\s*(roles:|(ansible\.builtin\.)?(include|import)_role:)\s*$/.test(t);
  }
  return false;
}

/* After saving or file changes, rebuild the model. */
document.addEventListener('pellpad:files', () => { if (state.ansible) reloadAnsible(); });
