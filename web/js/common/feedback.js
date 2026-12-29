(() => {
  // Read the document language before choosing feedback text.
  const english = () => document.documentElement.lang === 'en';
  const paths = {
    info: 'M12 11v6m0-10v.2',
    warning: 'M12 7v6m0 4v.2',
    error: 'm9 9 6 6m0-6-6 6',
    success: 'm7 12 3 3 7-7',
  };
  // Select the visual symbol for this feedback message.
  function icon(tone) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    svg.classList.add('feedback-icon');
    svg.innerHTML = '<circle cx="12" cy="12" r="10"/><path d="' + paths[tone] + '"/>';
    return svg;
  }

  // Show the supplied text and feedback style in the specified message box.
  function message(box, text, tone = 'info') {
    box.replaceChildren();
    box.hidden = !text;
    if (!text) return;
    const copy = document.createElement('span');
    const technical = /^(failed to fetch|load failed|networkerror|network request failed|http \d{3}|unexpected token|API server unavailable|İstek başarısız \(\d+)/i;
    copy.textContent = technical.test(text)
      ? (english() ? 'Could not reach the server. Please try again.' : 'Sunucuya ulaşılamadı. Lütfen tekrar deneyin.')
      : text;
    box.dataset.tone = tone;
    box.classList.add('feedback-message');
    box.append(icon(tone), copy);
  }

  let timer;
  // Display a temporary message without blocking the current page.
  function toast(text, tone = 'info') {
    const box = document.querySelector('#member-toast, #toast');
    clearTimeout(timer);
    message(box, text, tone);
    box.classList.add('show');
    timer = setTimeout(() => box.classList.remove('show'), Math.min(9000, 3200 + text.length * 32));
  }

  // Wait for the visitor to accept or cancel the proposed action.
  function confirm(title, detail, action, destructive = false) {
    const dialog = document.createElement('dialog');
    dialog.className = 'feedback-dialog';
    dialog.dataset.tone = destructive ? 'error' : 'warning';
    dialog.setAttribute('aria-labelledby', 'feedback-title');
    dialog.setAttribute('aria-describedby', 'feedback-detail');
    dialog.innerHTML = `
      <form method="dialog">
        <h2 id="feedback-title"></h2>
        <p id="feedback-detail"></p>
        <div class="feedback-actions">
          <button value="dismiss" autofocus></button>
          <button value="accept"></button>
        </div>
      </form>`;
    dialog.querySelector('form').prepend(icon(dialog.dataset.tone));
    dialog.querySelector('h2').textContent = title;
    dialog.querySelector('p').textContent = detail;
    dialog.querySelector('[value="dismiss"]').textContent = english() ? 'Go back' : 'Vazgeç';
    dialog.querySelector('[value="accept"]').textContent = action;
    document.body.append(dialog);
    return new Promise(resolve => {
      dialog.addEventListener('close', () => {
        dialog.remove();
        resolve(dialog.returnValue === 'accept');
      }, { once: true });
      dialog.showModal();
    });
  }

  // Reserve space for cards while their data is loading.
  function skeletons(language, compact = false) {
    const label = language === 'en' ? 'Loading' : 'Yükleniyor';
    const card = '<div class="jr-placeholder' + (compact ? ' compact' : '') + '" aria-hidden="true"><i></i><div><i></i><i></i><i></i></div></div>';
    return '<div class="jr-loading" role="status" aria-label="' + label + '">' + card.repeat(3) + '</div>';
  }

  // Show the localized empty state for the selected section.
  function empty(kind, language, options = {}) {
    const { color, night, title, description, path } = window.JetRentEmptyState(kind, language);
    const en = language === 'en';
    const action = options.favorites && kind !== 'error'
      ? kind === 'filters'
        ? '<button type="button" data-clear-favorite-filters>' + (en ? 'Clear filters' : 'Filtreleri temizle') + '</button>'
        : '<button type="button" data-browse-favorites>' + (en ? 'Explore vehicles' : 'Araçları keşfet') + '</button>'
      : '';
    return `<div class="jr-empty${options.compact ? ' compact' : ''}" style="--day:${color};--night:${night}">
      <div role="status">
        <span aria-hidden="true"><svg viewBox="0 0 24 24"><path d="${path}"/></svg></span>
        <strong>${title}</strong><p>${description}</p>
      </div>${action}
    </div>`;
  }

  window.JetRentFeedback = { message, toast, confirm, skeletons, empty };
})();
