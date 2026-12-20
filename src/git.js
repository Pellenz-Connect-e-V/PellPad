'use strict';
/* Git management: connection state, connect / disconnect a server, create a repository
   online, identity (user.name / user.email) and server sign-in. */

const gm = { view: 'main', info: null, conn: null, login: null, owners: null, create: null };

const hideSecret = (url) => url.replace(/\/\/[^/@]+@/, '//');
const baseFromUrl = (u) => { try { const x = new URL(u); return /^https?:$/.test(x.protocol) && x.host ? `${x.protocol}//${x.host}` : null; } catch { return null; } };

async function openGitManager(view = 'main') {
  if (!state.root) return;
  Object.assign(gm, { view, info: null, conn: null, login: null, owners: null, create: null });
  const r = modal({
    title: 'Git-Verwaltung', ok: 'Fertig', cancel: null, wide: true,
    body: '<div id="gm"><div class="pr-loading"><div></div><div></div><div></div></div></div>',
    onOpen: () => loadGm(),
  });
  const data = await r;
  if (data && gm.view === 'main') saveIdentity(data, true);
}

async function loadGm() {
  const root = state.root;
  gm.info = await invoke('git_info', { root }).catch((e) => ({ error: errText(e) }));
  renderGm();
  const origin = gm.info.remotes?.find((x) => x.name === 'origin');
  if (origin) {
    gm.conn = { state: 'checking' }; renderGm();
    gm.conn = await invoke('check_remote', { root }).catch((e) => ({ state: 'error', message: errText(e) }));
    const base = baseFromUrl(origin.url);
    gm.login = base ? await invoke('forge_login', { base, interactive: false }).catch(() => false) : null;
    if (root === state.root) renderGm();
  }
}

