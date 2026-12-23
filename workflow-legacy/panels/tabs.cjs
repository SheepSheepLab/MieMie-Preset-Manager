// Copyright (C) 2026 SheepSheepLab
// SPDX-License-Identifier: GPL-3.0-or-later

function mountWorkflowTabs(tablist, items, select, resources) {
  tablist.setAttribute('aria-orientation', 'horizontal');
  for (const [index, {button, page, key}] of items.entries()) {
    button.setAttribute('aria-controls', page.id);
    page.setAttribute('aria-labelledby', button.id);
    page.tabIndex = 0;
    resources.listen(button, 'click', () => select(key));
    resources.listen(button, 'keydown', event => {
      const {length} = items;
      const next = {
        ArrowLeft: (index + length - 1) % length,
        ArrowRight: (index + 1) % length,
        Home: 0,
        End: length - 1,
      }[event.key];
      if (typeof next !== 'number' || event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return;
      event.preventDefault();
      select(items[next].key);
      items[next].button.focus({preventScroll: true});
    });
  }
  return key => {
    for (const item of items) {
      const selected = item.key === key;
      item.button.setAttribute('aria-selected', String(selected));
      item.button.tabIndex = selected ? 0 : -1;
      item.page.hidden = item.page.inert = !selected;
    }
  };
}

module.exports = {mountWorkflowTabs};
