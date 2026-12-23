// Copyright (C) 2026 SheepSheepLab
// SPDX-License-Identifier: GPL-3.0-or-later

function mountWorkflowTabs(list, tabs, activate) {
  list.classList.add('mm-workflow-tabs');
  list.setAttribute('aria-orientation', 'horizontal');
  function select(key, focus = false) {
    const active = tabs.find(tab => tab.key === key);
    if (!active) return;
    for (const {button, page} of tabs) {
      const selected = button === active.button;
      button.setAttribute('aria-selected', String(selected));
      button.tabIndex = selected ? 0 : -1;
      page.hidden = page.inert = !selected;
    }
    if (focus) active.button.focus({preventScroll: true});
  }
  for (const [index, {key, button, page, label}] of tabs.entries()) {
    const text = list.ownerDocument.createElement('span');
    text.textContent = label;
    button.append(text);
    button.setAttribute('aria-controls', page.id);
    page.setAttribute('aria-labelledby', button.id);
    page.tabIndex = 0;
    button.onclick = () => activate(key);
    button.onkeydown = event => {
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      const count = tabs.length;
      const next = {
        ArrowLeft: (index - 1 + count) % count,
        ArrowRight: (index + 1) % count,
        Home: 0,
        End: count - 1,
      }[event.key];
      if (typeof next !== 'number') return;
      event.preventDefault();
      activate(tabs[next].key, true);
    };
  }
  return select;
}

module.exports = {mountWorkflowTabs};
