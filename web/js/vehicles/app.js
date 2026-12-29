(() => {
  const { cityNames, isKktcCity, vehicleMatchesCity } = window.JetRentLocations;
  if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
  window.addEventListener('pageshow', () => window.scrollTo({ top: 0, behavior: 'instant' }));
  const API = (window.JETRENT_API_URL || `${location.protocol === 'https:' ? 'https:' : 'http:'}//${location.hostname || 'localhost'}:3000`).replace(/\/$/, '');
  const API_FALLBACK = `${location.protocol === 'https:' ? 'https:' : 'http:'}//${location.hostname || 'localhost'}:3000`;
  let activeApi = API;
  const { empty } = window.JetRentFeedback;
  let inventoryFailed = false;
  // Find the page element needed by the current control.
  const $ = (selector) => document.querySelector(selector);
  // Collect matching controls so the same update can be applied to the group.
  const $$ = (selector) => [...document.querySelectorAll(selector)];
  const sessionKey = 'jetrent_web_user';
  let carsLoading = true;
  let allCars = [];
  let popularCars = [];
  let activeReservations = null, availabilityClock = Date.now();
  let filtersSubmitted = false;
  let searchDates = null;
  let activeFilter = 'all';
  let language = window.JetRentLanguage.read();
  const translations = {
    '.main-nav a:nth-child(1)': ['Araçlar', 'Vehicles'], '.main-nav a:nth-child(2)': ['Nasıl çalışır?', 'How it works'], '.main-nav a:nth-child(3)': ['JetRent hakkında', 'About JetRent'],
    '#open-login': ['Giriş yap', 'Log in'], '#open-signup': ['Hesap oluştur ↗', 'Create account ↗'],
    '.eyebrow': ['YENİ NESİL ARAÇ KİRALAMA', 'A NEW WAY TO RENT'], '.hero h1': ['Yol seni<br><em>bekliyor.</em>', 'Your next<br><em>journey awaits.</em>'],
    '.hero-copy>p': ['İhtiyacına uygun aracı bul. Planını yap. Gerisini JetRent’e bırak.', 'Find a car that fits your plans. Leave the rest to JetRent.'],
    '.hero-actions .btn-primary': ['Araçları keşfet <span>↗</span>', 'Explore vehicles <span>↗</span>'], '#hero-login': ['<span class="play-icon">▶</span> Hesabına giriş yap', '<span class="play-icon">▶</span> Log in to your account'],
    '.hero-trust b': ['JetRent yolcularına katıl', 'Join JetRent drivers'], '.hero-trust>span': ['<b>JetRent yolcularına katıl</b><br>Kolay, güvenli, sana özel.', '<b>Join JetRent drivers</b><br>Easy, secure, made for you.'],
    '.image-caption b': ['Her yolculuğa özel bir otomobil', 'The right car for every journey'], '.image-caption small': ['Favori markanı seç, yola çık.', 'Choose your favorite and hit the road.'], '.floating-tag': ['<span>✦</span> Premium filo · Kolay kiralama', '<span>✦</span> Premium fleet · Easy rentals'],
    '.hero-scroll span': ['AŞAĞI KAYDIR', 'SCROLL TO EXPLORE'], '.search-intro b': ['Bir sonraki yolculuğun nerede?', 'Where will your next journey take you?'], '.search-intro small': ['Şehrini yaz, sana uygun araçlara göz at.', 'Enter a city to explore available cars.'],
    '.eyebrow-dark': ['JETRENT FİLOSU', 'THE JETRENT FLEET'], '#campaign-title': ['<span class="campaign-brand">Jet</span><span class="campaign-rent">Rent</span> ile yolculuğunuzu bir üst adıma taşıyın', 'Take your journey to the next level with <span class="campaign-brand">Jet</span><span class="campaign-rent">Rent</span>'], '#araclar > .section-heading h2': ['Araçlarımızı keşfet', 'Explore our fleet'], '.section-heading p': ['Şehrine ve planına uygun araçları keşfet.', 'Explore cars that fit your city and plans.'], '#fleet-all-link': ['Tüm araçlara göz at <span>↗</span>', 'Browse all vehicles <span>↗</span>'],
    '.filter-pill[data-filter="all"]': ['Tüm araçlar', 'All vehicles'], '.filter-pill[data-filter="economy"]': ['Ekonomik', 'Economy'], '.filter-pill[data-filter="comfort"]': ['Konfor', 'Comfort'], '.filter-pill[data-filter="suv"]': ['SUV', 'SUV'],
    '.promo-content h2': ['Hesabın,<br><em>yolculuğunun</em><br>merkezi.', 'Your account,<br>the <em>home</em><br>of every journey.'], '.promo-content p': ['Aktif kiralamalarını takip et, favori araçlarını bir arada gör. E-posta adresinle giriş yap; doğrulama kodun sana gelsin.', 'Track rentals and keep favorite cars in one place. Log in with your email and receive a secure verification code.'], '.promo-content .btn': ['JetRent’e katıl ↗', 'Join JetRent ↗'], '.promo-note': ['✓ E-posta ile güvenli doğrulama', '✓ Secure email verification'],
    '.promo-stat span:nth-of-type(1)': ['Hesap oluştur<br>veya giriş yap', 'Create an account<br>or log in'], '.promo-stat span:nth-of-type(2)': ['E-postana gelen<br>kodu doğrula', 'Verify the code<br>sent to your email'], '.promo-stat span:nth-of-type(3)': ['JetRent deneyimine<br>başla', 'Start your<br>JetRent experience'],
    '.benefit:nth-child(1) h3': ['Seçeneklerin hazır', 'Options at a glance'], '.benefit:nth-child(1) p': ['Farklı ihtiyaçlara ve yolculuklara uygun araçları tek yerde gör.', 'Find cars for different needs and trips in one place.'], '.benefit:nth-child(2) h3': ['Hesabın hep yanında', 'Your account, close at hand'], '.benefit:nth-child(2) p': ['Favorilerine ve devam eden kiralamalarına kolayca ulaş.', 'Quickly access your favorites and current rentals.'], '.benefit:nth-child(3) h3': ['Sana özel deneyim', 'A personal experience'], '.benefit:nth-child(3) p': ['E-posta doğrulamasıyla kendi hesabına güvenle giriş yap.', 'Sign in securely with email verification.'],
    '.footer>span:nth-child(2)': ['Yolun açık olsun.', 'Enjoy the open road.'],
  };
  // Update translated labels and keep the selected language in sync.
  function applyLanguage() {
    document.documentElement.lang = language;
    Object.entries(translations).forEach(([selector, values]) => { const node = $(selector); if (node) node.innerHTML = values[language === 'en' ? 1 : 0]; });
    $$('[data-tr][data-en]').forEach((node) => {
      const value = node.dataset[language === 'en' ? 'en' : 'tr'];
      if (node instanceof HTMLInputElement) node.placeholder = value;
      else node.innerHTML = value;
    });
    $('#city-search').placeholder = language === 'en' ? 'Select a city' : 'Şehir seçin';
    if ($('#city-search').dataset.city) $('#city-search').value = $('#city-search').dataset.city;
    updateDateTriggers();
    $$('.brand-panel').forEach((node) => { if (node.querySelector('span')) node.querySelector('span').textContent = node.classList.contains('audi-panel') ? 'AUDI' : node.classList.contains('bmw-panel') ? 'BMW' : 'MERCEDES-BENZ'; });
    $('#language-switch .current-language').textContent = language.toUpperCase();
    $('#language-switch').setAttribute('aria-label', language === 'tr' ? 'Dil: Türkçe' : 'Language: English');
    $('#menu-button').setAttribute('aria-label', language === 'tr' ? 'Menü' : 'Menu');
    $('.main-nav').setAttribute('aria-label', language === 'tr' ? 'Ana menü' : 'Main menu');
    $$('.language-options button').forEach((button) => button.classList.toggle('selected', button.dataset.language === language));
    renderCars();
  }
  $('#hero-car-image').style.backgroundImage = 'url("./assets/bmw-mercedes-audi.jpg?v=2")';

  // Read the saved customer identity for the home page.
  const readUser = () => window.JetRentSession?.getUser() || null;
  // Check the active customer session before offering account actions.
  const currentUser = () => readUser();
  // Synchronize the saved customer information with the page.
  const saveUser = (user) => window.JetRentSession?.setUser(user);
  // Escape values before inserting them into a home page card.
  const safe = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
  // Extract the expected list from the server response.
  const arrayFrom = (data, keys = []) => Array.isArray(data) ? data : ['value', 'data', 'results', 'items', 'list', ...keys].map((key) => data?.[key]).find(Array.isArray) || [];
  // Read the vehicle ID used by the card and booking link.
  const vehicleId = (car) => car?.id ?? car?.arac_id ?? car?.aracId ?? car?.carId ?? car?.car_id;
  // Build a readable vehicle heading from the available fields.
  const carTitle = (car) => `${car.marka || car.brand || 'JetRent'} ${car.model || car.name || 'Aracı'}`.trim();
  // Resolve a photo path against the API that serves uploaded images.
  const photoUrl = (path) => {
    if (!path) return 'https://images.unsplash.com/photo-1492144534655-ae79c964c9d7?auto=format&fit=crop&w=900&q=82';
    return /^https?:\/\//i.test(path) ? path : `${activeApi}${String(path).startsWith('/') ? '' : '/'}${path}`;
  };
  // Assemble the usable photo URLs in their original display order.
  const carPhotos = (car) => {
    const listed = [car.photos, car.images, car.fotograflar, car.resimler].flatMap((items) => Array.isArray(items) ? items : []);
    const numbered = Array.from({ length: 10 }, (_, index) => car[`foto${index + 1}`] ?? car[`photo${index + 1}`] ?? car[`image${index + 1}`]);
    const paths = [...listed, ...numbered, car.photo, car.image, car.image_url]
      .map((item) => typeof item === 'string' ? item : item?.url ?? item?.path ?? item?.src ?? item?.foto)
      .filter((path) => typeof path === 'string' && path.trim());
    return [...new Set(paths)].map(photoUrl);
  };
  // Pick the first usable listing photo for the home page.
  const carPhoto = (car) => carPhotos(car)[0] || photoUrl(null);
  const { currencyLabel } = window.JetRentCurrency;
  // Format an amount with the selected currency and language.
  const money = (value, currency) => {
    const number = Number(String(value ?? '').replace(',', '.'));
    return Number.isFinite(number) ? `${number.toLocaleString(language === 'en' ? 'en-GB' : 'tr-TR', { maximumFractionDigits: 0 })} ${currencyLabel(currency, language)}` : 'Fiyat bilgisi';
  };
  // Read the first available value among alternative vehicle field names.
  const firstCarValue = (car, fields) => fields.map((field) => car?.[field]).find((value) => value != null && String(value).trim() !== '');
  // Combine the available location fields for the vehicle card.
  const carLocation = (car) => {
    const city = firstCarValue(car, ['sehir', 'city', 'il']) || '';
    const district = firstCarValue(car, ['ilce', 'ilçe', 'district', 'town']) || '';
    let country = firstCarValue(car, ['ulke', 'ülke', 'country', 'country_name', 'country_code', 'ulke_adi', 'ulke_kodu']);
    const locality = `${city} ${district}`;
    if (/kktc|trnc|^cy$|kuzey\s*kıbrıs|north(?:ern)?\s*cyprus|\bcyprus\b|\bkıbrıs\b/i.test(country || '') || /girne|lefko[sş]a|gazima[gğ]usa|ma[gğ]usa|g[uü]zelyurt|iskele|çatalköy|catalkoy|alsancak|lapta|dikmen|bellapais|ozanköy|esentepe|tatlısu|karpaz|geçitkale|lefke|bafra/i.test(locality)) country = 'KKTC';
    else if (/\btr\b|turkey|t[uü]rkiye/i.test(country || '')) country = 'Türkiye';
    else if (!country) country = 'Türkiye';
    if (language === 'en') country = country === 'KKTC' ? 'TRNC' : country === 'Türkiye' ? 'Turkey' : country;
    return [city, country].filter(Boolean).join(', ') || (language === 'en' ? 'Location unavailable' : 'Konum belirtilmemiş');
  };
  // Read the vehicle's fuel types from the catalog record.
  const carFuel = (car) => {
    const fuel = firstCarValue(car, ['yakit_tipi', 'yakit_turu', 'yakit', 'fuel_type', 'fuel', 'yakit_turleri']);
    if (Array.isArray(fuel)) return fuel.join(', ');
    if (typeof fuel === 'string' && fuel.trim().startsWith('[')) {
      try { const parsed = JSON.parse(fuel); if (Array.isArray(parsed)) return parsed.join(', '); } catch { /* Keep the original fuel label. */ }
    }
    return fuel || 'Belirtilmemiş';
  };
  // Display fuel labels in the selected interface language.
  const localizedFuel = (value) => {
    if (language !== 'en') return value;
    return String(value).replace(/benzin/gi, 'Gasoline').replace(/dizel/gi, 'Diesel').replace(/elektrik/gi, 'Electric').replace(/hibrit/gi, 'Hybrid').replace(/lpg/gi, 'LPG').replace(/belirtilmemiş/gi, 'Not specified');
  };
  // Translate the vehicle's transmission type.
  const localizedTransmission = (value) => {
    const text = String(value || (language === 'en' ? 'Not specified' : 'Belirtilmemiş')).trim().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ');
    const key = text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\u0131/g, 'i').toLocaleLowerCase('tr-TR');
    if (/^(yari\s*otomatik|semi\s*automatic)$/.test(key)) return language === 'en' ? 'Semi-automatic' : 'Yarı otomatik';
    if (/^(otomatik|automatic)$/.test(key)) return language === 'en' ? 'Automatic' : 'Otomatik';
    if (/^(manuel|manual)$/.test(key)) return language === 'en' ? 'Manual' : 'Manuel';
    if (key.startsWith('belirtilmem')) return language === 'en' ? 'Not specified' : 'Belirtilmemiş';
    return text;
  };
  // Read the security deposit independently of the daily price.
  const carProvision = (car) => firstCarValue(car, ['provizyon', 'provizyon_tutari', 'provizyonTutari', 'provizyon_bedeli', 'provizyon_fiyati', 'provizyon_ucreti', 'provizyonFiyati', 'provision', 'deposit_amount', 'securityDeposit', 'preauth_amount', 'depozito_tutari', 'depozito', 'teminat', 'guvence_bedeli']);
  // Compare this vehicle with the latest known booking intervals.
  function vehicleAvailability(car, snapshot = activeReservations, now = availabilityClock) {
    const key = window.JetRentAvailability.getVehicleAvailability(car, snapshot, { now, ...searchDates });
    const labels = language === 'en'
      ? { busy: 'Full', partial: 'Partly available', available: 'Available' }
      : { busy: 'Dolu', partial: 'Kısmi müsait', available: 'Müsait' };
    return { key, label: labels[key] };
  }
  // Build the discovery card with its price, key facts and booking button.
  function renderVehicleCard(car) {
    const title = carTitle(car);
    const availability = vehicleAvailability(car);
    const photos = carPhotos(car);
    const photoCount = photos.length || 1;
    const photo = photos[0] || photoUrl(null);
    const plate = firstCarValue(car, ['plaka', 'plate', 'plaka_no', 'license_plate']) || (language === 'en' ? 'Not specified' : 'Belirtilmemiş');
    const transmission = localizedTransmission(firstCarValue(car, ['vites_tipi', 'vites', 'transmission_type', 'transmission']) || (language === 'en' ? 'Not specified' : 'Belirtilmemiş'));
    const location = carLocation(car);
    const dailyPrice = firstCarValue(car, ['fiyat_tl', 'fiyat', 'daily_price', 'dailyPrice', 'gunluk_fiyat']);
    const currency = car.para_birimi || car.currency || 'TL';
    const provision = carProvision(car);
    const provisionCurrency = car.provizyon_para_birimi || currency;
    // Pair a vehicle specification with its icon and readable value.
    const fact = (icon, value, className = '') => `<div class="car-fact ${className}"><span class="car-fact-icon" aria-hidden="true">${icon}</span><span class="car-fact-copy"><b>${safe(value)}</b></span></div>`;
    const steeringIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2.2"/><path d="M4.8 8.2 10 10.5m9.2-2.3L14 10.5M12 14.2v6.6"/></svg>';
    const locationIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2.5"/></svg>';
    return `<article class="car-card"><div class="car-photo" data-photo-index="0" data-photos="${safe(JSON.stringify(photos))}" style="background-image:url('${safe(photo).replace(/'/g, '%27')}')"><span class="car-photo-count" aria-live="polite">1/${photoCount}</span><span class="car-availability availability-${availability.key}" style="position:absolute!important;top:13px!important;right:13px!important;left:auto!important"><i></i>${availability.label}</span>${photoCount > 1 ? `<button class="car-photo-arrow car-photo-prev" type="button" data-photo-step="-1" aria-label="${language === 'en' ? 'Previous photo' : 'Önceki fotoğraf'}">‹</button><button class="car-photo-arrow car-photo-next" type="button" data-photo-step="1" aria-label="${language === 'en' ? 'Next photo' : 'Sonraki fotoğraf'}">›</button>` : ''}</div><div class="car-info"><div class="car-card-heading"><b class="car-title">${safe(title)}</b><div class="car-price-line"><b class="car-price">${safe(dailyPrice == null ? '—' : money(dailyPrice, currency))}</b><small>/ ${language === 'en' ? 'day' : 'günlük'}</small></div></div><div class="car-location-row"><div class="car-license-plate"><span aria-hidden="true"></span><b>${safe(plate)}</b></div><div class="car-location-line"><span class="car-fact-icon" aria-hidden="true">${locationIcon}</span><b>${safe(location)}</b></div></div><div class="car-facts">${fact('⛽', localizedFuel(carFuel(car)))}${fact(steeringIcon, transmission)}<div class="car-fact car-provision-tile"><small>${language === 'en' ? 'DEPOSIT' : 'PROVİZYON'}</small><b>${safe(provision == null ? '—' : money(provision, provisionCurrency))}</b></div></div><button class="btn btn-primary car-rent-button" type="button">${language === 'en' ? 'Rent this car' : 'Aracı kirala'}</button></div></article>`;
  }
  const { toast: showToast } = window.JetRentFeedback;
  // Send the request to the JetRent API and handle unsuccessful responses.
  async function api(path, options = {}) {
    const bases = [API]; let failure;
    for (const base of bases) {
      try {
        const response = await window.JetRentSession.request(`${base}${path}`, { ...options, headers: { ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...(options.headers || {}) } });
        let data = null;
        try { data = await response.json(); } catch { /* Some endpoints reply without JSON. */ }
        if (!response.ok) throw new Error(data?.hata || data?.message || data?.error || `İstek başarısız (${response.status})`);
        activeApi = base;
        return data;
      } catch (error) { failure = error; }
    }
    throw failure || new Error('API sunucusuna ulaşılamadı.');
  }

  // Build the login or registration link with the intended return destination.
  function authPageUrl(mode) {
    const next = `${location.pathname}${location.search}${location.hash}`;
    const params = new URLSearchParams({ mode, next, v: '20261212-5' });
    if (window.JETRENT_API_URL) params.set('api', window.JETRENT_API_URL);
    return `./auth.html?${params.toString()}`;
  }
  // Open the requested authentication form from the navigation bar.
  function openAuth(mode = 'login') {
    location.assign(authPageUrl(mode));
  }
  // Apply the search, availability and sort settings before building the results.
  function renderCars() {
    if (carsLoading) {
      $('#car-grid').innerHTML = window.JetRentFeedback.skeletons(language);
      return;
    }
    // Read the listing date for sorting vehicles by recency.
    const createdAt = (car) => {
      const value = car.created_at || car.createdAt || car.yuklenme_tarihi || car.olusturma_tarihi;
      const timestamp = typeof value === 'number' ? value : Date.parse(value || '');
      return Number.isFinite(timestamp) ? timestamp : 0;
    };
    const newest = [...allCars].sort((a, b) => createdAt(b) - createdAt(a) || String(b.id ?? '').localeCompare(String(a.id ?? ''), undefined, { numeric: true }));
    const filtered = newest.filter((car) => {
      const price = Number(String(firstCarValue(car, ['fiyat_tl', 'fiyat', 'daily_price', 'dailyPrice', 'gunluk_fiyat', 'fiyat_gunluk', 'fiyat_gun']) || 0).replace(',', '.')) || 0;
      const category = `${car.kategori || car.category || car.sinif || car.segment || ''} ${car.vites_tipi || car.vites || car.transmission || ''} ${car.marka || ''} ${car.model || ''}`.toLocaleLowerCase('tr-TR');
      const categoryMatch = activeFilter === 'all' || (activeFilter === 'economy' ? price > 0 && price < 2500 : activeFilter === 'suv' ? /suv|4x4|crossover/i.test(category) : /premium|lux|comfort|konfor|mercedes|bmw|audi|volvo/i.test(category));
      return categoryMatch;
    });
    $('#results-count').textContent = language === 'en' ? `${filtered.length} vehicles listed` : `${filtered.length} araç listeleniyor`;
    const favoriteIds = new Set((currentUser()?.favoriteIds || []).map(Number));
    $('#car-grid').innerHTML = filtered.length ? filtered.slice(0, 4).map((car) => renderVehicleCard(car, favoriteIds)).join('') : empty(inventoryFailed ? 'error' : allCars.length ? 'filters' : 'vehicles', language);
    const city = $('#city-search').dataset.city || '';
    const active = filtersSubmitted && (!!city || activeFilter !== 'all' || !!searchDates);
    $('#filtered-results').hidden = !active;
    if (!active) $('#filtered-grid').replaceChildren();
    if (active) {
      const matches = allCars.filter((car) => vehicleMatchesCity(car, city) && (!searchDates || vehicleAvailability(car).key !== 'busy') && (activeFilter === 'all' || (() => { const price = Number(String(firstCarValue(car, ['fiyat_tl', 'fiyat', 'daily_price', 'dailyPrice', 'gunluk_fiyat', 'fiyat_gunluk', 'fiyat_gun']) || 0).replace(',', '.')) || 0; const type = `${car.kategori || car.category || car.sinif || car.segment || ''} ${car.vites_tipi || car.vites || ''} ${car.marka || ''} ${car.model || ''}`.toLocaleLowerCase('tr-TR'); return activeFilter === 'economy' ? price > 0 && price < 2500 : activeFilter === 'suv' ? /suv|4x4|crossover/i.test(type) : /premium|lux|comfort|konfor|mercedes|bmw|audi|volvo/i.test(type); })()));
      $('#filtered-title').textContent = language === 'en' ? 'Vehicles matching your filters' : 'Filtrelemenize göre araçlar';
      $('#filtered-grid').innerHTML = matches.length ? matches.slice(0, 4).map((car) => renderVehicleCard(car, new Set(), false)).join('') : empty(inventoryFailed ? 'error' : 'filters', language);
      $('#more-cars').hidden = matches.length <= 4;
      $('#more-cars').textContent = language === 'en' ? 'View all vehicles matching your filters →' : 'Filtrelemenize göre tüm araçlara bakın →';
    }
  }
  const refreshAvailability = window.JetRentAvailability.watchReservationSnapshots(
    (signal) => api('/api/rezervasyonlar', { cache: 'no-store', signal }),
    (snapshot, now) => {
      const changed = allCars.some((car) => vehicleAvailability(car).key !== vehicleAvailability(car, snapshot, now).key);
      activeReservations = snapshot;
      availabilityClock = now;
      if (changed) renderCars();
    },
  );
  // Load the home page lists and distinguish missing results from a failed request.
  async function loadCars() {
    try {
      const [data, completeData, popularData] = await Promise.all([api('/api/araclar').catch(() => null), api('/api/katalog').catch(() => null), api('/api/populer-araclar').catch(() => null), refreshAvailability()]);
      inventoryFailed = data == null && completeData == null && popularData == null;
      const publicCars = arrayFrom(data, ['vehicles', 'cars', 'araclar']);
      const completeCars = arrayFrom(completeData, ['vehicles', 'cars', 'araclar']);
      const inventory = new Map();
      for (const car of completeCars) {
        const id = vehicleId(car);
        if (id != null) inventory.set(String(id), { ...car, id });
      }
      for (const car of publicCars) {
        const id = vehicleId(car);
        if (id == null) continue;
        const key = String(id);
        inventory.set(key, { ...(inventory.get(key) || {}), ...car, id });
      }
      allCars = [...inventory.values()];
      popularCars = arrayFrom(popularData, ['vehicles', 'cars', 'araclar', 'popular', 'populer'])
        .map((car) => ({ ...car, rentalCount: Number(car.kiralama_sayisi ?? car.rentalCount ?? car.rental_count ?? 0) || 0 }))
        .filter((car) => car.rentalCount > 0)
        .sort((a, b) => b.rentalCount - a.rentalCount || Number(a.id) - Number(b.id));
      if (!allCars.length) allCars = arrayFrom(popularData, ['vehicles', 'cars', 'araclar', 'popular', 'populer']).map((car) => ({ ...car, id: vehicleId(car) }));
      const popularById = new Map(popularCars.map((car) => [String(vehicleId(car)), car]));
      allCars = allCars.map((car) => {
        const popular = popularById.get(String(vehicleId(car))) || {};
        return { ...popular, ...car, rentalCount: Number(car.kiralama_sayisi ?? car.rentalCount ?? popular.rentalCount ?? 0) || 0 };
      });
      if (allCars.length) {
        try { localStorage.setItem('jetrent_web_vehicle_cache', JSON.stringify({ updatedAt: Date.now(), vehicles: allCars })); } catch { /* The live list still works if browser storage is full. */ }
      }
      carsLoading = false;
      renderCars();
      if (!allCars.length && inventoryFailed) {
        $('#results-count').textContent = language === 'en' ? 'Waiting for server connection' : 'Sunucu bağlantısı bekleniyor';
      }
    } catch {
      carsLoading = false;
      $('#results-count').textContent = 'Sunucu bağlantısı bekleniyor';
      inventoryFailed = true;
      $('#car-grid').innerHTML = empty('error', language);
    }
  }

  $('#year').textContent = new Date().getFullYear();
  const today = new Date();
  // Format the selected calendar day for a date input without a UTC conversion.
  const dateValue = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  const maxDate = new Date(today); maxDate.setMonth(maxDate.getMonth() + 1);
  ['#pickup-date', '#dropoff-date'].forEach((selector) => { $(selector).min = dateValue(today); $(selector).max = dateValue(maxDate); });
  let calendarMonth = new Date(today.getFullYear(), today.getMonth(), 1);
  let pickupTime = '12:30', dropoffTime = '12:30';
  const MIN_RENTAL_MINUTES = 6 * 60;
  let syncingTimeWheels = false;
  let wheelScrollTimer;
  // Anchor the calendar grid to the first day of the displayed month.
  const monthStart = (date) => new Date(date.getFullYear(), date.getMonth(), 1);
  // Move the picker to the previous or next calendar month.
  const addMonths = (date, count) => new Date(date.getFullYear(), date.getMonth() + count, 1);
  // Draw the calendar and time selectors for the home page search.
  const renderDatePicker = () => {
    const popup = $('#date-range-picker');
    const monthNames = language === 'en' ? ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'] : ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];
    const weekdays = language === 'en' ? ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'] : ['Pt', 'Sa', 'Ça', 'Pe', 'Cu', 'Ct', 'Pa'];
    const first = new Date(today.getFullYear(), today.getMonth(), today.getDate()); first.setHours(0, 0, 0, 0);
    const last = new Date(maxDate.getFullYear(), maxDate.getMonth(), maxDate.getDate()); last.setHours(23, 59, 59, 999);
    const selectedStart = $('#pickup-date').value ? new Date(`${$('#pickup-date').value}T00:00:00`) : null;
    const selectedEnd = $('#dropoff-date').value ? new Date(`${$('#dropoff-date').value}T00:00:00`) : null;
    const month = calendarMonth, firstDay = new Date(month.getFullYear(), month.getMonth(), 1);
    const startOffset = (firstDay.getDay() + 6) % 7;
    const daysInMonth = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
    const cellCount = Math.max(35, Math.ceil((startOffset + daysInMonth) / 7) * 7);
    const cells = [];
    for (let i = 0; i < cellCount; i++) {
      const date = new Date(month.getFullYear(), month.getMonth(), 1 - startOffset + i); const key = dateValue(date); const time = date.getTime();
      const outside = date.getMonth() !== month.getMonth(), disabled = time < first.getTime() || time > last.getTime();
      const inRange = selectedStart && selectedEnd && time > selectedStart.getTime() && time < selectedEnd.getTime();
      const selected = (selectedStart && key === dateValue(selectedStart)) || (selectedEnd && key === dateValue(selectedEnd));
      cells.push(`<button type="button" class="calendar-day${outside ? ' outside' : ''}${disabled ? ' disabled' : ''}${inRange ? ' in-range' : ''}${selected ? ' selected' : ''}" data-date="${key}" ${disabled ? 'disabled' : ''}>${date.getDate()}</button>`);
    }
    // Read the pickup or return time being edited.
    const currentTimeFor = (type) => type === 'pickup' ? pickupTime : dropoffTime;
    // Check whether this time should be unavailable in the picker.
    const wheelDisabled = (type, part, rawValue) => {
      const value = Number(rawValue), date = type === 'pickup' ? $('#pickup-date').value : $('#dropoff-date').value;
      const current = new Date(), currentDate = dateValue(current), hour = Number(currentTimeFor(type).slice(0, 2)), minute = Number(currentTimeFor(type).slice(3));
      if (date === currentDate) {
        const nowHour = current.getHours(), nowMinute = current.getMinutes() + (current.getSeconds() > 0 ? 1 : 0);
        if (part === 'hour' && value < nowHour) return true;
        if (part === 'minute' && (hour < nowHour || (hour === nowHour && value < nowMinute))) return true;
      }
      if (type === 'dropoff' && $('#pickup-date').value && date) {
        const earliest = new Date(`${$('#pickup-date').value}T${pickupTime}:00`);
        earliest.setMinutes(earliest.getMinutes() + MIN_RENTAL_MINUTES);
        const candidateHour = part === 'hour' ? value : hour;
        const candidateMinute = part === 'minute' ? value : minute;
        const candidate = new Date(`${date}T${String(candidateHour).padStart(2, '0')}:${String(candidateMinute).padStart(2, '0')}:00`);
        if (candidate < earliest) return true;
      }
      return false;
    };
    // Display the scrollable hour or minute choices for the selected field.
    const renderWheel = (type, part, time) => {
      const cycleLength = part === 'hour' ? 24 : 60, cycles = 3;
      const selected = part === 'hour' ? time.slice(0, 2) : time.slice(3), selectedIndex = cycleLength + Number(selected);
      const values = Array.from({ length: cycleLength * cycles }, (_, i) => String(i % cycleLength).padStart(2, '0'));
      return `<div class="time-wheel-column"><span class="wheel-caption">${language === 'en' ? (part === 'hour' ? 'Hour' : 'Minute') : (part === 'hour' ? 'Saat' : 'Dakika')}</span><div class="time-wheel" data-time="${type}" data-part="${part}" data-selected-index="${selectedIndex}" tabindex="0" aria-label="${language === 'en' ? (part === 'hour' ? 'Scroll to select hour' : 'Scroll to select minute') : (part === 'hour' ? 'Saati kaydırarak seç' : 'Dakikayı kaydırarak seç')}"><div class="time-wheel-list">${values.map((value, index) => `<button type="button" class="time-wheel-item${index === selectedIndex ? ' selected' : ''}${wheelDisabled(type, part, value) ? ' unavailable' : ''}" data-value="${value}" ${wheelDisabled(type, part, value) ? 'disabled' : ''}>${value}</button>`).join('')}</div></div></div>`;
    };
    // Group the hour and minute wheels for one end of the rental period.
    const timeBlock = (type, value) => `<div class="calendar-time-block"><label>${language === 'en' ? (type === 'pickup' ? 'Pick-up time' : 'Drop-off time') : (type === 'pickup' ? 'Alış saati' : 'Teslim saati')}</label><div class="time-wheel-pair">${renderWheel(type, 'hour', value)}<b>:</b>${renderWheel(type, 'minute', value)}</div></div>`;
    const pickupText = selectedStart ? selectedStart.toLocaleDateString(language === 'en' ? 'en-GB' : 'tr-TR') : '';
    const dropoffText = selectedEnd ? selectedEnd.toLocaleDateString(language === 'en' ? 'en-GB' : 'tr-TR') : '';
    let durationValue = '';
    if (selectedStart && selectedEnd) {
      const startAt = new Date(`${$('#pickup-date').value}T${pickupTime}:00`), endAt = new Date(`${$('#dropoff-date').value}T${dropoffTime}:00`);
      let minutes = Math.floor((endAt.getTime() - startAt.getTime()) / 60000);
      if (minutes < MIN_RENTAL_MINUTES) durationValue = language === 'en' ? 'Minimum rental duration is 6 hours.' : 'En az kiralama süresi 6 saattir.';
      else {
        const months = Math.floor(minutes / (30 * 24 * 60)); minutes -= months * 30 * 24 * 60;
        const weeks = Math.floor(minutes / (7 * 24 * 60)); minutes -= weeks * 7 * 24 * 60;
        const days = Math.floor(minutes / (24 * 60)); minutes -= days * 24 * 60;
        const hours = Math.floor(minutes / 60); minutes %= 60;
        const parts = language === 'en' ? [[months, 'month'], [weeks, 'week'], [days, 'day'], [hours, 'hour'], [minutes, 'minute']] : [[months, 'ay'], [weeks, 'hafta'], [days, 'gün'], [hours, 'saat'], [minutes, 'dakika']];
        durationValue = parts.filter(([value]) => value > 0).map(([value, label]) => `${value} ${label}${language === 'en' && value !== 1 ? 's' : ''}`).join(' ');
      }
    }
    const invalidDuration = selectedStart && selectedEnd && new Date(`${$('#dropoff-date').value}T${dropoffTime}:00`) - new Date(`${$('#pickup-date').value}T${pickupTime}:00`) < MIN_RENTAL_MINUTES * 60000;
    popup.innerHTML = `<section class="calendar-month"><header><button type="button" class="calendar-nav prev" aria-label="${language === 'en' ? 'Previous month' : 'Önceki ay'}" ${monthStart(calendarMonth) <= monthStart(today) ? 'disabled' : ''}>‹</button><strong>${monthNames[month.getMonth()]} ${month.getFullYear()}</strong><button type="button" class="calendar-nav next" aria-label="${language === 'en' ? 'Next month' : 'Sonraki ay'}" ${monthStart(addMonths(calendarMonth, 1)) > monthStart(maxDate) ? 'disabled' : ''}>›</button></header><div class="calendar-weekdays">${weekdays.map(day => `<span>${day}</span>`).join('')}</div><div class="calendar-days">${cells.join('')}</div></section><div class="calendar-times">${timeBlock('pickup', pickupTime)}${timeBlock('dropoff', dropoffTime)}</div><div class="calendar-selection-summary"><div class="calendar-summary-copy"><div class="calendar-date-summary"><div>${language === 'en' ? 'Pick-up' : 'Alış'}: ${pickupTime}${pickupText ? ` ${pickupText}` : ''}</div><div>${language === 'en' ? 'Drop-off' : 'Teslim'}: ${dropoffTime}${dropoffText ? ` ${dropoffText}` : ''}</div></div><div class="rental-duration">${durationValue}</div></div><footer class="calendar-footer"><button type="button" class="calendar-clear">${language === 'en' ? 'Clear' : 'Temizle'}</button><button type="button" class="calendar-apply" ${invalidDuration ? 'disabled' : ''}>${language === 'en' ? 'Apply' : 'Uygula'}</button></footer></div>`;
    syncingTimeWheels = true;
    // Attach scrolling behaviour to each pickup and return time wheel.
    popup.querySelectorAll('.time-wheel').forEach(wheel => {
      wheel.scrollTop = Number(wheel.dataset.selectedIndex) * 26;
      wheel.addEventListener('scroll', () => {
        if (syncingTimeWheels) return;
        clearTimeout(wheelScrollTimer);
        wheelScrollTimer = setTimeout(() => {
          const items = [...wheel.querySelectorAll('.time-wheel-item')]; if (!items.length || !popup.contains(wheel)) return;
          let index = Math.max(0, Math.min(items.length - 1, Math.round(wheel.scrollTop / 26)));
          if (items[index].disabled) {
            const available = items.map((item, i) => ({ item, i })).filter(entry => !entry.item.disabled).sort((a, b) => Math.abs(a.i - index) - Math.abs(b.i - index))[0];
            if (!available) return; index = available.i;
          }
          setWheelTime(wheel.dataset.time, wheel.dataset.part, items[index].dataset.value);
          renderDatePicker();
        }, 280);
      }, { passive: true });
    });
    requestAnimationFrame(() => setTimeout(() => { syncingTimeWheels = false; }, 120));
  };
  // Refresh the date button captions after a picker change.
  const updateDateTriggers = () => {
    // Turn the selected date and time into a compact caption.
    const format = (value, time, type) => value ? `${new Date(`${value}T00:00:00`).toLocaleDateString(language === 'en' ? 'en-GB' : 'tr-TR')} ${time}` : (language === 'en' ? (type === 'pickup' ? 'Select pick-up date and time' : 'Select drop-off date and time') : (type === 'pickup' ? 'Alış tarih ve saati seç' : 'Teslim tarih ve saati seç'));
    $('#pickup-trigger').textContent = format($('#pickup-date').value, pickupTime, 'pickup');
    $('#dropoff-trigger').textContent = format($('#dropoff-date').value, dropoffTime, 'dropoff');
  };
  // Open the calendar for the pickup or return control the visitor selected.
  ['#pickup-trigger', '#dropoff-trigger'].forEach(selector => $(selector).addEventListener('click', (event) => {
    const chosen = selector === '#pickup-trigger' ? $('#pickup-date').value : $('#dropoff-date').value || $('#pickup-date').value;
    calendarMonth = chosen ? monthStart(new Date(`${chosen}T00:00:00`)) : monthStart(today);
    const popup = $('#date-range-picker');
    popup.hidden = false;
    renderDatePicker();
    const searchRect = $('#search-panel').getBoundingClientRect(), fieldRect = event.currentTarget.closest('.booking-field').getBoundingClientRect();
    const mobile = window.matchMedia('(max-width: 760px), (max-width: 950px) and (max-height: 520px) and (pointer: coarse)').matches;
    if (mobile) {
      popup.style.position = 'fixed'; popup.style.transform = 'none'; popup.style.right = 'auto';
      const left = Math.max(10, Math.min(fieldRect.left + fieldRect.width / 2 - popup.offsetWidth / 2, window.innerWidth - popup.offsetWidth - 10));
      const top = Math.min(fieldRect.bottom + 8, window.innerHeight - Math.min(popup.offsetHeight, window.innerHeight - 20) - 10);
      popup.style.left = `${left}px`; popup.style.top = `${Math.max(10, top)}px`; popup.style.maxHeight = `calc(100vh - ${Math.max(10, top) + 10}px)`;
    } else {
      popup.style.position = 'absolute'; popup.style.transform = 'none'; popup.style.right = 'auto'; popup.style.maxHeight = 'calc(100vh - 24px)';
      const centeredLeft = fieldRect.left + fieldRect.width / 2 - popup.offsetWidth / 2 - searchRect.left;
      const left = Math.max(0, Math.min(centeredLeft, searchRect.width - popup.offsetWidth));
      popup.style.left = `${left}px`; popup.style.top = `${fieldRect.bottom - searchRect.top + 10}px`;
    }
  }));
  // Handle day selection, month navigation and confirmation within the shared calendar.
  $('#date-range-picker').addEventListener('click', event => {
    event.stopPropagation();
    const wheelItem = event.target.closest('.time-wheel-item');
    if (wheelItem && !wheelItem.disabled) {
      const wheel = wheelItem.closest('.time-wheel'), type = wheel.dataset.time, part = wheel.dataset.part;
      setWheelTime(type, part, wheelItem.dataset.value);
      renderDatePicker(); return;
    }
    const nav = event.target.closest('.calendar-nav');
    if (nav && !nav.disabled) { calendarMonth = addMonths(calendarMonth, nav.classList.contains('next') ? 1 : -1); renderDatePicker(); return; }
    const day = event.target.closest('[data-date]');
    if (day && !day.disabled) {
      const value = day.dataset.date;
      let selectedType;
      if (!$('#pickup-date').value || $('#dropoff-date').value || value < $('#pickup-date').value) { $('#pickup-date').value = value; $('#dropoff-date').value = ''; selectedType = 'pickup'; }
      else { $('#dropoff-date').value = value; selectedType = 'dropoff'; }
      setDefaultTimeForDate(selectedType, value);
      $('#dropoff-date').min = $('#pickup-date').value || dateValue(today); updateDateTriggers(); renderDatePicker(); return;
    }
    if (event.target.closest('.calendar-clear')) { $('#pickup-date').value = ''; $('#dropoff-date').value = ''; $('#dropoff-date').min = dateValue(today); updateDateTriggers(); renderDatePicker(); return; }
    if (event.target.closest('.calendar-apply')) {
      if ($('#pickup-date').value && $('#dropoff-date').value) {
        const minutes = (new Date(`${$('#dropoff-date').value}T${dropoffTime}:00`) - new Date(`${$('#pickup-date').value}T${pickupTime}:00`)) / 60000;
        if (minutes < MIN_RENTAL_MINUTES) return;
      }
      $('#date-range-picker').hidden = true;
    }
  });
  // Apply the selected time to the pickup or return field.
  function setWheelTime(type, part, rawValue) {
    const current = type === 'pickup' ? pickupTime : dropoffTime;
    const value = part === 'hour' ? `${rawValue}:${current.slice(3)}` : `${current.slice(0, 2)}:${rawValue}`;
    if (type === 'pickup') pickupTime = value; else dropoffTime = value;
    if (type === 'pickup' && $('#pickup-date').value && $('#dropoff-date').value) {
      const earliest = new Date(`${$('#pickup-date').value}T${pickupTime}:00`);
      earliest.setMinutes(earliest.getMinutes() + MIN_RENTAL_MINUTES);
      const dropoffAt = new Date(`${$('#dropoff-date').value}T${dropoffTime}:00`);
      if (dropoffAt < earliest) {
        $('#dropoff-date').value = dateValue(earliest);
        dropoffTime = `${String(earliest.getHours()).padStart(2, '0')}:${String(earliest.getMinutes()).padStart(2, '0')}`;
      }
    }
    updateDateTriggers();
  }
  // Pick the default clock value when the visitor selects a day.
  function setDefaultTimeForDate(type, selectedDate) {
    const now = new Date(); let minimum = null;
    if (selectedDate === dateValue(now)) { minimum = new Date(now); minimum.setSeconds(0, 0); if (now.getSeconds() > 0) minimum.setMinutes(minimum.getMinutes() + 1); }
    if (type === 'dropoff' && $('#pickup-date').value) {
      const afterPickup = new Date(`${$('#pickup-date').value}T${pickupTime}:00`);
      afterPickup.setMinutes(afterPickup.getMinutes() + MIN_RENTAL_MINUTES);
      if (selectedDate < dateValue(afterPickup)) {
        selectedDate = dateValue(afterPickup);
        $('#dropoff-date').value = selectedDate;
      }
      if (selectedDate === dateValue(afterPickup) && (!minimum || afterPickup > minimum)) minimum = afterPickup;
    }
    if (!minimum) return;
    const currentTime = type === 'pickup' ? pickupTime : dropoffTime;
    const candidate = new Date(`${selectedDate}T${currentTime}:00`);
    if (candidate < minimum) {
      const next = `${String(minimum.getHours()).padStart(2, '0')}:${String(minimum.getMinutes()).padStart(2, '0')}`;
      if (type === 'pickup') pickupTime = next; else dropoffTime = next;
    }
  }
  document.addEventListener('click', event => { if (!event.target.closest('#date-range-picker') && !event.target.closest('.date-trigger')) $('#date-range-picker').hidden = true; });
  updateDateTriggers();
  const cityOptions = $('#city-options');
  const citySearch = $('#city-search');
  // Filter the list of cities using the text in the search field.
  const renderCityOptions = (query = '') => {
    const matches = cityNames(true, true, query);
    cityOptions.innerHTML = matches.length ? matches.map(city => `<button type="button" class="city-option" data-city="${safe(city)}">${safe(city)}, ${isKktcCity(city) ? (language === 'en' ? 'TRNC' : 'KKTC') : language === 'en' ? 'Turkey' : 'Türkiye'}</button>`).join('') : `<div class="city-no-results">${language === 'en' ? 'No matching city' : 'Eşleşen şehir bulunamadı'}</div>`;
  };
  // Open the location suggestions for the current search.
  const openCityOptions = () => { renderCityOptions(citySearch.dataset.city || citySearch.value); cityOptions.hidden = false; };
  citySearch.addEventListener('focus', openCityOptions);
  // Filter city suggestions and commit the choice when a result is selected.
  citySearch.addEventListener('click', () => { if (cityOptions.hidden) openCityOptions(); });
  citySearch.addEventListener('input', () => { delete citySearch.dataset.city; filtersSubmitted = false; renderCityOptions(citySearch.value); cityOptions.hidden = false; renderCars(); });
  cityOptions.addEventListener('click', event => { const option = event.target.closest('[data-city]'); if (!option) return; const city = option.dataset.city; citySearch.dataset.city = city; citySearch.value = city; cityOptions.hidden = true; filtersSubmitted = false; renderCars(); });
  document.addEventListener('click', event => { if (!event.target.closest('#city-search') && !event.target.closest('#city-options')) cityOptions.hidden = true; });
  // Apply the city and time range to the discovery results.
  $('#search-cars').addEventListener('click', () => {
    const pickupDate = $('#pickup-date').value, dropoffDate = $('#dropoff-date').value;
    searchDates = pickupDate && dropoffDate ? { pickupDate, pickupTime, dropoffDate, dropoffTime } : null;
    filtersSubmitted = true; renderCars(); if (!$('#filtered-results').hidden) $('#filtered-results').scrollIntoView({ behavior: 'smooth' }); });
  // Reset the search and restore the original fleet view.
  $('#clear-search').addEventListener('click', () => { searchDates = null; filtersSubmitted = false; delete $('#city-search').dataset.city; $('#city-search').value = ''; $('#pickup-date').value = ''; $('#dropoff-date').value = ''; $('#pickup-date').min = dateValue(today); $('#dropoff-date').min = dateValue(today); activeFilter = 'all'; $('#date-range-picker').hidden = true; updateDateTriggers(); $$('.filter-pill').forEach(item => item.classList.toggle('active', item.dataset.filter === 'all')); renderCars(); });
  $('#more-cars').addEventListener('click', () => openAuth('signup'));
  // Open the full fleet through the appropriate account entry point.
  $('#fleet-all-link').addEventListener('click', (event) => { event.preventDefault(); openAuth('signup'); });
  // Move the active style and screen reader indicator to the selected navigation link.
  $$('.main-nav a').forEach((link) => link.addEventListener('click', () => {
    $$('.main-nav a').forEach((item) => {
      const selected = item === link;
      item.classList.toggle('active', selected);
      if (selected) item.setAttribute('aria-current', 'page');
      else item.removeAttribute('aria-current');
    });
  }));
  // Open the language choices and mark the selected translation.
  $('#language-switch').addEventListener('click', () => $('#language-options').classList.toggle('open'));
  // Save the preferred language before refreshing the translated page.
  $$('.language-options button').forEach((button) => button.addEventListener('click', () => {
    language = button.dataset.language;
    window.JetRentLanguage.save(language);
    $('#language-options').classList.remove('open');
    applyLanguage();
  }));
  // Close the language dropdown when the visitor clicks elsewhere.
  document.addEventListener('click', (event) => {
    if (!event.target.closest('.language-menu')) $('#language-options').classList.remove('open');
  });
  const themeToggle = $('#theme-toggle');
  const homeMobileLayout = window.matchMedia('(max-width: 760px), (max-width: 950px) and (max-height: 520px) and (pointer: coarse)');
  // Show the appropriate light or dark mode symbol.
  const renderThemeIcon = () => {
    const light = document.body.dataset.theme === 'light';
    const icon = light
      ? '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4m0-14.2-1.4 1.4M6.3 17.7l-1.4 1.4"/>'
      : '<path d="M20.4 15.2A8.9 8.9 0 0 1 8.8 3.6 9 9 0 1 0 20.4 15.2Z"/>';
    themeToggle.innerHTML = homeMobileLayout.matches
      ? `<svg viewBox="0 0 24 24" aria-hidden="true">${icon}</svg>`
      : `<span aria-hidden="true">${light ? '☼' : '☾'}</span>`;
    const action = language === 'en'
      ? (light ? 'Switch to dark theme' : 'Switch to light theme')
      : (light ? 'Koyu temaya geç' : 'Açık temaya geç');
    themeToggle.setAttribute('aria-label', action);
  };
  themeToggle.addEventListener('themechange', renderThemeIcon);
  renderThemeIcon();
  const loginLink = $('#open-login');
  loginLink.href = authPageUrl('login');
  // Prepare the sign-in destination when the visitor opens the login link.
  loginLink.addEventListener('click', () => { loginLink.href = authPageUrl('login'); });
  $('#footer-signup').addEventListener('click', () => currentUser() ? showToast(language === 'en' ? 'You are already signed in.' : 'Zaten giriş yaptınız.') : openAuth('signup'));
  // Route rental actions according to whether the visitor has a valid session.
  document.addEventListener('click', (event) => {
    if (!event.target.closest('.car-rent-button')) return;
    currentUser() ? showToast(language === 'en' ? 'You are signed in.' : 'Oturumunuz açık.') : openAuth('signup');
  });
  $('#promo-signup').addEventListener('click', () => openAuth('signup'));
  const backToTop = $('#back-to-top');
  // Show the return button once the visitor has scrolled far enough.
  const updateBackToTop = () => backToTop.classList.toggle('visible', window.scrollY > 360);
  window.addEventListener('scroll', updateBackToTop, { passive: true });
  updateBackToTop();
  backToTop.addEventListener('click', () => window.scrollTo({ top: 0, behavior: 'smooth' }));
  // Change the active discovery filter and redraw matching vehicles.
  $$('.filter-pill').forEach((button) => button.addEventListener('click', () => { activeFilter = button.dataset.filter; filtersSubmitted = false; $$('.filter-pill').forEach((item) => item.classList.toggle('active', item === button)); renderCars(); }));
  const menuButton = $('#menu-button');
  const mobileMenu = $('#mobile-nav');
  const mobileMenuPanel = $('.mobile-nav-panel');
  const mobileMenuClose = $('.mobile-nav-close');
  const mainNav = $('.main-nav');
  const navActions = $('.nav-actions');
  // Recalculate the home page layout after the viewport changes.
  const updateHomeLayout = () => {
    if (mobileMenu.open) mobileMenu.close();
    $('#date-range-picker').hidden = true;
    if (homeMobileLayout.matches) {
      mobileMenuClose.before(themeToggle);
      mobileMenuPanel.append(mainNav);
    } else {
      menuButton.before(themeToggle);
      navActions.before(mainNav);
    }
    renderThemeIcon();
  };
  homeMobileLayout.addEventListener('change', updateHomeLayout);
  updateHomeLayout();
  // Toggle the compact navigation menu and update its accessible state.
  menuButton.addEventListener('click', () => {
    mobileMenu.setAttribute('aria-label', language === 'en' ? 'Main menu' : 'Ana menü');
    mobileMenuClose.setAttribute('aria-label', language === 'en' ? 'Close menu' : 'Menüyü kapat');
    mobileMenu.showModal();
    menuButton.setAttribute('aria-expanded', 'true');
  });
  mobileMenu.addEventListener('close', () => menuButton.setAttribute('aria-expanded', 'false'));
  mobileMenuClose.addEventListener('click', () => mobileMenu.close());
  mobileMenu.addEventListener('click', (event) => {
    if (event.target === mobileMenu) mobileMenu.close();
  });
  mainNav.addEventListener('click', (event) => {
    if (mobileMenu.open && event.target.closest('a')) mobileMenu.close();
  });
  // Require an account before changing a vehicle's saved state.
  $('#car-grid').addEventListener('click', async (event) => {
    const button = event.target.closest('[data-favorite]'); if (!button) return;
    const user = currentUser(); if (!user) { openAuth('login'); return; }
    const id = Number(button.dataset.favorite); const isFavorite = (user.favoriteIds || []).map(Number).includes(id);
    try {
      if (isFavorite) await api(`/api/favoriler/${encodeURIComponent(id)}?email=${encodeURIComponent(user.email)}`, { method: 'DELETE' });
      else await api('/api/favoriler', { method: 'POST', body: JSON.stringify({ email: user.email, arac_id: id }) });
      user.favoriteIds = isFavorite ? (user.favoriteIds || []).filter((item) => Number(item) !== id) : [...(user.favoriteIds || []), id]; saveUser(user); renderCars(); showToast(isFavorite ? (language === 'en' ? 'Removed from favorites.' : 'Favorilerden kaldırıldı.') : (language === 'en' ? 'Added to favorites.' : 'Favorilere eklendi.'), 'success');
    } catch (error) { showToast(error.message || (language === 'en' ? 'Could not update favorites.' : 'Favoriler güncellenemedi.'), 'error'); }
  });

  ['#car-grid', '#filtered-grid'].forEach((selector) => $(selector).addEventListener('click', (event) => {
    const button = event.target.closest('[data-photo-step]');
    if (!button) return;
    event.preventDefault(); event.stopPropagation();
    const photoBox = button.closest('.car-photo');
    let photos = [];
    try { photos = JSON.parse(photoBox.dataset.photos || '[]'); } catch { return; }
    if (photos.length < 2) return;
    const index = (Number(photoBox.dataset.photoIndex || 0) + Number(button.dataset.photoStep) + photos.length) % photos.length;
    photoBox.dataset.photoIndex = String(index);
    photoBox.style.backgroundImage = `url(${JSON.stringify(photos[index])})`;
    photoBox.querySelector('.car-photo-count').textContent = `${index + 1}/${photos.length}`;
  }));

  window.JetRentLanguage.watch(next => {
    language = next;
    applyLanguage();
  });
  applyLanguage();
  void loadCars();
})();
