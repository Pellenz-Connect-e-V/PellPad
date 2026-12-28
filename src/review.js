'use strict';
/* Branches, review mode ("Änderungsvorschläge") and pull requests.
   Uses globals from app.js: state, invoke, $, esc, icon, modal, ask, promptText, toast, ... */

state.forge = null;
state.branches = null;
state.prs = [];
state.branchPr = null;
state.prOpen = null;

const slug = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
  .replace(/ß/g, 'ss').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);

function repoCfg() {
  const all = (state.settings.repos ||= {});
  return (all[state.root] ||= { mode: 'auto' });
}

function hostOfUrl(u) { try { return new URL(u).host; } catch { return ''; } }

/* ------------------------------------------------------------ setup */

async function refreshBranches() {
  if (!state.root) return;
  try { state.branches = await invoke('list_branches', { root: state.root }); } catch { state.branches = null; }
}

async function initForge() {
  const root = state.root;
  state.forge = null; state.branchPr = null; state.prs = [];
  const info = await invoke('remote_info', { root }).catch(() => null);
  await refreshBranches();
  if (root !== state.root) return;
  state.remoteInfo = info;
  const cfg = repoCfg();
  const kind = cfg.kind && cfg.kind !== 'auto' ? cfg.kind : info && info.guess !== 'unknown' ? info.guess : null;
  const url = cfg.url || (info ? `https://${info.host}` : '');
  const path = cfg.path || info?.path || '';
  renderBranchUi();
  if (!kind || kind === 'none' || !url || !path) return;
  const host = hostOfUrl(url);
  const base = ForgeKinds[kind].api(url, host);
  const f = makeForge({ kind, base, path, host });
  f.web = url.replace(/\/$/, '') + '/' + path;
  state.forge = f;
  try {
    f.loggedIn = await invoke('forge_login', { base, interactive: false });
    f.perms = await f.repo();
    if (f.loggedIn) f.login = await f.user().catch(() => null);
  } catch (e) { f.error = e.message; }
  if (root !== state.root) return;
  renderBranchUi();
  refreshPrState();
}

/** Should saving go to a proposal branch instead of the default branch? */
function reviewMode() {
  const mode = repoCfg().mode || 'auto';
  if (mode === 'review') return true;
  if (mode === 'direct') return false;
  const p = state.forge?.perms;
  return !!p && (!p.write || p.protected);
}

const onDefault = () => !state.branches || state.branches.current === state.branches.default;

/* Called by saveCurrent before anything is written. */
async function ensureProposalBranch() {
  if (!reviewMode() || !onDefault() || !state.branches) return true;
  const stem = state.current ? basename(state.current).replace(/\.(md|markdown|txt)$/i, '') : 'aenderung';
  const who = slug(state.forge?.login || state.branches.user) || 'ich';
  const r = await modal({
    title: 'Änderungsvorschlag starten',
    ok: 'Branch anlegen & speichern',
    body: `<p>Auf <b>${esc(state.branches.default)}</b> wird in diesem Repo nicht direkt geschrieben. Deine Änderung kommt auf einen eigenen Branch, den du danach zur Prüfung einreichst.</p>
      <label>Name des Branches</label><input type="text" name="name" value="vorschlag/${esc(who)}-${esc(slug(stem))}" spellcheck="false">`,
  });
  if (!r) return false;
  try {
    applyStatus(await invoke('switch_branch', { root: state.root, name: r.name.trim(), create: true, from: null }));
    await refreshBranches(); renderBranchUi();
    return true;
  } catch (e) { toast(errText(e), 'error'); return false; }
}

/* ------------------------------------------------------- status bar */

