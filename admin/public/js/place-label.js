'use strict';
// Pair each place category with its Turkish forms and English display name.
const facilityTypes = [
    ['pharmacy', 'Eczane', 'Eczanesi', 'Pharmacy'],
    ['kindergarten', 'Anaokulu', 'Anaokulu', 'Kindergarten'],
    ['school', 'İlkokul', 'İlkokulu', 'Primary School'],
    ['school', 'Ortaokul', 'Ortaokulu', 'Middle School'],
    ['school', 'Lise', 'Lisesi', 'High School'],
    ['school', 'Okul', 'Okulu', 'School'],
    ['university', 'Üniversite', 'Üniversitesi', 'University'],
    ['college', 'Kolej', 'Koleji', 'College'],
    ['hospital', 'Hastane', 'Hastanesi', 'Hospital'],
    ['doctors', 'Sağlık merkezi', 'Sağlık merkezi', 'Health Centre'],
    ['clinic', 'Klinik', 'Kliniği', 'Clinic'],
    ['school', 'İlköğretim Okulu', 'İlköğretim Okulu', 'Primary School'],
    ['school', 'Anadolu Lisesi', 'Anadolu Lisesi', 'Anatolian High School'],
    ['school', 'Mesleki ve Teknik Anadolu Lisesi', 'Mesleki ve Teknik Anadolu Lisesi', 'Vocational and Technical Anatolian High School'],
    ['school', 'Fen Lisesi', 'Fen Lisesi', 'Science High School'],
    ['school', 'Anaokulu', 'Anaokulu', 'Kindergarten'],
    ['university', 'Fakülte', 'Fakültesi', 'Faculty'],
    ['school', 'Eğitim Merkezi', 'Eğitim Merkezi', 'Education Centre'],
    ['clinic', 'Aile Sağlığı Merkezi', 'Aile Sağlığı Merkezi', 'Family Health Centre'],
    ['hospital', 'Devlet Hastanesi', 'Devlet Hastanesi', 'State Hospital'],
    ['hospital', 'Tıp Merkezi', 'Tıp Merkezi', 'Medical Centre'],
    ['clinic', 'Sağlık Ocağı', 'Sağlık Ocağı', 'Health Centre'],
    ['dentist', 'Diş Kliniği', 'Diş Kliniği', 'Dental Clinic'],
    ['veterinary', 'Veteriner Kliniği', 'Veteriner Kliniği', 'Veterinary Clinic'],
    ['place_of_worship', 'Cami', 'Camii', 'Mosque'],
    ['place_of_worship', 'Camisi', 'Camisi', 'Mosque'],
    ['place_of_worship', 'Kilise', 'Kilisesi', 'Church'],
    ['library', 'Kütüphane', 'Kütüphanesi', 'Library'],
    ['townhall', 'Belediye', 'Belediyesi', 'Municipality'],
    ['police', 'Polis Merkezi', 'Polis Merkezi', 'Police Station'],
    ['post_office', 'Postane', 'Postanesi', 'Post Office'],
    ['fire_station', 'İtfaiye', 'İtfaiyesi', 'Fire Station'],
    ['bank', 'Banka', 'Bankası', 'Bank'],
    ['fuel', 'Benzin İstasyonu', 'Benzin İstasyonu', 'Petrol Station'],
    ['parking', 'Otopark', 'Otoparkı', 'Car Park'],
    ['bus_station', 'Otogar', 'Otogarı', 'Bus Terminal'],
    ['bus_stop', 'Otobüs Durağı', 'Otobüs Durağı', 'Bus Stop'],
    ['station', 'Tren İstasyonu', 'Tren İstasyonu', 'Railway Station'],
    ['aerodrome', 'Havalimanı', 'Havalimanı', 'Airport'],
    ['restaurant', 'Restoran', 'Restoranı', 'Restaurant'],
    ['hotel', 'Otel', 'Oteli', 'Hotel'],
    ['mall', 'Alışveriş Merkezi', 'Alışveriş Merkezi', 'Shopping Centre'],
    ['park', 'Park', 'Parkı', 'Park'],
    ['park', 'Milli Park', 'Milli Parkı', 'National Park'],
    ['museum', 'Müze', 'Müzesi', 'Museum'],
    ['stadium', 'Stadyum', 'Stadyumu', 'Stadium'],
    ['beach', 'Plaj', 'Plajı', 'Beach'],
    ['castle', 'Kale', 'Kalesi', 'Castle'],
    ['cemetery', 'Mezarlık', 'Mezarlığı', 'Cemetery'],
    ['place', 'Mahalle', 'Mahallesi', 'Neighbourhood'],
    ['place', 'Köy', 'Köyü', 'Village'],
    ['road', 'Cadde', 'Caddesi', 'Avenue'],
    ['road', 'Sokak', 'Sokağı', 'Street'],
    ['road', 'Bulvar', 'Bulvarı', 'Boulevard'],
    ['road', 'Yol', 'Yolu', 'Road'],
    ['road', 'Köprü', 'Köprüsü', 'Bridge'],
    ['road', 'Meydan', 'Meydanı', 'Square'],
    ['road', 'Otoyol', 'Otoyolu', 'Motorway'],
    ['road', 'Tünel', 'Tüneli', 'Tunnel'],
    ['road', 'Kavşak', 'Kavşağı', 'Junction'],
];
// A localized field can be a copy of the original name, not a translation.
// Match the longest facility type first, so a primary school is not just a school.
const foldLabel = (text,lang) => text.toLocaleLowerCase(lang).replaceAll('ı','i').normalize('NFC');
const labelRules = {en:[],tr:[]};
const categoryLabels = new Map();
for (const [kind,tr,suffix,en] of facilityTypes) {
    if (!categoryLabels.has(kind) || tr === 'Okul') categoryLabels.set(kind, {tr,en});
    for (const text of new Set([tr,suffix])) labelRules.en.push({key:foldLabel(text,'tr'), label:en, kind});
    labelRules.tr.push({key:foldLabel(en,'en'), label:suffix, simple:tr, kind});
}
for (const rules of Object.values(labelRules)) rules.sort((a,b)=>b.key.length-a.key.length);

