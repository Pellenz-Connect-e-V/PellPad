'use strict';
/* Settings: one wide dialog with categories. Appearance changes preview live and are
   reverted on Cancel; shortcut changes apply immediately (as in the editor before). */

const ACCENTS = [
  { id: 'emerald', label: 'Smaragd', light: '#047857', dark: '#4fbf94' },
  { id: 'blue', label: 'Blau', light: '#1d4ed8', dark: '#6ea8fe' },
  { id: 'violet', label: 'Violett', light: '#6d28d9', dark: '#a78bfa' },
  { id: 'rose', label: 'Rose', light: '#be123c', dark: '#fb7185' },
  { id: 'orange', label: 'Orange', light: '#c2410c', dark: '#fb923c' },
  { id: 'graphite', label: 'Graphit', light: '#3f3f46', dark: '#d4d4d8' },
];

function luminance(hex) {
  const n = parseInt(hex.slice(1), 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
}

/** Sets the accent variables on <body>. Emerald keeps the hand-tuned values from style.css. */
function applyAccent(dark = document.body.classList.contains('dark')) {
  const s = state.settings; const st = document.body.style;
  const props = ['--accent', '--accent-hover', '--accent-soft', '--accent-text'];
  const pre = ACCENTS.find((a) => a.id === s.accent);
  const c = s.accent === 'custom' && /^#[0-9a-f]{6}$/i.test(s.accentCustom || '') ? s.accentCustom : pre && pre.id !== 'emerald' ? (dark ? pre.dark : pre.light) : null;
  if (!c) { props.forEach((p) => st.removeProperty(p)); return; }
  st.setProperty('--accent', c);
  st.setProperty('--accent-hover', `color-mix(in srgb, ${c} 82%, ${dark ? '#fff' : '#000'})`);
  st.setProperty('--accent-soft', `color-mix(in srgb, ${c} ${dark ? 22 : 13}%, var(--bg))`);
  st.setProperty('--accent-text', luminance(c) > 0.4 ? '#0b0b0c' : '#fafafa');
}

const REPO_URL = 'https://github.com/Pellenz-Connect-e-V/PellPad';
const COPYRIGHT = '© 2026 Pellenz Connect e.V.';

const SETTING_TABS = [
  ['look', 'Darstellung', 'sun'],
  ['editor', 'Editor', 'pencil-simple'],
  ['sync', 'Synchronisation', 'arrows-clockwise'],
  ['keys', 'Tastenkürzel', 'command'],
  ['updates', 'Updates', 'cloud-arrow-down'],
  ['about', 'Über PellPad', 'info'],
];

async function openSettings(tab = 'look') {
  const s = state.settings;
  const before = { theme: s.theme, accent: s.accent, accentCustom: s.accentCustom };
  const opt = (v, cur, l) => `<option value="${v}"${String(v) === String(cur) ? ' selected' : ''}>${l}</option>`;
  const seg = (name, cur, items) => `<div class="seg" role="radiogroup">${items.map(([v, l, ic]) => `
      <label><input type="radio" name="${name}" value="${v}"${v === cur ? ' checked' : ''}><span>${ic ? icon(ic) : ''}${l}</span></label>`).join('')}</div>`;
  const check = (name, on, label, help) => `<label class="check"><input type="checkbox" name="${name}"${on ? ' checked' : ''}><span>${label}<small>${help}</small></span></label>`;
  const accent = s.accent || 'emerald';
  const custom = s.accentCustom || '#0e7490';

  const panels = {
    look: `
      <h4>Darstellung</h4>
      <label>Farbschema</label>
      ${seg('theme', s.theme || 'system', [['system', 'Wie Windows', 'desktop'], ['light', 'Hell', 'sun'], ['dark', 'Dunkel', 'moon']])}
      <label>Akzentfarbe</label>
      <div class="swatches" role="radiogroup">
        ${ACCENTS.map((a) => `<label title="${a.label}"><input type="radio" name="accent" value="${a.id}"${accent === a.id ? ' checked' : ''}>
          <span style="--sw-l:${a.light};--sw-d:${a.dark}"></span><em>${a.label}</em></label>`).join('')}
        <label title="Eigene Farbe"><input type="radio" name="accent" value="custom"${accent === 'custom' ? ' checked' : ''}>
          <span class="custom" style="--sw-l:${custom};--sw-d:${custom}"><input type="color" name="accentCustom" value="${custom}" aria-label="Eigene Farbe"></span><em>Eigene</em></label>
      </div>
      <div class="help">Die Farbe gilt für Buttons, Links, Markierungen und den Sync-Status. Änderungen siehst du sofort.</div>`,
    editor: `
      <h4>Editor</h4>
      <label>Automatisch committen</label>
      <select name="autoCommit">${opt(0, s.autoCommit, 'Aus, nur mit Strg+S')}${opt(10, s.autoCommit, '10 Sekunden nach dem letzten Tippen')}${opt(60, s.autoCommit, '1 Minute nach dem letzten Tippen')}${opt(300, s.autoCommit, '5 Minuten nach dem letzten Tippen')}</select>
      <div class="checks">
        ${check('askCommitMessage', s.askCommitMessage, 'Commit-Nachricht bei Strg+S selbst schreiben', 'Strg+Shift+S macht jeweils das Gegenteil.')}
        ${check('spellcheck', s.spellcheck, 'Rechtschreibprüfung', 'Nutzt die Wörterbücher von Windows.')}
      </div>`,
    sync: `
      <h4>Synchronisation</h4>
      <div class="two">
        <div><label>Push nach dem Speichern</label>
          <select name="autoSyncDelay">${opt(0, s.autoSyncDelay, 'Nur manuell (Sync-Button)')}${opt(5, s.autoSyncDelay, 'nach 5 Sekunden')}${opt(20, s.autoSyncDelay, 'nach 20 Sekunden')}${opt(60, s.autoSyncDelay, 'nach 1 Minute')}${opt(300, s.autoSyncDelay, 'nach 5 Minuten')}</select>
          <div class="help">Mehrere Commits in diesem Zeitraum werden zusammen hochgeladen.</div></div>
        <div><label>Im Hintergrund synchronisieren</label>
          <select name="periodicSync">${opt(0, s.periodicSync, 'Aus')}${opt(1, s.periodicSync, 'jede Minute')}${opt(5, s.periodicSync, 'alle 5 Minuten')}${opt(15, s.periodicSync, 'alle 15 Minuten')}</select>
          <div class="help">Holt und schickt Änderungen (Pull + Push).</div></div>
      </div>
      <div class="checks">
        ${check('watchRemote', s.watchRemote, 'Änderungen anderer jede Minute prüfen', 'Offene Dateien werden automatisch aktualisiert, solange du dort nichts Ungespeichertes hast.')}
        ${state.root && !state.single ? check('pushPaused', pushPaused(), `Automatischen Push für „${esc(basename(state.root))}“ pausieren`, 'Holt weiter Änderungen, lädt aber nur per Klick hoch. PellPad schaltet das ein, wenn ein Workflow-Ordner entsteht.') : ''}
      </div>
      <div class="help">Server, Anmeldung und Git-Identität verwaltest du in der <a href="#" id="set-gm">Git-Verwaltung</a>.</div>`,
    keys: `<h4>Tastenkürzel</h4><div class="help keys-now">Änderungen gelten sofort.</div><div id="set-keys-root">${shortcutsBody()}</div>`,
    updates: `
      <h4>Updates</h4>
      <div class="upd-card">
        <div><b>PellPad ${esc(UPD.current || '')}</b><small id="set-upd-msg">Updates sind signiert. PellPad installiert nur, was mit dem PellPad-Schlüssel unterschrieben ist.</small></div>
        <button type="button" id="set-upd">${icon('arrows-clockwise')}Nach Updates suchen</button>
      </div>
      <div class="help"><a href="#" id="set-log">Alle Änderungen ansehen</a> · <a href="#" id="set-logfile">Logdatei zeigen</a></div>
      <div class="checks">${check('autoUpdate', s.autoUpdate !== false, 'Beim Start nach Updates suchen', 'Höchstens einmal am Tag. Installiert wird erst nach deiner Bestätigung.')}</div>`,
    about: `
      <div class="about-head"><img src="logo.svg" alt="" width="44" height="44"><div><h4>PellPad</h4><span id="about-ver">Version ${esc(UPD.current || '')}</span></div></div>
      <p>Markdown-Editor für Git-Repositories. Ein Programm von Pellenz Connect e.V.</p>
      <p>${COPYRIGHT}<br>Freie Software unter der <a href="#" data-url="${REPO_URL}/blob/main/LICENSE">MIT-Lizenz</a>, ohne Gewährleistung.</p>
      <dl class="about-info"><dt>Git</dt><dd id="about-git">-</dd><dt>WebView2</dt><dd id="about-wv">-</dd></dl>
      <div class="about-links">
        <button type="button" id="about-copy">${icon('article')}Versionsinfo kopieren</button>
        <a href="#" data-url="${REPO_URL}">Quellcode auf GitHub</a>
        <a href="#" data-url="${REPO_URL}/issues">Fehler melden</a>
      </div>
      <div class="help">Enthält Tauri (MIT/Apache-2.0), Vditor (MIT), CodeMirror (MIT), Excalidraw (MIT, <a href="#" data-url="${REPO_URL}/blob/main/src/vendor/excalidraw/LICENSES.txt">alle Lizenztexte</a>), Phosphor Icons (MIT) und die Schrift Geist (OFL). Git für Windows (GPL-2.0) wird als eigenständiges Programm mitgeliefert.</div>`,
  };

  const body = `<div class="set">
    <nav class="set-nav">${SETTING_TABS.map(([id, l, ic]) => `<button type="button" data-tab="${id}"${id === tab ? ' class="on"' : ''}>${icon(ic)}${l}</button>`).join('')}</nav>
    <div class="set-panels">${SETTING_TABS.map(([id]) => `<section data-panel="${id}"${id === tab ? '' : ' hidden'}>${panels[id]}</section>`).join('')}</div>
  </div>`;

  let goGit = false; let goLog = false;
  const r = await modal({
    title: 'Einstellungen', ok: 'Übernehmen', cls: 'settings', body,
    onOpen: (form) => {
      hydrateIcons(form);
      const show = (id) => {
        form.querySelectorAll('[data-tab]').forEach((b) => b.classList.toggle('on', b.dataset.tab === id));
        form.querySelectorAll('[data-panel]').forEach((p) => { p.hidden = p.dataset.panel !== id; });
      };
      form.querySelectorAll('[data-tab]').forEach((b) => { b.onclick = () => show(b.dataset.tab); });
      bindShortcutEditor($('#set-keys-root'));
      // Live preview of theme and accent.
      const preview = () => {
        s.theme = form.querySelector('[name=theme]:checked').value;
        s.accent = form.querySelector('[name=accent]:checked').value;
        s.accentCustom = form.querySelector('[name=accentCustom]').value;
        form.querySelector('.swatches .custom').style.cssText = `--sw-l:${s.accentCustom};--sw-d:${s.accentCustom}`;
        applyTheme();
      };
      form.querySelectorAll('[name=theme], [name=accent]').forEach((i) => { i.onchange = preview; });
      const col = form.querySelector('[name=accentCustom]');
      col.oninput = () => { form.querySelector('[name=accent][value=custom]').checked = true; preview(); };
      $('#set-gm').onclick = (e) => { e.preventDefault(); goGit = true; form.requestSubmit(); };
      $('#set-logfile').onclick = (e) => { e.preventDefault(); openLogFolder(); };
      form.querySelectorAll('[data-url]').forEach((a) => { a.onclick = (e) => { e.preventDefault(); T.opener.openUrl(a.dataset.url); }; });
      let about = `PellPad ${UPD.current || ''}`;
      invoke('app_info').then((i) => {
        about = `PellPad ${i.version}\nGit ${i.git || 'nicht gefunden'}\nWebView2 ${i.webview}`;
        if (!$('#about-git')) return; // dialog closed meanwhile
        $('#about-ver').textContent = `Version ${i.version}`;
        $('#about-git').textContent = i.git || 'nicht gefunden';
        $('#about-wv').textContent = i.webview;
      }).catch(() => {});
      $('#about-copy').onclick = () => navigator.clipboard.writeText(about).then(() => toast('Versionsinfo kopiert'));
      $('#set-log').onclick = (e) => { e.preventDefault(); goLog = true; form.requestSubmit(); };
      $('#set-upd').onclick = async () => {
        const b = $('#set-upd'); const m = $('#set-upd-msg');
        b.disabled = true; m.textContent = 'Suche ...';
        const u = await checkForUpdate(false);
        b.disabled = false;
        if (u) {
          m.textContent = `Version ${u.version} ist verfügbar.`;
          b.innerHTML = icon('cloud-arrow-down') + 'Ansehen'; hydrateIcons(b);
          b.onclick = () => { form.requestSubmit(); setTimeout(showUpdate, 0); };
        } else m.textContent = u === null ? 'Du hast die neueste Version.' : UPD.error;
      };
    },
  }).finally(() => { recordingKeys = false; });

  if (!r) { Object.assign(s, before); applyTheme(); return; }
  s.theme = r.theme; s.accent = r.accent; s.accentCustom = r.accentCustom;
  s.autoSyncDelay = +r.autoSyncDelay; s.periodicSync = +r.periodicSync; s.autoCommit = +r.autoCommit;
  s.askCommitMessage = r.askCommitMessage; s.watchRemote = r.watchRemote; s.spellcheck = r.spellcheck; s.autoUpdate = r.autoUpdate;
  if ('pushPaused' in r && r.pushPaused !== pushPaused()) setPushPaused(r.pushPaused);
  persist(); applyTheme(); startPeriodic(); applySpellcheck();
  if (goGit) setTimeout(() => openGitManager(), 0);
  if (goLog) setTimeout(() => showChangelog(), 0);
}
