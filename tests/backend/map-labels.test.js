'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const facilityLabel=require('../../admin/public/js/place-label.js');

// OpenMapTiles can repeat the original name in name_en even without a translation.
test('TR and EN place types, copied localized fields and official names', () => {
    const checks = [
        ['university', 'Ankara Üniversitesi Cebeci Yerleşkesi', 'Ankara University Cebeci Campus'],
        ['hospital', 'Hacettepe Üniversitesi Hastaneleri', 'Hacettepe University Hospitals'],
        ['college', 'İzmir Konak Meslek Yüksekokulu', 'İzmir Konak Vocational College'],
        ['hospital', 'Ada Eğitim ve Araştırma Hastanesi Merkez Binası', 'Ada Training and Research Hospital Merkez Building'],
        ['pharmacy', 'Reşat Cengiz Eczanesi', 'Reşat Cengiz Pharmacy'],
        ['pharmacy', 'Çetinkaya Eczanesi', 'Çetinkaya Pharmacy'],
        ['school', 'Özel Anka İlköğretim Okulu', 'Anka Private Primary School'],
        ['school', 'Atatürk İlköğretim Okulu', 'Atatürk Primary School'],
        ['pharmacy', 'Örnek Eczanesi', 'Örnek Pharmacy'],
        ['school', 'Cumhuriyet Anadolu Lisesi', 'Cumhuriyet Anatolian High School'],
        ['hospital', 'Merkez Devlet Hastanesi', 'Merkez State Hospital'],
        ['park', 'Gençlik Parkı', 'Gençlik Park'],
        ['road', 'Fatih Caddesi', 'Fatih Avenue'],
        ['road', '15. Sokak', '15. Street'],
        ['place', 'Merkez Mahallesi', 'Merkez Neighbourhood'],
        ['place', 'Demre', 'Demre'],
        ['place', 'Küçükkum', 'Küçükkum'],
    ];
    // Check both language fields and the fallback name so a copied translation cannot hide the category.
    for (const [kind,name,en] of checks) {
        for (const props of [{class:kind,name,name_en:name},{class:kind,name,'name:en':name},{class:kind,name}]) {
            assert.equal(facilityLabel(props,'en'),en);
            assert.equal(facilityLabel(props,'tr'),name);
        }
    }
    assert.equal(facilityLabel({class:'school',name:'Ada Okulu',name_en:'Island Academy'},'en'),'Island Academy');
    assert.equal(facilityLabel({class:'pharmacy',name:'A Eczanesi','name:en':'Central Pharmacy'},'en'),'Central Pharmacy');
    assert.equal(facilityLabel({class:'pharmacy','name:tr':'Çınar Eczanesi',name:'Sycamore Pharmacy'},'tr'),'Çınar Eczanesi');
    assert.equal(facilityLabel({class:'poi',subclass:'pharmacy',name:'Eczane',name_en:'Eczane'},'en'),'Pharmacy');
});