function renderBranchUi() {
  const b = state.branches;
  $('#branch').textContent = b?.current || state.status?.branch || '-';
  const btn = $('#sb-pr');
  const f = state.forge;
  if (!b || (!f && onDefault())) { btn.hidden = true; return; }
  btn.hidden = false;
  btn.classList.remove('cta');
  const pr = state.branchPr;
  if (!onDefault()) {
    if (pr && pr.state === 'open') { btn.innerHTML = icon('git-pull-request') + `Vorschlag #${pr.id}`; btn.title = pr.title; }
    else if (pr && pr.state === 'merged') { btn.innerHTML = icon('check') + 'Zusammengeführt, zurück'; btn.title = `Zurück zu ${b.default}`; btn.classList.add('cta'); }
    else if (f) { btn.innerHTML = icon('paper-plane-tilt') + 'Zur Prüfung einreichen'; btn.title = 'Pull Request anlegen'; btn.classList.add('cta'); }
    else { btn.innerHTML = icon('git-branch') + 'Eigener Branch'; btn.title = 'Kein Server eingerichtet: Repo-Einstellungen'; }
  } else {
    const n = state.prs.length;
    btn.innerHTML = icon('git-pull-request') + (n ? `${n} offene${n === 1 ? 'r' : ''} Vorschl${n === 1 ? 'ag' : 'äge'}` : 'Vorschläge');
    btn.title = 'Pull Requests anzeigen';
  }
}

async function refreshPrState() {
  const f = state.forge;
  if (!f || !f.loggedIn || f.error) { renderBranchUi(); return; }
  try {
    state.prs = await f.list();
    state.branchPr = onDefault() ? null : await f.forBranch(state.branches.current);
  } catch { /* offline or no rights: keep last state */ }
  renderBranchUi();
  if (!$('#prs').hidden && !state.prOpen) renderPrList();
}
setInterval(() => { if (state.root && !document.hidden) refreshPrState(); }, 120000);

$('#sb-pr').onclick = () => {
  const pr = state.branchPr;
  if (!onDefault()) {
    if (pr && pr.state === 'merged') return finishProposal();
    if (pr) return openPr(pr.id);
    if (state.forge) return submitProposal();
    return openRepoSettings();
  }
  openPrPanel();
};

/* ------------------------------------------------------ branch menu */

$('#sb-branch').onclick = async (e) => {
  const r = e.currentTarget.getBoundingClientRect();
  await refreshBranches();
  const b = state.branches;
  if (!b) return;
  const f = state.forge;
  const rights = !f ? 'Kein Server verbunden' : f.error ? 'Server: ' + f.error : !f.loggedIn ? 'Nicht angemeldet'
    : f.perms?.admin ? 'Rechte: Verwalten' : f.perms?.write ? 'Rechte: Schreiben' : 'Rechte: Nur lesen';
  const remoteOnly = b.remote.filter((x) => !b.local.includes(x)).slice(0, 8);
  const items = [
    ['Neuer Änderungsvorschlag', newProposal, '', '', 'plus'],
    null,
    ...b.local.map((x) => [x, () => switchTo(x), x === b.current ? 'current' : '', x === b.default ? 'Standard' : '', x === b.current ? 'check' : 'git-branch']),
    ...(remoteOnly.length ? [null, ...remoteOnly.map((x) => [x, () => switchTo(x), '', 'Server', 'cloud-arrow-down'])] : []),
    null,
    ['Vorschläge (Pull Requests)', openPrPanel, '', '', 'git-pull-request'],
    ['Git-Verwaltung', () => openGitManager(), '', b.remote.length || state.status?.has_remote ? 'Online' : 'Nur lokal', 'cloud-check'],
    ['Repo-Einstellungen', openRepoSettings, '', rights, 'gear-six'],
  ];
  showMenu(r.left, 0, items);
  const m = $('#menu'); m.style.top = Math.max(8, r.top - m.getBoundingClientRect().height - 6) + 'px';
};

async function switchTo(name) {
  if (name === state.branches?.current) return;
  if (!(await guardDirty('wechseln'))) return;
  try {
    applyStatus(await invoke('switch_branch', { root: state.root, name, create: false, from: null }));
  } catch (e) { toast(errText(e), 'error'); return; }
  await afterBranchChange();
  toast(`Branch ${name}`);
}