function renderGm() {
  const el = $('#gm'); if (!el) return;
  $('#modal-ok').hidden = gm.view !== 'main';
  if (gm.view === 'connect') return renderConnect(el);
  if (gm.view === 'create') return renderCreate(el);
  const i = gm.info;
  if (i.error) { el.innerHTML = `<p class="danger-text">${esc(i.error)}</p>`; return; }
  const origin = i.remotes.find((x) => x.name === 'origin');
  const st = state.status || {};
  const conn = !origin ? { cls: 'local', ic: 'cloud-slash', t: 'Nur lokal', d: 'Dieses Repository ist mit keinem Server verbunden. Commits bleiben auf diesem Rechner.' }
    : !gm.conn || gm.conn.state === 'checking' ? { cls: 'busy', ic: 'arrows-clockwise', t: 'Prüfe Verbindung', d: hideSecret(origin.url) }
    : gm.conn.state === 'ok' ? { cls: 'ok', ic: 'cloud-check', t: 'Online verbunden', d: hideSecret(origin.url) }
    : gm.conn.state === 'offline' ? { cls: 'warn', ic: 'cloud-slash', t: 'Server nicht erreichbar', d: 'Du bist offline oder der Server antwortet nicht. Commits werden später hochgeladen.' }
    : gm.conn.state === 'auth' ? { cls: 'err', ic: 'warning', t: 'Anmeldung fehlt oder abgelaufen', d: 'Melde dich unten an oder trage ein Token ein.' }
    : { cls: 'err', ic: 'warning', t: 'Verbindung fehlgeschlagen', d: gm.conn.message };
  const id = i.identity;
  const scope = id.name_local || id.email_local ? 'local' : 'global';
  const host = origin ? baseFromUrl(origin.url) : null;
  el.innerHTML = `
    <section class="gm-sec">
      <div class="gm-conn ${conn.cls}">${icon(conn.ic)}<div><b>${esc(conn.t)}</b><span>${esc(conn.d || '')}</span></div></div>
      ${origin && gm.conn?.state === 'ok' ? `<div class="gm-facts">
        <span>Branch <b>${esc(st.branch || '-')}</b></span>
        <span>${st.ahead ? `<b>${st.ahead}</b> zum Hochladen` : 'Alles hochgeladen'}</span>
        <span>${st.behind ? `<b>${st.behind}</b> neu auf dem Server` : 'Auf dem neuesten Stand'}</span>
      </div>` : ''}
      <div class="row">
        ${origin ? `
          <button type="button" data-gm="check">${icon('arrows-clockwise')}Erneut prüfen</button>
          <button type="button" data-gm="connect" class="ghost">${icon('link')}Adresse ändern</button>
          ${state.forge?.web ? `<button type="button" data-gm="web" class="ghost">${icon('arrow-square-out')}Im Browser</button>` : ''}
          <span class="grow"></span>
          <button type="button" data-gm="disconnect" class="ghost danger-text">Trennen</button>`
        : `
          <button type="button" data-gm="create" class="primary">${icon('cloud-arrow-up')}Neu auf Server anlegen</button>
          <button type="button" data-gm="connect">${icon('link')}Mit bestehendem Repo verbinden</button>`}
      </div>
    </section>

    <section class="gm-sec">
      <h5>Deine Identität in Commits</h5>
      <div class="gm-grid">
        <div><label for="gm-name">Name</label><input id="gm-name" name="name" type="text" value="${esc(id.name)}" placeholder="Vor- und Nachname"></div>
        <div><label for="gm-email">E-Mail</label><input id="gm-email" name="email" type="email" value="${esc(id.email)}" placeholder="du@example.org" spellcheck="false"></div>
      </div>
      <div class="row gm-scope">
        <label class="check"><input type="radio" name="scope" value="global"${scope === 'global' ? ' checked' : ''}> Für alle Repositories</label>
        <label class="check"><input type="radio" name="scope" value="local"${scope === 'local' ? ' checked' : ''}> Nur für dieses</label>
        <span class="grow"></span>
        <button type="button" data-gm="identity">Übernehmen</button>
      </div>
      ${!id.name || !id.email ? '<div class="help warn-text">Ohne Name und E-Mail kann Git nicht committen.</div>' : ''}
    </section>

    ${host ? `<section class="gm-sec">
      <h5>Anmeldung bei ${esc(new URL(host).host)}</h5>
      <p class="gm-p">${gm.login === null ? 'Wird geprüft …' : gm.login ? 'Zugangsdaten sind in der Windows-Anmeldeinformationsverwaltung gespeichert.' : 'Keine gespeicherten Zugangsdaten gefunden.'}</p>
      <div class="row">
        <button type="button" data-gm="login">${icon('user')}Mit Git anmelden</button>
        <button type="button" data-gm="token" class="ghost">Token eintragen</button>
        ${gm.login ? '<span class="grow"></span><button type="button" data-gm="logout" class="ghost danger-text">Abmelden</button>' : ''}
      </div>
      <div id="gm-token" hidden class="gm-inline">
        <input type="password" id="gm-token-v" placeholder="Persönliches Zugangs-Token" autocomplete="off">
        <button type="button" data-gm="token-save" class="primary">Sicher speichern</button>
      </div>
    </section>` : ''}

    <section class="gm-sec gm-meta">
      <span>${i.commits} Commit${i.commits === 1 ? '' : 's'}</span>
      ${i.last_commit ? `<span>letzter ${relTime(new Date(i.last_commit))}</span>` : ''}
      <span>Git ${esc(i.version)}</span>
      <button type="button" data-gm="explorer" class="ghost">${icon('folder-open')}Ordner öffnen</button>
    </section>`;
  bindGm(el);
}

function bindGm(el) {
  hydrateIcons(el);
  el.querySelectorAll('[data-gm]').forEach((b) => { b.onclick = () => gmAction(b.dataset.gm, b); });
}

function saveIdentity(data, quiet) {
  const id = gm.info?.identity; if (!id || data.name === undefined) return;
  const scope = data.scope || 'global';
  const cur = scope === 'local' ? { n: id.name_local, e: id.email_local } : { n: id.name_global, e: id.email_global };
  if (data.name.trim() === cur.n && data.email.trim() === cur.e) return;
  return Promise.all([
    invoke('set_git_config', { root: state.root, scope, key: 'user.name', value: data.name }),
    invoke('set_git_config', { root: state.root, scope, key: 'user.email', value: data.email }),
  ]).then(() => toast('Identität gespeichert'))
    .catch((e) => toast(errText(e), 'error'));
}

async function afterRemoteChange() {
  try { applyStatus(await invoke('status', { root: state.root })); } catch { /* ignore */ }
  renderSync();
  await initForge();
}

