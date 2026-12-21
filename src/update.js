'use strict';
/* Updates from GitHub Releases. The backend checks the signature against the public key
   compiled into PellPad, so only updates signed with the PellPad key get installed. */

const UPD = { current: '', info: null, error: '', busy: false };
invoke('app_version').then((v) => { UPD.current = v; $('#welcome-ver').textContent = `PellPad ${v}, `; }).catch(() => {});

/** Returns the update info, null when up to date, undefined on error (UPD.error). */
async function checkForUpdate(quiet = true) {
  try {
    UPD.info = await invoke('check_update');
    UPD.error = '';
  } catch (e) {
    UPD.info = null; UPD.error = errText(e);
    if (!quiet) toast(UPD.error, 'error');
    return undefined;
  }
  $('#sb-update').hidden = !UPD.info;
  if (UPD.info) $('#sb-update-label').textContent = `Update ${UPD.info.version}`;
  return UPD.info;
}

/* ------------------------------------------------------------ changelog */

/** Safe HTML for the small Markdown subset of CHANGELOG.md: ### headings, - lists, **bold**, `code`. */
function notesHtml(md) {
  const inline = (t) => esc(t).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/`([^`]+)`/g, '<code>$1</code>');
  let html = ''; let list = false;
  for (const raw of String(md).replace(/\r/g, '').split('\n')) {
    const line = raw.trim();
    const li = /^[-*] (.*)$/.exec(line);
    if (li) { if (!list) { html += '<ul>'; list = true; } html += `<li>${inline(li[1])}</li>`; continue; }
    if (list) { html += '</ul>'; list = false; }
    if (!line) continue;
    const h = /^#{2,4} (.*)$/.exec(line);
    html += h ? `<h5>${inline(h[1].replace(/^\[([^\]]+)\]/, '$1'))}</h5>` : `<p>${inline(line)}</p>`;
  }
  return html + (list ? '</ul>' : '');
}

/** Versions in CHANGELOG.md: [{ version, date, body }], newest first. */
async function changelogEntries() {
  const md = await invoke('changelog').catch(() => '');
  const out = [];
  const re = /^## \[([^\]]+)\](?:\s*-\s*(\S+))?[^\n]*\n([\s\S]*?)(?=^## \[|(?![\s\S]))/gm;
  for (const m of md.replace(/\r/g, '').matchAll(re)) out.push({ version: m[1], date: m[2] || '', body: m[3].trim() });
  return out;
}

function cmpVersion(a, b) {
  const pa = String(a).split('.').map((n) => parseInt(n, 10) || 0); const pb = String(b).split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) { const d = (pa[i] || 0) - (pb[i] || 0); if (d) return d; }
  return 0;
}

function entriesHtml(list) {
  return list.map((e) => `<section class="log-ver"><h4>${esc(e.version)}${e.date && !isNaN(new Date(e.date)) ? ` <span class="muted">${esc(new Date(e.date).toLocaleDateString('de-DE'))}</span>` : ''}</h4>${notesHtml(e.body)}</section>`).join('');
}

async function showChangelog() {
  const all = await changelogEntries();
  await modal({
    title: 'Änderungen in PellPad', wide: true, ok: 'Schließen', cancel: null,
    body: all.length ? `<div class="upd-notes log-all">${entriesHtml(all)}</div>` : '<p>Kein Changelog gefunden.</p>',
  });
}

/* After an update: show once what changed since the version the user saw last. */
async function showWhatsNew() {
  const s = state.settings;
  const current = UPD.current || await invoke('app_version').catch(() => '');
  if (!current) return;
  const seen = s.seenVersion;
  if (seen !== current) { s.seenVersion = current; persist(); }
  // Versions before 0.1.3 did not remember what was seen: existing settings mean an update.
  const upgraded = seen ? cmpVersion(current, seen) > 0 : !!(s.sampleDone || s.recent?.length);
  if (!upgraded) return; // fresh install or downgrade: stay quiet
  const news = (await changelogEntries()).filter((e) => (seen ? cmpVersion(e.version, seen) > 0 : e.version === current) && cmpVersion(e.version, current) <= 0);
  if (!news.length) return;
  await modal({
    title: `Was ist neu in PellPad ${current}`, wide: true, ok: 'Alles klar', cancel: null,
    body: `<div class="upd-notes log-all">${news.length === 1 ? notesHtml(news[0].body) : entriesHtml(news)}</div>`,
  });
}

async function autoCheckUpdate() {
  const s = state.settings;
  if (s.autoUpdate === false) return;
  const day = 24 * 3600 * 1000;
  if (s.lastUpdateCheck && Date.now() - s.lastUpdateCheck < day && !s.pendingUpdate) return;
  const u = await checkForUpdate(true);
  if (u === undefined) return; // offline or no release yet: stay quiet
  s.lastUpdateCheck = Date.now(); s.pendingUpdate = u?.version || null; persist();
}

async function showUpdate() {
  const u = UPD.info;
  if (!u || UPD.busy) return;
  const notes = (u.notes || '').trim();
  const r = await modal({
    title: `PellPad ${u.version} ist verfügbar`,
    ok: 'Installieren und neu starten',
    body: `
      <p class="upd-ver">Installiert: <b>${esc(u.current)}</b>, neu: <b>${esc(u.version)}</b>${u.date ? ` <span class="muted">vom ${esc(new Date(u.date.replace(' ', 'T').replace(/ \+.*$/, '')).toLocaleDateString('de-DE'))}</span>` : ''}</p>
      ${notes ? `<div class="upd-notes">${notesHtml(notes)}</div>` : ''}
      <div class="help">Die Datei wird vor der Installation gegen die Signatur geprüft. Ungespeicherte Änderungen werden vorher committet.</div>`,
  });
  if (!r) return;
  await installUpdate();
}

async function installUpdate() {
  if (!(await saveAll())) return; // the installer closes PellPad: never lose text
  UPD.busy = true;
  const pill = $('#sb-update'); const label = $('#sb-update-label');
  pill.hidden = false; pill.disabled = true; label.textContent = 'Lade Update ...';
  const off = await window.__TAURI__.event.listen('update-progress', (e) => {
    const [got, total] = e.payload;
    label.textContent = total ? `Lade Update ${Math.round((got / total) * 100)} %` : 'Lade Update ...';
  });
  try {
    await invoke('install_update'); // on success the app is replaced and restarts
    label.textContent = 'Update geprüft';
  } catch (e) {
    toast(errText(e), 'error');
    label.textContent = `Update ${UPD.info?.version || ''}`;
    await checkForUpdate(true); // re-arm so the user can retry
  } finally {
    off(); UPD.busy = false; pill.disabled = false;
  }
}

$('#sb-update').onclick = showUpdate;
