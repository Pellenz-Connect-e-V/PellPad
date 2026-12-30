// Bundled into src/vendor/excalidraw by build-board.mjs. The app talks to Excalidraw only through this file.
import React, { useEffect, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { Excalidraw, MainMenu, convertToExcalidrawElements, exportToSvg, hashElementsVersion, restore, restoreElements, serializeAsJSON, CaptureUpdateAction } from '@excalidraw/excalidraw';
import '@excalidraw/excalidraw/index.css';
import { inflate } from 'pako';

const NO_SCENE = 'Dieses SVG enthält keine bearbeitbare Zeichnung.';
const bytes = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0));

/** The scene that Excalidraw stores inside an exported SVG. */
function sceneOfSvg(svg) {
  const m = svg.match(/<!-- payload-start -->\s*([\s\S]+?)\s*<!-- payload-end -->/);
  if (!m) throw new Error(NO_SCENE);
  const raw = atob(m[1].replace(/\s+/g, ''));
  const data = JSON.parse(/payload-version:/.test(svg) ? raw : new TextDecoder().decode(bytes(raw))) /* version 1 is UTF-8 */;
  if (!('encoded' in data)) return data;
  return JSON.parse(data.compressed ? inflate(bytes(data.encoded), { to: 'string' }) : data.encoded);
}

const toJson = (elements, appState, files) => serializeAsJSON(elements, appState, files, 'local');

/** Text of a .excalidraw or .excalidraw.svg file -> scene as JSON, always in the same form. */
export function parse(text) {
  const t = text.trim();
  let data = { elements: [] };
  if (t) {
    try { data = t.startsWith('{') ? JSON.parse(t) : sceneOfSvg(t); }
    catch (e) { throw new Error(e?.message === NO_SCENE ? NO_SCENE : 'Die Zeichnung ist beschädigt und lässt sich nicht lesen.'); }
    if (!Array.isArray(data.elements)) throw new Error('Die Datei ist keine Excalidraw-Zeichnung.');
  }
  const r = restore(data, null, null);
  return toJson(r.elements, r.appState, r.files);
}

const isCard = (e) => e.type === 'embeddable' && !e.isDeleted;
/** Links of all page cards in a scene. */
export const cardLinks = (json) => [...new Set(JSON.parse(json).elements.filter(isCard).map((e) => e.link || ''))];

const FONT = '"Segoe UI", system-ui, -apple-system, "Helvetica Neue", Arial, sans-serif';
const SIZES = { h1: [22, 32, 700], h2: [18, 28, 700], h3: [16, 26, 600], text: [14, 22, 400], code: [12.5, 20, 400] };
let measure = null;
/** Draws a page as plain SVG text, so the picture looks right in every viewer. page: { title, blocks: [{ kind, text, mark, indent }] } */
function drawCard(page, width, height) {
  const NS = 'http://www.w3.org/2000/svg';
  const g = document.createElementNS(NS, 'g');
  const put = (tag, attrs, text) => {
    const n = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
    if (text !== undefined) n.textContent = text;
    g.append(n);
  };
  measure ||= document.createElement('canvas').getContext('2d');
  const wrap = (text, max) => {
    const lines = ['']; const fits = (t) => measure.measureText(t).width <= max;
    for (let word of text.split(/\s+/)) {
      const last = lines.length - 1; const joined = lines[last] ? `${lines[last]} ${word}` : word;
      if (fits(joined)) { lines[last] = joined; continue; }
      if (lines[last]) lines.push('');
      while (word && !fits(word)) { // longer than a line
        let n = word.length; while (n > 1 && !fits(word.slice(0, n))) n--;
        lines[lines.length - 1] = word.slice(0, n); word = word.slice(n); if (word) lines.push('');
      }
      if (word) lines[lines.length - 1] = word;
    }
    return lines;
  };
  const text = (x, y, t, size, weight, fill = '#18181b') => put('text', { x, y, 'font-family': FONT, 'font-size': size, 'font-weight': weight, fill, 'xml:space': 'preserve' }, t);
  const pad = 16; const room = width - 2 * pad;
  if (room < 40 || height < 40) return g;
  measure.font = `600 13px ${FONT}`;
  const [head, more] = wrap(page.title, room - 10);
  text(pad, 25, more ? `${head} …` : head, 13, 600, '#52525b');
  put('line', { x1: 0, y1: 40, x2: width, y2: 40, stroke: '#e4e4e7' });
  let y = 50;
  for (const b of page.blocks) {
    const [size, step, weight] = SIZES[b.kind] || SIZES.text;
    const left = pad + (b.indent || 0) * 20;
    measure.font = `${weight} ${size}px ${FONT}`;
    const lines = wrap(b.text, Math.max(40, width - pad - left));
    for (let i = 0; i < lines.length; i++) {
      if (y + step > height - 8) { text(pad, Math.min(y + 12, height - 10), '…', 14, 400, '#71717a'); return g; }
      if (!i && b.mark) text(left - 18, y + step - 7, b.mark, size, 400, '#52525b');
      text(left, y + step - 7, lines[i], size, weight);
      y += step;
    }
    y += b.mark ? 2 : 8;
  }
  return g;
}

