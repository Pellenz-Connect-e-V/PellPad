'use strict';
/* Updates from GitHub Releases. The backend checks the signature against the public key
   compiled into PellPad, so only updates signed with the PellPad key get installed. */

const UPD = { current: '', info: null, error: '', busy: false };
invoke('app_version').then((v) => { UPD.current = v; }).catch(() => {});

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
      ${notes ? `<div class="upd-notes">${esc(notes).replace(/\n/g, '<br>')}</div>` : ''}
      <div class="help">Die Datei wird vor der Installation gegen die Signatur geprüft. Ungespeicherte Änderungen werden vorher committet.</div>`,
  });
  if (!r) return;
  await installUpdate();
}

async function installUpdate() {
  if (state.dirty) await saveCurrent({ quiet: true }).catch(() => {});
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
