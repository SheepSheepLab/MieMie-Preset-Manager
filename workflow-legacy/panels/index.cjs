// SPDX-License-Identifier: GPL-3.0-or-later
const {mountDirectorRuntime} = require('./director.cjs');
const {mountOfficialDirectorPresentation} = require('./director-presentation.cjs');
const {mountDefaultPromptProtection} = require('./director-prompt-protection.cjs');
const {createDirectorResources} = require('./director-resources.cjs');
const {mountPolisherTool,baseStyles} = require('./polisher.cjs');
const {createPolisherResources} = require('./polisher-resources.cjs');
const directorStyles = require('./director-css.cjs');
const polisherStyles = require('./polisher-css.cjs');

const stylesByDocument = new WeakMap();
function installOriginalPanelStyles(doc) {
  let entry = stylesByDocument.get(doc);
  if (!entry) {
    const node = doc.createElement('style');
    node.textContent = directorStyles + baseStyles + polisherStyles;
    doc.head.append(node);
    entry = { node, users: 0 };
    stylesByDocument.set(doc, entry);
  }
  entry.users++;
  return () => {
    if (--entry.users === 0) { entry.node.remove(); stylesByDocument.delete(doc); }
  };
}

function mountOriginalPanel(kind, embedded, makeChrome) {
  const {host, hostLayer} = embedded;
  const life = new host.AbortController();
  const api = {
    signal: life.signal,
    onCleanup() {},
    guard: fn => fn,
  };
  const resources = (kind === 'director' ? createDirectorResources : createPolisherResources)(api, host);
  const dispose = () => life.abort();
  try {
    let tool, dismissEditor;
    if (kind === 'director') {
      let view;
      const helpers = {getVariables: embedded.settings, replaceVariables: embedded.replaceVariables, getPreset: embedded.preset};
      const editorPresentation = {open: (...args) => view.openEditor(...args), close: (...args) => view?.closeEditor(...args)};
      tool = mountDirectorRuntime({host, resources, helpers, editorPresentation, embedded});
      const args = {panel: tool.panel, host, resources, embedded};
      view = mountOfficialDirectorPresentation(args);
      mountDefaultPromptProtection(args);
      dismissEditor = view.dismissEditor;
    } else {
      tool = mountPolisherTool(resources, embedded);
      dismissEditor = tool.dismissEditor;
    }
    const {head, title, actions} = makeChrome();
    tool.panel.prepend(head);
    tool.panel.append(actions);
    tool.panel.hidden = false;
    tool.panel.setAttribute('role', 'dialog');
    tool.panel.setAttribute('aria-modal', 'true');
    tool.panel.removeAttribute('aria-label');
    tool.panel.setAttribute('aria-labelledby', title.id);
    return {
      title,
      panel: tool.panel,
      surface: () => tool.panel.querySelector('dialog[open]:not(.sp-entry-menu)') || tool.panel,
      dismissEditor,
      refresh: () => tool.refresh(embedded.diagnostic()),
      dispose,
    };
  } catch (error) {
    dispose();
    hostLayer.replaceChildren();
    throw error;
  }
}

module.exports = {installOriginalPanelStyles,mountOriginalPanel};