async function gmAction(act, btn) {
  const root = state.root;
  const origin = gm.info?.remotes?.find((x) => x.name === 'origin');
  const host = origin ? baseFromUrl(origin.url) : null;
  try {
    if (act === 'check') { loadGm(); }
    if (act === 'connect') { gm.view = 'connect'; renderGm(); }
    if (act === 'create') { gm.view = 'create'; renderGm(); }
    if (act === 'back') { gm.view = 'main'; loadGm(); }
    if (act === 'web') T.opener.openUrl(state.forge.web);
    if (act === 'explorer') T.opener.revealItemInDir(root);
    if (act === 'identity') {
      const f = $('#modal');
      await saveIdentity({ name: f.name.value, email: f.email.value, scope: f.querySelector('[name=scope]:checked').value });
      loadGm();
    }
    if (act === 'disconnect') {
      btn.outerHTML = `<span class="gm-confirm">Verbindung zu ${esc(host || 'dem Server')} entfernen? Dateien und Verlauf bleiben hier erhalten. <button type="button" data-gm="disconnect-yes" class="danger">Trennen</button> <button type="button" data-gm="check" class="ghost">Abbrechen</button></span>`;
      bindGm($('#gm'));
    }
    if (act === 'disconnect-yes') {
      await invoke('remove_remote', { root });
      const cfg = repoCfg(); delete cfg.kind; delete cfg.url; delete cfg.path; persist();
      toast('Verbindung getrennt. Das Repo ist jetzt nur lokal.');
      await afterRemoteChange(); loadGm();
    }
    if (act === 'login') {
      btn.disabled = true; btn.textContent = 'Anmeldung läuft …';
      gm.login = await invoke('forge_login', { base: host, interactive: true }).catch(() => false);
      toast(gm.login ? 'Angemeldet' : 'Anmeldung fehlgeschlagen. Trage ein Token ein.', gm.login ? '' : 'error');
      loadGm(); initForge();
    }
    if (act === 'token') { $('#gm-token').hidden = false; $('#gm-token-v').focus(); }
    if (act === 'token-save') {
      const t = $('#gm-token-v').value.trim(); if (!t) return;
      await invoke('forge_set_token', { base: host, token: t });
      toast('Token sicher gespeichert'); loadGm(); initForge();
    }
    if (act === 'logout') {
      await invoke('forge_logout', { base: host });
      toast('Abgemeldet'); loadGm(); initForge();
    }
    if (act === 'connect-go') await connectExisting();
    if (act === 'owners') await loadOwners();
    if (act === 'create-go') await createOnline(btn);
    if (act === 'create-token') {
      const t = $('#gm-ctoken').value.trim(); if (!t) return;
      await invoke('forge_set_token', { base: createBase(), token: t });
      await loadOwners();
    }
  } catch (e) { toast(errText(e?.message || e), 'error'); }
}

/* ------------------------------------------------------ connect view */

function renderConnect(el) {
  const origin = gm.info.remotes.find((x) => x.name === 'origin');
  el.innerHTML = `
    <section class="gm-sec">
      <h5>Mit einem Repository auf dem Server verbinden</h5>
      <label for="gm-url">Adresse des Repositories</label>
      <input id="gm-url" type="text" value="${esc(origin ? hideSecret(origin.url) : '')}" placeholder="https://github.com/team/wiki.git" spellcheck="false">
      <div class="help">Am besten ein leeres Repository. Hat es schon Inhalt, werden beide Stände beim ersten Synchronisieren zusammengeführt.</div>
      <div class="row end">
        <button type="button" data-gm="back" class="ghost">Zurück</button>
        <button type="button" data-gm="connect-go" class="primary">${icon('link')}Verbinden & hochladen</button>
      </div>
    </section>`;
  bindGm(el);
  $('#gm-url').focus();
}

async function connectExisting() {
  const url = $('#gm-url').value.trim();
  if (!url) return;
  await invoke('set_remote', { root: state.root, url });
  await afterRemoteChange();
  toast('Verbunden, lade hoch …');
  await doSync({ reason: 'manual' });
  gm.view = 'main'; loadGm();
}

/* ------------------------------------------------------- create view */

const createBase = () => {
  const c = gm.create;
  return c.kind === 'github' && /^https:\/\/github\.com\/?$/.test(c.url) ? 'https://github.com' : c.url.replace(/\/$/, '');
};