/** pages: { link: page } for the cards on the drawing */
export async function toSvg(json, { embed = true, pages = {} } = {}) {
  const { elements, appState, files } = JSON.parse(json);
  const base = { files: files || {}, exportPadding: 16 };
  const app = { ...appState, exportBackground: true, exportWithDarkMode: false };
  const cards = [];
  // Excalidraw would print only the address of a card. Export a box with a colour of its own and fill it.
  const shown = elements.map((e) => {
    if (!isCard(e)) return e;
    const color = `#fe${(cards.push(e) + 0x1000).toString(16)}`;
    return { ...e, type: 'rectangle', link: null, strokeColor: color, backgroundColor: '#ffffff', fillStyle: 'solid' };
  });
  const svg = await exportToSvg({ ...base, elements: shown, appState: { ...app, exportEmbedScene: embed && !cards.length } });
  cards.forEach((e, i) => {
    const color = `#fe${(i + 1 + 0x1000).toString(16)}`;
    const lines = [...svg.querySelectorAll(`[stroke="${color}"]`)];
    lines.forEach((n) => n.setAttribute('stroke', e.strokeColor === 'transparent' ? '#d4d4d8' : e.strokeColor)); // on the board the card brings its own border
    const page = pages[e.link || ''];
    if (page) lines.at(-1)?.closest('g')?.append(drawCard(page, e.width, e.height));
  });
  if (embed && cards.length) { // the drawing inside the file keeps the real cards
    const full = await exportToSvg({ ...base, elements, skipInliningFonts: true, appState: { ...app, exportEmbedScene: true } });
    svg.querySelector('metadata').replaceWith(full.querySelector('metadata'));
  }
  return svg;
}
export const toSvgText = async (json, pages) => (await toSvg(json, { pages })).outerHTML + '\n';

/** A Markdown page shown as a card on the board. */
function PageCard({ link, render }) {
  const ref = useRef(null);
  useEffect(() => { render(link, ref.current); }, [link]);
  return <div className="page-card" ref={ref} />;
}

export const CARD_WIDTH = 360;
const LIB = 'pellpad-board-library';
const readLib = () => { try { return JSON.parse(localStorage.getItem(LIB)) || []; } catch { return []; } };

