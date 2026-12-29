(() => {
  const provinces = [
    'Adana', 'Adıyaman', 'Afyonkarahisar', 'Ağrı', 'Amasya', 'Ankara', 'Antalya', 'Artvin',
    'Aydın', 'Balıkesir', 'Bilecik', 'Bingöl', 'Bitlis', 'Bolu', 'Burdur', 'Bursa',
    'Çanakkale', 'Çankırı', 'Çorum', 'Denizli', 'Diyarbakır', 'Edirne', 'Elazığ', 'Erzincan',
    'Erzurum', 'Eskişehir', 'Gaziantep', 'Giresun', 'Gümüşhane', 'Hakkari', 'Hatay', 'Isparta',
    'Mersin', 'İstanbul', 'İzmir', 'Kars', 'Kastamonu', 'Kayseri', 'Kırklareli', 'Kırşehir',
    'Kocaeli', 'Konya', 'Kütahya', 'Malatya', 'Manisa', 'Kahramanmaraş', 'Mardin', 'Muğla',
    'Muş', 'Nevşehir', 'Niğde', 'Ordu', 'Rize', 'Sakarya', 'Samsun', 'Siirt',
    'Sinop', 'Sivas', 'Tekirdağ', 'Tokat', 'Trabzon', 'Tunceli', 'Şanlıurfa', 'Uşak',
    'Van', 'Yozgat', 'Zonguldak', 'Aksaray', 'Bayburt', 'Karaman', 'Kırıkkale', 'Batman',
    'Şırnak', 'Bartın', 'Ardahan', 'Iğdır', 'Yalova', 'Karabük', 'Kilis', 'Osmaniye', 'Düzce',
  ];
  const districts = [
    ['Girne', /\b(girne|kyrenia)\b/],
    ['Lefke', /\b(lefke|lefka)\b/],
    ['Lefkoşa', /\b(lefkosa|nicosia)\b/],
    ['Gazimağusa', /\b(gazimagusa|magusa|famagusta)\b/],
    ['İskele', /\b(iskele|trikomo)\b/],
    ['Güzelyurt', /\b(guzelyurt|morphou)\b/],
  ];
  // Normalize spelling and case for comparisons between location fields.
  const normalizeLocation = (value) => String(value ?? '').toLocaleLowerCase('tr-TR')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ı/g, 'i').trim();
  const provinceKeys = new Set(provinces.map(normalizeLocation));
  const kktcCountry = /\b(?:kktc|trnc|kuzey kibris|north(?:ern)? cyprus)\b/;
  const kktcLocality = /\b(?:catalkoy|alsancak|lapta|dikmen|bellapais|ozankoy|esentepe|tatlisu|karpaz|gecitkale|bafra)\b/;
  // Read the city from the supported vehicle fields.
  const cityOf = (car) => normalizeLocation(car?.sehir || car?.city || car?.il).split(/[,·]/, 1)[0].trim();
  // Read the district or locality associated with a vehicle.
  const localityOf = (car) => [cityOf(car), normalizeLocation(car?.ilce || car?.district)].join(' ').trim();
  // Get the saved address used when matching location details.
  const addressOf = (car) => normalizeLocation(car?.acik_adres || car?.acikAdres || car?.address);
  // Check whether the address already contains the district name.
  const hasDistrict = (value) => districts.some(([, aliases]) => aliases.test(value));
  // Recognize locations in Northern Cyprus for the country selector.
  const isKktcCity = (value) => districts.some(([name]) => normalizeLocation(name) === normalizeLocation(value));

  // Determine the region used to group vehicles in country filters.
  function vehicleRegion(car) {
    const country = normalizeLocation(car?.ulke || car?.country || car?.country_name || car?.country_code || car?.ulke_adi || car?.ulke_kodu);
    const address = addressOf(car);
    if (kktcCountry.test(country) || kktcCountry.test(address)) return 'kktc';
    if (provinceKeys.has(cityOf(car))) return 'turkey';
    const locality = localityOf(car);
    if (hasDistrict(locality) || kktcLocality.test(locality)) return 'kktc';
    if (/^(?:tr|tur|turkey|turkiye)$/.test(country) || /\b(?:turkiye|turkey)\b/.test(address)) return 'turkey';
    if (/^(?:|cy|cyprus|kibris)$/.test(country) && (hasDistrict(address) || kktcLocality.test(address))) return 'kktc';
    return null;
  }

  // Collect the city choices used by the location filter.
  function cityNames(includeTurkey = true, includeKktc = true, query = '') {
    const key = normalizeLocation(query);
    return [
      ...(includeTurkey ? provinces.filter((name) => normalizeLocation(name).includes(key)) : []),
      ...(includeKktc ? districts.filter(([name, aliases]) => normalizeLocation(name).includes(key) || aliases.test(key)).map(([name]) => name) : []),
    ];
  }

  // Compare the requested city with the vehicle's location information.
  function vehicleMatchesCity(car, query) {
    const key = normalizeLocation(query);
    if (!key) return true;
    if (provinceKeys.has(key)) return cityOf(car) === key;
    const district = districts.find(([name]) => normalizeLocation(name) === key);
    if (district) return vehicleRegion(car) === 'kktc' && district[1].test(localityOf(car) + ' ' + addressOf(car));
    return localityOf(car).includes(key) || addressOf(car).includes(key);
  }

  const locations = { cityNames, isKktcCity, normalizeLocation, vehicleRegion, vehicleMatchesCity };
  if (typeof module !== 'undefined' && module.exports) module.exports = locations;
  else window.JetRentLocations = locations;
})();