async function afterBranchChange() {
  await refreshBranches();
  await refreshFiles();
  await refreshTabs();
  if (state.current) {
    if (!(await fileGone(state.current))) {
      const text = await invoke('read_file', { root: state.root, rel: state.current }).catch(() => null);
      if (text !== null) loadIntoEditor(text);
    } else await closeTab(state.current, { force: true });
  }
  state.branchPr = null;
  renderBranchUi();
  refreshPrState();
}

async function newProposal() {
  if (!(await guardDirty('anlegen'))) return;
  const b = state.branches;
  const who = slug(state.forge?.login || b.user) || 'ich';
  const name = await promptText('Neuer Änderungsvorschlag', 'Name des Branches', `vorschlag/${who}-`, `Startet vom aktuellen Stand von ${b.default}.`);
  if (!name) return;
  try {
    if (!onDefault()) applyStatus(await invoke('switch_branch', { root: state.root, name: b.default, create: false, from: null }));
    applyStatus(await invoke('switch_branch', { root: state.root, name, create: true, from: null }));
  } catch (e) { toast(errText(e), 'error'); return; }
  await afterBranchChange();
}

async function submitProposal() {
  const f = state.forge; const b = state.branches;
  if (!f.loggedIn) { toast('Bitte zuerst beim Server anmelden (Repo-Einstellungen).', 'error'); return openRepoSettings(); }
  if (!(await saveAll())) return;
  await doSync({ reason: 'push' }); // also while the automatic push is paused
  if (state.sync.state !== 'ok') { toast('Der Branch konnte nicht hochgeladen werden. Ohne Push kein Vorschlag.', 'error'); return; }
  const title0 = b.current.replace(/^vorschlag\/[^-]+-/, '').replace(/[-_]/g, ' ').trim();
  const r = await modal({
    title: 'Zur Prüfung einreichen',
    ok: 'Einreichen',
    body: `<p><b>${esc(b.current)}</b> wird als Pull Request in <b>${esc(b.default)}</b> vorgeschlagen.</p>
      <label>Titel</label><input type="text" name="title" value="${esc(title0.charAt(0).toUpperCase() + title0.slice(1))}">
      <label>Beschreibung (optional)</label><textarea name="body" rows="4" placeholder="Was und warum?"></textarea>`,
  });
  if (!r || !r.title.trim()) return;
  try {
    const pr = await f.create({ title: r.title.trim(), head: b.current, base: b.default, body: r.body });
    state.branchPr = pr;
    renderBranchUi();
    toast(`Vorschlag #${pr.id} eingereicht`);
    refreshPrState();
    openPr(pr.id);
  } catch (e) { toast('Einreichen fehlgeschlagen:\n' + e.message, 'error'); }
}

/* After the proposal was merged on the server: back to the default branch. */
async function finishProposal() {
  const b = state.branches; const done = b.current;
  if (!(await guardDirty('wechseln'))) return;
  try {
    applyStatus(await invoke('switch_branch', { root: state.root, name: b.default, create: false, from: null }));
    await doSync({ reason: 'auto' });
    await invoke('delete_branch', { root: state.root, name: done }).catch(() => {});
  } catch (e) { toast(errText(e), 'error'); return; }
  await afterBranchChange();
  toast(`Zurück auf ${b.default}. Dein Vorschlag ist jetzt dort enthalten.`);
}

/* ---------------------------------------------------- repo settings */