const compoundTerms = new Map([
    ['üniversitesi','University'], ['hastaneleri','Hospitals'], ['hastanesi','Hospital'],
    ['lisesi','High School'], ['okulu','School'], ['ilkokulu','Primary School'],
    ['ortaokulu','Middle School'], ['eczanesi','Pharmacy'], ['kilisesi','Church'],
    ['kampüsü','Campus'], ['yerleşkesi','Campus'], ['binasi','Building'],
    ['duraği','Stop'], ['istasyonu','Station'], ['fakültesi','Faculty'],
    ['konukevi','Guest House'], ['vakfi','Foundation'], ['yüksekokulu','College'],
]);
const compoundPhrases = [
    ['Mesleki ve Teknik Anadolu Lisesi', 'Vocational and Technical Anatolian High School'],
    ['Eğitim ve Araştırma Hastanesi', 'Training and Research Hospital'],
    ['Meslek Yüksekokulu', 'Vocational College'], ['Tıp Fakültesi', 'Faculty of Medicine'],
    ['Botanik Bahçesi', 'Botanical Garden'], ['Teknik Üniversitesi', 'Technical University'],
    ['İlköğretim Okulu', 'Primary School'], ['Anadolu Lisesi', 'Anatolian High School'],
    ['Devlet Hastanesi', 'State Hospital'], ['Otobüs Durağı', 'Bus Stop'],
].map(([phrase,label])=>[foldLabel(phrase,'tr').split(' '),label]);

// Translate institution types inside multi-part place names.
function compoundLabel(source, normalized) {
    const keys = normalized.split(' ');
    if (!keys.slice(0,-1).some(key=>compoundTerms.has(key)) && !keys.includes('yüksekokulu') && !keys.includes('hastaneleri')) return source;
    const words = source.split(' ');
    const result = [];
    for (let i=0; i<words.length; i++) {
        const phrase = compoundPhrases.find(([parts])=>parts.every((word,k)=>keys[i+k]===word));
        if (phrase) {
            result.push(phrase[1]);
            i += phrase[0].length - 1;
        } else {
            result.push(compoundTerms.get(keys[i]) || words[i]);
        }
    }
    return result.join(' ');
}

// Prefer the localized map name and translate known types that remain untranslated.
function facilityLabel(properties, language) {
    const en = language === 'en';
    const localized = properties['name:'+language] || properties['name_'+language];
    let source = (localized?.trim() || properties.name || properties['name:latin'] || properties.name_en || '')
        .trim().normalize('NFC').replace(/\s+/gu, ' ');
    const kinds = [properties.subclass,properties.class];
    const isRoad = properties.class === 'road';
    if (!source) {
        const type = categoryLabels.get(properties.subclass) || categoryLabels.get(properties.class);
        return isRoad || kinds.includes('place') ? '' : type?.[language] || '';
    }
    let normalized = foldLabel(source,en?'tr':'en');
    if (en && !isRoad && !kinds.includes('place')) {
        source = compoundLabel(source, normalized);
        normalized = foldLabel(source, 'tr');
    }
    for (const {key, label, simple, kind} of labelRules[en?'en':'tr']) {
        if ((kind === 'road') !== isRoad) continue;
        if (kinds.includes('place') && kind !== 'place') continue;
        if (!en && (!kinds.includes(kind) || localized)) continue;
        if (normalized === key) return simple || label;
        if (normalized.endsWith(' ' + key)) {
            const base = source.slice(0, -(key.length+1));
            if (en && /^(school|kindergarten|college|university|hospital|clinic)$/.test(kind)
                && /^Özel /iu.test(base)) return base.slice(5) + ' Private ' + label;
            return base + ' ' + label;
        }
        if (normalized.startsWith(key + ' ')) return (simple || label) + source.slice(key.length);
    }
    return source;
}

if (typeof module !== 'undefined' && module.exports) module.exports = facilityLabel;
