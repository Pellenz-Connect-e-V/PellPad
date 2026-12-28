'use strict';
/* Views on the right: outline, history, cross-references and proposals. Only one is open at a time.
   The buttons sit at the end of the tab row. */

const PANELS = ['#history', '#xref', '#prs'];

function closePanels() {
  closeHistory(); closePrPanel(); $('#xref').hidden = true;
}

function renderViews() {
  const press = (id, on) => $(id).setAttribute('aria-pressed', String(on));
  press('#view-outline', !!state.settings.outline);
  press('#view-history', !$('#history').hidden);
  press('#view-xref', !$('#xref').hidden);
}

// The panels are opened and closed in many places, so watch the result.
const panelWatch = new MutationObserver(() => {
  if (state.settings.outline && PANELS.some((p) => !$(p).hidden)) toggleOutline(false);
  else renderViews();
});
PANELS.forEach((p) => panelWatch.observe($(p), { attributes: true, attributeFilter: ['hidden'] }));