async function openRepoSettings() {
  const cfg = repoCfg(); const info = state.remoteInfo; const f = state.forge;
  const opt = (v, cur, l) => `<option value="${v}"${v === cur ? ' selected' : ''}>${l}</option>`;
  const def = state.branches?.default || 'main';
  const qn = quickNoteCfg();
  const detected = info && info.guess !== 'unknown' ? ForgeKinds[info.guess].label : 'nicht erkannt';
  const login = !f ? 'Kein Server eingerichtet.' : f.error ? `Fehler: ${f.error}` : f.loggedIn
    ? `Angemeldet${f.login ? ' als ' + f.login : ''}. ${f.perms?.admin ? 'Du darfst verwalten.' : f.perms?.write ? 'Du darfst schreiben.' : 'Du darfst nur lesen.'}${f.perms?.protected ? ` ${def} ist geschützt.` : ''}`
    : 'Nicht angemeldet.';
  const r = await modal({
    title: `Repo-Einstellungen: ${basename(state.root)}`,
    ok: 'Speichern',
    body: `
      <label>Arbeitsweise</label>
      <select name="mode">
        ${opt('auto', cfg.mode || 'auto', 'Automatisch (nach deinen Rechten)')}
        ${opt('direct', cfg.mode, `Direkt auf ${esc(def)} speichern`)}
        ${opt('review', cfg.mode, 'Immer über Änderungsvorschläge')}
      </select>
      <div class="help">Automatisch: Fehlen dir Schreibrechte oder ist ${esc(def)} geschützt, landen Änderungen auf einem eigenen Branch.</div>
      <label>Server-Typ</label>
      <select name="kind">
        ${opt('auto', cfg.kind || 'auto', `Automatisch (${esc(detected)})`)}
        ${opt('github', cfg.kind, 'GitHub / GitHub Enterprise')}
        ${opt('gitea', cfg.kind, 'Gitea / Forgejo')}
        ${opt('gitlab', cfg.kind, 'GitLab')}
        ${opt('none', cfg.kind, 'Keiner (nur Git)')}
      </select>
      <label>Server-Adresse</label>
      <input type="text" name="url" value="${esc(cfg.url || '')}" placeholder="${esc(info ? 'https://' + info.host : 'https://git.example.org')}" spellcheck="false">
      <div class="help">Leer lassen, um die Adresse aus dem Remote zu nehmen. Nötig bei eigenem Server mit anderer Web-Adresse.</div>
      <label>Repository</label>
      <input type="text" name="path" value="${esc(cfg.path || '')}" placeholder="${esc(info?.path || 'team/wiki')}" spellcheck="false">
      <label>Schnellnotiz (Strg+Alt+N)</label>
      <div class="row">
        <input type="text" name="qnFolder" value="${esc(qn.folder)}" placeholder="notizen" spellcheck="false" style="flex:1" aria-label="Ordner">
        <input type="text" name="qnPattern" value="${esc(qn.pattern)}" placeholder="YYYY-MM-DD HHmm" spellcheck="false" style="flex:1.4" aria-label="Dateiname">
      </div>
      <div class="help">Ordner und Dateiname. Platzhalter: YYYY, MM, DD, HH, mm, ss. Beispiel: notizen/YYYY/MM ergibt notizen/2026/12.</div>
      <label>Anmeldung</label>
      <p id="login-state" style="margin:0 0 8px">${esc(login)}</p>
      <div class="row">
        <button type="button" id="rs-login">${icon('user')}Mit Git anmelden</button>
        <button type="button" id="rs-token" class="ghost">Token eintragen</button>
      </div>`,
    onOpen: () => {
      $('#rs-login').onclick = async () => {
        if (!state.forge) { toast('Erst Server-Typ und Adresse speichern.'); return; }
        $('#login-state').textContent = 'Anmeldung läuft, ggf. öffnet sich ein Fenster …';
        const ok = await invoke('forge_login', { base: state.forge.base, interactive: true }).catch(() => false);
        $('#login-state').textContent = ok ? 'Angemeldet. Speichern, um die Rechte neu zu laden.' : 'Anmeldung fehlgeschlagen. Trage ein Token ein.';
      };
      $('#rs-token').onclick = async () => {
        if (!state.forge) { toast('Erst Server-Typ und Adresse speichern.'); return; }
        const t = await modal({
          title: 'Zugangs-Token',
          ok: 'Sicher speichern',
          body: `<p>Erstelle auf dem Server ein persönliches Token mit Zugriff auf Repositories. Es wird in der Windows-Anmeldeinformationsverwaltung gespeichert, nicht in einer Datei.</p>
            <label>Token</label><input type="password" name="t" autocomplete="off">`,
        });
        if (!t?.t) return;
        try { await invoke('forge_set_token', { base: state.forge.base, token: t.t }); toast('Token gespeichert'); initForge(); }
        catch (e) { toast(errText(e), 'error'); }
      };
    },
  });
  if (!r) return;
  cfg.quickNote = { folder: r.qnFolder.trim().replace(/^\/|\/$/g, ''), pattern: r.qnPattern.trim() || 'YYYY-MM-DD HHmm' };
  Object.assign(cfg, { mode: r.mode, kind: r.kind, url: r.url.trim().replace(/\/$/, ''), path: r.path.trim().replace(/^\/|\/$/g, '') });
  persist();
  await initForge();
}

