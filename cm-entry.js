// Bundled by build-cm.mjs into src/lib/cm.js (window.CM). Code editor for Ansible and workflow files.
import { EditorView, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter, drawSelection,
  Decoration, MatchDecorator, ViewPlugin, hoverTooltip } from '@codemirror/view';
import { EditorState, Compartment, StateEffect, StateField } from '@codemirror/state';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { searchKeymap, highlightSelectionMatches } from '@codemirror/search';
import { autocompletion, completionKeymap, closeBrackets, closeBracketsKeymap, snippetCompletion, startCompletion } from '@codemirror/autocomplete';
import { linter, lintGutter } from '@codemirror/lint';
import { StreamLanguage, syntaxHighlighting, HighlightStyle, indentOnInput, foldGutter, foldKeymap, bracketMatching, indentUnit } from '@codemirror/language';
import { tags as t } from '@lezer/highlight';
import { yaml } from '@codemirror/lang-yaml';
import { jinja2 } from '@codemirror/legacy-modes/mode/jinja2';
import { properties } from '@codemirror/legacy-modes/mode/properties';
import * as YAML from 'yaml';

const style = HighlightStyle.define([
  { tag: [t.keyword, t.bool, t.null], color: 'var(--cm-keyword)' },
  { tag: [t.definition(t.propertyName), t.propertyName], color: 'var(--cm-key)' },
  { tag: [t.string, t.special(t.string)], color: 'var(--cm-string)' },
  { tag: [t.number, t.integer, t.float], color: 'var(--cm-number)' },
  { tag: [t.comment, t.lineComment, t.blockComment], color: 'var(--muted)', fontStyle: 'italic' },
  { tag: [t.meta, t.labelName, t.heading, t.typeName, t.attributeName], color: 'var(--cm-meta)' },
  { tag: [t.variableName, t.operator, t.punctuation, t.separator, t.bracket], color: 'var(--text)' },
]);

// {{ var }} and {% tag %} inside YAML.
const jinjaMarks = new MatchDecorator({
  regexp: /\{\{[^}]*\}\}|\{%[^%]*%\}|\{#[^#]*#\}/g,
  decoration: Decoration.mark({ class: 'cm-jinja' }),
});
const jinjaPlugin = ViewPlugin.define((view) => ({
  decorations: jinjaMarks.createDeco(view),
  update(u) { this.decorations = jinjaMarks.updateDeco(u, this.decorations); },
}), { decorations: (v) => v.decorations });

function yamlLint(view) {
  const text = view.state.doc.toString();
  const out = [];
  for (const d of YAML.parseAllDocuments(text, { prettyErrors: false })) {
    for (const e of [...d.errors, ...d.warnings]) {
      const [from, to] = e.pos || [0, 0];
      out.push({ from: Math.min(from, text.length), to: Math.min(Math.max(to, from + 1), text.length), severity: d.errors.includes(e) ? 'error' : 'warning', message: e.message.split('\n')[0] });
    }
  }
  return out;
}

// Matches of PellPad's own search bar (src/find.js): [{ a, b }], index of the current one.
const setHits = StateEffect.define();
const hitField = StateField.define({
  create: () => Decoration.none,
  update(deco, tr) {
    deco = deco.map(tr.changes);
    for (const e of tr.effects) if (e.is(setHits)) {
      deco = Decoration.set(e.value.hits.map((h, i) => Decoration.mark({ class: i === e.value.cur ? 'hit-cur' : 'hit-all' }).range(h.a, h.b)));
    }
    return deco;
  },
  provide: (f) => EditorView.decorations.from(f),
});

function langFor(kind) {
  if (kind === 'yaml') return [yaml(), jinjaPlugin, linter(yamlLint, { delay: 400 }), lintGutter()];
  if (kind === 'jinja') return [StreamLanguage.define(jinja2)];
  if (kind === 'ini') return [StreamLanguage.define(properties)];
  return [];
}