function renderCreate(el) {
  const c = (gm.create ||= { kind: 'github', url: 'https://github.com', name: slug(basename(state.root)) || 'wiki', priv: true, description: '' });
  const opt = (v, l) => `<option value="${v}"${c.kind === v ? ' selected' : ''}>${l}</option>`;
  el.innerHTML = `
    <section class="gm-sec">
      <h5>Neues Repository auf dem Server anlegen</h5>
      <div class="gm-grid">
        <div><label for="gm-kind">Server</label><select id="gm-kind">${opt('github', 'GitHub')}${opt('gitea', 'Gitea / Forgejo')}${opt('gitlab', 'GitLab')}</select></div>
        <div><label for="gm-curl">Adresse</label><input id="gm-curl" type="text" value="${esc(c.url)}" spellcheck="false"></div>
      </div>
      <div class="row"><button type="button" data-gm="owners">${icon('user')}${gm.owners ? 'Neu laden' : 'Anmelden & weiter'}</button><span class="gm-p" id="gm-owner-state">${gm.owners ? `Angemeldet als ${esc(gm.owners[0]?.label || '')}` : ''}</span></div>
      <div id="gm-ctoken-row" class="gm-inline" hidden>
        <input type="password" id="gm-ctoken" placeholder="Persönliches Zugangs-Token mit Rechten zum Anlegen von Repos" autocomplete="off">
        <button type="button" data-gm="create-token" class="primary">Speichern</button>
      </div>
      ${gm.owners ? `
      <div class="gm-grid">
        <div><label for="gm-owner">Besitzer</label><select id="gm-owner">${gm.owners.map((o, i) => `<option value="${i}">${esc(o.label)}${o.user ? '' : ' (Organisation)'}</option>`).join('')}</select></div>
        <div><label for="gm-name2">Name</label><input id="gm-name2" type="text" value="${esc(c.name)}" spellcheck="false"></div>
      </div>
      <label for="gm-desc">Beschreibung (optional)</label><input id="gm-desc" type="text" value="${esc(c.description)}">
      <label class="check"><input type="checkbox" id="gm-priv"${c.priv ? ' checked' : ''}> Privat, nur eingeladene Personen sehen es</label>` : ''}
      <div class="row end">
        <button type="button" data-gm="back" class="ghost">Zurück</button>
        ${gm.owners ? `<button type="button" data-gm="create-go" class="primary">${icon('cloud-arrow-up')}Anlegen & hochladen</button>` : ''}
      </div>
    </section>`;
  bindGm(el);
  $('#gm-kind').onchange = (e) => {
    c.kind = e.target.value; gm.owners = null;
    c.url = c.kind === 'github' ? 'https://github.com' : c.kind === 'gitlab' ? 'https://gitlab.com' : 'https://codeberg.org';
    renderGm();
  };
  $('#gm-curl').onchange = (e) => { c.url = e.target.value.trim(); gm.owners = null; renderGm(); };
  for (const [sel, key, prop] of [['#gm-name2', 'name', 'value'], ['#gm-desc', 'description', 'value'], ['#gm-priv', 'priv', 'checked']]) {
    const x = $(sel); if (x) x.oninput = x.onchange = () => { c[key] = x[prop]; };
  }
}

function createForge() {
  const c = gm.create; const base = createBase();
  return makeForge({ kind: c.kind, base: ForgeKinds[c.kind].api(base, new URL(base).host), path: '', host: new URL(base).host });
}

async function loadOwners() {
  const f = createForge();
  const st = $('#gm-owner-state'); if (st) st.textContent = 'Melde an …';
  let ok = await invoke('forge_login', { base: f.base, interactive: false }).catch(() => false);
  if (!ok) ok = await invoke('forge_login', { base: f.base, interactive: true }).catch(() => false);
  if (!ok) {
    if (st) st.textContent = 'Nicht angemeldet. Trage ein Token ein.';
    $('#gm-ctoken-row').hidden = false; $('#gm-ctoken').focus();
    return;
  }
  try { gm.owners = await forgeOwners(f); }
  catch (e) { gm.owners = null; if (st) st.textContent = e.message; $('#gm-ctoken-row').hidden = false; return; }
  renderGm();
}

async function createOnline(btn) {
  const c = gm.create; const f = createForge();
  const owner = gm.owners[+$('#gm-owner').value];
  const name = c.name.trim();
  if (!/^[A-Za-z0-9._-]+$/.test(name)) { toast('Name darf nur Buchstaben, Ziffern, Punkt, Minus und Unterstrich enthalten.', 'error'); return; }
  btn.disabled = true; btn.textContent = 'Lege an …';
  try {
    const r = await forgeCreateRepo(f, { owner, name, priv: c.priv, description: c.description });
    await invoke('set_remote', { root: state.root, url: r.clone });
    Object.assign(repoCfg(), { kind: c.kind, url: createBase(), path: r.path }); persist();
    await afterRemoteChange();
    await doSync({ reason: 'manual' });
    toast(`Repository ${r.path} angelegt und hochgeladen`);
    gm.view = 'main'; loadGm();
  } catch (e) { btn.disabled = false; btn.textContent = 'Anlegen & hochladen'; throw e; }
}
