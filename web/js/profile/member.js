(() => {
  const { cityNames, isKktcCity, vehicleRegion, vehicleMatchesCity } = window.JetRentLocations;
  const { activeCouponCampaigns, formatCampaignExpiry } = window.JetRentCampaignAvailability;
  const { currencyCode, currencyLabel } = window.JetRentCurrency;
  // Find the page element needed by the current control.
  const $ = (s) => document.querySelector(s);
  // Collect matching controls so the same update can be applied to the group.
  const $$ = (s) => [...document.querySelectorAll(s)];
  const compactHeader = window.matchMedia('(max-width: 760px), (max-width: 950px) and (max-height: 520px) and (pointer: coarse)');
  const vehicleCatalog = window.JETRENT_VEHICLE_CATALOG || { brands: [], models: {} };
  // Require an active account before loading private member data.
  const user = window.JetRentSession?.getUser() || null;
  const loginUrl = './auth.html?mode=login&next=./member.html&v=20261211-1';
  if (!user?.email) { location.replace(loginUrl); return; }
  const favoriteEmail = user.email.trim().toLowerCase();
  window.addEventListener('jetrent-session-expired', () => location.replace(loginUrl));
  // Check for a missing or changed account after a browser history restore.
  window.addEventListener('pageshow', (event) => {
    if (event.persisted && !window.JetRentSession.getUser()) location.replace(loginUrl);
  });
  const API = (window.JETRENT_API_URL || `${location.protocol === 'https:' ? 'https:' : 'http:'}//${location.hostname || 'localhost'}:3000`).replace(/\/$/, '');
  const API_FALLBACK = `${location.protocol === 'https:' ? 'https:' : 'http:'}//${location.hostname || 'localhost'}:3000`;
  let activeApi = API;
  let language = window.JetRentLanguage.read();
  const { empty } = window.JetRentFeedback;
  let campaignsLoading = true, rentalsLoading = true;
  let favoritesStatus = 'loading', campaignsFailed = false, rentalsFailed = false;
  let cars = [], mapCars = [], campaigns = [], favorites = [], rentals = [], reservations = null, selectedAvailability = 'all', carsLoading = true, vehicleApiReached = false;
  let currencyFilterApplied = false;
  let activeFilters = { turkey: true, kktc: true, brand: '', model: '', transmission: 'all', hourlyMin: '', hourlyMax: '', dailyMin: '', dailyMax: '', currencies: ['TRY', 'USD', 'EUR', 'GBP'] };
  const today = new Date(), maxDate = new Date(today);
  maxDate.setMonth(maxDate.getMonth() + 1);
  // Format a local calendar day as a year, month and day for the date field.
  const dateValue = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  const { vehicleTimeZone, zonedParts, zonedDateKey, zonedWallEpoch, getVehicleAvailability, getVehicleBookings, firstAvailablePickup, bookingDayAvailability, rentalTimeUnavailable, availableRentalMinute, MIN_RENTAL_MINUTES, watchReservationSnapshots } = window.JetRentAvailability;
  // Find the vehicle currently open in the detail view.
  const selectedDetailCar = () => { const page = $('#vehicle-detail-page'), id = page && !page.hidden ? String(page.dataset.detailCarId || '') : ''; return id ? cars.find((car) => String(car.id ?? car.arac_id) === id) || null : null; };
  // Choose the time zone used to interpret the selected rental dates.
  const dateRangeZone = () => vehicleTimeZone(selectedDetailCar() || { sehir: $('#city-search')?.value || '' });
  // Combine mileage allowances for the selected rental duration.
  const rentalMileageForMinutes = (car, minutes) => {
    // Find the first nonempty numeric value among alternate mileage fields.
    const first = (...values) => values.find((value) => value != null && String(value).trim() !== '' && Number.isFinite(Number(String(value).replace(',', '.'))) && Number(String(value).replace(',', '.')) >= 0);
    // Accept only positive numeric values when reading vehicle limits.
    const positive = (...values) => values.find((value) => value != null && String(value).trim() !== '' && Number.isFinite(Number(String(value).replace(',', '.'))) && Number(String(value).replace(',', '.')) > 0);
    const daily = positive(car?.fiyat_tl, car?.fiyat, car?.daily_price, car?.dailyPrice, car?.gunluk_fiyat, car?.fiyat_gunluk, car?.fiyat_gun);
    const hourly = positive(car?.hourly_price, car?.hourlyPrice, car?.saatlik_fiyat, car?.fiyat_saatlik, car?.fiyat_saat, car?.price_per_hour) ?? (daily == null ? null : Number(daily) / 24);
    const rates = [
      [30 * 24 * 60, positive(car?.monthly_price, car?.monthlyPrice, car?.aylik_fiyat, car?.aylikFiyat, car?.fiyat_aylik), first(car?.km_aylik, car?.monthly_km_limit)],
      [7 * 24 * 60, positive(car?.weekly_price, car?.weeklyPrice, car?.haftalik_fiyat, car?.haftalikFiyat, car?.fiyat_haftalik), first(car?.km_haftalik, car?.weekly_km_limit)],
      [24 * 60, daily, first(car?.km_gunluk, car?.daily_km_limit)],
      [60, hourly, first(car?.km_saatlik, car?.hourly_km_limit)],
      [1, positive(car?.minute_price, car?.minutePrice, car?.dakikalik_fiyat, car?.fiyat_dakikalik, car?.fiyat_dakika, car?.price_per_minute), first(car?.km_dakikalik, car?.kmDakikalik, car?.minute_km_limit)],
    ];
    let remaining = Math.max(0, Math.floor(minutes)), total = 0, hasConfiguredLimit = false;
    for (const [unitMinutes, price, km] of rates) {
      if (price == null) continue;
      const count = Math.floor(remaining / unitMinutes);
      if (!count) continue;
      if (km != null) { total += count * Number(String(km).replace(',', '.')); hasConfiguredLimit = true; }
      remaining %= unitMinutes;
    }
    return hasConfiguredLimit ? Math.floor(total) : null;
  };
  let calendarMonth = new Date(today.getFullYear(), today.getMonth(), 1), pickupTime = '12:30', dropoffTime = '12:30', syncingTimeWheels = false, wheelScrollTimer;
  // Escape text before inserting catalog or account data into generated markup.
  const safe = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  // Extract a list from the supported API response shapes.
  const collection = (data, ...keys) => Array.isArray(data) ? data : ['value', 'data', 'results', 'items', 'list', ...keys].map((key) => data?.[key]).find(Array.isArray) || [];
  const vehicleCacheKey = 'jetrent_web_vehicle_cache';
  // Restore recently fetched cars so the page can render before the network responds.
  const readVehicleCache = () => {
    try {
      const cached = JSON.parse(localStorage.getItem(vehicleCacheKey) || 'null');
      return Array.isArray(cached?.vehicles) ? cached.vehicles : [];
    } catch { return []; }
  };
  // Save the latest usable list for the next visit.
  const writeVehicleCache = (vehicles) => {
    if (!vehicles.length) return;
    try { localStorage.setItem(vehicleCacheKey, JSON.stringify({ updatedAt: Date.now(), vehicles })); } catch { /* Keep the live list if browser storage is full. */ }
  };
  // Send the request to the JetRent API and handle unsuccessful responses.
  const api = async (path, { singleAttempt = false, ...options } = {}) => {
    let failure;
    for (const base of [API]) {
      try {
        const response = await window.JetRentSession.request(`${base}${path}`, { ...options, headers: { ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...(options.headers || {}) } });
        let data = null;
        try { data = await response.json(); } catch { /* Some routes may return an empty response. */ }
        if (!response.ok) throw new Error(data?.hata || data?.message || data?.error || `HTTP ${response.status}`);
        activeApi = base;
        return data;
      } catch (error) {
        if (singleAttempt || options.signal?.aborted) throw error;
        failure = error;
      }
    }
    throw failure || new Error('API server unavailable.');
  };
  // Read the vehicle identifier from a saved favorite.
  const favoriteIdOf = (item) => Number(item?.arac_id ?? item?.carId ?? item?.id ?? item);
  const favoritePath = `/api/favoriler?view=summary&email=${encodeURIComponent(favoriteEmail)}`;
  const pendingFavorites = new Set();
  let favoriteRevision = 0;
  let favoriteRequest = null;

  // Describe whether pressing the heart will save or remove the vehicle.
  function favoriteActionLabel(saved) {
    if (language === 'en') return saved ? 'Remove from favorites' : 'Add to favorites';
    return saved ? 'Favorilerden çıkar' : 'Favorilere ekle';
  }

  // Match the heart icon and accessible label to the saved state.
  function syncFavoriteButton(button, saved) {
    const label = favoriteActionLabel(saved);
    button.setAttribute('aria-label', label);
    button.setAttribute('aria-pressed', String(saved));
    if (button.classList.contains('vehicle-detail-favorite')) button.title = label;
  }

  // Reflect the same favorite change wherever the vehicle is visible.
  function showFavoriteState() {
    const savedIds = new Set(favorites.map(favoriteIdOf));
    $$('[data-favorite]').forEach(button => {
      syncFavoriteButton(button, savedIds.has(Number(button.dataset.favorite)));
    });
    renderFavorites();
  }

  // Reload saved vehicles for the current account.
  function refreshFavorites() {
    if (favoriteRequest || pendingFavorites.size || document.hidden) return favoriteRequest;
    const revision = favoriteRevision;
    favoriteRequest = api(favoritePath, { cache: 'no-store', signal: AbortSignal.timeout(8000) }).then(rows => {
      if (revision !== favoriteRevision) return;
      if (!Array.isArray(rows)) throw new Error('Invalid favorites response');
      const firstResult = favoritesStatus !== 'ready';
      favoritesStatus = 'ready';
      const next = rows.filter(item => Number.isInteger(favoriteIdOf(item)) && favoriteIdOf(item) > 0);
      const changed = next.length !== favorites.length || next.some((item, index) =>
        favoriteIdOf(item) !== favoriteIdOf(favorites[index]) || item.favorited_at !== favorites[index]?.favorited_at);
      if (!changed && !firstResult) return;
      favorites = next;
      showFavoriteState();
    }).catch(() => {
      if (favoritesStatus !== 'error') {
        favoritesStatus = 'error';
        renderFavorites();
      }
    }).finally(() => {
      favoriteRequest = null;
      if (revision !== favoriteRevision && !pendingFavorites.size) void refreshFavorites();
    });
    return favoriteRequest;
  }

  const notificationToggle = $('#notification-toggle'), notificationPanel = $('#notification-panel'), notificationList = $('#notification-list'), notificationDot = $('#notification-dot');
  // Align the notification list with its header button.
  const positionNotifications = () => {
    if (notificationPanel.hidden) return;
    const bell = notificationToggle.getBoundingClientRect();
    const overflow = bell.left + bell.width / 2 + notificationPanel.offsetWidth / 2 + 12 - document.documentElement.clientWidth;
    notificationPanel.style.setProperty('--panel-shift', Math.max(0, overflow) + 'px');
  };
  window.addEventListener('resize', positionNotifications);
  let notificationBadgeBusy = false;
  // Select readable notification text for the current language.
  const notificationText = (item) => {
    const title = language === 'en' ? (item.title_en || item.titleEn || item.title) : (item.title_tr || item.titleTr || item.title);
    const body = language === 'en' ? (item.body_en || item.bodyEn || item.body) : (item.body_tr || item.bodyTr || item.body);
    return { title, body };
  };
  // Update the unread indicator without rebuilding the entire inbox.
  const refreshNotificationBadge = async () => {
    if (notificationBadgeBusy) return;
    notificationBadgeBusy = true;
    try {
      const items = collection(await api(`/api/bildirimler?email=${encodeURIComponent(user.email)}&unread=1`), 'notifications', 'bildirimler');
      notificationDot.hidden = items.length === 0;
    } catch { /* Keep the current badge state while the API is unavailable. */ }
    finally { notificationBadgeBusy = false; }
  };
  // Fetch inbox entries and optionally mark the displayed messages as read.
  const loadNotifications = async (markRead = false) => {
    if (markRead) notificationList.innerHTML = window.JetRentFeedback.skeletons(language, true);
    try {
      const items = collection(await api(`/api/bildirimler?email=${encodeURIComponent(user.email)}${markRead ? '&markRead=1' : ''}`), 'notifications', 'bildirimler');
      notificationList.innerHTML = items.length ? items.map(item => {
        const { title, body } = notificationText(item);
        const kind = window.JetRentNotificationKind(item);
        return `<article class="notification-item ${item.read_at ? '' : 'unread'}">
          <span class="notification-item-icon ${kind}" aria-hidden="true">${kind === 'general' ? '<svg viewBox="0 0 24 24"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4"/></svg>' : ''}</span>
          <div><strong>${safe(title || (language === 'en' ? 'Notification' : 'Bildirim'))}</strong><p>${safe(body || '')}</p></div>
          <button type="button" class="notification-delete" data-notification-delete="${safe(item.id)}" data-notification-source="${safe(item.source_key || '')}" aria-label="${language === 'en' ? 'Delete notification' : 'Bildirimi sil'}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3m3 0-.8 13H6.8L6 7m4 3v6m4-6v6"/></svg></button></article>`;
      }).join('') : empty('notifications', language, { compact: true });
      if (markRead) notificationDot.hidden = true;
      else await refreshNotificationBadge();
    } catch {
      notificationList.innerHTML = empty('error', language, { compact: true });
    }
  };
  // Open the notification panel and refresh the unread state.
  notificationToggle.addEventListener('click', () => {
    const opening = notificationPanel.hidden;
    notificationPanel.hidden = !opening;
    notificationToggle.setAttribute('aria-expanded', String(opening));
    if (opening) { positionNotifications(); void loadNotifications(true); }
  });
  // Handle the action on the selected inbox item.
  notificationList.addEventListener('click', async (event) => {
    const button = event.target.closest('[data-notification-delete]');
    if (!button) return;
    button.disabled = true;
    try {
      const sourceKey = button.dataset.notificationSource;
      const deletePath = sourceKey
        ? `/api/bildirimler/source/${encodeURIComponent(sourceKey)}?email=${encodeURIComponent(user.email)}`
        : `/api/bildirimler/${encodeURIComponent(button.dataset.notificationDelete)}?email=${encodeURIComponent(user.email)}`;
      await api(deletePath, { method: 'DELETE' });
      await loadNotifications(false);
    } catch { button.disabled = false; }
  });
  document.addEventListener('click', (event) => {
    if (!event.target.closest('.notification-menu')) {
      notificationPanel.hidden = true;
      notificationToggle.setAttribute('aria-expanded', 'false');
    }
  });
  refreshNotificationBadge();
  window.setInterval(refreshNotificationBadge, 20000);
  window.addEventListener('focus', refreshNotificationBadge);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshNotificationBadge(); });
  // Assemble the usable photo URLs in their original display order.
  const carPhotos = (car) => {
    const listed = [car.photos, car.images, car.fotograflar, car.resimler, car.fotos].flatMap((items) => Array.isArray(items) ? items : []);
    const numbered = Array.from({ length: 10 }, (_, index) => car[`foto${index + 1}`] ?? car[`photo${index + 1}`] ?? car[`image${index + 1}`]);
    const raw = [...listed, ...numbered, car.foto_url, car.photo_url, car.image_url, car.foto, car.photo, car.image]
      .map((item) => typeof item === 'string' ? item : item?.url || item?.path || item?.src || item?.foto)
      .filter((url) => typeof url === 'string' && url.trim());
    return [...new Set(raw)].map((url) => /^https?:\/\//i.test(url) ? url : `${activeApi}${url.startsWith('/') ? '' : '/'}${url}`);
  };
  // Choose a display image for the vehicle card.
  const photo = (car) => carPhotos(car)[0] || 'https://images.unsplash.com/photo-1492144534655-ae79c964c9d7?auto=format&fit=crop&w=900&q=82';
  // Combine the vehicle name fields for the card heading.
  const title = (car) => `${car.marka || car.brand || 'JetRent'} ${car.model || car.name || 'Aracı'}`.trim();
  // Choose the currency shown beside the vehicle price.
  const displayCurrency = (value) => currencyLabel(value, language);
  // Format the vehicle price in its listing currency.
  const money = (car) => `${Number(car.fiyat_tl ?? car.fiyat ?? car.daily_price ?? car.dailyPrice ?? 0).toLocaleString(language === 'en' ? 'en-US' : 'tr-TR')} ${displayCurrency(car.para_birimi || car.currency)}`;
  // Normalize Turkish text before matching vehicle filters.
  const normalize = (value) => String(value ?? '').toLocaleLowerCase('tr-TR').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ı/g, 'i');
  // Translate supported fuel types while keeping unfamiliar labels readable.
  const localizeFuel = (value) => {
    let values = value;
    if (typeof values === 'string' && values.trim().startsWith('[')) {
      try { values = JSON.parse(values); } catch { /* Keep the supplied label. */ }
    }
    const text = Array.isArray(values) ? values.join(', ') : String(values || (language === 'en' ? 'Not specified' : 'Belirtilmemi\u015f'));
    if (language !== 'en') return text;
    return text.split(/[,/+]/).map((part) => {
      const value = part.trim(), key = normalize(value);
      if (key.includes('benzin')) return 'Gasoline';
      if (key.includes('dizel')) return 'Diesel';
      if (key.includes('elektrik')) return 'Electric';
      if (key.includes('hibrit')) return 'Hybrid';
      if (key.includes('belirtilmem')) return 'Not specified';
      return value;
    }).join(', ');
  };
  // Convert the stored transmission type into a localized label.
  const localizeTransmission = (value) => {
    const text = String(value || (language === 'en' ? 'Not specified' : 'Belirtilmemi\u015f')).trim().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ');
    const key = text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\u0131/g, 'i').toLocaleLowerCase('tr-TR');
    if (/^(yari\s*otomatik|semi\s*automatic)$/.test(key)) return language === 'en' ? 'Semi-automatic' : 'Yarı otomatik';
    if (/^(otomatik|automatic)$/.test(key)) return language === 'en' ? 'Automatic' : 'Otomatik';
    if (/^(manuel|manual)$/.test(key)) return language === 'en' ? 'Manual' : 'Manuel';
    if (key.startsWith('belirtilmem')) return language === 'en' ? 'Not specified' : 'Belirtilmemiş';
    return text;
  };
  // Read a price as a number for comparisons and sorting.
  const numericPrice = (value) => {
    let raw = String(value ?? '').replace(/[^\d,.-]/g, '');
    if (raw.includes(',') && raw.includes('.')) raw = raw.lastIndexOf(',') > raw.lastIndexOf('.') ? raw.replace(/\./g, '').replace(',', '.') : raw.replace(/,/g, '');
    else raw = raw.replace(',', '.');
    return Number(raw) || 0;
  };
  // Get the daily price used for vehicle cards and price filters.
  const priceOf = (car) => numericPrice(car.fiyat_tl ?? car.fiyat ?? car.daily_price ?? car.dailyPrice ?? car.gunluk_fiyat ?? car.fiyat_gunluk ?? car.fiyat_gun ?? 0);
  // Read the hourly rate separately from the daily tariff.
  const hourlyPriceOf = (car) => {
    const value = car.saatlik_fiyat ?? car.fiyat_saatlik ?? car.hourly_price ?? car.hourlyPrice ?? car.fiyat_saat ?? car.hour_price;
    return value == null || value === '' ? priceOf(car) / 24 : numericPrice(value);
  };
  // Read the pricing currency from the selected listing.
  const currencyOf = (car) => currencyCode(car.para_birimi || car.currency);
  // Match the current reservation snapshot to a particular car.
  const rentalBookingsForCar = (car) => car ? getVehicleBookings(car, reservations) : [];
  // Check whether this vehicle is occupied during the requested period.
  const rentalIntervalConflicts = (car, start, end) => rentalTimeUnavailable(rentalBookingsForCar(car), end, start);
  let availabilityClock = Date.now();
  // Editing the calendar must not change results, even on a background refresh.
  let searchDates = null;
  // Read the pickup and return controls together in the chosen time zone.
  function readDateRange() {
    const pickupDate = $('#pickup-date').value, dropoffDate = $('#dropoff-date').value;
    return pickupDate && dropoffDate ? { pickupDate, pickupTime, dropoffDate, dropoffTime } : null;
  }
  // Resolve the status used by the vehicle badge and map marker.
  const availabilityOf = (car, snapshot = reservations, now = availabilityClock) =>
    getVehicleAvailability(car, snapshot, { now, ...searchDates });
  // Keep vehicles that match the time range applied by the customer.
  const matchesSelectedDates = car => !searchDates || availabilityOf(car) !== 'busy';
  // Evaluate the dates being edited inside the vehicle detail view.
  const detailAvailability = car => getVehicleAvailability(car, reservations, { now: availabilityClock, ...readDateRange() });

  // Refresh the detail badge and booking controls when the time range changes.
  function updateDetailStatus(detailCar) {
    const badge = $('#vehicle-detail-page .vehicle-detail-status');
    if (detailCar && badge) {
      const status = detailAvailability(detailCar);
      const labels = language === 'en' ? { available: 'Available', partial: 'Partly available', busy: 'Full' }
        : { available: 'Müsait', partial: 'Kısmi müsait', busy: 'Dolu' };
      badge.className = `vehicle-detail-status ${status}`;
      badge.textContent = labels[status];
    }
  }

  const refreshAvailability = watchReservationSnapshots(
    (signal) => api('/api/rezervasyonlar', { cache: 'no-store', signal }),
    (snapshot, now) => {
      const changed = cars.some((car) => availabilityOf(car) !== availabilityOf(car, snapshot, now));
      const detailCar = selectedDetailCar();
      const pickerOpen = !$('#date-range-picker').hidden;
      const bookingTimesChanged = detailCar && (pickerOpen || $('#pickup-date').value) &&
        JSON.stringify(getVehicleBookings(detailCar, reservations, availabilityClock)) !== JSON.stringify(getVehicleBookings(detailCar, snapshot, now));
      const minuteChanged = Math.floor(availabilityClock / 60000) !== Math.floor(now / 60000);
      reservations = snapshot;
      availabilityClock = now;
      if (pickerOpen && (minuteChanged || bookingTimesChanged)) renderDatePicker();
      if (detailCar && (minuteChanged || bookingTimesChanged)) $('#vehicle-detail-page').updateBookingSummary?.();
      updateDetailStatus(detailCar);
      if (!changed) return;
      renderCars();
      renderFavorites();
      if ($('#view-map').classList.contains('active')) renderMap($('#map-search').value, true);
    },
  );
  const { toast, message: showMessage, confirm: confirmAction } = window.JetRentFeedback;
  const filterSidebar = $('#vehicle-filters');
  const filterToggle = $('.mobile-filter-toggle');
  const filterError = $('#mobile-filter-error');
  // Expand or collapse the filter panel and update its accessible state.
  const setFilterExpanded = (expanded) => {
    filterToggle.setAttribute('aria-expanded', String(expanded));
    filterSidebar.classList.toggle('mobile-filter-expanded', expanded);
    if (!expanded) filterError.hidden = true;
  };
  filterToggle.addEventListener('click', () => setFilterExpanded(filterToggle.getAttribute('aria-expanded') !== 'true'));
  // Let the customer open a filter group without leaving the results.
  filterSidebar.addEventListener('keydown', (event) => {
    if (event.defaultPrevented || event.key !== 'Escape' || !compactHeader.matches || filterToggle.getAttribute('aria-expanded') !== 'true') return;
    setFilterExpanded(false);
    filterToggle.focus();
  });
  const mobileSearch = $('.mobile-search-toggle');
  const expandedSearchViews = new Set();
  let searchView = 'vehicles';
  // Match the compact search controls to the current screen and view.
  const syncMobileSearch = () => mobileSearch.setAttribute('aria-expanded', String(expandedSearchViews.has(searchView)));
  // Condense the city and selected dates for the narrow search bar.
  const updateMobileSearchSummary = () => {
    const city = $('#city-search').value.trim();
    const datesChosen = $('#pickup-date').value && $('#dropoff-date').value;
    const summary = $('#mobile-search-summary');
    summary.textContent = city || (datesChosen ? (language === 'en' ? 'Dates selected' : 'Tarihler seçildi') : '');
    summary.hidden = !summary.textContent;
  };
  // Expand the compact search controls on a narrow display.
  mobileSearch.addEventListener('click', () => {
    if (expandedSearchViews.delete(searchView)) $('#date-range-picker').hidden = true;
    else expandedSearchViews.add(searchView);
    updateMobileSearchSummary();
    syncMobileSearch();
  });
  // Activate the requested section and synchronize the navigation buttons and scroll position.
  const activeView = (name, resetScroll = true) => {
    const searchPanel = $('#search-panel');
    setFilterExpanded(false);
    searchView = name;
    mapEntryPopupPending = name === 'map' && compactHeader.matches;
    syncMobileSearch();
    if (name === 'map') {
      $('#map-search-slot').append(searchPanel);
      $('#map-filter-slot').append(filterSidebar);
    } else if (name === 'favorites') {
      $('#favorite-search-anchor').after(searchPanel);
      void refreshFavorites();
      $('#filter-sidebar-anchor').after(filterSidebar);
    } else {
      $('#vehicle-search-anchor').after(searchPanel);
      $('#filter-sidebar-anchor').after(filterSidebar);
    }
    $$('.member-nav').forEach((item) => {
      const current = item.dataset.view === name;
      item.classList.toggle('active', current);
      if (current) item.setAttribute('aria-current', 'page');
      else item.removeAttribute('aria-current');
    });
    $$('.member-view').forEach((item) => item.classList.toggle('active', item.id === `view-${name}`));
    if (name === 'profile') $('#profile-menu-toggle').setAttribute('aria-current', 'page');
    else $('#profile-menu-toggle').removeAttribute('aria-current');
    if (resetScroll) window.scrollTo({ top: 0, behavior: 'smooth' });
    if (name === 'vehicles') renderCars();
    if (name === 'favorites') renderFavorites();
    if (['vehicles', 'map', 'favorites'].includes(name)) void refreshAvailability();
    if (name === 'campaigns') renderCampaigns();
    if (name === 'map') requestAnimationFrame(() => { memberLeafletMap?.invalidateSize(); renderMap($('#map-search').value); });
  };
  let detailOriginView = 'vehicles';
  let detailOriginScrollY = 0;
  // Assemble the photo controls, availability, specifications and rental action for one car.
  function carCard(car, isFavorite = false, action = 'rent') {
    const carId = Number(car.id ?? car.arac_id);
    const fuel = localizeFuel(car.yakit_turleri || car.yakit_tipi || car.yakit_turu || car.yakit || car.fuel_type);
    const transmission = localizeTransmission(car.vites_tipi || car.vites || car.transmission_type || car.transmission);
    const photos = carPhotos(car), availability = availabilityOf(car), currency = displayCurrency(car.para_birimi || car.currency);
    const dailyPrice = car.fiyat_tl ?? car.fiyat ?? car.daily_price ?? car.dailyPrice ?? car.gunluk_fiyat ?? car.fiyat_gunluk ?? car.fiyat_gun;
    const provision = car.provizyon ?? car.provizyon_tutari ?? car.provizyonTutari ?? car.provizyon_bedeli ?? car.provision ?? car.deposit_amount;
    const plate = car.plaka || car.plate || car.plaka_no || car.license_plate || (language === 'en' ? 'Not specified' : 'Belirtilmemi\u015f');
    const inKktc = vehicleRegion(car) === 'kktc';
    const location = [car.sehir || car.city || car.il, inKktc ? (language === 'en' ? 'TRNC' : 'KKTC') : (language === 'en' ? 'Turkey' : 'T\u00fcrkiye')].filter(Boolean).join(', ');
    const image = photos[0] || photo(car);
    const availableLabel = availability === 'busy'
      ? (language === 'en' ? 'Full' : 'Dolu')
      : availability === 'partial'
        ? (language === 'en' ? 'Partly available' : 'K\u0131smi m\u00fcsait')
        : (language === 'en' ? 'Available' : 'M\u00fcsait');
    const headingStatusStack = `<div class="car-heading-side"><span class="car-availability availability-${availability}"><i></i>${availableLabel}</span></div>`;
    const locationIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2.5"/></svg>';
    const fuelIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 21V4a2 2 0 0 1 2-2h7a2 2 0 0 1 2 2v17M4 21h13M7 6h7v5H7zM16 8h2l2 2v7a2 2 0 0 1-4 0v-4"/></svg>';
    const transmissionIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2.2"/><path d="M4.8 8.2 10 10.5m9.2-2.3L14 10.5M12 14.2v6.6"/></svg>';
    const actionButton = action === 'details'
      ? `<button class="btn btn-primary car-rent-button" type="button" data-detail-car="${carId}">${language === 'en' ? 'Rent this car' : 'Arac\u0131 kirala'}</button>`
      : action === 'favorite'
        ? `<button class="btn btn-primary car-rent-button" type="button" data-detail-car="${carId}">${language === 'en' ? 'Rent this car' : 'Arac\u0131 kirala'}</button>`
        : `<button class="btn btn-primary car-rent-button" type="button" data-detail-car="${carId}">${language === 'en' ? 'Rent this car' : 'Arac\u0131 kirala'}</button>`;
    const depositAmount = provision == null ? '—' : `${Number(provision).toLocaleString(language === 'en' ? 'en-US' : 'tr-TR')} ${displayCurrency(car.provizyon_para_birimi || currency)}`;
    const mapFacts = `<div class="car-facts car-map-facts">
      <div class="car-fact car-map-fact car-map-fact-icon" aria-label="${language === 'en' ? 'Fuel' : 'Yakıt'}: ${safe(fuel)}"><span class="car-fact-icon" aria-hidden="true">${fuelIcon}</span><b>${safe(fuel)}</b></div>
      <div class="car-fact car-map-fact car-map-fact-icon" aria-label="${language === 'en' ? 'Transmission' : 'Vites'}: ${safe(transmission)}"><span class="car-fact-icon" aria-hidden="true">${transmissionIcon}</span><b>${safe(transmission)}</b></div>
      <div class="car-fact car-map-fact"><small>${language === 'en' ? 'Deposit' : 'Provizyon'}</small><b class="car-map-deposit">${safe(depositAmount)}</b></div>
    </div>`;
    const mapInfo = `<div class="car-info"><div class="car-card-heading"><b class="car-title">${safe(title(car))}</b><span class="car-availability availability-${availability}"><i></i>${availableLabel}</span></div><div class="car-map-location-price-row"><div class="car-location-line"><span class="car-fact-icon" aria-hidden="true">${locationIcon}</span><b>${safe(location || (language === 'en' ? 'Location not specified' : 'Konum belirtilmemi\u015f'))}</b></div><div class="car-price-line"><b class="car-price">${safe(money({ ...car, fiyat_tl: dailyPrice }))}</b><small>/ ${language === 'en' ? 'day' : 'g\u00fcnl\u00fck'}</small></div></div><div class="car-map-plate-row"><div class="car-license-plate ${inKktc ? 'car-license-plate-kktc' : ''}"><span aria-hidden="true"></span><b>${safe(plate)}</b></div></div>${mapFacts}${actionButton}</div>`;
    const vehicleInfo = `<div class="car-info"><div class="car-card-heading"><div class="car-heading-main"><b class="car-title">${safe(title(car))}</b><div class="car-location-line"><span class="car-fact-icon" aria-hidden="true">${locationIcon}</span><b>${safe(location || (language === 'en' ? 'Location not specified' : 'Konum belirtilmemi\u015f'))}</b></div></div>${headingStatusStack}</div><div class="car-price-plate-row"><div class="car-license-plate ${inKktc ? 'car-license-plate-kktc' : ''}"><span aria-hidden="true"></span><b>${safe(plate)}</b></div><div class="car-price-line"><b class="car-price">${safe(money({ ...car, fiyat_tl: dailyPrice }))}</b><small>/ ${language === 'en' ? 'day' : 'g\u00fcnl\u00fck'}</small></div></div><div class="car-facts"><div class="car-fact car-fact-stacked"><span class="car-fact-icon" aria-hidden="true">${fuelIcon}</span><b>${safe(fuel)}</b></div><div class="car-fact car-fact-stacked"><span class="car-fact-icon" aria-hidden="true">${transmissionIcon}</span><b>${safe(transmission)}</b></div><div class="car-fact car-fact-stacked car-provision-tile"><small>${language === 'en' ? 'DEPOSIT' : 'PROV\u0130ZYON'}</small><b>${safe(provision == null ? '\u2014' : `${Number(provision).toLocaleString(language === 'en' ? 'en-US' : 'tr-TR')} ${displayCurrency(car.provizyon_para_birimi || currency)}`)}</b></div></div>${actionButton}</div>`;
    return `<article class="car-card" data-map-car-id="${carId}"><div class="car-photo" data-photo-index="0" data-photos="${safe(JSON.stringify(photos))}" style="background-image:url('${safe(image).replace(/'/g, '%27')}')"><span class="car-photo-count" aria-live="polite">1/${photos.length || 1}</span>${photos.length > 1 ? '<button class="car-photo-arrow car-photo-prev" type="button" data-photo-step="-1" aria-label="Previous photo">\u2039</button><button class="car-photo-arrow car-photo-next" type="button" data-photo-step="1" aria-label="Next photo">\u203a</button>' : ''}<button class="member-car-fav" type="button" data-favorite="${carId}" aria-label="${favoriteActionLabel(isFavorite)}" aria-pressed="${isFavorite}"></button></div>${action === 'details' ? mapInfo : vehicleInfo}</article>`;
  }
  let detailPhotoIndex = 0;
  // Show the chosen car and remember which view should reopen on return.
  function openVehicleDetails(car) {
    if (!car) return;
    const detailCarId = Number(car.id ?? car.arac_id);
    if ($('#vehicle-detail-page').hidden && !history.state?.jetrentVehicleDetail) {
      detailOriginView = $('.member-view.active')?.id?.replace('view-', '') || 'vehicles';
      detailOriginScrollY = window.scrollY;
    }
    if (!history.state?.jetrentVehicleDetail || Number(history.state.detailCarId) !== detailCarId) {
      history.pushState({ ...(history.state || {}), jetrentVehicleDetail: true, detailCarId }, '', location.href);
    }
    const datePicker = $('#date-range-picker');
    if (datePicker.parentElement !== $('#search-panel')) $('#search-panel').append(datePicker);
    const tr = language !== 'en', photos = carPhotos(car), gallery = photos.length ? photos : [photo(car)];
    // Read the first defined vehicle property among the supported field names.
    const value = (...keys) => keys.map((key) => car[key]).find((item) => item != null && String(item).trim() !== '');
    // Parse a vehicle property as a number and keep missing values separate from zero.
    const numeric = (...keys) => { const item = value(...keys); if (item == null || item === '') return null; const parsed = Number(String(item).replace(',', '.')); return Number.isFinite(parsed) && parsed > 0 ? parsed : null; };
    const currency = displayCurrency(car.para_birimi || car.currency);
    // Format a numeric amount for the current locale.
    const formatAmount = (amount) => amount.toLocaleString(tr ? 'tr-TR' : 'en-GB', { minimumFractionDigits: Number.isInteger(amount) ? 0 : 2, maximumFractionDigits: 2 });
    // Combine the formatted amount with its currency label.
    const moneyText = (amount) => amount == null ? '—' : `${formatAmount(amount)} ${safe(currency)}`;
    // Show the distance allowance in kilometres when one is available.
    const kmText = (...keys) => { const km = value(...keys); return km == null ? '—' : `${Number(km).toLocaleString(tr ? 'tr-TR' : 'en-GB')} km`; };
    const rates = [
      [tr ? 'Dakika' : 'Minute', numeric('minute_price', 'minutePrice', 'dakikalik_fiyat', 'fiyat_dakikalik', 'fiyat_dakika', 'price_per_minute'), 'dakika', kmText('km_dakikalik', 'kmDakikalik', 'minute_km_limit')],
      [tr ? 'Saat' : 'Hour', numeric('hourly_price', 'hourlyPrice', 'saatlik_fiyat', 'fiyat_saatlik', 'fiyat_saat', 'price_per_hour') || (numeric('fiyat_tl', 'fiyat', 'daily_price', 'dailyPrice', 'gunluk_fiyat', 'fiyat_gunluk', 'fiyat_gun') ? numeric('fiyat_tl', 'fiyat', 'daily_price', 'dailyPrice', 'gunluk_fiyat', 'fiyat_gunluk', 'fiyat_gun') / 24 : null), 'saat', kmText('km_saatlik', 'hourly_km_limit')],
      [tr ? 'Gün' : 'Day', numeric('fiyat_tl', 'fiyat', 'daily_price', 'dailyPrice', 'gunluk_fiyat', 'fiyat_gunluk', 'fiyat_gun'), 'gün', kmText('km_gunluk', 'daily_km_limit')],
      [tr ? 'Hafta' : 'Week', numeric('weekly_price', 'weeklyPrice', 'haftalik_fiyat', 'haftalikFiyat', 'fiyat_haftalik'), 'hafta', kmText('km_haftalik', 'weekly_km_limit')],
      [tr ? 'Ay' : 'Month', numeric('monthly_price', 'monthlyPrice', 'aylik_fiyat', 'aylikFiyat', 'fiyat_aylik'), 'ay', kmText('km_aylik', 'monthly_km_limit')],
    ];
    const place = [car.acik_adres || car.address, car.ilce || car.district, car.sehir || car.city || car.il, car.ulke || car.country].filter(Boolean).join(', ');
    const latitude = car.latitude ?? car.lat ?? car.enlem, longitude = car.longitude ?? car.lng ?? car.lon ?? car.boylam;
    const destination = latitude != null && longitude != null ? `${latitude},${longitude}` : place || title(car);
    const availability = detailAvailability(car);
    const isFavorite = favorites.some((item) => Number(item?.arac_id ?? item?.carId ?? item?.id ?? item) === Number(car.id ?? car.arac_id));
    const plate = value('plaka', 'plate', 'plaka_no', 'license_plate') || '—';
    const insurance = value('kasko', 'kasko_durumu', 'kasko_turu', 'insurance', 'insurance_type') || (tr ? 'Bilgi verilmemiş' : 'Not specified');
    const description = value('aciklama', 'description') || (tr ? 'Araç açıklaması bulunmuyor.' : 'No vehicle description provided.');
    const provision = value('provizyon', 'provizyon_tutari', 'provizyonTutari', 'provizyon_bedeli', 'provizyon_fiyati', 'provizyon_ucreti', 'provision', 'deposit_amount', 'securityDeposit');
    const detailThumbnails = Array.from({ length: 9 }, (_, slot) => {
      const index = slot + 1, src = gallery[index];
      return src
        ? `<button type="button" data-detail-thumb="${index}" style="background-image:url('${safe(src)}')" aria-label="Photo ${index + 1}"></button>`
        : '<span class="vehicle-detail-thumbnail-placeholder" aria-hidden="true"></span>';
    }).join('');
    const page = $('#vehicle-detail-page');
    page.dataset.detailCarId = String(detailCarId);
      page.innerHTML = `<div class="vehicle-detail-topbar"><button type="button" data-close-detail class="vehicle-detail-back" aria-label="${tr ? 'Geri' : 'Back'}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19 12H5m0 0 7-7m-7 7 7 7"/></svg></button><button type="button" class="vehicle-detail-favorite" data-favorite="${Number(car.id ?? car.arac_id)}"></button></div><div class="vehicle-detail-layout"><div class="vehicle-detail-top"><section class="vehicle-detail-gallery"><div class="vehicle-detail-hero" data-detail-hero style="background-image:url('${safe(gallery[0])}')"><span class="vehicle-detail-photo-count" data-detail-count>▣ 1 / ${gallery.length}</span>${gallery.length > 1 ? '<button type="button" data-detail-photo="-1" aria-label="Previous photo">‹</button><button type="button" data-detail-photo="1" aria-label="Next photo">›</button>' : ''}<button type="button" class="vehicle-detail-photo-expand" aria-label="${tr ? 'Fotoğrafı büyüt' : 'Expand photo'}" title="${tr ? 'Fotoğrafı büyüt' : 'Expand photo'}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 4H4v6M4 4l5 5M14 20h6v-6M20 20l-5-5"/></svg></button></div><div class="vehicle-detail-thumbnails">${detailThumbnails}</div></section><section class="vehicle-detail-info"><div class="vehicle-detail-kicker">⌁ &nbsp;${tr ? 'Kiralık araç' : 'Vehicle for rent'}</div><h1>${safe(title(car))}</h1><div class="vehicle-detail-place">⌖ <span>${safe(place || (tr ? 'Konum belirtilmemiş' : 'Location not specified'))}</span><a href="https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(destination)}" target="_blank" rel="noopener noreferrer">${tr ? 'Konuma git' : 'Get directions'}</a></div><div class="vehicle-detail-identity"><span class="vehicle-detail-plate">${safe(plate)}</span><span class="vehicle-detail-status ${availability}">${availability === 'busy' ? (tr ? 'Dolu' : 'Full') : availability === 'partial' ? (tr ? 'Kısmi müsait' : 'Partly available') : (tr ? 'Müsait' : 'Available')}</span></div><div class="vehicle-detail-booking-price"><div><small>${tr ? 'Günlük başlangıç fiyatı' : 'Daily starting price'}</small><b>${moneyText(rates[2][1])}<small> / ${tr ? 'gün' : 'day'}</small></b></div><button type="button" data-detail-choose-dates>▦ &nbsp;${tr ? 'Tarih seç' : 'Choose dates'}　›</button></div><h2 class="vehicle-detail-spec-title">☷ &nbsp;${tr ? 'Araç özellikleri' : 'Vehicle details'}</h2><div class="vehicle-detail-specs"><div><span>⛽</span><small>${tr ? 'Yakıt' : 'Fuel'}</small><b>${safe(localizeFuel(value('yakit_turleri', 'yakit_tipi', 'yakit_turu', 'yakit', 'fuel_type')))}</b></div><div><span>☷</span><small>${tr ? 'Vites' : 'Transmission'}</small><b>${safe(localizeTransmission(value('vites_tipi', 'vites', 'transmission_type', 'transmission')))}</b></div><div><span>♢</span><small>${tr ? 'Sigorta' : 'Insurance'}</small><b>${safe(insurance)}</b></div><div><span>ᛒ</span><small>${tr ? 'Bağlantı' : 'Connectivity'}</small><b>Bluetooth</b></div></div></section></div><div class="vehicle-detail-bottom"><section class="vehicle-detail-panel"><h2>◷ &nbsp;${tr ? 'Kiralama seçenekleri' : 'Rental options'}</h2><div class="vehicle-detail-rates">${rates.map(([label, amount, unit, km]) => `<div class="vehicle-detail-rate"><span>◷ &nbsp;${label}</span><b>${amount == null ? '—' : formatAmount(amount)} <small>${amount == null ? '' : `${safe(currency)} `}/ ${unit}</small></b><em>${km}</em></div>`).join('')}</div><div class="vehicle-detail-deposit"><span>${tr ? 'Provizyon' : 'Security deposit'}</span><b>${provision == null ? '—' : `${safe(provision)} ${safe(displayCurrency(car.provizyon_para_birimi || currency))}`}</b></div></section><section class="vehicle-detail-panel"><h2>★ &nbsp;${tr ? 'Araç hakkında' : 'About the vehicle'}</h2><div class="vehicle-detail-tags"><span>♧ &nbsp;${tr ? 'Evcil hayvan kabul edilmez' : 'No pets allowed'}</span><span>♨ &nbsp;${tr ? 'Sigara içilmez' : 'No smoking'}</span><span>ᛒ &nbsp;Bluetooth</span><span>❄ &nbsp;${tr ? 'Klima' : 'Air conditioning'}</span></div><div class="vehicle-detail-description"><b>ⓘ &nbsp;${tr ? 'Açıklama' : 'Description'}</b><p>${safe(description)}</p></div></section><section class="vehicle-detail-panel"><h2>★ &nbsp;${tr ? 'Kiralama koşulları' : 'Rental conditions'}</h2><div class="vehicle-detail-license">▣ &nbsp;${tr ? 'B ehliyeti ve üstü ehliyetler sürebilir' : 'B license or higher required'}</div><div class="vehicle-detail-condition"><span>ⓘ &nbsp;${tr ? 'Minimum kiralama süresi' : 'Minimum rental period'}</span><b>6 ${tr ? 'saat' : 'hours'}</b></div><div class="vehicle-detail-condition"><span>ⓘ &nbsp;${tr ? 'Maksimum kiralama süresi' : 'Maximum rental period'}</span><b>30 ${tr ? 'gün' : 'days'}</b></div></section></div></div>`;
    const info = page.querySelector('.vehicle-detail-info'), hero = page.querySelector('[data-detail-hero]'), favorite = page.querySelector('.vehicle-detail-favorite');
    hero.style.backgroundImage = 'none';
    const heroImage = document.createElement('img');
    heroImage.className = 'vehicle-detail-image';
    heroImage.src = gallery[0];
    heroImage.alt = `${title(car)} ${tr ? 'araç fotoğrafı' : 'vehicle photo'}`;
    heroImage.draggable = false;
    hero.prepend(heroImage);
    page.querySelector('[data-detail-count]').innerHTML = `<span data-detail-count-value>1/${gallery.length}</span>`;
    page.querySelector('.vehicle-detail-kicker')?.remove();
    hero.appendChild(favorite);
    favorite.classList.add('vehicle-detail-photo-favorite');
    favorite.style.setProperty('position', 'absolute', 'important');
    favorite.style.setProperty('top', '8px', 'important');
    favorite.style.setProperty('right', '8px', 'important');
    favorite.style.setProperty('left', 'auto', 'important');
    favorite.style.setProperty('bottom', 'auto', 'important');
    favorite.style.setProperty('transform', 'none', 'important');
    favorite.style.setProperty('width', '46px', 'important');
    favorite.style.setProperty('height', '46px', 'important');
    favorite.style.setProperty('min-height', '46px', 'important');
    favorite.style.setProperty('border', '2px solid #fff', 'important');
    favorite.style.setProperty('border-radius', '50%', 'important');
    favorite.style.setProperty('background', '#fff', 'important');
    favorite.style.setProperty('display', 'grid', 'important');
    favorite.style.setProperty('place-items', 'center', 'important');
    favorite.style.setProperty('padding', '0', 'important');
    // Connect the gallery controls to the photos for this vehicle.
    page.querySelectorAll('[data-detail-photo]').forEach((arrow) => {
      arrow.style.setProperty('position', 'absolute', 'important');
      arrow.style.setProperty('top', '50%', 'important');
      arrow.style.setProperty('transform', 'translateY(-50%)', 'important');
      arrow.style.setProperty('left', arrow.dataset.detailPhoto === '-1' ? '12px' : 'auto', 'important');
      arrow.style.setProperty('right', arrow.dataset.detailPhoto === '1' ? '12px' : 'auto', 'important');
      arrow.style.setProperty('width', '42px', 'important');
      arrow.style.setProperty('height', '42px', 'important');
      arrow.style.setProperty('border', '0', 'important');
      arrow.style.setProperty('border-radius', '50%', 'important');
      arrow.style.setProperty('background', '#4a4d53e8', 'important');
      arrow.style.setProperty('color', '#fff', 'important');
      arrow.style.setProperty('display', 'grid', 'important');
      arrow.style.setProperty('place-items', 'center', 'important');
      arrow.style.setProperty('padding', '0', 'important');
      arrow.style.setProperty('font-size', '30px', 'important');
      arrow.style.setProperty('line-height', '1', 'important');
    });
    syncFavoriteButton(favorite, isFavorite);
    const titleRow = document.createElement('div'); titleRow.className = 'vehicle-detail-title-row';
    const titleNode = info.querySelector('h1'); titleRow.append(titleNode); info.insertBefore(titleRow, info.firstChild);
    const specsTitle = info.querySelector('.vehicle-detail-spec-title'), specs = info.querySelector('.vehicle-detail-specs');
    if (specsTitle) specsTitle.textContent = tr ? 'Araç özellikleri' : 'Vehicle details';
    let fuelValues = value('yakit_turleri', 'yakit_tipi', 'yakit_turu', 'yakit', 'fuel_type') || [];
    if (typeof fuelValues === 'string') { try { const parsed = JSON.parse(fuelValues); fuelValues = Array.isArray(parsed) ? parsed : fuelValues.split(','); } catch { fuelValues = fuelValues.split(','); } }
    if (!Array.isArray(fuelValues)) fuelValues = [fuelValues];
    const fuelNames = { benzin: 'Benzin', lpg: 'LPG', dizel: 'Dizel', hibrit: 'Hibrit', elektrik: 'Elektrik' };
    const fuelLabel = fuelValues.map((item) => fuelNames[normalize(item).trim()] || String(item).trim()).filter(Boolean).join(', ') || '—';
    const rawTransmission = normalize(value('vites_tipi', 'transmission_type', 'transmission', 'vites'));
    const transmissionLabel = /yari|yarı|semi/.test(rawTransmission) ? (tr ? 'Yarı otomatik' : 'Semi-automatic') : /otomatik|automatic/.test(rawTransmission) ? (tr ? 'Otomatik' : 'Automatic') : /manuel|manual/.test(rawTransmission) ? (tr ? 'Manuel' : 'Manual') : rawTransmission || '—';
    if (specs) specs.innerHTML = `<div class="vehicle-detail-spec-tile"><div class="vehicle-detail-spec-iconrow"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 21V4a1 1 0 0 1 1-1h8v18M4 21h12M7 7h5v5H7zM14 8h2l3 3v6a2 2 0 0 1-4 0v-3h3"/></svg><button type="button" class="vehicle-detail-hint-button" data-detail-hint="fuel" aria-label="${tr ? 'Yakıt bilgisi' : 'Fuel information'}">!</button></div><b>${safe(fuelLabel)}</b></div><div class="vehicle-detail-spec-tile"><div class="vehicle-detail-spec-iconrow"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2"/><path d="m4 8 6 3m10-3-6 3m-2 3v7"/></svg><button type="button" class="vehicle-detail-hint-button" data-detail-hint="transmission" aria-label="${tr ? 'Vites bilgisi' : 'Transmission information'}">!</button></div><b>${safe(transmissionLabel)}</b></div><div class="vehicle-detail-spec-tile"><div class="vehicle-detail-spec-iconrow"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3 8 3v5c0 5-3.5 8-8 10-4.5-2-8-5-8-10V6z"/><path d="m9 12 2 2 4-4"/></svg><button type="button" class="vehicle-detail-hint-button" data-detail-hint="insurance" aria-label="${tr ? 'Kasko bilgisi' : 'Insurance information'}">!</button></div><b>${tr ? 'Kasko' : 'Insurance'}</b></div><a class="vehicle-detail-location-spec" href="https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(destination)}" target="_blank" rel="noopener noreferrer"><div class="vehicle-detail-spec-iconrow"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2.5"/></svg><small>${tr ? 'Tıkla' : 'Tap'}</small></div><b>${tr ? 'Konuma git' : 'Directions'}</b></a><div class="vehicle-detail-hint-popover" data-detail-hint-popover hidden></div>`;
    const gallerySection = page.querySelector('.vehicle-detail-gallery');
    if (specsTitle && specs) gallerySection.append(specsTitle, specs);
    specs?.querySelector('.vehicle-detail-location-spec small')?.remove();
    if (specs) {
      const provisionTile = document.createElement('div'); provisionTile.className = 'vehicle-detail-spec-tile vehicle-detail-provision-spec';
      provisionTile.innerHTML = `<div class="vehicle-detail-spec-iconrow"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="6" width="18" height="13" rx="2"/><path d="M3 10h18M7 15h3"/></svg></div><small>${tr ? 'Provizyon' : 'Deposit'}</small><b>${provision == null ? '—' : `${safe(provision)} ${safe(displayCurrency(car.provizyon_para_birimi || currency))}`}</b>`;
      provisionTile.querySelector('.vehicle-detail-spec-iconrow')?.remove();
      specs.querySelector('.vehicle-detail-location-spec')?.before(provisionTile);
    }
    info.querySelector('.vehicle-detail-place')?.remove();
    info.querySelector('.vehicle-detail-booking-price')?.remove();
    const identity = info.querySelector('.vehicle-detail-identity');
    const rentalCount = Number(car.kiralama_sayisi ?? car.rentalCount ?? car.rental_count ?? 0) || 0;
    const rentalStat = document.createElement('span'); rentalStat.className = 'vehicle-detail-rental-stat'; rentalStat.textContent = `${rentalCount} ${tr ? 'kiralama' : 'rentals'}`;
    const titleMain = document.createElement('div'); titleMain.className = 'vehicle-detail-title-main';
    titleMain.append(titleNode, identity.querySelector('.vehicle-detail-plate'));
    titleRow.prepend(titleMain);
    const titleStats = document.createElement('div'); titleStats.className = 'vehicle-detail-title-stats';
    titleStats.append(identity.querySelector('.vehicle-detail-status'), rentalStat);
    titleRow.append(titleStats);
    identity.remove();
    const dateFields = document.createElement('div'); dateFields.className = 'vehicle-detail-date-capsule';
    const dateIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="5" width="17" height="16" rx="3"/><path d="M8 3v4M16 3v4M4 10h16"/></svg>';
    dateFields.innerHTML = `
      <button type="button" class="date-trigger" data-detail-date-type="pickup">${dateIcon}<span data-detail-date-label>${tr ? 'Alış tarih ve saati seç' : 'Select pick-up date and time'}</span></button>
      <i aria-hidden="true"></i>
      <button type="button" class="date-trigger" data-detail-date-type="dropoff">${dateIcon}<span data-detail-date-label>${tr ? 'Teslim tarih ve saati seç' : 'Select return date and time'}</span></button>`;
    const bookingHeader = document.createElement('section');
    bookingHeader.className = 'vehicle-detail-booking-wrap';
    bookingHeader.id = 'vehicle-detail-booking-panel';
    const bookingToggle = document.createElement('button');
    bookingToggle.type = 'button';
    bookingToggle.className = 'vehicle-detail-booking-toggle';
    bookingToggle.dataset.detailChooseDates = '';
    bookingToggle.setAttribute('aria-expanded', 'false');
    bookingToggle.setAttribute('aria-controls', bookingHeader.id);
    bookingToggle.innerHTML = `${dateIcon}<span>${tr ? 'Tarih seç' : 'Choose dates'}</span><svg class="vehicle-detail-booking-chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>`;
    const bookingCapsule = document.createElement('div'); bookingCapsule.className = 'vehicle-detail-booking-capsule';
    const summary = document.createElement('div'); summary.className = 'vehicle-detail-payment-details'; summary.id = 'payment-summary-details';
    summary.innerHTML = `<div class="vehicle-detail-summary-line"><span>${tr ? "Kiralama \u00fccreti" : "Rental charge"}</span><b data-summary-charge>\u2014</b></div><div class="vehicle-detail-summary-line"><div class="vehicle-detail-summary-label"><span>${tr ? "Provizyon" : "Security deposit"}</span><button type="button" class="vehicle-detail-hint-button" data-detail-hint="provision" aria-label="${tr ? "Bilgi" : "Information"}">!</button></div><b data-summary-provision>${provision == null ? "\u2014" : moneyText(Number(String(provision).replace(",", ".")))}</b></div><div class="vehicle-detail-summary-line"><span>${tr ? "Hizmet bedeli" : "Service fee"}</span><b data-summary-service>\u2014</b></div><div class="vehicle-detail-summary-line"><div class="vehicle-detail-summary-label"><span>${tr ? "\u0130lave dk/KM \u00fccreti" : "Extra min/km fee"}</span><button type="button" class="vehicle-detail-hint-button" data-detail-hint="extraFee" aria-label="${tr ? "Bilgi" : "Information"}">!</button></div><b data-summary-extra-fee>\u2014</b></div><div class="vehicle-detail-summary-line total"><span>${tr ? "Toplam fiyat" : "Total price"}</span><b data-summary-total>\u2014</b></div>`;
    const rentalDuration = document.createElement('div'); rentalDuration.className = 'vehicle-detail-top-duration';
    rentalDuration.innerHTML = `<span class="vehicle-detail-top-copy"><small data-duration-title>${tr ? 'Kiralama süresi' : 'Rental period'}</small><b data-summary-duration>${tr ? 'Tarihleri seçin' : 'Select dates'}</b></span>`;
    const mileageGroup = document.createElement('div');
    mileageGroup.className = 'vehicle-detail-top-mileage';
    const mileagePlaceholder = tr ? 'Tarihleri seçin' : 'Select dates';
    mileageGroup.setAttribute('role', 'group');
    mileageGroup.setAttribute('aria-label', tr ? 'KM sınırı' : 'Mileage limit');
    mileageGroup.innerHTML = `<span class="vehicle-detail-top-copy"><small data-mileage-title>${tr ? 'KM sınırı' : 'Mileage limit'}</small><b class="is-placeholder" data-summary-mileage>${mileagePlaceholder}</b></span>`;
    const mileageValue = mileageGroup.querySelector('[data-summary-mileage]');
    const totalGroup = document.createElement('div'); totalGroup.className = 'vehicle-detail-top-total';
    totalGroup.innerHTML = `<small data-summary-total-label>${tr ? 'Toplam fiyat' : 'Total price'}</small><b class="is-placeholder" data-summary-total-top>${tr ? 'Tarihleri seçin' : 'Select dates'}</b>`;
    const summaryToggleRow = document.createElement('div'); summaryToggleRow.className = 'vehicle-detail-summary-toggle-row';
    const summaryPopover = document.createElement('div'); summaryPopover.className = 'vehicle-detail-summary-popover';
    const summaryToggle = document.createElement('button'); summaryToggle.type = 'button'; summaryToggle.className = 'vehicle-detail-summary-toggle'; summaryToggle.dataset.summaryToggle = ''; summaryToggle.hidden = true; summaryToggle.setAttribute('aria-expanded', 'false'); summaryToggle.innerHTML = `<span>${tr ? 'Ödeme özeti' : 'Payment summary'}</span><span class="summary-arrow" aria-hidden="true">⌄</span>`;
    summaryToggle.setAttribute('aria-controls', summary.id);
    summaryPopover.append(summaryToggle, summary);
    summaryToggleRow.append(summaryPopover);
    const payButton = document.createElement('button'); payButton.type = 'button'; payButton.className = 'vehicle-detail-pay-button'; payButton.dataset.detailPayment = ''; payButton.disabled = true; payButton.textContent = tr ? 'Ödeme yap' : 'Pay now';
    bookingCapsule.append(dateFields, rentalDuration, mileageGroup, totalGroup, payButton);
    bookingHeader.append(bookingCapsule, summaryToggleRow);
    const topbar = page.querySelector('.vehicle-detail-topbar');
    topbar.append(bookingToggle);
    topbar.after(bookingHeader);
    // Recalculate the displayed cost and mileage as the rental dates change.
    const updateSummary = () => {
      const startValue = $('#pickup-date').value, endValue = $('#dropoff-date').value;
      bookingHeader.classList.remove('booking-ready');
      payButton.disabled = true;
      summaryToggle.hidden = true;
      setSummaryOpen(summaryToggle, false);
      rentalDuration.querySelector('[data-duration-title]').hidden = Boolean(startValue && endValue);
      mileageGroup.querySelector('[data-mileage-title]').hidden = Boolean(startValue && endValue);
      rentalDuration.querySelector('[data-summary-duration]').classList.toggle('is-placeholder', !startValue || !endValue);
      totalGroup.querySelector('[data-summary-total-label]').hidden = false;
      rentalDuration.querySelector('[data-summary-duration]').textContent = tr ? 'Tarihleri seçin' : 'Select dates';
      mileageValue.textContent = mileagePlaceholder;
      mileageValue.classList.add('is-placeholder');
      summary.querySelector('[data-summary-charge]').textContent = '—';
      summary.querySelector('[data-summary-service]').textContent = '—';
      summary.querySelector('[data-summary-extra-fee]').textContent = '\u2014';
      summary.querySelector('[data-summary-total]').textContent = '—';
      totalGroup.querySelector('[data-summary-total-top]').textContent = tr ? 'Tarihleri seçin' : 'Select dates';
      totalGroup.querySelector('[data-summary-total-top]').classList.add('is-placeholder');
      summary.dataset.total = '';
      if (!startValue || !endValue) return;
      const zone = vehicleTimeZone(car), start = new Date(zonedWallEpoch(startValue, pickupTime, zone)), end = new Date(zonedWallEpoch(endValue, dropoffTime, zone)), minutes = Math.ceil((end - start) / 60000);
      if (!Number.isFinite(minutes) || minutes < MIN_RENTAL_MINUTES) return;
      if (rentalIntervalConflicts(car, start.getTime(), end.getTime())) return;
      const components = [
        { minutes: 30 * 24 * 60, amount: rates[4][1], label: tr ? 'ay' : 'months' },
        { minutes: 7 * 24 * 60, amount: rates[3][1], label: tr ? 'hafta' : 'weeks' },
        { minutes: 24 * 60, amount: rates[2][1], label: tr ? 'gün' : 'days' },
        { minutes: 60, amount: rates[1][1], label: tr ? 'saat' : 'hours' },
        { minutes: 1, amount: rates[0][1], label: tr ? 'dakika' : 'minutes' },
      ];
      let remaining = minutes, durationRemaining = minutes, charge = 0;
      const durationParts = components.map((rate) => {
        const count = Math.floor(durationRemaining / rate.minutes);
        durationRemaining %= rate.minutes;
        return count ? `${count} ${rate.label}` : '';
      }).filter(Boolean);
      for (const rate of components) {
        if (!(Number(rate.amount) > 0)) continue;
        const count = Math.floor(remaining / rate.minutes);
        if (count) { charge += count * Number(rate.amount); remaining %= rate.minutes; }
      }
      if (remaining) { const fallback = [...components].reverse().find((rate) => Number(rate.amount) > 0); if (fallback) charge += Number(fallback.amount) * remaining / fallback.minutes; }
      charge = Math.floor(charge);
      const service = charge * 0.1, deposit = Math.floor(Number(String(provision ?? 0).replace(',', '.')) || 0);
      rentalDuration.querySelector('[data-summary-duration]').textContent = durationParts.join(' ') || '—';
      const mileage = rentalMileageForMinutes(car, minutes);
      mileageValue.classList.remove('is-placeholder');
      mileageValue.textContent = mileage == null
        ? (tr ? 'Belirtilmemiş' : 'Not specified')
        : `${mileage.toLocaleString(tr ? 'tr-TR' : 'en-GB')} km`;
      summary.querySelector('[data-summary-charge]').textContent = moneyText(charge);
      summary.querySelector('[data-summary-provision]').textContent = moneyText(deposit);
      const extraMinuteRate = rates[0][1];
      summary.querySelector('[data-summary-extra-fee]').textContent = extraMinuteRate == null ? '\u2014' : moneyText(extraMinuteRate);
      summary.querySelector('[data-summary-service]').textContent = moneyText(service);
      summary.querySelector('[data-summary-total]').textContent = moneyText(charge + service + deposit);
      totalGroup.querySelector('[data-summary-total-top]').textContent = moneyText(charge + service + deposit);
      totalGroup.querySelector('[data-summary-total-top]').classList.remove('is-placeholder');
      totalGroup.querySelector('[data-summary-total-label]').hidden = true;
      summary.dataset.total = String(charge + service + deposit);
      summary.dataset.charge = String(charge);
      summary.dataset.service = String(service);
      summary.dataset.provision = String(deposit);
      summaryToggle.hidden = false;
      payButton.disabled = false;
      bookingHeader.classList.add('booking-ready');
    };
    page.updateBookingSummary = updateSummary;
    updateDateTriggers();
    const aboutTags = [...page.querySelectorAll('.vehicle-detail-tags span')];
    aboutTags.forEach((tag) => { tag.spellcheck = false; });
    const aboutTagLabels = tr ? ['Evcil hayvan kabul edilmez', 'Sigara içilmez', 'Bluetooth', 'Klima'] : ['No pets allowed', 'No smoking', 'Bluetooth', 'Air conditioning'];
    const aboutTagIcons = [
      '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="6.5" cy="8" r="1.7"/><circle cx="11" cy="5.7" r="1.6"/><circle cx="16" cy="7" r="1.6"/><circle cx="19" cy="10.5" r="1.5"/><path d="M7 15.5c0-2.4 2.3-4.5 5.1-4.5s5.2 2.1 5.2 4.5c0 1.9-1.4 3-3 2.5-1.5-.5-2.6-.5-4.1 0-1.7.5-3.2-.6-3.2-2.5Z"/><path d="m4 4 16 16"/></svg>',
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 17h12v3H4zM16 17h3v3h-3M6 14V9m0 0c0-1.4 1-2.5 2.2-3M11 14V8m0 0c0-1.3.7-2.2 1.8-3M3 3l18 18"/></svg>',
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m7 7 10 10-5 5V2l5 5L7 17"/></svg>',
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v18M4.2 7.5l15.6 9M4.2 16.5l15.6-9M9 4.8 12 7l3-2.2M9 19.2 12 17l3 2.2M4.8 10.5l.2-3.7 3.3 1.1M19.2 13.5l-.2 3.7-3.3-1.1M8.3 16.1 5 17.2l-.2-3.7M15.7 7.9 19 6.8l.2 3.7"/></svg>',
    ];
    aboutTags.forEach((tag, index) => {
      tag.classList.add(index < 2 ? 'restriction' : 'amenity');
      tag.innerHTML = `${aboutTagIcons[index]}<span>${aboutTagLabels[index]}</span>`;
    });
    const pricingPanel = page.querySelector('.vehicle-detail-bottom .vehicle-detail-panel');
    titleRow.insertAdjacentElement('afterend', pricingPanel);
    pricingPanel.querySelector('.vehicle-detail-deposit')?.remove();
    const rateList = pricingPanel.querySelector('.vehicle-detail-rates');
    if (rateList) {
      const kmHeading = document.createElement('div'); kmHeading.className = 'vehicle-detail-km-heading';
      kmHeading.innerHTML = `<span>${tr ? 'KM Durumu' : 'Mileage limit'}</span>`;
      rateList.before(kmHeading);
      const ratesTitle = pricingPanel.querySelector(':scope > h2');
      if (ratesTitle) {
        ratesTitle.textContent = tr ? 'Kiralama seçenekleri' : 'Rental options';
        const ratesHeading = document.createElement('div'); ratesHeading.className = 'vehicle-detail-rates-heading';
        ratesHeading.append(ratesTitle, kmHeading);
        rateList.before(ratesHeading);
      }
    }
    const descriptionBox = page.querySelector('.vehicle-detail-description');
    const conditionsPanel = page.querySelector('.vehicle-detail-bottom .vehicle-detail-panel:last-child');
    if (descriptionBox && conditionsPanel) conditionsPanel.append(descriptionBox);
    if (conditionsPanel && pricingPanel) pricingPanel.insertAdjacentElement('afterend', conditionsPanel);
    const detailsBottom = page.querySelector('.vehicle-detail-bottom');
    const aboutPanel = detailsBottom?.querySelector('.vehicle-detail-panel');
    // Adapt the gallery and booking panel to the available width.
    page.updateDetailLayout = () => {
      bookingHeader.hidden = compactHeader.matches && bookingToggle.getAttribute('aria-expanded') === 'false';
      if (!aboutPanel) return;
      if (compactHeader.matches) {
        info.insertBefore(aboutPanel, conditionsPanel);
        gallerySection.append(pricingPanel);
      } else {
        titleRow.after(pricingPanel);
        gallerySection.append(aboutPanel);
      }
    };
    page.updateDetailLayout();
    if (detailsBottom) detailsBottom.hidden = true;
    page.querySelectorAll('.vehicle-detail-panel>h2,.vehicle-detail-rate>span,.vehicle-detail-license,.vehicle-detail-condition>span,.vehicle-detail-description>b').forEach((node) => {
      node.textContent = node.textContent.trim().replace(/^[^\p{L}\p{N}]+/u, '').trim();
    });
    page.dataset.detailPhotoTotal = String(gallery.length);
    page.dataset.detailCover = gallery[0];
    page.dataset.detailGallery = JSON.stringify(gallery);
    detailPhotoIndex = 0;
    page.hidden = false;
    document.body.classList.add('vehicle-detail-open');
    page.scrollTop = 0;
  }
  // Show or hide the cost breakdown and update its toggle.
  function setSummaryOpen(toggle, open) {
    const popover = toggle.closest('.vehicle-detail-summary-popover');
    if (open) $('#date-range-picker').hidden = true;
    popover.querySelector('.vehicle-detail-payment-details').hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
    toggle.classList.toggle('is-open', open);
    popover.classList.toggle('is-open', open);
  }

  // Open the rental calendar for the vehicle being inspected.
  function showDetailDatePicker(type, button) {
    setSummaryOpen($('#vehicle-detail-page [data-summary-toggle]'), false);
    const chosen = type === 'pickup' ? $('#pickup-date').value : $('#dropoff-date').value || $('#pickup-date').value;
    const zone = vehicleTimeZone(selectedDetailCar()), locationToday = new Date(`${zonedDateKey(Date.now(), zone)}T12:00:00`);
    calendarMonth = chosen ? monthStart(new Date(`${chosen}T12:00:00`)) : monthStart(locationToday);
    const popup = $('#date-range-picker'), page = $('#vehicle-detail-page');
    page.append(popup); popup.hidden = false; renderDatePicker();
    const rect = button.getBoundingClientRect(), left = Math.max(10, Math.min(rect.left + rect.width / 2 - popup.offsetWidth / 2, window.innerWidth - popup.offsetWidth - 10));
    const top = Math.max(10, Math.min(rect.bottom + 8, window.innerHeight - Math.min(popup.offsetHeight, window.innerHeight - 20) - 10));
    popup.style.position = 'fixed'; popup.style.transform = 'none'; popup.style.right = 'auto'; popup.style.left = `${left}px`; popup.style.top = `${top}px`; popup.style.maxHeight = `calc(100vh - ${top + 10}px)`;
  }
  // Restore the previous list or map when the detail view closes.
  function closeVehicleDetailsToOrigin() {
    const popup = $('#date-range-picker');
    popup.hidden = true;
    $('#search-panel').append(popup);
    $('#vehicle-detail-page').hidden = true;
    document.body.classList.remove('vehicle-detail-open');
    activeView(detailOriginView || 'vehicles', false);
    window.scrollTo({ top: detailOriginScrollY, behavior: 'auto' });
  }
  // Restore the prior view when the browser moves through the detail page history.
  window.addEventListener('popstate', (event) => {
    const viewer = document.querySelector('.vehicle-photo-viewer');
    if (viewer && !event.state?.jetrentVehicleLightbox) {
      viewer.remove();
      return;
    }
    const page = $('#vehicle-detail-page');
    if (event.state?.jetrentVehicleDetail) {
      const car = cars.find((item) => Number(item.id ?? item.arac_id) === Number(event.state.detailCarId));
      if (car && page.hidden) openVehicleDetails(car);
      return;
    }
    if (!page.hidden) closeVehicleDetailsToOrigin();
  });
  // Compare a vehicle with the selected location, specifications and price limits.
  function matchesVehicleFilters(car) {
    const hourlyMin = activeFilters.hourlyMin === '' ? null : Number(activeFilters.hourlyMin);
    const hourlyMax = activeFilters.hourlyMax === '' ? null : Number(activeFilters.hourlyMax);
    const dailyMin = activeFilters.dailyMin === '' ? null : Number(activeFilters.dailyMin);
    const dailyMax = activeFilters.dailyMax === '' ? null : Number(activeFilters.dailyMax);
    const transmission = normalize(car.vites_tipi || car.vites || car.transmission_type || car.transmission)
      .replace(/automatic/g, 'otomatik').replace(/manual/g, 'manuel');
    const hourlyPrice = hourlyPriceOf(car), dailyPrice = priceOf(car), country = vehicleRegion(car);
    const countryMatch = (activeFilters.turkey && country === 'turkey') || (activeFilters.kktc && country === 'kktc');
    const currencyMatch = !currencyFilterApplied || activeFilters.currencies.length === 0 || activeFilters.currencies.includes(currencyOf(car));
    return countryMatch && currencyMatch
      && (!activeFilters.brand || normalize(car.marka || car.brand).includes(normalize(activeFilters.brand)))
      && (!activeFilters.model || normalize(car.model).includes(normalize(activeFilters.model)))
      && (activeFilters.transmission === 'all' || transmission.includes(activeFilters.transmission))
      && (hourlyMin == null || hourlyPrice >= hourlyMin) && (hourlyMax == null || hourlyPrice <= hourlyMax)
      && (dailyMin == null || dailyPrice >= dailyMin) && (dailyMax == null || dailyPrice <= dailyMax);
  }
  // Rebuild the vehicle cards using the current search and filter selections.
  function renderCars() {
    const city = $('#city-search').value;
    let filtered = cars.filter((car) => {
      return vehicleMatchesCity(car, city) && matchesSelectedDates(car)
        && matchesVehicleFilters(car) && (selectedAvailability === 'all' || availabilityOf(car) === selectedAvailability);
    });
    const sort = $('#vehicle-sort').value;
    // Read the listing date for sorting vehicles by recency.
    const createdAt = (car) => {
      const value = car.created_at || car.createdAt || car.yuklenme_tarihi || car.olusturma_tarihi;
      const timestamp = typeof value === 'number' ? value : Date.parse(value || '');
      if (Number.isFinite(timestamp)) return timestamp;
      const id = Number(car.id ?? car.arac_id ?? car.aracId ?? car.carId ?? car.car_id);
      return Number.isFinite(id) ? id : 0;
    };
    // Read the rental count used to order popular vehicles.
    const rentalCount = (car) => Number(car.kiralama_sayisi ?? car.rentalCount ?? car.rental_count ?? 0) || 0;
    if (sort === 'price_asc') filtered.sort((a, b) => priceOf(a) - priceOf(b));
    else if (sort === 'price_desc') filtered.sort((a, b) => priceOf(b) - priceOf(a));
    else if (sort === 'date_desc') filtered.sort((a, b) => createdAt(b) - createdAt(a));
    else if (sort === 'date_asc') filtered.sort((a, b) => createdAt(a) - createdAt(b));
    else if (sort === 'rentals_desc') filtered.sort((a, b) => rentalCount(b) - rentalCount(a));
    else if (sort === 'rentals_asc') filtered.sort((a, b) => rentalCount(a) - rentalCount(b));
    $('#vehicle-result-count').textContent = `${filtered.length} ${language === 'en' ? 'vehicles available' : 'ara\u00e7 mevcut'}${city ? ` \u00b7 ${safe($('#city-search').value)}` : ''}`;
    if (carsLoading) {
      $('#vehicle-grid').innerHTML = window.JetRentFeedback.skeletons(language);
      return;
    }
    const emptyKind = !vehicleApiReached ? 'error' : cars.length ? 'filters' : 'vehicles';
    $('#vehicle-grid').innerHTML = filtered.length ? filtered.map((car) => carCard(car, favorites.some((item) => Number(item.arac_id ?? item.carId ?? item.id ?? item) === Number(car.id)))).join('') : empty(emptyKind, language);
  }
  // Collect the available names for the selected filter.
  const filterNames = (kind) => {
    const brandQuery = normalize($('#brand-filter').value);
    if (kind === 'brand') return [...new Set([...vehicleCatalog.brands, ...cars.map((car) => car.marka || car.brand).filter(Boolean)])];
    const catalogBrands = Object.keys(vehicleCatalog.models || {}).filter((brand) => !brandQuery || normalize(brand).includes(brandQuery));
    const catalogModels = catalogBrands.flatMap((brand) => vehicleCatalog.models[brand] || []);
    const inventoryModels = cars.filter((car) => !brandQuery || normalize(car.marka || car.brand).includes(brandQuery)).map((car) => car.model).filter(Boolean);
    return [...new Set([...catalogModels, ...inventoryModels])];
  };
  // Enable the model field only when its brand selection allows it.
  const syncModelFilterState = () => {
    const brandInput = $('#brand-filter'), modelInput = $('#model-filter');
    const brandSelected = filterNames('brand').some((brand) => normalize(brand) === normalize(brandInput.value));
    modelInput.disabled = !brandSelected;
    modelInput.placeholder = brandSelected ? (language === 'en' ? 'All' : 'Tümü') : (language === 'en' ? 'Select a brand first' : 'Önce markayı seçiniz');
    if (!brandSelected) { modelInput.value = ''; $('#model-options').hidden = true; }
  };
  // Build matching brand or model choices for the open dropdown.
  const renderFilterOptions = (kind, showAll = false) => {
    const input = $(`#${kind}-filter`), options = $(`#${kind}-options`), query = normalize(input.value);
    if (!query && !showAll) { options.innerHTML = ''; options.hidden = true; return; }
    const matches = filterNames(kind).filter((name) => !query || normalize(name).includes(query)).sort((a, b) => normalize(a).localeCompare(normalize(b), language === 'en' ? 'en' : 'tr'));
    options.innerHTML = matches.map((name) => `<button type="button" class="filter-option" data-filter-kind="${kind}" data-filter-value="${safe(name)}">${safe(name)}</button>`).join('') || `<span class="filter-options-empty">${language === 'en' ? 'No matches' : 'Eşleşme bulunamadı'}</span>`;
    options.hidden = false;
  };
  ['brand', 'model'].forEach((kind) => {
    const input = $(`#${kind}-filter`), options = $(`#${kind}-options`);
    // Open the filter suggestions when the input receives focus.
    input.addEventListener('focus', () => {
      if (kind === 'model' && !input.disabled) renderFilterOptions(kind, true);
      else if (input.value.trim()) renderFilterOptions(kind);
    });
    input.addEventListener('input', () => { if (kind === 'brand') { $('#model-filter').value = ''; $('#model-options').hidden = true; syncModelFilterState(); } renderFilterOptions(kind); });
    // Apply the chosen filter value and close the suggestion list.
    options.addEventListener('click', (event) => {
      const option = event.target.closest('[data-filter-value]'); if (!option) return;
      input.value = option.dataset.filterValue; options.hidden = true;
      if (kind === 'brand') { $('#model-filter').value = ''; $('#model-options').hidden = true; syncModelFilterState(); }
    });
  });
  syncModelFilterState();
  document.addEventListener('click', (event) => {
    if (!event.target.closest('.filter-searchable')) $$('.filter-options').forEach((options) => { options.hidden = true; });
  });
  // Match saved vehicle IDs to their current catalog records.
  function renderFavorites() {
    if (carsLoading || favoritesStatus === 'loading') {
      $("#favorite-grid").innerHTML = window.JetRentFeedback.skeletons(language);
      return;
    }
    const carById = new Map(cars.map((car) => [Number(car.id ?? car.arac_id ?? car.carId), car]));
    const entries = favorites.map((favorite, index) => {
      const nestedCar = favorite?.vehicle || favorite?.arac || favorite?.car || favorite?.vehicle_data;
      const id = Number(favorite?.arac_id ?? favorite?.carId ?? favorite?.car_id ?? nestedCar?.id ?? nestedCar?.arac_id ?? favorite?.id ?? favorite);
      const car = carById.get(id) || nestedCar || (favorite && typeof favorite === 'object' && (favorite.marka || favorite.model || favorite.brand) ? favorite : null);
      const savedValue = favorite?.favorited_at || favorite?.favorilendi_at || favorite?.favori_tarihi || favorite?.saved_at || favorite?.savedAt || favorite?.added_at || favorite?.favori_eklenme_tarihi || favorite?.eklenme_tarihi || ((nestedCar || favorite?.arac_id) ? favorite?.created_at || favorite?.createdAt : null);
      const savedTime = typeof savedValue === 'number' ? (savedValue < 1e12 ? savedValue * 1000 : savedValue) : Date.parse(savedValue || '');
      return car ? { car, index, savedTime: Number.isFinite(savedTime) ? savedTime : index } : null;
    }).filter(Boolean);
    const cityQuery = $('#city-search').value;
    const cityFiltered = entries.filter(({ car }) => vehicleMatchesCity(car, cityQuery) && matchesSelectedDates(car));
    const counts = { all: cityFiltered.length, available: 0, partial: 0, busy: 0 };
    cityFiltered.forEach(({ car }) => { counts[availabilityOf(car)] += 1; });
    Object.entries(counts).forEach(([status, count]) => { const node = $(`[data-favorite-count="${status}"]`); if (node) node.textContent = String(count); });
    const status = $('.favorite-status-filter.active')?.dataset.favoriteStatus || 'all';
    let visible = cityFiltered.filter(({ car }) => status === 'all' || availabilityOf(car) === status);
    // Read the listing date for sorting vehicles by recency.
    const createdAt = (car) => {
      const raw = car.created_at || car.createdAt || car.eklenme_tarihi || car.ekleme_tarihi || car.yuklenme_tarihi || car.olusturma_tarihi;
      const time = typeof raw === 'number' ? (raw < 1e12 ? raw * 1000 : raw) : Date.parse(raw || '');
      const id = Number(car.id ?? car.arac_id ?? car.aracId ?? car.carId ?? car.car_id ?? 0);
      return Number.isFinite(time) ? time : Number.isFinite(id) ? id : 0;
    };
    const sort = $('#favorites-sort').value;
    if (sort === 'saved_desc') visible.sort((a, b) => createdAt(b.car) - createdAt(a.car) || b.savedTime - a.savedTime || b.index - a.index);
    else if (sort === 'price_asc') visible.sort((a, b) => priceOf(a.car) - priceOf(b.car));
    else if (sort === 'price_desc') visible.sort((a, b) => priceOf(b.car) - priceOf(a.car));
    else if (sort === 'date_desc') visible.sort((a, b) => createdAt(b.car) - createdAt(a.car));
    else if (sort === 'date_asc') visible.sort((a, b) => createdAt(a.car) - createdAt(b.car));
    const summary = $('#favorites-result-summary');
    if (summary) summary.textContent = `${visible.length} ${language === 'en' ? (visible.length === 1 ? 'vehicle shown' : 'vehicles shown') : '\u0061\u0072\u0061\u00e7 \u0067\u00f6\u0073\u0074\u0065\u0072\u0069\u006c\u0069\u0079\u006f\u0072'}`;
    $('#favorite-grid').innerHTML = visible.length
      ? visible.map(({ car }) => carCard(car, true, 'favorite')).join('')
      : empty(entries.length ? 'filters' : favoritesStatus === 'error' || (favorites.length && !vehicleApiReached) ? 'error' : 'favorites', language, { favorites: true });
  }
  const favoritesSortSelect = $('#favorites-sort'), favoritesSortTrigger = $('#favorites-sort-trigger'), favoritesSortOptions = $('#favorites-sort-options'), favoritesSortCurrent = $('#favorites-sort-current');
  // Mark the active sorting choice in the favorites menu.
  function syncFavoritesSortControl() {
    const selected = favoritesSortSelect.value, selectedOption = favoritesSortSelect.selectedOptions[0];
    favoritesSortCurrent.textContent = selectedOption?.textContent || '';
    favoritesSortOptions.innerHTML = [...favoritesSortSelect.options].map((option) => `<button type="button" class="sort-option${option.value === selected ? ' selected' : ''}" role="option" aria-selected="${option.value === selected}" data-favorite-sort-value="${safe(option.value)}">${safe(option.textContent)}</button>`).join('');
  }
  favoritesSortSelect.addEventListener('change', () => { syncFavoritesSortControl(); renderFavorites(); });
  // Open the sorting choices for saved vehicles.
  favoritesSortTrigger.addEventListener('click', () => {
    const opening = favoritesSortOptions.hidden;
    favoritesSortOptions.hidden = !opening;
    favoritesSortTrigger.setAttribute('aria-expanded', String(opening));
  });
  // Store the chosen ordering and redraw the favorites list.
  favoritesSortOptions.addEventListener('click', (event) => {
    const option = event.target.closest('[data-favorite-sort-value]');
    if (!option) return;
    favoritesSortSelect.value = option.dataset.favoriteSortValue;
    favoritesSortSelect.dispatchEvent(new Event('change', { bubbles: true }));
    favoritesSortOptions.hidden = true;
    favoritesSortTrigger.setAttribute('aria-expanded', 'false');
  });
  document.addEventListener('click', (event) => {
    if (!event.target.closest('.favorites-sort-dropdown')) {
      favoritesSortOptions.hidden = true;
      favoritesSortTrigger.setAttribute('aria-expanded', 'false');
    }
  });
  syncFavoritesSortControl();
  // Limit saved vehicles to the chosen availability group.
  $$('.favorite-status-filter').forEach((button) => button.addEventListener('click', () => {
    $$('.favorite-status-filter').forEach((item) => item.classList.toggle('active', item === button));
    renderFavorites();
  }));
  // Handle actions from the current set of saved vehicle cards.
  $('#favorite-grid').addEventListener('click', (event) => {
    if (event.target.closest('[data-clear-favorite-filters]')) { $('#clear-search').click(); return; }
    if (event.target.closest('[data-browse-favorites]')) $('.member-nav[data-view="vehicles"]').click();
  });
  // Check the expiration time before showing a coupon.
  function renderCampaigns() {
    if (campaignsLoading) {
      $("#campaign-grid").innerHTML = window.JetRentFeedback.skeletons(language);
      return;
    }
    const active = activeCouponCampaigns(campaigns);
    // Build the currently valid offer cards or show an empty state when no coupon remains.
    $('#campaign-grid').innerHTML = active.length ? active.map((item) => {
      const currency = displayCurrency(item.para_birimi || 'TRY');
      const amount = Number(item.indirim_degeri || 0).toLocaleString(language === 'en' ? 'en-GB' : 'tr-TR');
      const offer = item.indirim_turu === 'percent' ? (language === 'en' ? amount + '%' : '%' + amount) : amount + ' ' + currency;
      const subtitle = item.slogan || item.baslik || (language === 'en' ? 'A special offer for you' : 'Sana özel fırsat');
      const minimumHours = Number(item.minimum_saat || 0);
      const minimumDuration = minimumHours >= 24 && minimumHours % 24 === 0
        ? `${minimumHours / 24} ${language === 'en' ? 'days' : 'gün'}`
        : `${minimumHours} ${language === 'en' ? 'hours' : 'saat'}`;
      const rules = [minimumHours > 0 ? `${language === 'en' ? 'Min.' : 'En az'} ${minimumDuration}` : '', Number(item.minimum_tutar) > 0 ? `${Number(item.minimum_tutar).toLocaleString(language === 'en' ? 'en-GB' : 'tr-TR')} ${currency}+` : '', item.ilk_kiralama ? (language === 'en' ? 'First rental' : 'İlk kiralama') : ''].filter(Boolean).join(' · ');
      const expiry = formatCampaignExpiry(item, language === 'en' ? 'en-GB' : 'tr-TR');
      return `<article class="campaign-promo-card"><div class="campaign-promo-banner"><div class="campaign-offer">
        <div class="offer-brand"><span class="jr-wordmark">Jet<span>Rent</span></span>${language === 'en' ? 'SPECIAL OFFER' : 'SANA ÖZEL'}</div>
        <strong class="${offer.length > 5 ? 'wide' : ''}">${safe(offer)}</strong>
        <em>${language === 'en' ? 'OFF' : 'İNDİRİM'}</em>
      </div></div><div class="campaign-promo-content"><div class="campaign-promo-copy"><h3>${safe(item.baslik || subtitle)}</h3>${item.slogan && item.baslik ? '<p>' + safe(item.slogan) + '</p>' : ''}${rules ? `<small>${safe(rules)}</small>` : ''}${expiry ? `<small>${language === 'en' ? 'Valid through' : 'Son kullanım'}: ${safe(expiry)}</small>` : ''}${item.aciklama ? `<small>${safe(item.aciklama)}</small>` : ''}</div><div class="campaign-promo-code"><span>${language === 'en' ? 'CODE' : 'KUPON KODU'}</span><b>${safe(item.kod)}</b><button type="button" data-campaign-code="${safe(item.kod)}">${language === 'en' ? 'Copy code' : 'Kodu kopyala'}</button></div></div></article>`;
    }).join('') : empty(campaignsFailed ? 'error' : 'campaigns', language);
  }
  // Read the selected coupon code and copy it when the browser permits.
  $('#campaign-grid').addEventListener('click', async (event) => {
    const button = event.target.closest('[data-campaign-code]');
    if (!button) return;
    const code = String(button.dataset.campaignCode || '').toUpperCase();
    let copied = false;
    try { await navigator.clipboard.writeText(code); copied = true; } catch { /* The code remains available on the card. */ }
    toast(copied
      ? (language === 'en' ? `Code ${code} copied. Paste it into the checkout coupon field and apply it.` : `${code} kopyalandı. Ödeme sayfasındaki kupon alanına kendin yapıştırıp Uygula'ya bas.`)
      : (language === 'en' ? `Copy ${code} from the card, then paste it at checkout and apply it.` : `${code} kodunu karttan kopyalayıp ödeme sayfasında kendin yapıştır ve Uygula'ya bas.`),
      copied ? 'success' : 'warning');
  });
  // Group the customer's rentals and show the actions available for each state.
  function renderRentals() {
    if (rentalsLoading) {
      $("#rental-list").innerHTML = window.JetRentFeedback.skeletons(language);
      return;
    }
    const now = Date.now(), tr = language !== 'en';
    // Normalize the timestamp before calculating elapsed or remaining time.
    const timeValue = (value) => typeof value === 'number' || /^\d{12,}$/.test(String(value ?? '')) ? Number(value) : Date.parse(value || '') || 0;
    // Read the scheduled start of a rental.
    const startOf = (r) => timeValue(r.rentalStartAt ?? r.rental_start_at ?? r.pickupAt ?? r.pickup_at ?? (r.pickup_date ? `${r.pickup_date}T${r.pickup_time || '00:00'}` : ''));
    // Read the applicable end time for the booking.
    const endOf = (r) => timeValue(r.rentalEndAt ?? r.rental_end_at ?? r.returnAt ?? r.return_at ?? (r.return_date ? `${r.return_date}T${r.return_time || '00:00'}` : '')) || (timeValue(r.createdAt ?? r.created_at) || now) + (Number(r.days) || 1) * 86400000;
    // Calculate the length of the booked interval.
    const durationOf = (r) => {
      const minutes = Math.max(0, Math.round((endOf(r) - startOf(r)) / 60000) || Number(r.minutes) || Number(r.hours) * 60 || Number(r.days) * 1440);
      let left = minutes; const units = [[10080, tr ? 'hafta' : 'week'], [1440, tr ? 'gün' : 'day'], [60, tr ? 'saat' : 'hour'], [1, tr ? 'dakika' : 'minute']];
      const parts = units.map(([size, label]) => { const count = Math.floor(left / size); left %= size; return count ? `${count} ${label}${!tr && count !== 1 ? 's' : ''}` : ''; }).filter(Boolean);
      return parts.join(' ') || (tr ? '0 dakika' : '0 minutes');
    };
    // Find the time left before the scheduled return.
    const remaining = (until) => { const mins = Math.max(0, Math.floor((until - now) / 60000)); return tr ? `${Math.floor(mins / 1440)} gün ${Math.floor(mins % 1440 / 60)} saat ${mins % 60} dk` : `${Math.floor(mins / 1440)} days ${Math.floor(mins % 1440 / 60)} hours ${mins % 60} min`; };
    // Measure the delay after the return deadline.
    const overtime = (r) => { const mins = Math.max(0, Math.floor((now - endOf(r)) / 60000)); return tr ? `${Math.floor(mins / 60)} saat ${mins % 60} dakika` : `${Math.floor(mins / 60)} hours ${mins % 60} minutes`; };
    // Format a rental timestamp for the customer's language.
    const fmtDate = (value, rental) => {
      const instant = timeValue(value);
      return instant ? new Intl.DateTimeFormat(tr ? 'tr-TR' : 'en-GB', { timeZone: vehicleTimeZone(rental), dateStyle: 'medium', timeStyle: 'short' }).format(instant) : '—';
    };
    // Match each rental to a status label, a time summary and the actions allowed at that stage.
    $('#rental-list').innerHTML = rentals.length ? rentals.map((rental) => {
      const id = String(rental.id ?? rental.kiralama_id ?? rental.rental_id ?? rental.booking_id ?? '');
      const carId = String(rental.carId ?? rental.car_id ?? rental.arac_id ?? rental.aracId ?? rental.arac?.id ?? '');
      const car = rental.arac || cars.find((item) => String(item.id ?? item.arac_id) === carId) || rental;
      const name = `${rental.marka || car.marka || car.brand || ''} ${rental.model || car.model || ''}`.trim() || title(car);
      const rawStatus = normalize(rental.status ?? rental.durum ?? rental.rental_status ?? rental.rentalStatus).replace(/[\s-]+/g, '_');
      const paymentFailed = String(rental.paymentStatus ?? rental.payment_status ?? '').toLowerCase() === 'failed';
      const isCancelled = ['cancelled', 'canceled', 'iptal', 'iptal_edildi'].includes(rawStatus), isCompleted = ['completed', 'complete', 'tamamlandi', 'returned'].includes(rawStatus);
      const attempts = Number(rental.pickupAttempts ?? rental.pickup_attempts ?? 0), isDenied = rawStatus === 'pickup_denied' || (!rental.freeCancelEligible && rawStatus === 'pickup_rejected' && attempts >= 3);
      const isReturnPending = rawStatus === 'return_requested', start = startOf(rental), end = endOf(rental);
      const paymentConfirmed = ['demo_paid', 'paid', 'succeeded', 'success'].includes(String(rental.paymentStatus ?? rental.payment_status ?? '').toLowerCase());
      const freeCancel = rental.freeCancelEligible === true;
      const autoStarted = !freeCancel && ['pickup_requested', 'pickup_rejected'].includes(rawStatus) && paymentConfirmed && start && now >= start;
      const inProgress = rawStatus === 'active' || autoStarted, started = (inProgress || isReturnPending) && (!start || now >= start);
      const isExpired = now >= end, isPickupPending = ['pending_pickup', 'pickup_requested', 'pickup_rejected', 'cancel_requested', 'pickup_denied', 'expired'].includes(rawStatus) || isDenied;
      const expired = !isDenied && (inProgress || isReturnPending) && isExpired;
      const canCancel = freeCancel || !paymentFailed && rawStatus !== 'expired' && !isCancelled && !isCompleted && !isDenied && rawStatus !== 'cancel_requested' && (isPickupPending && !autoStarted || rawStatus === 'active' && start > now + 60000);
      const pickupValue = rental.pickupAt ?? rental.pickup_at ?? rental.rentalStartAt ?? rental.rental_start_at ?? (rental.pickup_date ? `${rental.pickup_date}T${rental.pickup_time || '00:00'}` : '');
      const returnValue = rental.returnAt ?? rental.return_at ?? rental.rentalEndAt ?? rental.rental_end_at ?? (rental.return_date ? `${rental.return_date}T${rental.return_time || '00:00'}` : '');
      const location = rental.sehir || rental.city || car.sehir || car.city || '';
      const savedKm = rental.kmLimit ?? rental.km_limit;
      const rentalMinutes = Math.max(0, Math.ceil((end - start) / 60000));
      const km = savedKm == null || savedKm === '' ? rentalMileageForMinutes(car, rentalMinutes) : savedKm;
      const kmText = km == null || km === '' ? (tr ? 'Belirtilmedi' : 'Not specified') : `${Number(km).toLocaleString(tr ? 'tr-TR' : 'en-GB')} km`;
      const amount = rental.totalPrice ?? rental.total_price ?? rental.toplam_tutar ?? rental.tutar, currency = displayCurrency(rental.currency ?? rental.para_birimi);
      const state = window.JetRentRentalStatus({ ...rental, status: rawStatus }, start, now, language);
      const timeline = state.stages.length ? `<ol class="rental-stages" aria-label="${tr ? 'Kiralama süreci' : 'Rental progress'}">
        ${state.stages.map((name, index) => {
          const done = index < state.step || state.step === state.stages.length - 1;
          return `<li class="${done ? 'done' : ''}" ${index === state.step ? 'aria-current="step"' : ''}>
            <i aria-hidden="true">${done ? '✓' : index + 1}</i>${name}
          </li>`;
        }).join('')}
      </ol>` : '';
      const statusNote = expired && !paymentFailed && !isReturnPending && inProgress
        ? (tr ? `Planlanan teslim saati ${overtime(rental)} geçti. Ek ücret uygulanabilir.` : `Return overdue by ${overtime(rental)}. An extra fee may apply.`) : '';
      const handoverNotice = rental.delayCredit
        ? (rental.delayCredit.status === 'manual_review'
          ? (tr ? 'Teslim gecikmesi kaydedildi. İade tutarı yönetici incelemesinde.' : 'Pickup delay recorded. The refund amount needs review.')
          : (tr ? 'Gecikme için iade edilecek tutar (demo/test, para aktarılmadı)' : 'Delay refund due (demo/test, no funds moved)') + ': ' + Number(rental.delayCredit.amount).toFixed(2) + ' ' + safe(rental.delayCredit.currency))
        : rental.delayRefund
        ? (tr ? 'Tam iade kaydı (demo/test, gerçek para aktarılmadı)' : 'Full refund recorded as due (demo/test, no money moved)') + ': ' + Number(rental.delayRefund.amount).toFixed(2) + ' ' + safe(rental.delayRefund.currency)
        : !freeCancel && rental.pickupAtRisk
        ? (tr ? 'Aracın iade onayı bekleniyor. Rezervasyonunuz korunuyor. Yola çıkmadan önce destekle iletişime geçin.' : 'The previous return is not confirmed. Your booking is protected. Contact support before travelling.')
        : rawStatus === 'active' && rental.delayReported
          ? (tr ? 'Gecikme bildirildi. İade saatiniz değişmedi.' : 'Delay reported. Your return time is unchanged.')
          : rawStatus === 'active' && rental.nextPickupAt && started && Number.isFinite(end) && end - now <= 3600000
            ? (tr ? 'Sizden sonra bir rezervasyon var. Lütfen zamanında iade edin. Gecikecekseniz aşağıdan bildirin.' : 'Another booking follows. Please return on time or report a delay below.')
            : '';
      const deleteAction = !rental.delayRefund && (isCancelled || isCompleted || isDenied || paymentFailed) ? `<button type="button" class="rental-delete" data-rental-action="delete" aria-label="${tr ? 'Kiralama geçmişini sil' : 'Delete rental history'}" title="${tr ? 'Geçmişten sil' : 'Delete from history'}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3m3 0-.8 13H6.8L6 7m4 3v6m4-6v6"/></svg></button>` : '';
      const details = [
        [tr ? 'Alış' : 'Pick-up', fmtDate(pickupValue, rental)],
        [tr ? 'Teslim' : 'Return', fmtDate(returnValue, rental)],
        [tr ? 'Süre' : 'Duration', durationOf(rental)],
        [tr ? 'KM sınırı' : 'Mileage limit', kmText],
      ];
      // Build the labeled values shown inside a rental record.
      const renderFields = (fields) => fields.map(([label, value]) => `<div><dt>${label}</dt><dd>${safe(value)}</dd></div>`).join('');
      const progress = inProgress && started && !isCompleted && !isDenied && !paymentFailed ? [
        [expired ? (tr ? 'Aşan süre' : 'Overtime') : (tr ? 'Bitmesine' : 'Time remaining'), expired ? overtime(rental) : remaining(end)],
        [tr ? 'Kalan KM hakkı' : 'Remaining mileage', kmText],
      ] : null;
      const rentalPhotos = carPhotos(car), galleryPhotos = rentalPhotos.length ? rentalPhotos : [photo(car)];
      return `<article style="--tone-light:${state.color};--tone-dark:${state.darkColor}" class="member-rental rental-card${isCompleted ? ' is-completed' : ''}" data-rental-id="${safe(id)}"><div class="rental-photo-gallery" data-photo-gallery data-photo-index="0" data-photos="${safe(JSON.stringify(galleryPhotos))}"><img class="rental-image" src="${safe(galleryPhotos[0])}" alt="${safe(name)}"><span class="rental-photo-count" aria-live="polite">1/${galleryPhotos.length}</span>${galleryPhotos.length > 1 ? `<button type="button" class="rental-photo-arrow is-prev" data-photo-step="-1" aria-label="${tr ? 'Önceki fotoğraf' : 'Previous photo'}">‹</button><button type="button" class="rental-photo-arrow is-next" data-photo-step="1" aria-label="${tr ? 'Sonraki fotoğraf' : 'Next photo'}">›</button>` : ''}</div><div class="member-rental-info">
          <div class="rental-heading">
            <div class="rental-heading-main">
              <b>${safe(name)}</b>
              ${rental.rentalReference ? `<small>${tr ? "Kiralama no" : "Rental no"} · ${safe(rental.rentalReference)}</small>` : ""}
              <div class="rental-location"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2.5"/></svg><span>${safe(location || (tr ? 'Konum belirtilmemiş' : 'Location not specified'))}</span></div>
            </div>
            <span class="rental-status">${safe(state.title)}</span>
          </div>
          ${timeline}
          ${state.note ? `<p class="stage-note">${safe(state.note)}</p>` : ''}
          <dl class="rental-details">${renderFields(details)}</dl>
          <div class="rental-footer"><div class="rental-totals">
            ${amount != null ? `<div class="rental-price"><span>${tr ? 'Toplam fiyat' : 'Total price'}</span> <strong>${Number(amount).toLocaleString(tr ? 'tr-TR' : 'en-GB', { maximumFractionDigits: 2 })} ${safe(currency)}</strong></div>` : ''}
            ${state.step === 0 && start > now && state.tone !== 'alert' ? `<p class="rental-note">${tr ? 'Kiralama başlamasına' : 'Rental starts in'} ${safe(remaining(start))} ${tr ? 'kaldı' : ''}</p>` : ''}
            ${progress ? `<dl class="rental-details rental-progress">${renderFields(progress)}</dl>` : ''}
            ${statusNote ? `<p class="rental-note ${expired || isDenied ? 'is-warning' : ''}">${safe(statusNote)}</p>` : ''}
          </div>${handoverNotice ? '<p role="status">' + handoverNotice + '</p>' : ''}<div class="rental-actions">${canCancel ? `<button type="button" class="rental-action is-danger" data-rental-action="${freeCancel ? 'free-cancel' : 'cancel'}">${freeCancel ? (tr ? 'Ücretsiz iptal' : 'Cancel free of charge') : tr ? 'İptal talebi gönder' : 'Request cancellation'}</button>` : ''}${!freeCancel && !isCompleted && rawStatus === 'pickup_rejected' && attempts < 3 ? `<button type="button" class="rental-action" data-rental-action="retry">${tr ? `Yeniden onay iste (${3 - attempts} hak)` : `Request approval again (${3 - attempts} left)`}</button>` : ''}${rawStatus === 'active' && started && !rental.delayReported && !paymentFailed ? `<button type="button" class="rental-action" data-rental-action="delay">${tr ? 'Gecikme bildir' : 'Report delay'}</button>` : ''}${inProgress && started && !isDenied && !paymentFailed && !isCompleted ? `<button type="button" class="rental-action is-primary" data-rental-action="return">${tr ? 'İadeyi bildir' : 'Report return'}</button>` : ''}${isReturnPending ? `<button type="button" class="rental-action is-danger" data-rental-action="withdraw-return">${tr ? 'İade bildirimini geri çek' : 'Withdraw return report'}</button>` : ''}${deleteAction}</div></div>
        </div></article>`;
    }).join('') : empty(rentalsFailed ? 'error' : 'rentals', language);
  }
  const rentalListPath = `/api/kiralamalar?email=${encodeURIComponent(user.email)}`;
  // Resolve the identifier used by the rental action buttons.
  const rentalIdOf = (item) => String(item.id ?? item.kiralama_id ?? item.rental_id ?? item.booking_id);
  // Check whether a refresh would affect the visible rental list.
  const rentalsAreVisible = () => !document.hidden && $('#view-rentals').classList.contains('active');
  let rentalRefresh = null;
  let rentalVersion = 0;
  let lastRentalRenderMinute = -1;
  let rentalActionBusy = false;
  // Fetch current rental decisions and replace outdated status information.
  function refreshRentals() {
    if (!rentalsAreVisible() || rentalActionBusy || rentalRefresh) return;
    const version = rentalVersion;
    rentalRefresh = api(rentalListPath, { cache: 'no-store', signal: AbortSignal.timeout(8000) }).then(data => {
      if (version !== rentalVersion || !rentalsAreVisible()) return;
      const next = collection(data, 'rentals', 'kiralamalar');
      const minute = Math.floor(Date.now() / 60000);
      if (!rentalsFailed && JSON.stringify(next) === JSON.stringify(rentals) && minute === lastRentalRenderMinute) return;
      rentalsFailed = false;
      rentals = next;
      lastRentalRenderMinute = minute;
      renderRentals();
    }).catch(() => {
      if (!rentalsFailed && !rentals.length && version === rentalVersion) {
        rentalsFailed = true;
        renderRentals();
      }
    }).finally(() => { rentalRefresh = null; });
  }
  // Resolve the selected rental and action before sending a pickup, return or cancellation request.
  $('#rental-list').addEventListener('click', async (event) => {
    const button = event.target.closest('[data-rental-action]'); if (!button || rentalActionBusy) return;
    const rental = rentals.find((item) => String(item.id ?? item.kiralama_id ?? item.rental_id ?? item.booking_id) === button.closest('[data-rental-id]')?.dataset.rentalId); if (!rental) return;
    const id = encodeURIComponent(String(rental.id ?? rental.kiralama_id ?? rental.rental_id ?? rental.booking_id)), action = button.dataset.rentalAction, tr = language !== 'en';
    const prompts = { 'free-cancel': [tr ? 'Ücretsiz iptal' : 'Cancel free of charge', tr ? 'Rezervasyon hemen iptal edilir. Hizmet bedeli ve provizyon dahil tam tutar iade edilecek olarak kaydedilir. Demo/test modunda gerçek para aktarılmaz.' : 'Cancellation is immediate. A full refund including service fee and deposit will be recorded as due. No funds move in demo/test mode.'], delay: [tr ? 'İadede gecikecek misiniz?' : 'Will you be late?', tr ? 'Yönetici bilgilendirilecek. İade süreniz uzamaz ve rezervasyonlar korunur.' : 'The manager will be notified. The return time and bookings stay the same.'],  cancel: [tr ? 'İptal talebi gönderilsin mi?' : 'Send cancellation request?', tr ? 'Yönetici onay verene kadar rezervasyon korunur.' : 'The reservation remains active until the administrator approves it.'], return: [tr ? 'İade bildirimi gönderilsin mi?' : 'Report the return?', tr ? 'Kiralama, yönetici iadeyi onayladığında tamamlanır.' : 'The rental ends when the administrator confirms the return.'], 'withdraw-return': [tr ? 'Teslim talebini iptal et?' : 'Cancel return confirmation?', tr ? 'Bekleyen teslim onayını geri çekmek istiyor musunuz?' : 'Withdraw the pending return confirmation?'], delete: [tr ? 'Geçmişten silinsin mi?' : 'Delete from history?', tr ? 'Bu kiralama kaydını silmek istiyor musunuz?' : 'Delete this rental record?'] };
    rentalActionBusy = true;
    try {
      if (prompts[action]) {
        const [title, detail] = prompts[action];
        const accepted = await confirmAction(title, detail, button.textContent.trim(), action !== 'return');
        if (!accepted) return;
      }
      button.disabled = true;
      rentalVersion++;
      const body = JSON.stringify({ email: user.email });
      const options = { method: 'POST', body, singleAttempt: true };
      const patch = {};
      if (action === 'delay') {
        // Tell the server about the expected delay so it can notify the next customer.
        await api(`/api/kiralamalar/${id}/gecikme-bildir`, options);
        toast(tr ? 'Gecikme yöneticiye bildirildi.' : 'Delay reported to management.', 'success');
        return;
      }
      if (action === 'free-cancel') {
        // Ask the server to confirm eligibility for a free cancellation caused by late return.
        const result = await api(`/api/kiralamalar/${id}/ucretsiz-iptal`, { method: 'POST', singleAttempt: true });
        Object.assign(rental, result, { freeCancelEligible: false, pickupAtRisk: false });
        renderRentals();
        toast(tr ? 'Tam iade kaydı (demo/test, gerçek para aktarılmadı)' : 'Full refund recorded as due (demo/test, no money moved)', 'success');
        return;
      }
      if (action === 'cancel') { await api(`/api/kiralamalar/${id}/iptal`, options); patch.status = 'cancel_requested'; }
      else if (action === 'retry') { await api(`/api/kiralamalar/${id}/teslim-alma-talebi`, options); Object.assign(patch, { status: 'pickup_requested', pickupAttempts: Number(rental.pickupAttempts ?? rental.pickup_attempts ?? 0) + 1, pickupRejectedAt: null }); }
      else if (action === 'return') { await api(`/api/kiralamalar/${id}/teslim-etme-talebi`, options); Object.assign(patch, { status: 'return_requested', returnRequestedAt: Date.now() }); }
      else if (action === 'withdraw-return') { await api(`/api/kiralamalar/${id}/teslim-etme-talebi/iptal`, { ...options, method: 'PUT' }); Object.assign(patch, { status: 'active', returnRequestedAt: null }); }
      else if (action === 'delete') await api(`/api/kiralamalar/${id}?email=${encodeURIComponent(user.email)}`, { method: 'DELETE', singleAttempt: true });
      rentals = action === 'delete' ? rentals.filter(item => rentalIdOf(item) !== rentalIdOf(rental)) : rentals.map(item => rentalIdOf(item) === rentalIdOf(rental) ? { ...item, ...patch } : item);
      renderRentals();
      toast(action === 'delete' ? (tr ? 'Kiralama geçmişten silindi.' : 'Rental deleted from history.') : action === 'cancel' ? (tr ? 'İptal talebiniz gönderildi.' : 'Cancellation request sent.') : action === 'retry' ? (tr ? 'Yeniden onay talebi gönderildi.' : 'Pickup approval request sent again.') : action === 'return' ? (tr ? 'İade bildiriminiz gönderildi. Yönetici onayı bekleniyor.' : 'Return reported. Awaiting approval.') : (tr ? 'İade bildiriminiz geri çekildi.' : 'Return report withdrawn.'), 'success');
    } catch (error) { toast(error.message || (tr ? 'İşlem tamamlanamadı. Tekrar deneyin.' : 'The action could not be completed. Please try again.'), 'error'); button.disabled = false; }
    finally { rentalActionBusy = false; refreshRentals(); }
  });
  window.setInterval(refreshRentals, 2500);
  window.addEventListener('focus', refreshRentals);
  document.addEventListener('visibilitychange', refreshRentals);
  let memberLeafletMap = null;
  let memberBasemap = null;
  let memberBasemapPreview = null;
  let memberMapMarkers = null;
  let memberUserMarker = null;
  let mapCarIndex = 0;
  let mapEntryPopupPending = false;
  let mapAvailabilityFilter = 'all';
  let selectedCityOverview = false;
  const { mapOptions, MAP_DETAIL_ZOOM, MAP_PREVIEW_LEVELS, memberBasemapUrl, createMemberBasemap, mapCoordinates, vehicleMapIcon } = window.JetRentFleetMap;
  // Update the tile URLs to match the active language and API address.
  function syncMemberBasemapUrls() {
    const url = memberBasemapUrl(activeApi, language);
    memberBasemapPreview?.setUrl(url);
    memberBasemap?.setUrl(url);
  }
  // Format the selected vehicle's location for its map card.
  const mapAddress = (car) => [car.acik_adres ?? car.acikAdres ?? car.address, car.ilce ?? car.district, car.sehir ?? car.city ?? car.il].filter(Boolean).join(', ');
  const mapDirectionsLabels = { tr: 'Araç konumuna git', en: 'Go to vehicle location' };
  // Update visible markers, the availability filter and the selected vehicle preview together.
  function renderMap(query = '', keepView = false, showSelectedPopup = false) {
    const normalizedQuery = normalize(query);
    // The map owns its availability filter; do not inherit IDs from the vehicle
    // grid, whose list is already narrowed by selectedAvailability.
    const matching = mapCars.filter((car) => matchesVehicleFilters(car) && matchesSelectedDates(car)
      && vehicleMatchesCity(car, query)
      && (mapAvailabilityFilter === 'all' || availabilityOf(car) === mapAvailabilityFilter));
    mapCarIndex = matching.length ? ((mapCarIndex % matching.length) + matching.length) % matching.length : 0;
    const selectedCar = matching[mapCarIndex];
    const selectedCoords = selectedCar && mapCoordinates(selectedCar);
    const located = matching.map((car) => ({ car, coords: mapCoordinates(car) })).filter((item) => item.coords);
    const mapElement = $('#map-frame');
    if (!carsLoading && window.L && mapElement && mapElement.clientWidth > 0) {
      const openEntryPopup = mapEntryPopupPending && Boolean(selectedCoords);
      const openSelectedPopup = showSelectedPopup || openEntryPopup;
      const preserveViewport = keepView && memberLeafletMap && !openEntryPopup;
      const hadPopup = preserveViewport && memberMapMarkers.getLayers().some((marker) => marker.isPopupOpen());
      if (!memberLeafletMap) {
        memberLeafletMap = L.map(mapElement, mapOptions).setView(selectedCoords || [39, 35], selectedCoords ? (selectedCityOverview ? 8 : MAP_DETAIL_ZOOM) : 6);
        if (window.ResizeObserver) {
          const mapResizeObserver = new ResizeObserver(([entry]) => {
            if (entry.contentRect.width && entry.contentRect.height) memberLeafletMap.invalidateSize({ pan: false });
          });
          mapResizeObserver.observe(mapElement);
        }
        memberBasemapPreview = createMemberBasemap(() => activeApi, () => language, MAP_PREVIEW_LEVELS).addTo(memberLeafletMap);
        memberBasemap = createMemberBasemap(() => activeApi, () => language).addTo(memberLeafletMap);
        memberMapMarkers = L.layerGroup().addTo(memberLeafletMap);
      } else {
        syncMemberBasemapUrls();
      }
      memberMapMarkers.clearLayers();
      const bounds = [];
      let selectedMarker = null;
      // Use the filtered coordinates to connect each vehicle marker with its matching card.
      located.forEach(({ car, coords }) => {
        const status = availabilityOf(car);
        const carIcon = vehicleMapIcon(status);
        const destination = coords.join(',') || mapAddress(car) || title(car);
        const directionsUrl = `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(destination)}`;
        // Draw the availability icon at the validated coordinates and attach it to the fleet map.
        const marker = L.marker(coords, { icon: carIcon, alt: title(car) });
        marker.bindPopup(() => `<div class="map-vehicle-popup"><img src="${safe(photo(car))}" alt=""><a href="${safe(directionsUrl)}" target="_blank" rel="noopener noreferrer" data-tr="${mapDirectionsLabels.tr}" data-en="${mapDirectionsLabels.en}">${mapDirectionsLabels[language] || mapDirectionsLabels.tr}</a></div>`, {
          className: `vehicle-map-popup ${status}`,
          closeButton: false,
          minWidth: 100,
          maxWidth: 220,
          autoPanPadding: [14, 14],
        });
        marker.on('click', () => {
          const clickedIndex = matching.findIndex((item) => Number(item.id ?? item.arac_id) === Number(car.id ?? car.arac_id));
          if (clickedIndex < 0 || clickedIndex === mapCarIndex) return;
          mapCarIndex = clickedIndex;
          selectedCityOverview = false;
          renderMap($('#map-search').value, compactHeader.matches, true);
        });
        memberMapMarkers.addLayer(marker);
        if (car === selectedCar) selectedMarker = marker;
        bounds.push(coords);
      });
      if (!preserveViewport && selectedCoords && selectedCityOverview) {
        if (bounds.length > 1) memberLeafletMap.fitBounds(bounds, { padding: [50, 50], maxZoom: 8 });
        else memberLeafletMap.setView(selectedCoords, 8);
      }
      else if (!preserveViewport && selectedCoords) memberLeafletMap.setView(selectedCoords, MAP_DETAIL_ZOOM);
      else if (!preserveViewport && bounds.length === 1) memberLeafletMap.setView(bounds[0], MAP_DETAIL_ZOOM);
      else if (!preserveViewport && bounds.length > 1) memberLeafletMap.fitBounds(bounds, { padding: [28, 28], maxZoom: 13 });
      else if (!preserveViewport && normalizedQuery) memberLeafletMap.setView([39, 35], 6);
      if (selectedMarker && (openSelectedPopup || hadPopup || (!compactHeader.matches && !preserveViewport))) {
        const popup = selectedMarker.getPopup();
        popup.options.autoPan = !preserveViewport || openSelectedPopup;
        selectedMarker.openPopup();
        popup.options.autoPan = true;
        mapEntryPopupPending = false;
      }
    }
    if (matching.length) {
      const car = matching[mapCarIndex];
      const carId = Number(car.id ?? car.arac_id);
      const isFavorite = favorites.some((item) => Number(item?.arac_id ?? item?.carId ?? item?.id ?? item) === carId);
      const previousLabel = language === 'en' ? 'Previous vehicle' : '\u00d6nceki ara\u00e7';
      const nextLabel = language === 'en' ? 'Next vehicle' : 'Sonraki ara\u00e7';
      const count = matching.length;
      const segments = Math.min(count, 3);
      const selected = count > 3 ? 1 : mapCarIndex;
      const track = Array.from({ length: segments }, (_, i) =>
        i === selected ? '<i class="current"></i>' : '<i></i>').join('');
      const pager = count > 1 ? `
        <div class="map-pager">
          <button type="button" data-map-step="-1" aria-label="${previousLabel}">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>
          </button>
          <div class="map-position">
            <div class="map-track" aria-hidden="true">${track}</div>
            <output aria-live="polite"><b>${mapCarIndex + 1}</b> / ${count}</output>
          </div>
          <button type="button" data-map-step="1" aria-label="${nextLabel}">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>
          </button>
        </div>` : '';
      $('#map-car-list').innerHTML = `<div class="map-carousel">
        <div class="map-carousel-card member-grid">${carCard(car, isFavorite, 'details')}</div>
        ${pager}
      </div>`;
    } else {
      $('#map-car-list').innerHTML = carsLoading
        ? window.JetRentFeedback.skeletons(language, true)
        : empty(vehicleApiReached ? 'location' : 'error', language, { compact: true });
    }
  }
  // Anchor the calendar grid to the first day of the displayed month.
  const monthStart = (date) => new Date(date.getFullYear(), date.getMonth(), 1);
  // Move the picker to the previous or next calendar month.
  const addMonths = (date, count) => new Date(date.getFullYear(), date.getMonth() + count, 1);
  // Apply an hour or minute selection while respecting unavailable times.
  const setWheelTime = (type, part, rawValue, availableMinute) => {
    const current = type === 'pickup' ? pickupTime : dropoffTime;
    const next = part === 'hour' ? `${rawValue}:${availableMinute ?? current.slice(3)}` : `${current.slice(0, 2)}:${rawValue}`;
    if (type === 'pickup') pickupTime = next; else dropoffTime = next;
    if (type === 'pickup' && $('#pickup-date').value && $('#dropoff-date').value) {
      const zone = dateRangeZone(), earliest = zonedWallEpoch($('#pickup-date').value, pickupTime, zone) + MIN_RENTAL_MINUTES * 60000;
      if (zonedWallEpoch($('#dropoff-date').value, dropoffTime, zone) < earliest) { $('#dropoff-date').value = zonedDateKey(earliest, zone); const p = zonedParts(earliest, zone); dropoffTime = `${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}`; }
    }
    updateDateTriggers();
  };
  // Choose an initial valid time for the newly selected day.
  const setDefaultTimeForDate = (type, selectedDate) => {
    const zone = dateRangeZone(), now = Date.now(); let minimum = null, availabilityDefault = false;
    const isToday = selectedDate === zonedDateKey(now, zone);
    if (isToday) minimum = (Math.floor(now / 60000) + 1) * 60000;
    if (type === 'dropoff' && $('#pickup-date').value) {
      const afterPickup = zonedWallEpoch($('#pickup-date').value, pickupTime, zone) + MIN_RENTAL_MINUTES * 60000, afterPickupDate = zonedDateKey(afterPickup, zone);
      if (selectedDate < afterPickupDate) { selectedDate = afterPickupDate; $('#dropoff-date').value = selectedDate; }
      if (selectedDate === afterPickupDate && (!minimum || afterPickup > minimum)) minimum = afterPickup;
    }
    if (type === 'pickup') {
      const car = selectedDetailCar();
      const bookings = car ? rentalBookingsForCar(car) : [];
      if (bookingDayAvailability(bookings, selectedDate, zone, now) === 'partial') {
        minimum = firstAvailablePickup(bookings, selectedDate, zone, now);
        if (minimum === null) {
          toast(language === 'en' ? 'No pickup on this date allows a 6-hour rental.' : 'Bu tarihte en az 6 saatlik kiralama için uygun saat yok.', 'warning');
          return false;
        }
        availabilityDefault = true;
      }
    }
    if (!minimum) return;
    const current = type === 'pickup' ? pickupTime : dropoffTime, candidate = zonedWallEpoch(selectedDate, current, zone);
    if (isToday || candidate < minimum || availabilityDefault) {
      const p = zonedParts(minimum, zone), next = `${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}`;
      if (type === 'pickup') pickupTime = next; else dropoffTime = next;
    }
  };
  // Draw the calendar and time wheels using current vehicle availability.
  function renderDatePicker() {
    const popup = $('#date-range-picker'), monthNames = language === 'en' ? ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'] : ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'], weekdays = language === 'en' ? ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'] : ['Pt', 'Sa', 'Ça', 'Pe', 'Cu', 'Ct', 'Pa'];
    const detailPage = $('#vehicle-detail-page'), carId = detailPage.hidden ? '' : String(detailPage.dataset.detailCarId || '');
    const selectedCar = carId ? cars.find((car) => String(car.id ?? car.arac_id) === carId) : null, zone = vehicleTimeZone(selectedCar || { sehir: $('#city-search')?.value || '' });
    const now = Date.now(), todayKey = zonedDateKey(now, zone), todayLocal = new Date(`${todayKey}T12:00:00`), lastLocal = new Date(todayLocal); lastLocal.setMonth(lastLocal.getMonth() + 1);
    const first = new Date(todayLocal.getFullYear(), todayLocal.getMonth(), todayLocal.getDate()), last = new Date(lastLocal.getFullYear(), lastLocal.getMonth(), lastLocal.getDate()); first.setHours(0, 0, 0, 0); last.setHours(23, 59, 59, 999);
    const start = $('#pickup-date').value ? new Date(`${$('#pickup-date').value}T00:00:00`) : null, end = $('#dropoff-date').value ? new Date(`${$('#dropoff-date').value}T00:00:00`) : null;
    const carBookings = rentalBookingsForCar(selectedCar);
    // Check whether all or part of the local day can be booked.
    const dayAvailability = (key) => bookingDayAvailability(carBookings, key, zone, now);
    const pickupInstant = zonedWallEpoch($('#pickup-date').value, pickupTime, zone);
    const firstDay = new Date(calendarMonth.getFullYear(), calendarMonth.getMonth(), 1), offset = (firstDay.getDay() + 6) % 7, daysInMonth = new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() + 1, 0).getDate(), cellCount = Math.max(35, Math.ceil((offset + daysInMonth) / 7) * 7), cells = [];
    for (let index = 0; index < cellCount; index++) {
      const date = new Date(calendarMonth.getFullYear(), calendarMonth.getMonth(), 1 - offset + index), key = dateValue(date), status = dayAvailability(key), outsideRange = date.getTime() < first.getTime() || date.getTime() > last.getTime(), busy = status === 'busy', canReturnAtMidnight = start && !end && !rentalTimeUnavailable(carBookings, zonedWallEpoch(key, '00:00', zone), pickupInstant, now), disabled = outsideRange || (busy && !canReturnAtMidnight), showAvailability = !!selectedCar && !outsideRange, inRange = start && end && date > start && date < end, selected = (start && key === dateValue(start)) || (end && key === dateValue(end));
      cells.push(`<button type="button" class="calendar-day${showAvailability && status !== 'available' ? ` calendar-${status}` : ''}${date.getMonth() !== calendarMonth.getMonth() ? ' outside' : ''}${disabled ? ' disabled' : ''}${inRange ? ' in-range' : ''}${selected ? ' selected' : ''}" data-date="${key}" ${disabled ? 'disabled' : ''}>${date.getDate()}</button>`);
    }
    // Build a scrolling list of selectable hour or minute values.
    const renderWheel = (type, part, time) => {
      const isHour = part === 'hour', length = isHour ? 24 : 60;
      const [hour, minute] = time.split(':');
      const selectedIndex = length + Number(isHour ? hour : minute);
      const date = (type === 'pickup' ? $('#pickup-date').value : $('#dropoff-date').value) || todayKey;
      const pickup = type === 'pickup' ? null : pickupInstant;
      const options = Array.from({ length }, (_, i) => {
        const value = String(i).padStart(2, '0');
        const candidate = zonedWallEpoch(date, isHour ? `${value}:00` : `${hour}:${value}`, zone);
        const availableMinute = isHour ? availableRentalMinute(carBookings, candidate, Number(minute), pickup, now) : null;
        const disabled = isHour ? availableMinute === null : rentalTimeUnavailable(carBookings, candidate, pickup, now);
        return { value, availableMinute, disabled };
      });
      const items = [...options, ...options, ...options].map(({ value, availableMinute, disabled }, index) => {
        const minuteAttr = availableMinute === null ? '' : ` data-minute="${String(availableMinute).padStart(2, '0')}"`;
        return `<button type="button" class="time-wheel-item${index === selectedIndex ? ' selected' : ''}${disabled ? ' unavailable' : ''}" data-value="${value}"${minuteAttr} ${disabled ? 'disabled' : ''}>${value}</button>`;
      }).join('');
      return `<div class="time-wheel-column"><span class="wheel-caption">${language === 'en' ? (isHour ? 'Hour' : 'Minute') : (isHour ? 'Saat' : 'Dakika')}</span><div class="time-wheel" data-time="${type}" data-part="${part}" data-selected-index="${selectedIndex}" tabindex="0"><div class="time-wheel-list">${items}</div></div></div>`;
    };
    // Group the hour and minute wheels for one end of the rental period.
    const timeBlock = (type, time) => `<div class="calendar-time-block"><label>${language === 'en' ? (type === 'pickup' ? 'Pick-up time' : 'Drop-off time') : (type === 'pickup' ? 'Alış saati' : 'Teslim saati')}</label><div class="time-wheel-pair">${renderWheel(type, 'hour', time)}<b>:</b>${renderWheel(type, 'minute', time)}</div></div>`;
    let duration = '';
    if (start && end) { const mins = Math.floor((zonedWallEpoch($('#dropoff-date').value, dropoffTime, zone) - zonedWallEpoch($('#pickup-date').value, pickupTime, zone)) / 60000); if (mins < MIN_RENTAL_MINUTES) duration = language === 'en' ? 'Minimum rental duration is 6 hours.' : 'En az kiralama süresi 6 saattir.'; else { const days = Math.floor(mins / 1440), hours = Math.floor((mins % 1440) / 60), remaining = mins % 60; duration = [[days, language === 'en' ? 'day' : 'gün'], [hours, language === 'en' ? 'hour' : 'saat'], [remaining, language === 'en' ? 'minute' : 'dakika']].filter(([n]) => n).map(([n, label]) => `${n} ${label}${language === 'en' && n !== 1 ? 's' : ''}`).join(' '); } }
    const pickupMoment = start ? new Date(zonedWallEpoch($('#pickup-date').value, pickupTime, zone)) : null, returnMoment = end ? new Date(zonedWallEpoch($('#dropoff-date').value, dropoffTime, zone)) : null;
    const invalid = start && (end
      ? rentalTimeUnavailable(carBookings, returnMoment.getTime(), pickupInstant, now)
      : rentalTimeUnavailable(carBookings, pickupInstant, null, now));
    popup.innerHTML = `<section class="calendar-month"><header><button type="button" class="calendar-nav prev" aria-label="Previous month" ${monthStart(calendarMonth) <= monthStart(today) ? 'disabled' : ''}>‹</button><strong>${monthNames[calendarMonth.getMonth()]} ${calendarMonth.getFullYear()}</strong><button type="button" class="calendar-nav next" aria-label="Next month" ${monthStart(addMonths(calendarMonth, 1)) > monthStart(maxDate) ? 'disabled' : ''}>›</button></header><div class="calendar-weekdays">${weekdays.map(day => `<span>${day}</span>`).join('')}</div><div class="calendar-days">${cells.join('')}</div></section><div class="calendar-times">${timeBlock('pickup', pickupTime)}${timeBlock('dropoff', dropoffTime)}</div><div class="calendar-selection-summary"><div class="calendar-summary-copy"><div class="calendar-date-summary"><div>${language === 'en' ? 'Pick-up' : 'Alış'}: ${pickupTime}${start ? ` ${start.toLocaleDateString(language === 'en' ? 'en-GB' : 'tr-TR')}` : ''}</div><div>${language === 'en' ? 'Drop-off' : 'Teslim'}: ${dropoffTime}${end ? ` ${end.toLocaleDateString(language === 'en' ? 'en-GB' : 'tr-TR')}` : ''}</div></div><div class="rental-duration">${duration}</div></div><footer class="calendar-footer"><button type="button" class="calendar-clear">${language === 'en' ? 'Clear' : 'Temizle'}</button><button type="button" class="calendar-apply" ${invalid ? 'disabled' : ''}>${language === 'en' ? 'Apply' : 'Uygula'}</button></footer></div>`;
    syncingTimeWheels = true;
    popup.querySelectorAll('.time-wheel').forEach((wheel) => { wheel.scrollTop = Number(wheel.dataset.selectedIndex) * 26; wheel.addEventListener('scroll', () => { if (syncingTimeWheels) return; clearTimeout(wheelScrollTimer); wheelScrollTimer = setTimeout(() => { const items = [...wheel.querySelectorAll('.time-wheel-item')]; if (!items.length || !popup.contains(wheel)) return; let index = Math.max(0, Math.min(items.length - 1, Math.round(wheel.scrollTop / 26))); if (items[index].disabled) { const nearest = items.map((item, i) => ({ item, i })).filter((entry) => !entry.item.disabled).sort((a, b) => Math.abs(a.i - index) - Math.abs(b.i - index))[0]; if (!nearest) return; index = nearest.i; } setWheelTime(wheel.dataset.time, wheel.dataset.part, items[index].dataset.value, items[index].dataset.minute); renderDatePicker(); }, 280); }, { passive: true }); });
    requestAnimationFrame(() => setTimeout(() => { syncingTimeWheels = false; }, 120));
  }
  // Refresh the date button captions after a picker change.
  function updateDateTriggers() {
    updateMobileSearchSummary();
    // Turn the selected date and time into a compact caption.
    const format = (value, time, type) => value ? `${new Date(`${value}T00:00:00`).toLocaleDateString(language === 'en' ? 'en-GB' : 'tr-TR')} ${time}` : language === 'en' ? (type === 'pickup' ? 'Select pick-up date and time' : 'Select drop-off date and time') : (type === 'pickup' ? 'Alış tarih ve saati seç' : 'Teslim tarih ve saati seç');
    $('#pickup-trigger').textContent = format($('#pickup-date').value, pickupTime, 'pickup'); $('#dropoff-trigger').textContent = format($('#dropoff-date').value, dropoffTime, 'dropoff');
    const detailPickup = $('[data-detail-date-type="pickup"] [data-detail-date-label]'), detailDropoff = $('[data-detail-date-type="dropoff"] [data-detail-date-label]');
    if (detailPickup) detailPickup.textContent = $('#pickup-date').value ? format($('#pickup-date').value, pickupTime, 'pickup') : (language === 'en' ? 'Select pick-up date and time' : 'Alış tarih ve saati seç');
    if (detailDropoff) detailDropoff.textContent = $('#dropoff-date').value ? format($('#dropoff-date').value, dropoffTime, 'dropoff') : (language === 'en' ? 'Select return date and time' : 'Teslim tarih ve saati seç');
    $('#vehicle-detail-page')?.updateBookingSummary?.();
    updateDetailStatus(selectedDetailCar());
  }
  // Start editing the selected pickup or return field.
  ['#pickup-trigger', '#dropoff-trigger'].forEach((selector) => $(selector).addEventListener('click', (event) => {
    const zone = dateRangeZone(), chosen = selector === '#pickup-trigger' ? $('#pickup-date').value : $('#dropoff-date').value || $('#pickup-date').value; calendarMonth = chosen ? monthStart(new Date(`${chosen}T12:00:00`)) : monthStart(new Date(`${zonedDateKey(Date.now(), zone)}T12:00:00`)); const popup = $('#date-range-picker'); popup.hidden = false; renderDatePicker();
    const panelRect = $('#search-panel').getBoundingClientRect(), fieldRect = event.currentTarget.closest('.booking-field').getBoundingClientRect(), mobile = compactHeader.matches;
    if (mobile) { popup.style.position = 'fixed'; popup.style.transform = 'none'; popup.style.right = 'auto'; const left = Math.max(10, Math.min(fieldRect.left + fieldRect.width / 2 - popup.offsetWidth / 2, window.innerWidth - popup.offsetWidth - 10)); const top = Math.min(fieldRect.bottom + 8, window.innerHeight - Math.min(popup.offsetHeight, window.innerHeight - 20) - 10); popup.style.left = `${left}px`; popup.style.top = `${Math.max(10, top)}px`; popup.style.maxHeight = `calc(100vh - ${Math.max(10, top) + 10}px)`; }
    else { popup.style.position = 'absolute'; popup.style.transform = 'none'; popup.style.right = 'auto'; popup.style.maxHeight = 'calc(100vh - 24px)'; const left = Math.max(0, Math.min(fieldRect.left + fieldRect.width / 2 - popup.offsetWidth / 2 - panelRect.left, panelRect.width - popup.offsetWidth)); popup.style.left = `${left}px`; popup.style.top = `${fieldRect.bottom - panelRect.top + 10}px`; }
  }));
  // Handle month changes, day selection and confirmation inside one date picker.
  $('#date-range-picker').addEventListener('click', (event) => {
    event.stopPropagation(); const wheelItem = event.target.closest('.time-wheel-item');
    if (wheelItem && !wheelItem.disabled) { const wheel = wheelItem.closest('.time-wheel'); setWheelTime(wheel.dataset.time, wheel.dataset.part, wheelItem.dataset.value, wheelItem.dataset.minute); renderDatePicker(); return; }
    const nav = event.target.closest('.calendar-nav'); if (nav && !nav.disabled) { calendarMonth = addMonths(calendarMonth, nav.classList.contains('next') ? 1 : -1); renderDatePicker(); return; }
    const day = event.target.closest('[data-date]');
    if (day && !day.disabled) {
      const value = day.dataset.date;
      const type = !$('#pickup-date').value || $('#dropoff-date').value || value < $('#pickup-date').value ? 'pickup' : 'dropoff';
      if (type === 'pickup') {
        if (setDefaultTimeForDate(type, value) === false) return;
        $('#pickup-date').value = value;
        $('#dropoff-date').value = '';
      } else {
        $('#dropoff-date').value = value;
        setDefaultTimeForDate(type, value);
      }
      updateDateTriggers();
      renderDatePicker();
      return;
    }
    if (event.target.closest('.calendar-clear')) { $('#pickup-date').value = ''; $('#dropoff-date').value = ''; pickupTime = '12:30'; dropoffTime = '12:30'; updateDateTriggers(); renderDatePicker(); return; }
    const apply = event.target.closest('.calendar-apply');
    if (apply && !apply.disabled) {
      renderDatePicker();
      if ($('.calendar-apply').disabled) return;
      $('#date-range-picker').hidden = true;
    }
  });
  document.addEventListener('click', (event) => { if (!event.target.closest('#date-range-picker') && !event.target.closest('.date-trigger')) $('#date-range-picker').hidden = true; });
  updateDateTriggers();
  // Build the display name from the signed-in customer's profile.
  const profileName = () => [user.ad, user.soyad].filter(Boolean).join(' ') || user.name || '';
  // Update the name and identity details shown in the profile.
  const renderProfileIdentity = () => {
    const name = profileName().trim() || user.email.split('@')[0];
    const initials = name.split(/\s+/).slice(0, 2).map((part) => Array.from(part)[0]).join('');
    $('#profile-menu-name').textContent = name;
    $('#profile-menu-email').textContent = user.email;
    $$('.profile-initials').forEach((avatar) => { avatar.textContent = initials.toLocaleUpperCase(language === 'en' ? 'en-GB' : 'tr-TR'); });
  };
  // Populate the account controls and load the fleet, favorites, campaigns and rental data.
  async function load() {
    renderCars(); renderFavorites(); renderCampaigns(); renderRentals();
    const displayName = user.ad || user.email.split('@')[0];
    const greeting = $('#member-greeting');
    if (greeting) greeting.textContent = `${language === 'en' ? 'Hello' : 'Merhaba'}, ${displayName}`;
    renderProfileIdentity();
    $('#profile-form [name="name"]').value = profileName();
    $('#profile-form [name="phone"]').value = user.telefon || user.phone || '';
    $('#profile-form [name="email"]').value = user.email;
    const cachedVehicles = readVehicleCache();
    if (cachedVehicles.length) {
      cars = cachedVehicles;
      mapCars = cachedVehicles.map((car) => ({ ...car }));
      vehicleApiReached = true;
      carsLoading = false;
      renderCars();
      renderFavorites();
      if (searchView === 'map') renderMap();
    }
    // These panels do not depend on the vehicle catalogue.
    // Fetch campaigns independently so they can appear before the fleet request finishes.
    const campaignTask = api('/api/kampanyalar').catch(() => null).then(data => {
      campaignsFailed = data == null;
      campaigns = collection(data, 'campaigns', 'kampanyalar');
      campaignsLoading = false;
      renderCampaigns();
    });
    const rentalTask = api(`/api/kiralamalar?email=${encodeURIComponent(user.email)}`).catch(() => null).then(data => {
      rentalsFailed = data == null;
      rentals = collection(data, 'rentals', 'kiralamalar');
      rentalsLoading = false;
      renderRentals();
    });
    const [carData, completeCarData, popularData] = await Promise.all([
      api('/api/araclar').catch(() => null), api('/api/katalog').catch(() => null), api('/api/populer-araclar').catch(() => null),
      refreshAvailability(),
    ]);
    const inventory = new Map();
    vehicleApiReached = carData !== null || completeCarData !== null || popularData !== null;
    collection(completeCarData, 'vehicles', 'cars', 'araclar').forEach((car) => { const id = car.id ?? car.arac_id ?? car.aracId ?? car.carId ?? car.car_id; if (id != null) inventory.set(String(id), { ...car, id }); });
    collection(carData, 'vehicles', 'cars', 'araclar').forEach((car) => { const id = car.id ?? car.arac_id ?? car.aracId ?? car.carId ?? car.car_id; if (id != null) inventory.set(String(id), { ...(inventory.get(String(id)) || {}), ...car, id }); });
    if (!inventory.size) collection(popularData, 'vehicles', 'cars', 'araclar', 'popular', 'populer').forEach((car) => { const id = car.id ?? car.arac_id ?? car.aracId ?? car.carId ?? car.car_id; if (id != null) inventory.set(String(id), { ...car, id }); });
    const popularById = new Map(collection(popularData, 'vehicles', 'cars', 'araclar', 'popular', 'populer').map((car) => [String(car.id ?? car.arac_id ?? car.aracId ?? car.carId ?? car.car_id), car]));
    cars = [...inventory.values()].map((car) => {
      const popular = popularById.get(String(car.id ?? car.arac_id ?? car.aracId ?? car.carId ?? car.car_id)) || {};
      return { ...popular, ...car, rentalCount: Number(car.kiralama_sayisi ?? car.rentalCount ?? popular.kiralama_sayisi ?? popular.rentalCount ?? popular.rental_count ?? 0) || 0 };
    });
    mapCars = cars.map((car) => ({ ...car }));
    if (!cars.length && !vehicleApiReached && cachedVehicles.length) {
      cars = cachedVehicles;
      mapCars = cachedVehicles.map((car) => ({ ...car }));
      vehicleApiReached = true;
    }
    if (vehicleApiReached && cars.length) writeVehicleCache(cars);
    carsLoading = false;
    updatePricePlaceholders();
    renderCars(); renderFavorites(); renderRentals();
    if (searchView === 'map') renderMap($('#map-search').value, Boolean(memberLeafletMap));
    await Promise.all([campaignTask, rentalTask]);
    const requestedView = new URLSearchParams(location.search).get('view');

    if (requestedView && requestedView !== 'profile') {
      const cleanUrl = new URL(location.href);
      const rentalId = cleanUrl.searchParams.get('focusRentalId');
      if (requestedView === 'rentals' && rentalId) {
        const rental = $$('#view-rentals [data-rental-id]').find(card => card.dataset.rentalId === rentalId);
        rental?.scrollIntoView({ block: 'center' });
        cleanUrl.searchParams.delete('focusRentalId');
      }
      if (requestedView === 'contact') cleanUrl.searchParams.delete('view');
      if (requestedView === 'contact') cleanUrl.hash = 'member-contact-details';
      history.replaceState(history.state, '', `${cleanUrl.pathname}${cleanUrl.search}${cleanUrl.hash}`);
      if (requestedView === 'contact') $('#member-contact-details').scrollIntoView();
    }
    const returnParams = new URLSearchParams(location.search), returnCarId = Number(returnParams.get('returnCarId'));
    if (returnCarId) {
      const returnCar = cars.find((item) => Number(item.id ?? item.arac_id) === returnCarId);
      if (returnCar) {
        const zone = vehicleTimeZone(returnCar), pickup = new Date(returnParams.get('pickupAt')), returned = new Date(returnParams.get('returnAt'));
        if (Number.isFinite(pickup.getTime()) && Number.isFinite(returned.getTime())) {
          const pickupParts = zonedParts(pickup.getTime(), zone), returnParts = zonedParts(returned.getTime(), zone);
          $('#pickup-date').value = zonedDateKey(pickup.getTime(), zone); $('#dropoff-date').value = zonedDateKey(returned.getTime(), zone);
          pickupTime = `${String(pickupParts.hour).padStart(2, '0')}:${String(pickupParts.minute).padStart(2, '0')}`;
          dropoffTime = `${String(returnParts.hour).padStart(2, '0')}:${String(returnParts.minute).padStart(2, '0')}`;
          updateDateTriggers();
        }
        openVehicleDetails(returnCar);
      }
    }
  }
  const profileUrl = new URL($('#profile-menu-toggle').href);
  const apiParameter = new URLSearchParams(location.search).get('api');
  if (apiParameter) profileUrl.searchParams.set('api', apiParameter);
  $('#profile-menu-toggle').href = profileUrl.href;
  const initialView = $('.member-view.active')?.id.slice('view-'.length) || 'vehicles';
  const isProfilePage = initialView === 'profile';
  // Open the requested member section and keep its navigation state in sync.
  $$('.member-nav').forEach((button) => button.addEventListener('click', () => {
    const view = button.dataset.view;
    const leavingProfile = $('#view-profile').classList.contains('active');
    const url = new URL(location.href);
    url.searchParams.set('view', view);
    url.searchParams.delete('focusRentalId');
    url.hash = '';
    if (leavingProfile) history.pushState(history.state, '', url);
    else history.replaceState(history.state, '', url);
    activeView(view);
    if (view === 'rentals') refreshRentals();
  }));
  const profileLinks = $$('.profile-sidebar-nav [data-profile-panel]');
  let profileGuideRequested = false;
  // Load the rental instructions inside the profile and report any loading problem.
  const loadProfileGuide = async () => {
    if (profileGuideRequested) return;
    profileGuideRequested = true;
    const status = $('#profile-guide-status');
    const retryButton = $('#profile-guide-retry');
    // Show the guide's current loading state in the selected language.
    const setStatus = (tr, en) => {
      status.dataset.tr = tr;
      status.dataset.en = en;
      status.textContent = status.dataset[language];
    };
    setStatus('Rehber yükleniyor…', 'Loading the guide…');
    retryButton.hidden = true;
    try {
      const response = await fetch('./kiralama-rehberi.html?v=4');
      if (!response.ok) throw new Error('Guide request failed');
      const guidePage = new DOMParser().parseFromString(await response.text(), 'text/html');
      const guideContent = guidePage.querySelector('.guide-content');
      if (!guideContent) throw new Error('Guide content missing');
      const content = document.importNode(guideContent, true);
      window.JetRentRentalGuide.setLanguage(content, language);
      window.JetRentRentalGuide.initialize(content);
      $('#profile-guide-content').append(content);
      status.hidden = true;
    } catch {
      profileGuideRequested = false;
      setStatus('Rehber yüklenemedi.', 'The guide could not be loaded.');
      retryButton.hidden = false;
    }
  };
  // Display the profile subsection selected in the menu.
  const syncProfilePanel = () => {
    const selectedLink = profileLinks.find(link => link.hash === location.hash) || profileLinks[0];
    profileLinks.forEach((link) => {
      const selected = selectedLink === link;
      document.getElementById(link.dataset.profilePanel).hidden = !selected;
      if (selected) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    });
    if (selectedLink.hash === '#kiralama-rehberi') void loadProfileGuide();
  };
  if (isProfilePage) {
    const drawer = $('#profile-menu-drawer');
    const menuTrigger = $('#profile-menu-trigger');
    const menu = $('#profile-menu-body');
    const sidebar = menu.parentElement;
    // Reposition the profile menu when the available space changes.
    const syncMenuPlacement = () => {
      if (!compactHeader.matches && drawer.open) drawer.close();
      (compactHeader.matches ? drawer : sidebar).append(menu);
    };
    syncMenuPlacement();
    compactHeader.addEventListener('change', syncMenuPlacement);
    // Open the profile menu in the compact layout.
    menuTrigger.addEventListener('click', () => {
      drawer.showModal();
      menuTrigger.setAttribute('aria-expanded', 'true');
    });
    drawer.addEventListener('close', () => {
      menuTrigger.setAttribute('aria-expanded', String(drawer.open));
    });
    drawer.addEventListener('click', (event) => {
      if (event.target === drawer && event.clientX < drawer.getBoundingClientRect().left) drawer.close();
    });
    // Show the requested profile section after a menu selection.
    profileLinks.forEach(link => link.addEventListener('click', () => {
      if (drawer.open) drawer.close();
    }));
    $('#profile-guide-retry').addEventListener('click', loadProfileGuide);
    syncProfilePanel();
    window.addEventListener('hashchange', syncProfilePanel);
    // The header can leave the profile without rebuilding the entire member page.
    window.addEventListener('popstate', () => {
      const view = new URLSearchParams(location.search).get('view');
      const panel = document.getElementById('view-' + view);
      if (!panel?.classList.contains('member-view') || panel.classList.contains('active')) return;
      activeView(view, false);
      if (view === 'profile') syncProfilePanel();
      if (view === 'rentals') refreshRentals();
    });
  }
  ['#pickup-date', '#dropoff-date'].forEach((selector) => { $(selector).min = dateValue(today); $(selector).max = dateValue(maxDate); });
  const cityOptions = $('#city-options'), citySearch = $('#city-search');
  const turkeyFilter = $('#country-turkey'), kktcFilter = $('#country-kktc');
  // Filter the list of cities using the text in the search field.
  const renderCityOptions = (query = '') => {
    const matches = cityNames(turkeyFilter.checked, kktcFilter.checked, query);
    cityOptions.innerHTML = matches.length ? matches.map((city) => `<button type="button" class="city-option" data-city="${safe(city)}">${safe(city)}, ${isKktcCity(city) ? (language === 'en' ? 'TRNC' : 'KKTC') : language === 'en' ? 'Turkey' : 'Türkiye'}</button>`).join('') : `<div class="city-no-results">${language === 'en' ? 'No matching city' : 'Eşleşen şehir bulunamadı'}</div>`;
  };
  // Keep city choices consistent with the selected country.
  const syncCityCountry = () => {
    const selected = citySearch.value.trim();
    const selectedCountryDisabled = selected && !cityNames(turkeyFilter.checked, kktcFilter.checked, selected).length;
    citySearch.disabled = !turkeyFilter.checked && !kktcFilter.checked;
    if (selectedCountryDisabled || citySearch.disabled) {
      delete citySearch.dataset.city;
      citySearch.value = '';
      $('#map-search').value = '';
      selectedCityOverview = false;
      updateMobileSearchSummary();
    }
    if (!cityOptions.hidden) renderCityOptions(citySearch.value);
  };
  [turkeyFilter, kktcFilter].forEach((input) => input.addEventListener('change', syncCityCountry));
  // Open the location suggestions for the current search.
  const openCityOptions = () => { renderCityOptions(citySearch.dataset.city || citySearch.value); cityOptions.hidden = false; };
  citySearch.addEventListener('focus', openCityOptions);
  // Narrow city suggestions as the customer edits the search.
  citySearch.addEventListener('click', () => { if (cityOptions.hidden) openCityOptions(); });
  citySearch.addEventListener('input', () => { delete citySearch.dataset.city; renderCityOptions(citySearch.value); cityOptions.hidden = false; if ($('#view-favorites').classList.contains('active')) renderFavorites(); });
  cityOptions.addEventListener('click', (event) => { const option = event.target.closest('[data-city]'); if (!option) return; citySearch.dataset.city = option.dataset.city; citySearch.value = option.dataset.city; cityOptions.hidden = true; if ($('#view-favorites').classList.contains('active')) renderFavorites(); });
  document.addEventListener('click', (event) => { if (!event.target.closest('#city-search') && !event.target.closest('#city-options')) cityOptions.hidden = true; });
  // Apply the selected city and date range to the current results.
  $('#search-cars').addEventListener('click', () => { searchDates = readDateRange(); $('#date-range-picker').hidden = true; expandedSearchViews.delete(searchView); updateMobileSearchSummary(); syncMobileSearch(); selectedCityOverview = Boolean(citySearch.value.trim()); $('#map-search').value = citySearch.value; renderCars(); if ($('#view-favorites').classList.contains('active')) renderFavorites(); renderMap(citySearch.value); });
  // Clear the submitted search so the full list can be shown again.
  $('#clear-search').addEventListener('click', () => { searchDates = null; delete citySearch.dataset.city; citySearch.value = ''; selectedCityOverview = false; $('#map-search').value = ''; $('#pickup-date').value = ''; $('#dropoff-date').value = ''; pickupTime = '12:30'; dropoffTime = '12:30'; $('#date-range-picker').hidden = true; $('#favorites-sort').value = 'saved_desc'; syncFavoritesSortControl(); $$('.favorite-status-filter').forEach((item) => item.classList.toggle('active', item.dataset.favoriteStatus === 'all')); updateDateTriggers(); renderCars(); renderMap(); if ($('#view-favorites').classList.contains('active')) renderFavorites(); });
  const sortSelect = $('#vehicle-sort'), sortTrigger = $('#sort-trigger'), sortOptions = $('#sort-options'), sortCurrent = $('#sort-current');
  sortSelect.querySelector('option[value="default"]')?.remove();
  sortSelect.value = 'date_desc';
  // Show which vehicle ordering is active.
  function syncSortControl() {
    if (!sortSelect || !sortTrigger || !sortOptions || !sortCurrent) return;
    const selected = sortSelect.value;
    const selectedOption = sortSelect.selectedOptions[0];
    sortCurrent.textContent = selectedOption?.textContent || '';
    sortOptions.innerHTML = [...sortSelect.options].map((option) => `<button type="button" class="sort-option${option.value === selected ? ' selected' : ''}" role="option" aria-selected="${option.value === selected}" data-sort-value="${safe(option.value)}">${safe(option.textContent)}</button>`).join('');
  }
  sortSelect.addEventListener('change', () => { syncSortControl(); renderCars(); });
  // Toggle the vehicle sorting menu without applying a new order yet.
  sortTrigger.addEventListener('click', () => {
    const opening = sortOptions.hidden;
    sortOptions.hidden = !opening;
    sortTrigger.setAttribute('aria-expanded', String(opening));
  });
  // Use the selected ordering for the current vehicle list.
  sortOptions.addEventListener('click', (event) => {
    const option = event.target.closest('[data-sort-value]');
    if (!option) return;
    sortSelect.value = option.dataset.sortValue;
    sortSelect.dispatchEvent(new Event('change', { bubbles: true }));
    sortOptions.hidden = true;
    sortTrigger.setAttribute('aria-expanded', 'false');
  });
  document.addEventListener('click', (event) => {
    if (!event.target.closest('.sort-dropdown')) {
      sortOptions.hidden = true;
      sortTrigger.setAttribute('aria-expanded', 'false');
    }
  });
  // Update the price fields to match the currency selection.
  const updatePricePlaceholders = () => {
    const min = language === 'en' ? 'Min Price' : 'Min Fiyat', max = language === 'en' ? 'Max Price' : 'Max Fiyat';
    $('#min-hourly-price').placeholder = min; $('#max-hourly-price').placeholder = max;
    $('#min-daily-price').placeholder = min; $('#max-daily-price').placeholder = max;
  };
  const transmissionSelect = $('#transmission-filter');
  const transmissionDropdown = document.createElement('div');
  transmissionDropdown.className = 'filter-searchable transmission-filter-dropdown';
  const transmissionTrigger = document.createElement('button');
  transmissionTrigger.type = 'button';
  transmissionTrigger.id = 'transmission-filter-trigger';
  transmissionTrigger.className = 'transmission-filter-trigger';
  transmissionTrigger.setAttribute('aria-haspopup', 'listbox');
  transmissionTrigger.setAttribute('aria-expanded', 'false');
  transmissionTrigger.innerHTML = '<span class="transmission-filter-value"></span>';
  const transmissionOptions = document.createElement('div');
  transmissionOptions.className = 'filter-options transmission-filter-options';
  transmissionOptions.id = 'transmission-filter-options';
  transmissionOptions.setAttribute('role', 'listbox');
  transmissionOptions.hidden = true;
  transmissionDropdown.append(transmissionTrigger, transmissionOptions);
  transmissionSelect.before(transmissionDropdown);
  transmissionSelect.hidden = true;
  transmissionSelect.tabIndex = -1;
  transmissionSelect.setAttribute('aria-hidden', 'true');
  $('label[for="transmission-filter"]')?.setAttribute('for', 'transmission-filter-trigger');
  // Match the visible transmission text with the stored filter value.
  const syncTransmissionDropdown = () => {
    const selected = transmissionSelect.selectedOptions[0];
    transmissionDropdown.querySelector('.transmission-filter-value').textContent = selected?.textContent || '';
    // Build the custom transmission options from the underlying select field.
    transmissionOptions.replaceChildren(...[...transmissionSelect.options].map((option) => {
      const item = document.createElement('button');
      item.type = 'button';
      item.className = `filter-option${option.selected ? ' selected' : ''}`;
      item.setAttribute('role', 'option');
      item.setAttribute('aria-selected', String(option.selected));
      item.dataset.value = option.value;
      item.textContent = option.textContent;
      item.addEventListener('click', () => {
        transmissionSelect.value = option.value;
        transmissionSelect.dispatchEvent(new Event('change', { bubbles: true }));
        transmissionOptions.hidden = true;
        transmissionTrigger.setAttribute('aria-expanded', 'false');
      });
      return item;
    }));
  };
  // Open the transmission choices next to the active filter.
  transmissionTrigger.addEventListener('click', () => {
    transmissionOptions.hidden = !transmissionOptions.hidden;
    transmissionTrigger.setAttribute('aria-expanded', String(!transmissionOptions.hidden));
  });
  transmissionSelect.addEventListener('change', syncTransmissionDropdown);
  document.addEventListener('click', (event) => {
    if (!transmissionDropdown.contains(event.target)) {
      transmissionOptions.hidden = true;
      transmissionTrigger.setAttribute('aria-expanded', 'false');
    }
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !transmissionOptions.hidden) {
      transmissionOptions.hidden = true;
      transmissionTrigger.setAttribute('aria-expanded', 'false');
      transmissionTrigger.focus();
    }
  });
  syncTransmissionDropdown();
  updatePricePlaceholders();
  // Read the selected filters together and update the matching results.
  $('#apply-filters').addEventListener('click', () => {
    // Parse a price filter without treating an empty field as a price limit.
    const readPrice = (selector) => { const value = $(selector).value.trim(); return value === '' ? '' : String(numericPrice(value)); };
    const ranges = [['#min-hourly-price', '#max-hourly-price'], ['#min-daily-price', '#max-daily-price']].map(([minSelector, maxSelector]) => [readPrice(minSelector), readPrice(maxSelector)]);
    if (ranges.some(([min, max]) => min !== '' && max !== '' && Number(min) > Number(max))) {
      const message = language === 'en' ? 'Minimum price cannot exceed maximum price.' : 'En az fiyat, en fazla fiyattan büyük olamaz.';
      if (compactHeader.matches && filterToggle.getAttribute('aria-expanded') === 'true') {
        showMessage(filterError, message, 'warning');
      } else toast(message, 'warning');
      return;
    }
    activeFilters = {
      turkey: turkeyFilter.checked, kktc: kktcFilter.checked,
      brand: $('#brand-filter').value, model: $('#model-filter').value,
      transmission: $('#transmission-filter').value,
      hourlyMin: ranges[0][0], hourlyMax: ranges[0][1],
      dailyMin: ranges[1][0], dailyMax: ranges[1][1],
      currencies: $$('.currency-check input:checked').map((input) => input.value),
    };
    currencyFilterApplied = true;
    renderCars();
    if ($('#view-map').classList.contains('active')) {
      mapCarIndex = 0;
      renderMap($('#map-search').value);
    }
    if (compactHeader.matches && filterToggle.getAttribute('aria-expanded') === 'true') {
      setFilterExpanded(false);
      filterToggle.focus();
      filterToggle.scrollIntoView({ block: 'nearest' });
    }
  });
  // Limit the list to the chosen availability state.
  $$('.availability-filter').forEach((button) => button.addEventListener('click', () => { selectedAvailability = button.dataset.availability; $$('.availability-filter').forEach((item) => item.classList.toggle('active', item === button)); renderCars(); }));
  // Reset vehicle filters and their dependent choices.
  $('#clear-filters').addEventListener('click', () => {
    filterError.hidden = true;
    selectedAvailability = 'all';
    currencyFilterApplied = false;
    turkeyFilter.checked = true; kktcFilter.checked = true;
    syncCityCountry();
    $('#brand-filter').value = ''; $('#model-filter').value = '';
    $('#brand-options').hidden = true; $('#model-options').hidden = true;
    syncModelFilterState();
    $('#transmission-filter').value = 'all';
    syncTransmissionDropdown();
    ['#min-hourly-price', '#max-hourly-price', '#min-daily-price', '#max-daily-price'].forEach((selector) => { $(selector).value = ''; });
    $$('.currency-check input').forEach((input) => { input.checked = true; });
    $('#vehicle-sort').value = 'date_desc';
    syncSortControl();
    activeFilters = { turkey: true, kktc: true, brand: '', model: '', transmission: 'all', hourlyMin: '', hourlyMax: '', dailyMin: '', dailyMax: '', currencies: ['TRY', 'USD', 'EUR', 'GBP'] };
    $$('.availability-filter').forEach((button) => button.classList.toggle('active', button.dataset.availability === 'all'));
    renderCars();
    if ($('#view-map').classList.contains('active')) {
      mapCarIndex = 0;
      renderMap($('#map-search').value);
    }
  });
  // Switch between card and list layouts without changing the selected vehicles.
  $$('.view-mode').forEach((button) => button.addEventListener('click', () => {
    $$('.view-mode').forEach((item) => item.classList.toggle('active', item === button));
    $('#vehicle-grid').classList.toggle('list-layout', button.dataset.layout === 'list');
  }));
  $('#map-search').addEventListener('input', (event) => renderMap(event.target.value));
  // Filter map markers independently of the vehicle grid.
  $$('.map-availability-filter').forEach((button) => button.addEventListener('click', () => {
    mapAvailabilityFilter = button.dataset.mapStatus;
    $$('.map-availability-filter').forEach((item) => item.classList.toggle('active', item === button));
    mapCarIndex = 0;
    renderMap($('#map-search').value);
  }));
  // Request permission to show the customer's position on the map.
  $('#map-locate-me').addEventListener('click', () => {
    const button = $('#map-locate-me');
    if (!window.isSecureContext) {
      toast(language === 'en'
        ? 'Open JetRent over HTTPS to use your location.'
        : 'Konumunu görmek için JetRent’i HTTPS adresinden aç.');
      return;
    }
    if (!navigator.geolocation) { toast(language === 'en' ? 'Location is unavailable in this browser.' : 'Konum özelliği kullanılamıyor.', 'warning'); return; }
    button.disabled = true;
    button.setAttribute('aria-busy', 'true');
    // Restore the location button when the position request finishes.
    const finish = () => {
      button.disabled = false;
      button.removeAttribute('aria-busy');
    };
    navigator.geolocation.getCurrentPosition((position) => {
      finish();
      const point = [position.coords.latitude, position.coords.longitude];
      if (!memberLeafletMap || !window.L) return;
      memberLeafletMap.closePopup();
      if (memberUserMarker) memberUserMarker.remove();
      memberUserMarker = L.circleMarker(point, { radius: 9, color: '#ffffff', weight: 3, fillColor: '#1683ff', fillOpacity: 1, interactive: false }).addTo(memberLeafletMap);
      memberLeafletMap.setView(point, 14, { animate: false });
      requestAnimationFrame(() => memberLeafletMap?.invalidateSize({ pan: false }));
    }, (error) => {
      finish();
      if (error.code === 1) {
        toast(language === 'en' ? 'Allow location access for JetRent in your browser settings.' : 'Tarayıcının site ayarlarında JetRent için konum iznini aç.', 'warning');
      } else if (error.code === 3) {
        toast(language === 'en' ? 'Location took too long. Try again.' : 'Konum zamanında alınamadı. Tekrar dene.', 'warning');
      } else {
        toast(language === 'en' ? 'Location is unavailable. Check whether your device’s location is on.' : 'Konum alınamadı. Cihazının konum servisinin açık olduğunu kontrol et.', 'warning');
      }
    }, { enableHighAccuracy: false, maximumAge: 30000, timeout: 12000 });
  });
  // Route clicks from dynamically created cards, map controls and detail panels.
  document.addEventListener('click', async (event) => {
    const hintPopover = $('#vehicle-detail-page [data-detail-hint-popover]'), hintButton = event.target.closest('[data-detail-hint]');
    if (hintButton && hintPopover) {
      const hint = hintButton.dataset.detailHint, hintMessages = {
        fuel: language === 'en' ? 'Shows the correct fuel for the vehicle. You are responsible for costs caused by using the wrong fuel.' : 'Araca hangi yak\u0131t\u0131 alman\u0131z gerekti\u011fini g\u00f6sterir. Yanl\u0131\u015f yak\u0131t kullan\u0131m\u0131ndan do\u011fan masraflar sizden tahsil edilir.',
        transmission: language === 'en' ? 'Shows the vehicle transmission type.' : 'Arac\u0131n vites tipini g\u00f6sterir.',
        insurance: language === 'en' ? 'Damage outside the insurance coverage may be charged to the renter. Please review the rental terms before booking.' : 'Kasko kapsamı dışında kalan hasarlar kiracıya yansıtılabilir. Rezervasyon öncesinde kiralama koşullarını inceleyin.',
        provision: language === 'en' ? 'If no extra charges occur, the deposit is refunded within 7 days. Any extra charges are deducted from the deposit.' : 'Ek \u00fccret \u00e7\u0131kmamas\u0131 durumunda provizyon 7 g\u00fcn i\u00e7inde iade edilir. Ek \u00fccretler varsa tutar provizyondan d\u00fc\u015f\u00fcl\u00fcr.',
        extraFee: language === 'en' ? 'Not included in the current price. Extra charges apply if you return the car late or exceed the mileage limit.' : 'G\u00fcncel fiyata dahil de\u011fildir. Arac\u0131 ge\u00e7 teslim etmeniz veya KM s\u0131n\u0131r\u0131n\u0131 a\u015fman\u0131z halinde ek \u00fccret uygulan\u0131r.',
      };
      if (!hintPopover.hidden && hintPopover.dataset.activeHint === hint) { hintPopover.hidden = true; delete hintPopover.dataset.activeHint; }
      else {
        hintPopover.textContent = hintMessages[hint] || ''; hintPopover.dataset.activeHint = hint; hintPopover.hidden = false;
        const rect = hintButton.getBoundingClientRect(), width = Math.min(330, window.innerWidth - 24);
        hintPopover.style.position = 'fixed'; hintPopover.style.width = `${width}px`; hintPopover.style.right = 'auto'; hintPopover.style.bottom = 'auto';
        hintPopover.style.left = `${Math.max(12, Math.min(rect.left + rect.width / 2 - width / 2, window.innerWidth - width - 12))}px`;
        const height = hintPopover.getBoundingClientRect().height;
        hintPopover.style.top = `${Math.max(8, rect.top - height - 9)}px`;
      }
      return;
    }
    if (hintPopover && !hintPopover.hidden && !event.target.closest('[data-detail-hint-popover]')) { hintPopover.hidden = true; delete hintPopover.dataset.activeHint; }
    // Toggle the charge breakdown without closing vehicle details.
    const summaryToggle = event.target.closest('[data-summary-toggle]');
    if (summaryToggle) {
      setSummaryOpen(summaryToggle, summaryToggle.getAttribute('aria-expanded') !== 'true');
      return;
    }
    // Check the proposed booking before handing the selected vehicle to checkout.
    const detailPayment = event.target.closest('[data-detail-payment]');
    if (detailPayment) {
      const page = $('#vehicle-detail-page'), car = cars.find((item) => Number(item.id ?? item.arac_id) === Number(page.dataset.detailCarId));
      if (!$('#pickup-date').value || !$('#dropoff-date').value) { toast(language === 'en' ? 'Choose pick-up and return dates first.' : '\u00d6nce al\u0131\u015f ve teslim tarihlerini se\u00e7in.', 'warning'); return; }
      const zone = vehicleTimeZone(car), pickup = new Date(zonedWallEpoch($('#pickup-date').value, pickupTime, zone)), returned = new Date(zonedWallEpoch($('#dropoff-date').value, dropoffTime, zone));
      const hours = (returned - pickup) / 3600000;
      if (!Number.isFinite(hours) || hours * 60 < MIN_RENTAL_MINUTES) { toast(language === 'en' ? 'Minimum rental duration is 6 hours.' : 'En az kiralama s\u00fcresi 6 saattir.', 'warning'); return; }
      if (!car || !user?.email) { toast(language === 'en' ? 'Sign in to continue.' : 'Devam etmek i\u00e7in giri\u015f yap\u0131n.', 'warning'); return; }
      if (rentalIntervalConflicts(car, pickup.getTime(), returned.getTime())) { detailPayment.disabled = true; toast(language === 'en' ? 'This vehicle is unavailable during the selected period.' : 'Araç seçtiğiniz tarih ve saatlerde dolu. Lütfen başka zaman seçin.', 'warning'); return; }
      detailPayment.disabled = true;
      try {
        // Fetch recent bookings to detect conflicts that appeared while the detail page was open.
        const freshRentalData = await api(`/api/kiralamalar?email=${encodeURIComponent(user.email)}`).catch(() => null);
        const userRentals = freshRentalData == null ? rentals : collection(freshRentalData, 'rentals', 'kiralamalar');
        if (window.JetRentRentalStatus.findOverlappingRental(userRentals, pickup.getTime(), returned.getTime())) {
          toast(language === 'en'
            ? 'You already have a rental during these dates. You cannot rent a different car for the same period.'
            : 'Bu tarih aralığında aktif bir kiralamanız var. Aynı zaman diliminde farklı bir araç kiralayamazsınız.', 'warning');
          return;
        }
        const summary = page.querySelector('.vehicle-detail-payment-details');
        const paymentDraft = {
          rental: {
            // Keep the vehicle identity and displayed terms together in the checkout draft.
            carId: car.id ?? car.arac_id, marka: car.marka || car.brand || '', model: car.model || '', plaka: car.plaka || car.plate || '',
            pickupAt: pickup.toISOString(), returnAt: returned.toISOString(), days: hours / 24, hours, minutes: Math.ceil(hours * 60),
            rentalStartAt: pickup.getTime(), rentalEndAt: returned.getTime(), timeZone: zone, kmLimit: rentalMileageForMinutes(car, Math.ceil(hours * 60)),
          },
          payment: {
            charge: Number(summary?.dataset.charge || 0), serviceFee: Number(summary?.dataset.service || 0),
            provision: Number(summary?.dataset.provision || 0), total: Number(summary?.dataset.total || 0),
            currency: car.para_birimi || car.currency || 'TRY',
          },
          userEmail: user.email,
          userName: [user.ad, user.soyad].filter(Boolean).join(' ') || user.name || user.email,
          photo: carPhotos(car)[0] || photo(car),
        };
        sessionStorage.setItem('jetrent_web_payment_draft', JSON.stringify(paymentDraft));
        const returnQuery = new URLSearchParams({ api: API, returnCarId: String(paymentDraft.rental.carId), pickupAt: paymentDraft.rental.pickupAt, returnAt: paymentDraft.rental.returnAt });
        location.href = `./payment.html?${returnQuery.toString()}`;
      } catch (error) { toast(error.message || (language === 'en' ? 'Could not open checkout.' : '\u00d6deme sayfas\u0131 a\u00e7\u0131lamad\u0131.'), 'error'); }
      finally { detailPayment.disabled = false; }
      return;
    }
    
    // Open the calendar for the requested end of the rental period.
    const detailDate = event.target.closest('[data-detail-date-type]');
    if (detailDate) { event.stopPropagation(); showDetailDatePicker(detailDate.dataset.detailDateType, detailDate); return; }
    const chooseDetailDates = event.target.closest('[data-detail-choose-dates]');
    if (chooseDetailDates) {
      const panel = $('#vehicle-detail-booking-panel');
      panel.hidden = !panel.hidden;
      chooseDetailDates.setAttribute('aria-expanded', String(!panel.hidden));
      if (panel.hidden) {
        $('#date-range-picker').hidden = true;
        setSummaryOpen(panel.querySelector('[data-summary-toggle]'), false);
      }
      return;
    }
    // Restore the original page when leaving details, including through browser history.
    const closeDetail = event.target.closest('[data-close-detail]');
    if (closeDetail) { if (history.state?.jetrentVehicleDetail) history.back(); else closeVehicleDetailsToOrigin(); return; }
    // Open the full photo viewer only for clicks on the main image or its viewer control.
    const detailHero = event.target.closest('[data-detail-hero]');
    if (detailHero && (!event.target.closest('button') || event.target.closest('.vehicle-detail-photo-expand'))) {
      const page = $('#vehicle-detail-page'), images = JSON.parse(page.dataset.detailGallery || '[]');
      if (!images.length) return;
      const viewer = document.createElement('div'); viewer.className = 'vehicle-photo-viewer'; viewer.tabIndex = -1;
      viewer.innerHTML = `<div class="vehicle-photo-viewer-toolbar"><button type="button" class="vehicle-photo-viewer-close" aria-label="${language === 'en' ? 'Close image' : 'Resmi kapat'}">×</button><div class="vehicle-photo-viewer-zoom-controls"><span class="vehicle-photo-viewer-count"></span></div><div class="vehicle-photo-viewer-toolbar-end"></div></div><div class="vehicle-photo-viewer-stage"><button type="button" class="vehicle-photo-viewer-step prev" aria-label="${language === 'en' ? 'Previous image' : 'Önceki resim'}">‹</button><img class="vehicle-photo-viewer-main-image" alt="${language === 'en' ? 'Vehicle photo' : 'Araç resmi'}"><button type="button" class="vehicle-photo-viewer-step next" aria-label="${language === 'en' ? 'Next image' : 'Sonraki resim'}">›</button></div><div class="vehicle-photo-viewer-thumbnails">${images.map((src, photoIndex) => `<button type="button" data-viewer-thumb="${photoIndex}" aria-label="${language === 'en' ? `Photo ${photoIndex + 1}` : `${photoIndex + 1}. fotoğraf`}"><img src="${safe(String(src))}" alt=""></button>`).join('')}</div>`;
      const stage = viewer.querySelector('.vehicle-photo-viewer-stage'); let index = detailPhotoIndex, zoom = 1;
      const image = stage.querySelector('.vehicle-photo-viewer-main-image');
      const thumbnails = [...viewer.querySelectorAll('[data-viewer-thumb]')];
      image.crossOrigin = 'anonymous';
      // Measure the visible photo area and center it in the viewer.
      const fitPhoto = () => {
        if (!image.naturalWidth || !image.naturalHeight || !stage.clientWidth || !stage.clientHeight) return;
        let left = 0, right = 64, top = 0, bottom = 64;
        try {
          const sample = document.createElement('canvas'); sample.width = 64; sample.height = 64;
          const context = sample.getContext('2d', { willReadFrequently: true });
          if (!context) return;
          context.drawImage(image, 0, 0, 64, 64);
          const pixels = context.getImageData(0, 0, 64, 64).data;
          // Detect dark padding across a sampled image row.
          const darkRow = (y) => { let dark = 0; for (let x = 0; x < 64; x++) { const p = (y * 64 + x) * 4; if (pixels[p + 3] > 230 && pixels[p] < 22 && pixels[p + 1] < 22 && pixels[p + 2] < 22) dark++; } return dark >= 63; };
          // Detect dark padding down a sampled image column.
          const darkColumn = (x) => { let dark = 0; for (let y = 0; y < 64; y++) { const p = (y * 64 + x) * 4; if (pixels[p + 3] > 230 && pixels[p] < 22 && pixels[p + 1] < 22 && pixels[p + 2] < 22) dark++; } return dark >= 63; };
          while (top < 24 && darkRow(top)) top++;
          while (bottom > 40 && darkRow(bottom - 1)) bottom--;
          while (left < 24 && darkColumn(left)) left++;
          while (right > 40 && darkColumn(right - 1)) right--;
          if (top < 5) top = 0;
          if (64 - bottom < 5) bottom = 64;
          if (left < 5) left = 0;
          if (64 - right < 5) right = 64;
          if (right - left < 32 || bottom - top < 32) { left = 0; right = 64; top = 0; bottom = 64; }
        } catch { left = 0; right = 64; top = 0; bottom = 64; }
        const contentAspect = ((right - left) / (bottom - top)) * (image.naturalWidth / image.naturalHeight);
        const stageAspect = stage.clientWidth / stage.clientHeight;
        const fitScale = contentAspect <= stageAspect ? 64 / (bottom - top) : 64 / (right - left);
        const centerX = (left + right) / 128, centerY = (top + bottom) / 128;
        stage.style.setProperty('--viewer-fit-scale', String(fitScale));
        stage.style.setProperty('--viewer-offset-x', `${(0.5 - centerX) * image.clientWidth * fitScale}px`);
        stage.style.setProperty('--viewer-offset-y', `${(0.5 - centerY) * image.clientHeight * fitScale}px`);
      };
      image.addEventListener('load', () => requestAnimationFrame(fitPhoto));
      const counter = viewer.querySelector('.vehicle-photo-viewer-count');
      const prevButton = viewer.querySelector('.prev'), nextButton = viewer.querySelector('.next');
      const heroFavorite = page.querySelector('.vehicle-detail-favorite');
      const favoriteButton = document.createElement('button');
      favoriteButton.type = 'button';
      favoriteButton.className = 'vehicle-photo-viewer-favorite';
      favoriteButton.dataset.favorite = page.dataset.detailCarId;
      syncFavoriteButton(favoriteButton, heroFavorite?.getAttribute('aria-pressed') === 'true');
      viewer.querySelector('.vehicle-photo-viewer-toolbar-end').append(favoriteButton);
      // Display the selected photo and synchronize the viewer controls.
      const render = () => { stage.style.backgroundImage = 'none'; if (image && image.getAttribute('src') !== images[index]) image.src = images[index]; stage.style.setProperty('--viewer-zoom', String(zoom)); counter.textContent = `${index + 1}/${images.length}`; detailPhotoIndex = index; thumbnails.forEach((thumb, photoIndex) => thumb.classList.toggle('active', photoIndex === index)); viewer.classList.toggle('is-zoomed', zoom > 1); };
      // Leave the full photo viewer and restore the previous browser history state.
      const close = () => {
        if (history.state?.jetrentVehicleLightbox) history.back();
        else viewer.remove();
      };
      viewer.querySelector('.vehicle-photo-viewer-close').addEventListener('click', close);
      // Navigate photos with arrows and thumbnails while keeping the viewer open.
      viewer.querySelector('.prev').addEventListener('click', () => { index = (index + images.length - 1) % images.length; zoom = 1; render(); });
      viewer.querySelector('.next').addEventListener('click', () => { index = (index + 1) % images.length; zoom = 1; render(); });
      thumbnails.forEach((thumb) => thumb.addEventListener('click', () => { index = Number(thumb.dataset.viewerThumb); zoom = 1; render(); }));
      stage.addEventListener('wheel', (wheel) => { wheel.preventDefault(); zoom = Math.max(1, Math.min(4, zoom + (wheel.deltaY < 0 ? 0.25 : -0.25))); render(); }, { passive: false });
      stage.addEventListener('click', (click) => { if (click.target === stage || click.target === counter || click.target === image) { zoom = zoom > 1 ? 1 : 1.5; render(); } });
      viewer.addEventListener('click', (click) => { if (click.target === viewer) close(); });
      viewer.addEventListener('keydown', (key) => { if (key.key === 'Escape') close(); });
      render(); document.body.append(viewer); history.pushState({ ...(history.state || {}), jetrentVehicleLightbox: true }, '', location.href); requestAnimationFrame(fitPhoto); viewer.focus(); return;
    }
    // Let thumbnails and arrow buttons update the same selected image.
    const detailPhoto = event.target.closest('[data-detail-photo]');
    const detailThumb = event.target.closest('[data-detail-thumb]');
    if (detailPhoto || detailThumb) {
      const page = $('#vehicle-detail-page'), thumbs = [...page.querySelectorAll('[data-detail-thumb]')], total = Number(page.dataset.detailPhotoTotal) || thumbs.length + 1;
      detailPhotoIndex = detailThumb ? Number(detailThumb.dataset.detailThumb) : (detailPhotoIndex + Number(detailPhoto.dataset.detailPhoto) + total) % total;
      const selected = thumbs.find((item) => Number(item.dataset.detailThumb) === detailPhotoIndex);
      if (detailPhotoIndex === 0) page.querySelector('[data-detail-hero]').style.backgroundImage = `url('${safe(page.dataset.detailCover)}')`;
      else if (selected) page.querySelector('[data-detail-hero]').style.backgroundImage = selected.style.backgroundImage;
      const activePhoto = JSON.parse(page.dataset.detailGallery || '[]')[detailPhotoIndex];
      const heroImage = page.querySelector('[data-detail-hero] .vehicle-detail-image');
      if (heroImage && activePhoto) {
        heroImage.src = activePhoto;
      }
      thumbs.forEach((item) => item.classList.toggle('active', Number(item.dataset.detailThumb) === detailPhotoIndex));
      page.querySelector('[data-detail-count-value]').textContent = `${detailPhotoIndex + 1}/${total}`;
      return;
    }
    // Resolve a detail button back to its catalog vehicle by ID.
    const detailButton = event.target.closest('[data-detail-car]');
    if (detailButton) { openVehicleDetails(cars.find((item) => Number(item.id ?? item.arac_id) === Number(detailButton.dataset.detailCar))); return; }
    // Move to the adjacent map result and synchronize the selected marker.
    const mapStep = event.target.closest('[data-map-step]');
    if (mapStep) { selectedCityOverview = false; mapCarIndex += Number(mapStep.dataset.mapStep);
      renderMap($('#map-search').value, false, compactHeader.matches);
      if (event.detail === 0) document.querySelector('[data-map-step="' + mapStep.dataset.mapStep + '"]')?.focus({ preventScroll: true });
      return; }
    // Change only the current card's photo while keeping its vehicle selected.
    const photoStep = event.target.closest('[data-photo-step]');
    if (photoStep) {
      const frame = photoStep.closest('[data-photo-gallery], .car-photo');
      let images = [];
      try { images = JSON.parse(frame.dataset.photos || '[]'); } catch { /* Ignore malformed image lists. */ }
      if (images.length > 1) {
        const nextIndex = (Number(frame.dataset.photoIndex || 0) + Number(photoStep.dataset.photoStep) + images.length) % images.length;
        frame.dataset.photoIndex = String(nextIndex);
        const rentalImage = frame.querySelector('.rental-image');
        if (rentalImage) rentalImage.src = images[nextIndex];
        else frame.style.backgroundImage = `url('${String(images[nextIndex]).replace(/'/g, '%27')}')`;
        const counter = frame.querySelector('.car-photo-count');
        const rentalCounter = frame.querySelector('.rental-photo-count');
        if (counter) counter.textContent = `${nextIndex + 1}/${images.length}`;
        if (rentalCounter) rentalCounter.textContent = `${nextIndex + 1}/${images.length}`;
      }
      return;
    }
    // Start the rental flow for the car attached to this button.
    const rentButton = event.target.closest('[data-rent-car]');
    if (rentButton) {
      const car = cars.find((item) => Number(item.id ?? item.arac_id) === Number(rentButton.dataset.rentCar));
      if (!$('#pickup-date').value || !$('#dropoff-date').value) { toast(language === 'en' ? 'Choose pick-up and return dates first.' : 'Önce alış ve teslim tarihlerini seç.', 'warning'); return; }
      const zone = vehicleTimeZone(car), pickup = new Date(zonedWallEpoch($('#pickup-date').value, pickupTime, zone)), returned = new Date(zonedWallEpoch($('#dropoff-date').value, dropoffTime, zone));
      if (Number.isNaN(pickup.getTime()) || Number.isNaN(returned.getTime()) || returned <= pickup) { toast(language === 'en' ? 'Choose valid pick-up and return dates first.' : 'Geçerli alış ve teslim tarihleri seç.', 'warning'); return; }
      const hours = (returned - pickup) / 3600000;
      if (hours < 6) { toast(language === 'en' ? 'Minimum rental duration is 6 hours.' : 'En az kiralama süresi 6 saattir.', 'warning'); return; }
      openVehicleDetails(car);
      return;
    }
    // Ignore duplicate favorite requests while a change for this vehicle is still pending.
    const button = event.target.closest('[data-favorite]'); if (!button) return;
    const id = Number(button.dataset.favorite);
    if (!Number.isInteger(id) || id <= 0 || pendingFavorites.has(id)) return;
    const isFavorite = favorites.some(item => favoriteIdOf(item) === id);
    pendingFavorites.add(id);
    favoriteRevision += 1;
    try {
      const signal = AbortSignal.timeout(8000);
      // Choose between saving and removing the favorite using the current account state.
      if (isFavorite) await api(`/api/favoriler/${id}?email=${encodeURIComponent(favoriteEmail)}`, { method: 'DELETE', signal });
      else await api('/api/favoriler', { method: 'POST', body: JSON.stringify({ email: favoriteEmail, arac_id: id }), signal });
      favorites = isFavorite
        ? favorites.filter(item => favoriteIdOf(item) !== id)
        : [{ arac_id: id, favorited_at: new Date().toISOString() }, ...favorites];
      showFavoriteState();
      toast(isFavorite ? (language === 'en' ? 'Removed from favorites.' : 'Favorilerden kaldırıldı.') : (language === 'en' ? 'Added to favorites.' : 'Favorilere eklendi.'), 'success');
    } catch (error) {
      toast(language === 'en' ? 'Could not update favorite.' : 'Favori güncellenemedi.', 'error');
    } finally {
      pendingFavorites.delete(id);
      void refreshFavorites();
    }
  });
  const profileForm = $('#profile-form');
  const profileEmail = profileForm.elements.namedItem('email');
  const profileEmailNotice = $('#profile-email-notice');
  // Explain the email rules when the customer edits their profile.
  const showProfileEmailNotice = () => { profileEmailNotice.hidden = false; };
  profileEmail.addEventListener('click', showProfileEmailNotice);
  // Explain how the account email is handled when the customer selects it.
  profileEmail.addEventListener('keydown', (event) => {
    const editorKey = ['Enter', 'Backspace', 'Delete'].includes(event.key);
    const printable = event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey;
    if (!editorKey && !printable) return;
    event.preventDefault();
    showProfileEmailNotice();
  });
  profileEmail.addEventListener('paste', showProfileEmailNotice);
  profileEmail.addEventListener('cut', showProfileEmailNotice);
  $('.profile-notice-close').addEventListener('click', () => {
    profileEmailNotice.hidden = true;
    profileEmail.focus();
  });
  // Send editable profile fields and refresh the saved identity on success.
  profileForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = profileForm.querySelector('button[type="submit"]');
    if (button.disabled) return;
    const form = new FormData(profileForm);
    const name = form.get('name').toString().trim();
    const phone = form.get('phone').toString().trim();
    if (name === profileName().trim() && phone === String(user.telefon || user.phone || '').trim()) {
      toast(language === 'en' ? 'Your profile information is up to date' : 'Profil bilgileriniz güncel');
      return;
    }
    if (!profileForm.reportValidity()) return;
    button.disabled = true;
    try {
      // Submit the edited profile and use the returned values to update the current session.
      const result = await api('/profil-guncelle', { method: 'POST', body: JSON.stringify({ email: user.email, tamAdSoyad: name, telefon: phone }) });
      const [firstName, ...lastNameParts] = name.split(/\s+/);
      Object.assign(user, { ad: result?.ad || firstName, soyad: result?.soyad || lastNameParts.join(' '), telefon: result?.telefon || phone });
      window.JetRentSession.setUser(user);
      load();
      toast(language === 'en' ? 'Your profile information has been updated' : 'Profil bilgileriniz güncellendi', 'success');
    } catch (error) { toast(error.message || (language === 'en' ? 'Could not update profile.' : 'Profil güncellenemedi.'), 'error'); }
    finally { button.disabled = false; }
  });
  // End the current session before returning to the public site.
  $('#signout-button').addEventListener('click', () => {
    window.JetRentSession.clear();
    location.replace('./index.html');
  });
  const themeToggle = $('#profile-theme-toggle');
  // Describe the theme action available from the current mode.
  const updateThemeLabel = () => {
    const light = document.body.dataset.theme === 'light';
    const action = language === 'en'
      ? (light ? 'Switch to dark theme' : 'Switch to light theme')
      : (light ? 'Koyu temaya geç' : 'Açık temaya geç');
    themeToggle.setAttribute('aria-label', action);
  };
  const languageOptions = $$('.profile-language-options button');
  // Show the appropriate light or dark mode symbol.
  const renderThemeIcon = () => {
    const light = document.body.dataset.theme === 'light';
    const icon = light
      ? '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4m0-14.2-1.4 1.4M6.3 17.7l-1.4 1.4"/>'
      : '<path d="M20.4 15.2A8.9 8.9 0 0 1 8.8 3.6 9 9 0 1 0 20.4 15.2Z"/>';
    themeToggle.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${icon}</svg>`;
    updateThemeLabel();
  };
  themeToggle.addEventListener('themechange', renderThemeIcon);
  renderThemeIcon();
  const tabCapsule = $('.member-topnav'), memberHeader = $('.member-header');
  // Adapt the member page controls to the current screen width.
  const syncResponsiveMemberControls = () => {
    $('#vehicle-detail-page').updateDetailLayout?.();
  };
  syncResponsiveMemberControls();
  let capsuleScrollFrame = false, capsuleFollowing = false;
  // Adjust the member controls when the header changes layout.
  compactHeader.addEventListener('change', () => {
    syncResponsiveMemberControls();
    if (!compactHeader.matches) return;
    tabCapsule.getAnimations().forEach((animation) => animation.cancel());
    tabCapsule.classList.remove('following-scroll');
    capsuleFollowing = false;
  });
  // Decide whether the tab bar should follow the page while scrolling.
  const setCapsuleFollowing = (shouldFollow) => {
    if (shouldFollow === capsuleFollowing) return;
    const previousTop = tabCapsule.getBoundingClientRect().top;
    capsuleFollowing = shouldFollow;
    tabCapsule.classList.toggle('following-scroll', shouldFollow);
    const nextTop = tabCapsule.getBoundingClientRect().top;
    const offsetY = previousTop - nextTop;
    tabCapsule.animate([
      { transform: shouldFollow ? `translateX(-50%) translateY(${offsetY}px)` : `translateY(${offsetY}px)`, opacity: 0.92 },
      { transform: shouldFollow ? 'translateX(-50%) translateY(0)' : 'none', opacity: 1 },
    ], { duration: 300, easing: 'cubic-bezier(.2,.75,.25,1)' });
  };
  // Recalculate whether the tab bar should follow the scrolling page.
  window.addEventListener('scroll', () => {
    if (compactHeader.matches || capsuleScrollFrame) return;
    capsuleScrollFrame = true;
    window.requestAnimationFrame(() => {
      const threshold = memberHeader.offsetHeight;
      const shouldFollow = capsuleFollowing ? window.scrollY > threshold - 24 : window.scrollY > threshold + 24;
      if (!compactHeader.matches) setCapsuleFollowing(shouldFollow);
      capsuleScrollFrame = false;
    });
  }, { passive: true });
  // Update translated labels and keep the selected language in sync.
  const applyLanguage = (nextLanguage) => {
    language = nextLanguage;
    document.documentElement.lang = language;
    document.title = language === 'en' ? 'JetRent | My account' : 'JetRent | Hesabım';
    $$('[data-tr][data-en]').forEach((el) => { if (el.querySelector('input')) el.childNodes[0].textContent = el.dataset[language]; else el.textContent = el.dataset[language]; });
    $$('[data-tr-label][data-en-label]').forEach((el) => {
      el.setAttribute('aria-label', el.dataset[`${language}Label`]);
    });
    const profileGuide = $('#profile-guide-content .guide-content');
    if (profileGuide) window.JetRentRentalGuide.setLanguage(profileGuide, language);
    renderProfileIdentity();
    const locateLabel = language === 'en' ? 'Show my location' : 'Konumumu göster'; $('#map-locate-me').setAttribute('aria-label', locateLabel); $('#map-locate-me').title = locateLabel;
    $('#city-search').placeholder = language === 'en' ? 'Choose a city' : 'Şehir seçin'; $('#city-search').setAttribute('aria-label', $('#city-search').placeholder); $('#map-search').placeholder = language === 'en' ? 'Search city or location' : 'Şehir veya konum ara'; updateDateTriggers(); syncTransmissionDropdown();
    $('.profile-language-options').dataset.activeLanguage = language;
    languageOptions.forEach((button) => {
      const selected = button.dataset.language === language;
      button.setAttribute('aria-pressed', String(selected));
    });
    updateThemeLabel();
    $('.favorites-availability').setAttribute('aria-label', language === 'en' ? 'Vehicle availability' : 'Araç müsaitlik durumu');
    notificationToggle.setAttribute('aria-label', language === 'en' ? 'Notifications' : 'Bildirimler');
    $('#profile-menu-toggle').setAttribute('aria-label', language === 'en' ? 'Profile' : 'Profil');
    $('#notification-heading').textContent = language === 'en' ? 'Notifications' : 'Bildirimler';
    positionNotifications();
    if (!notificationPanel.hidden) void loadNotifications(false);
    $('#brand-filter').placeholder = language === 'en' ? 'All' : 'Tümü';
    syncModelFilterState();
    updatePricePlaceholders(); syncSortControl(); syncFavoritesSortControl(); renderCars(); renderFavorites(); renderCampaigns(); renderRentals(); if (!$('#date-range-picker').hidden) renderDatePicker();
    if ($('#view-map').classList.contains('active')) renderMap($('#map-search').value, true);
    else syncMemberBasemapUrls();
  };
  // Save the selected language and refresh the translated member interface.
  languageOptions.forEach(button => button.addEventListener('click', () => {
    window.JetRentLanguage.save(button.dataset.language);
    applyLanguage(button.dataset.language);
  }));
  window.JetRentLanguage.watch(applyLanguage);
  applyLanguage(language);
  if (initialView !== 'vehicles') activeView(initialView, false);
  window.addEventListener('focus', refreshFavorites);
  document.addEventListener('visibilitychange', refreshFavorites);
  setInterval(refreshFavorites, 4000);
  void refreshFavorites();
  load().catch((error) => { carsLoading = false; campaignsLoading = rentalsLoading = false; campaignsFailed = rentalsFailed = true; vehicleApiReached = false; renderCars(); renderFavorites(); renderCampaigns(); renderRentals(); toast(error.message || (language === 'en' ? 'Could not load data.' : 'Veriler yüklenemedi.'), 'error'); });
})();







