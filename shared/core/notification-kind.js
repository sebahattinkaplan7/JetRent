(() => {
  // Classify a notification so the interface can show the corresponding action.
  function notificationKind(item) {
    const route = String(item.route || '');
    if (route.startsWith('/kampanyalar')) return 'campaign';
    if (/^\/(?:kiralama|araclar)(?:[/?#]|$)/.test(route)) return 'vehicle';

    const source = String(item.source_key || item.sourceKey || item.id || '');
    const words = String([item.title, item.title_en, item.TR, item.EN].filter(Boolean).join(' '))
      .toLocaleLowerCase('tr-TR');
    if (/(?:kampanya|kupon|campaign|coupon|offer)/.test(words)) return 'campaign';
    if (/^(?:rental|pickup|return|overdue|cancel)-/.test(source)
      || /(?:araç|arac[ıi]|kirala|teslim|iade|rental|vehicle|pickup|return)/.test(words)
      || /^car(?:-|$)/.test(String(item.icon || ''))) return 'vehicle';
    return 'general';
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { notificationKind };
  else window.JetRentNotificationKind = notificationKind;
})();
