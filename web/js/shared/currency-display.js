(() => {
  // Convert the supplied currency label into the code used by price formatting.
  function currencyCode(value) {
    const raw = String(value ?? '').trim();
    const normalized = raw.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[\s().]/g, '');
    if (!raw || ['TRY', 'TL', '₺', 'TL₺', 'TRY₺', 'TURKLIRASI', 'TURKISHLIRA'].includes(normalized)) return 'TRY';
    if (/^\$|\bUSD\b|DOLLAR/.test(normalized)) return 'USD';
    if (/€|\bEUR\b|EURO/.test(normalized)) return 'EUR';
    if (/£|\bGBP\b|POUND|STERLIN/.test(normalized)) return 'GBP';
    return raw.toUpperCase();
  }

  // Display the currency with a label appropriate for the selected language.
  function currencyLabel(value, language) {
    const code = currencyCode(value);
    if (code === 'TRY') return /^en(?:[-_]|$)/i.test(String(language)) ? 'TRY' : 'TL';
    return String(value).trim();
  }

  const currencyDisplay = { currencyCode, currencyLabel };
  if (typeof module !== 'undefined' && module.exports) module.exports = currencyDisplay;
  else window.JetRentCurrency = currencyDisplay;
})();
