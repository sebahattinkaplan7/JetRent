(() => {
  // Group each empty view with its icon, colors and captions in both languages.
  const states = {
    favorites: {
      icon: 'heart-outline', color: '#dc476d', night: '#ff91ad',
      path: 'M12 21C8 18 2 13 2 8a5.5 5.5 0 0 1 10-3 5.5 5.5 0 0 1 10 3c0 5-6 10-10 13Z',
      tr: ['Henüz favori aracınız yok', 'Kalp simgesiyle kaydettiğiniz araçlar burada görünür.'],
      en: ['No favorites yet', 'Cars you save with the heart icon will appear here.'],
    },
    rentals: {
      icon: 'calendar-outline', color: '#396dce', night: '#91bcff',
      path: 'M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2ZM7 3v4m10-4v4M3 10h18M8 15h2m4 0h2',
      tr: ['Henüz kiralamanız yok', 'Yaklaşan, aktif ve geçmiş kiralamalarınız burada görünür.'],
      en: ['No rentals yet', 'Upcoming, active and past rentals will appear here.'],
    },
    campaigns: {
      icon: 'ticket-outline', color: '#7841c7', night: '#c6a8ff',
      path: 'M2 5h20v5a2 2 0 0 0 0 4v5H2v-5a2 2 0 0 0 0-4ZM9 15l6-6M9 9h.1M15 15h.1',
      tr: ['Şu anda aktif kampanya yok', 'Yeni kampanyalar yayınlandığında burada görünür.'],
      en: ['No active offers', 'New offers will appear here when published.'],
    },
    vehicles: {
      icon: 'car-sport-outline', color: '#356cc9', night: '#91bcff',
      path: 'M3 11l3-6h12l3 6M3 11h18v7H3ZM6 14h2m8 0h2M5 18v2m14-2v2',
      tr: ['Henüz araç listelenmiyor', 'Yeni araçlar eklendiğinde burada görünür.'],
      en: ['No vehicles listed yet', 'New vehicles will appear here when added.'],
    },
    location: {
      icon: 'location-outline', color: '#356cc9', night: '#91bcff',
      path: 'M12 22S4 14 4 10a8 8 0 0 1 16 0c0 4-8 12-8 12ZM15 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z',
      tr: ['Bu konumda araç yok', 'Seçtiğiniz bölgede listelenen araç bulunamadı.'],
      en: ['No vehicles here', 'There are no vehicles listed in this area.'],
    },
    filters: {
      icon: 'search-outline', color: '#396dce', night: '#91bcff',
      path: 'M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0ZM16 16l5 5M8 10.5h5',
      tr: ['Eşleşen araç yok', 'Seçtiğiniz filtrelere uygun araç bulunamadı.'],
      en: ['No matching vehicles', 'No vehicles match the selected filters.'],
    },
    notifications: {
      icon: 'notifications-outline', color: '#396dce', night: '#91bcff',
      path: 'M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4',
      tr: ['Yeni bildirim yok', 'Yeni bildirimleriniz burada görünür.'],
      en: ['No new notifications', 'New notifications will appear here.'],
    },
    error: {
      icon: 'cloud-offline-outline', color: '#b65a1b', night: '#ffbb83',
      path: 'M3 3l18 18M6 7a6 6 0 0 0-1 4 4 4 0 0 0 1 8h9M10 5a7 7 0 0 1 9 6 4 4 0 0 1 2 6',
      tr: ['Liste yüklenemedi', 'Bağlantınızı kontrol edip tekrar deneyin.'],
      en: ['Could not load this list', 'Check your connection and try again.'],
    },
  };

  // Choose an icon and translated explanation for an empty section.
  function emptyState(kind, language) {
    const state = states[kind];
    const [title, description] = language.toLowerCase() === 'en' ? state.en : state.tr;
    return { ...state, title, description };
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { emptyState };
  else window.JetRentEmptyState = emptyState;
})();