/** opts: onChange(), onLink(link), isPage(link), renderPage(link, el) */
export function mount(container, opts) {
  const root = createRoot(container);
  let key = 0; let json = parse(''); let api = null; let theme = 'light';
  let first = null; let last = null; // hash of the scene as opened / now

  const hash = (els, app) => `${els.length}:${hashElementsVersion(els)}:${app.viewBackgroundColor}`;
  const draw = () => {
    const mine = key;
    root.render(
      <Excalidraw
        key={mine}
        langCode="de-DE"
        theme={theme}
        autoFocus
        aiEnabled={false}
        initialData={() => { const d = JSON.parse(json); return { elements: d.elements, appState: d.appState, files: d.files, libraryItems: readLib(), scrollToContent: true }; }}
        excalidrawAPI={(a) => { if (mine === key) api = a; }}
        onChange={(els, app) => {
          if (mine !== key || app.isLoading) return;
          const h = hash(els, app);
          if (first === null) { first = last = h; return; }
          if (h !== last) { last = h; opts.onChange(); }
        }}
        onLibraryChange={(items) => localStorage.setItem(LIB, JSON.stringify(items))}
        onLinkOpen={(el, ev) => { ev.preventDefault(); opts.onLink(el.link); }}
        validateEmbeddable={(link) => opts.isPage(link)}
        renderEmbeddable={(el) => (opts.isPage(el.link || '') ? <PageCard link={el.link} render={opts.renderPage} /> : null)}
        UIOptions={{ canvasActions: { loadScene: false, saveToActiveFile: false, export: false, toggleTheme: false } }}
      >
        <MainMenu>
          <MainMenu.DefaultItems.SaveAsImage />
          <MainMenu.DefaultItems.SearchMenu />
          <MainMenu.DefaultItems.Help />
          <MainMenu.DefaultItems.ClearCanvas />
          <MainMenu.Separator />
          <MainMenu.DefaultItems.ChangeCanvasBackground />
        </MainMenu>
      </Excalidraw>,
    );
  };

  const add = (els) => {
    api.updateScene({
      elements: [...api.getSceneElementsIncludingDeleted(), ...els],
      appState: { selectedElementIds: Object.fromEntries(els.map((e) => [e.id, true])) },
      captureUpdate: CaptureUpdateAction.IMMEDIATELY,
    });
  };
  /** Scene position of a point in the window, or of the middle of the board. */
  const at = (p) => {
    const s = api.getAppState();
    const x = p ? p.x - s.offsetLeft : s.width / 2; const y = p ? p.y - s.offsetTop : s.height / 2;
    return [x / s.zoom.value - s.scrollX, y / s.zoom.value - s.scrollY];
  };

  return {
    open(sceneJson) { key++; json = sceneJson; api = null; first = last = null; draw(); },
    clear() { key++; api = null; first = last = null; json = parse(''); root.render(null); },
    get: () => (!api || last === first ? json : toJson(api.getSceneElementsIncludingDeleted(), api.getAppState(), api.getFiles())),
    setDark(on) { theme = on ? 'dark' : 'light'; if (key && api) draw(); },
    focus() { container.querySelector('.excalidraw')?.focus(); },
    addPage(link, height, point) {
      if (!api) return;
      const [x, y] = at(point); const width = CARD_WIDTH;
      add(restoreElements([{ type: 'embeddable', id: crypto.randomUUID(), x: x - width / 2, y: y - (point ? 20 : height / 2), width, height, link, strokeColor: 'transparent', backgroundColor: 'transparent', roundness: { type: 3, value: 12 }, roughness: 0, strokeWidth: 1 }], null));
    },
    /** Links the selected elements; without a selection adds a text with the link. */
    linkSelection(link, label) {
      if (!api) return;
      const ids = api.getAppState().selectedElementIds;
      const els = api.getSceneElementsIncludingDeleted();
      if (els.some((e) => ids[e.id] && !e.isDeleted)) {
        api.updateScene({
          elements: els.map((e) => (ids[e.id] && !e.isDeleted ? { ...e, link, version: e.version + 1, versionNonce: Math.floor(Math.random() * 2 ** 31), updated: Date.now() } : e)),
          captureUpdate: CaptureUpdateAction.IMMEDIATELY,
        });
      } else {
        const [x, y] = at();
        add(convertToExcalidrawElements([{ type: 'text', x, y, text: label, link }]));
      }
    },
  };
}
