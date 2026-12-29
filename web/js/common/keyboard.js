(() => {
  // Define where Enter moves focus during a vehicle search.
  const next = {
    'city-search': 'pickup-trigger', 'brand-filter': 'model-filter', 'model-filter': 'min-hourly-price',
    'min-hourly-price': 'max-hourly-price', 'max-hourly-price': 'min-daily-price',
    'min-daily-price': 'max-daily-price', 'max-daily-price': 'apply-filters',
  };
  const lists = { 'city-search': 'city-options', 'brand-filter': 'brand-options', 'model-filter': 'model-options' };
  // Look up the form control that should receive keyboard focus.
  const byId = id => document.getElementById(id);
  // Find the suggestion currently highlighted by the keyboard.
  const current = list => list.querySelector('[data-keyboard-choice]');
  // Remove the keyboard highlight from the previous suggestion.
  function clear(list) {
    const item = current(list);
    if (!item) return;
    delete item.dataset.keyboardChoice;
    item.style.removeProperty('outline');
    item.style.removeProperty('outline-offset');
  }
  for (const [id, listId] of Object.entries(lists)) {
    const input = byId(id), list = byId(listId);
    if (!input || !list) continue;
    input.addEventListener('blur', () => clear(list));
    list.addEventListener('click', () => clear(list));
    // Handle keyboard navigation while leaving ordinary text entry to the browser.
    input.addEventListener('keydown', event => {
      if (event.isComposing || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || list.hidden) return;
      const options = [...list.querySelectorAll('button:enabled')];
      if (event.key === 'Escape') {
        event.preventDefault();
        list.hidden = true;
        clear(list);
        return;
      }
      if (!options.length) return;
      const active = current(list);
      if (event.key === 'Enter') {
        event.preventDefault();
        if (!event.repeat) (active || options[0]).click();
      } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        const step = event.key === 'ArrowDown' ? 1 : -1;
        const index = active ? options.indexOf(active) : step > 0 ? -1 : 0;
        const item = options[(index + step + options.length) % options.length];
        clear(list);
        item.dataset.keyboardChoice = '';
        item.style.outline = '2px solid #3985ed';
        item.style.outlineOffset = '-2px';
        item.scrollIntoView({block:'nearest'});
      }
    });
  }

  // Handle keyboard navigation while leaving ordinary text entry to the browser.
  document.addEventListener('keydown', event => {
    const field = event.target;
    if (event.key !== 'Enter' || event.defaultPrevented || event.isComposing ||
        event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || !(field instanceof HTMLInputElement)) return;
    let target;
    if (Object.hasOwn(next, field.id)) {
      const list = byId(lists[field.id]);
      if (list) list.hidden = true;
      target = byId(next[field.id]);
      if (target?.disabled) target = byId('min-hourly-price');
    } else if (field.form?.matches('#auth-page-signup, #profile-form, #checkout-form')) {
      const inputs = [...field.form.querySelectorAll('input:enabled:not([readonly]):not([type=hidden]):not([type=checkbox]):not([type=radio])')]
        .filter(el => el.getClientRects().length);
      const i = inputs.indexOf(field);
      if (i < 0) return;
      target = inputs[i + 1];
      if (!target && field.form.id === 'checkout-form') target = field.form.querySelector('button[type=submit],button:not([type])');
    }
    if (!target && field.form?.id !== 'checkout-form') return;
    event.preventDefault();
    if (!event.repeat) target?.focus();
  });
})();