/* ------------------------------------------------------------ panel */

function openPrPanel() {
  if (!state.forge) { openRepoSettings(); return; }
  closeHistory(); $('#xref').hidden = true;
  $('#prs').hidden = false;
  state.prOpen = null;
  renderPrList();
  refreshPrState();
}
function closePrPanel() { $('#prs').hidden = true; state.prOpen = null; }
$('#prs-close').onclick = closePrPanel;

function renderPrList() {
  const f = state.forge;
  $('#prs-title').textContent = 'Vorschläge';
  $('#prs-back').hidden = true;
  const body = $('#prs-body');
  if (!f.loggedIn) {
    body.innerHTML = `<div class="pr-empty">${icon('user')}<p>Melde dich beim Server an, um Vorschläge zu sehen.</p><button id="pr-login" class="primary">Anmelden</button></div>`;
    hydrateIcons(body);
    $('#pr-login').onclick = openRepoSettings;
    return;
  }
  if (f.error) { body.innerHTML = `<div class="pr-empty">${icon('warning')}<p>${esc(f.error)}</p></div>`; return; }
  const mine = state.prs.filter((p) => p.author === f.login);
  const others = state.prs.filter((p) => p.author !== f.login);
  const row = (p) => `<li data-id="${p.id}"><div class="pr-t">${esc(p.title)}</div><div class="pr-m">#${p.id} von ${esc(p.author)} · ${esc(p.head)} ${icon('arrow-right')} ${esc(p.base)} · ${relTime(new Date(p.created))}</div></li>`;
  body.innerHTML = !state.prs.length
    ? `<div class="pr-empty">${icon('git-pull-request')}<p>Keine offenen Vorschläge.</p></div>`
    : (others.length ? `<h5>Zum Prüfen</h5><ul class="pr-list">${others.map(row).join('')}</ul>` : '') +
      (mine.length ? `<h5>Von dir</h5><ul class="pr-list">${mine.map(row).join('')}</ul>` : '');
}
$('#prs-body').addEventListener('click', (e) => {
  const li = e.target.closest('.pr-list li');
  if (li) openPr(+li.dataset.id);
});
$('#prs-back').onclick = () => { state.prOpen = null; renderPrList(); };