/**
 * create(parent, { kind, doc, onChange, complete(ctx) -> CompletionResult, onCtrlClick(word, pos), hover(word) -> html,
 *   renderOption(completion) -> node | null })
 */
function create(parent, opts) {
  const lang = new Compartment();
  const ro = new Compartment();
  const wordAt = (state, pos) => {
    const line = state.doc.lineAt(pos);
    const s = line.text; let a = pos - line.from; let b = a;
    const ok = (c) => /[\w.\-/]/.test(c);
    while (a > 0 && ok(s[a - 1])) a--;
    while (b < s.length && ok(s[b])) b++;
    return a < b ? { word: s.slice(a, b), from: line.from + a, to: line.from + b, line: s } : null;
  };
  const extensions = (kind) => [
        lineNumbers(), highlightActiveLineGutter(), foldGutter(), drawSelection(), history(), indentOnInput(),
        bracketMatching(), closeBrackets(), highlightActiveLine(), highlightSelectionMatches(),
        indentUnit.of('  '), EditorState.tabSize.of(2),
        syntaxHighlighting(style),
        autocompletion({ override: opts.complete ? [opts.complete] : [], icons: false, activateOnTyping: true,
          addToOptions: opts.renderOption ? [{ render: opts.renderOption, position: 10 }] : [], optionClass: (c) => (c.slash ? 'slash-option' : '') }),
        keymap.of([...closeBracketsKeymap, ...completionKeymap, ...defaultKeymap, ...searchKeymap.filter((k) => !['Mod-f', 'F3', 'Mod-g', 'Escape'].includes(k.key)), ...historyKeymap, ...foldKeymap, indentWithTab]),
        lang.of(langFor(kind)),
        ro.of([]), hitField,
        EditorView.lineWrapping,
        EditorView.updateListener.of((u) => { if (u.docChanged && opts.onChange) opts.onChange(); }),
        EditorView.domEventHandlers({
          mousedown(e, v) {
            if (!(e.ctrlKey || e.metaKey) || !opts.onCtrlClick) return false;
            const pos = v.posAtCoords({ x: e.clientX, y: e.clientY });
            const w = pos != null && wordAt(v.state, pos);
            if (w && opts.onCtrlClick(w)) { e.preventDefault(); return true; }
            return false;
          },
        }),
        hoverTooltip((v, pos) => {
          if (!opts.hover) return null;
          const w = wordAt(v.state, pos);
          const html = w && opts.hover(w);
          if (!html) return null;
          return { pos: w.from, end: w.to, above: true, create: () => { const d = document.createElement('div'); d.className = 'cm-xref-tip'; d.innerHTML = html; return { dom: d }; } };
        }, { hoverTime: 350 }),
      ];
  let kindNow = opts.kind;
  const view = new EditorView({ parent, state: EditorState.create({ doc: opts.doc || '', extensions: extensions(kindNow) }) });
  return {
    view,
    get: () => view.state.doc.toString(),
    /** Load a new file: fresh state, so undo cannot go back into the previous file. */
    set(doc, kind) {
      if (kind) kindNow = kind;
      view.setState(EditorState.create({ doc, extensions: extensions(kindNow) }));
      view.scrollDOM.scrollTop = 0;
    },
    setKind(kind) { view.dispatch({ effects: lang.reconfigure(langFor(kind)) }); },
    focus: () => view.focus(),
    gotoLine(n) {
      const line = view.state.doc.line(Math.max(1, Math.min(n, view.state.doc.lines)));
      view.dispatch({ selection: { anchor: line.from, head: line.to }, scrollIntoView: true });
      view.focus();
    },
    showHits(hits, cur) {
      const h = hits[cur];
      view.dispatch({ effects: [setHits.of({ hits, cur }), ...(h ? [EditorView.scrollIntoView(h.a, { y: 'center' })] : [])] });
    },
    replace: (hits, text) => view.dispatch({ changes: hits.map((h) => ({ from: h.a, to: h.b, insert: text })) }),
    startCompletion: () => startCompletion(view),
  };
}

window.CM = { create, snippetCompletion, YAML };