async function openPr(id) {
  const f = state.forge;
  closeHistory();
  $('#prs').hidden = false;
  state.prOpen = id;
  $('#prs-title').textContent = `Vorschlag #${id}`;
  $('#prs-back').hidden = false;
  const body = $('#prs-body');
  body.innerHTML = '<div class="pr-loading"><div></div><div></div><div></div></div>';
  let pr, files, notes;
  try { [pr, files, notes] = await Promise.all([f.get(id), f.files(id), f.notes(id)]); }
  catch (e) { body.innerHTML = `<div class="pr-empty">${icon('warning')}<p>${esc(e.message)}</p></div>`; return; }
  if (state.prOpen !== id) return;
  const p = f.perms || {};
  const own = pr.author === f.login;
  const open = pr.state === 'open';
  const approved = notes.approvedBy.length ? `<div class="pr-ok">${icon('check')}Freigegeben von ${esc(notes.approvedBy.join(', '))}</div>` : '';
  const stateLabel = { open: 'Offen', merged: 'Zusammengeführt', closed: 'Geschlossen' }[pr.state];
  const buttons = [
    open && p.write ? `<button class="primary" data-act="merge">${icon('git-merge')}Zusammenführen</button>` : '',
    open && !own && f.login && !notes.approvedBy.includes(f.login) ? `<button data-act="approve">${icon('check')}Freigeben</button>` : '',
    state.branches?.current !== pr.head ? `<button data-act="checkout">${icon('pencil-simple')}Bearbeiten</button>` : '',
    `<button class="icon" data-act="web" title="Im Browser öffnen">${icon('arrow-square-out')}</button>`,
    open && (own || p.write) ? `<button class="icon" data-act="close" title="Vorschlag schließen">${icon('x-circle')}</button>` : '',
  ].join('');
  body.innerHTML = `
    <div class="pr-head">
      <h4>${esc(pr.title)}</h4>
      <div class="pr-m"><span class="pr-state ${pr.state}">${stateLabel}</span> von ${esc(pr.author)} · ${esc(pr.head)} ${icon('arrow-right')} ${esc(pr.base)}</div>
      ${approved}
      <div class="row pr-actions">${buttons}</div>
    </div>
    ${pr.body ? `<div class="pr-desc vditor-reset" id="pr-desc"></div>` : ''}
    <h5>Geänderte Dateien <span>${files.length}</span></h5>
    ${files.map((x) => `<details class="pr-file" open><summary>${icon('file-text')}<span class="fn">${esc(x.name)}</span><span class="add">+${x.add}</span><span class="del">-${x.del}</span></summary><div class="diff">${renderPatch(x.patch)}</div></details>`).join('') || '<p class="pr-m">Keine Dateien.</p>'}
    <h5>Kommentare <span>${notes.notes.length}</span></h5>
    <div class="pr-notes">${notes.notes.map((n) => `<div class="note"><div class="pr-m"><b>${esc(n.author)}</b> · ${relTime(new Date(n.created))}</div><div class="note-b">${esc(n.body)}</div></div>`).join('') || '<p class="pr-m">Noch keine Kommentare.</p>'}</div>
    ${f.login ? `<form id="pr-comment"><textarea name="c" rows="3" placeholder="Kommentar schreiben (Strg+Enter sendet)"></textarea><div class="row end"><button type="submit" class="primary">Kommentieren</button></div></form>` : ''}`;
  if (pr.body) {
    const dark = document.body.classList.contains('dark');
    Vditor.preview($('#pr-desc'), pr.body, { cdn: CDN, mode: dark ? 'dark' : 'light', ...previewOpts(dark) });
  }
  body.querySelectorAll('[data-act]').forEach((b) => { b.onclick = () => prAction(b.dataset.act, pr); });
  const form = $('#pr-comment');
  if (form) {
    const send = async (e) => {
      e?.preventDefault();
      const txt = form.c.value.trim(); if (!txt) return;
      try { await f.comment(pr.id, txt); openPr(pr.id); } catch (err) { toast(err.message, 'error'); }
    };
    form.onsubmit = send;
    form.c.onkeydown = (e) => { if (e.key === 'Enter' && e.ctrlKey) send(e); };
  }
}

async function prAction(act, pr) {
  const f = state.forge;
  try {
    if (act === 'web') { T.opener.openUrl(pr.url); return; }
    if (act === 'approve') { await f.approve(pr.id); toast('Freigegeben'); }
    if (act === 'merge') {
      if (!(await ask('Zusammenführen?', `„${pr.title}“ wird in ${pr.base} übernommen. Das ist für alle sichtbar.`, 'Zusammenführen'))) return;
      await f.merge(pr.id); toast(`Vorschlag #${pr.id} zusammengeführt`);
      if (state.branches?.current === pr.head) { state.branchPr = { ...pr, state: 'merged' }; }
      else if (onDefault() && !state.dirty) doSync({ reason: 'auto' });
    }
    if (act === 'close') {
      if (!(await ask('Vorschlag schließen?', 'Er wird nicht übernommen. Der Branch bleibt erhalten.', 'Schließen', true))) return;
      await f.close(pr.id); toast('Geschlossen');
    }
    if (act === 'checkout') {
      if (!(await guardDirty('wechseln'))) return;
      await invoke('fetch', { root: state.root }).catch(() => {});
      await switchTo(pr.head);
    }
    await refreshPrState();
    openPr(pr.id);
  } catch (e) { toast(e.message, 'error'); }
}
