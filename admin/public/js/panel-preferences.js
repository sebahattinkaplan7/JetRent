(() => {
    const root = document.documentElement;
    root.dataset.mode=parent.document.documentElement.dataset.mode;
    const labels = {
        'Araç Ekle':'Add vehicle','Araç Sil':'Delete vehicle','Temizle':'Clear','Vazgeç':'Cancel','Tamam':'OK',
        'Haritayı büyüt':'Expand map','Haritayı küçült':'Shrink map','Konumumu bul':'Find my location',
        'Okul, hastane, mahalle veya adres ara':'Search for a school, hospital or address',
        'Adresi, ili ve ilçeyi temizle':'Clear address, city and district','Yer veya adres ara':'Search for a place or address',
        'Şehir / bölge...':'City / region...','İlçe / semt (isteğe bağlı)':'District (optional)',
        'Plaka · Örn: 01 ABC 0001':'Plate · e.g. 01 ABC 0001','Marka...':'Make...','Model...':'Model...',
        'Yakıt tipini seçin':'Select fuel type','Benzin':'Petrol','Dizel':'Diesel','Hibrit':'Hybrid','Elektrik':'Electric',
        'Vites tipini seçin':'Select transmission','Manuel':'Manual','Otomatik':'Automatic','Yarı otomatik':'Semi-automatic',
        'Kiralama fiyatları ve km sınırları':'Rental rates and mileage limits','Provizyon':'Deposit','Para birimi':'Currency',
        'En fazla 10 fotoğraf seçebilirsiniz.':'Choose up to 10 photos.','Açıklama (en fazla 100 karakter)':'Description (up to 100 characters)',
        'Şehir seçin (isteğe bağlı)':'Select city (optional)','İlçe seçin (isteğe bağlı)':'Select district (optional)',
        'Marka seçin (isteğe bağlı)':'Select make (optional)','Model seçin (isteğe bağlı)':'Select model (optional)',
        'Filtreleyin / araç seçin...':'Filter / select a vehicle...','Maks. km':'Max. km',
        'Kampanya Yönetimi':'Campaign management','Kuponlu kampanya oluştur':'Create a coupon campaign',
        'Kupon kodu':'Coupon code','Yüzde indirim (%)':'Percentage discount (%)','Sabit indirim':'Fixed discount',
        'Kampanya başlığı (Örn: İlk kiralamana özel)':'Campaign title (e.g. First rental offer)','Kısa slogan (Örn: Yola avantajlı çık!)':'Short slogan',
        'Yüzde indirimine üst limit koyabilirsin. Sabit indirim seçilen para biriminde geçerlidir.':'You can cap percentage discounts. Fixed discounts use the selected currency.',
        'Saat':'Hours','Gün':'Days','Minimum kiralama süresi':'Minimum rental duration','Minimum kiralama süresi birimi':'Minimum rental duration unit',
        'Kupon için süre şartı yoksa boş bırakın.':'Leave blank if the coupon has no minimum rental duration.','Bitiş tarihi ve saati':'End date and time',
        'Tarih ve saat seç':'Select date and time',
        'Yalnızca hesabın ilk kiralamasında kullanılabilsin':'Only valid for the first rental','Kampanyayı yayınla':'Publish campaign','Aktif kampanyalar':'Active campaigns',
        'Buradan kuponlu ve eski araç fiyatı kampanyalarını ayrı ayrı silebilirsin.':'Manage coupon and vehicle price campaigns here.',
        'JetRent · Kiralama takibi':'JetRent · Rental tracking','Alış, iade ve iptal sekmelerinde karar bekleyen talepler yer alır.':'Review pending requests in the pickup, return and cancellation tabs.',
        'Kiralama ara':'Find rental','Alış':'Pickup','İade':'Return','İptal':'Cancellation','Kiralamalar':'Rentals','Geçmiş':'History',
        'Alış onayı bekleyenler':'Pending pickups','İade onayı bekleyenler':'Pending returns','İptal onayı bekleyenler':'Pending cancellations',
        'Yaklaşan ve devam eden kiralamalar':'Upcoming and active rentals','İşlem geçmişi · Son 300 kayıt':'History · Last 300 entries',
        'Müşteri':'Customer','Araç':'Vehicle','Kiralama süresi':'Rental duration','Kullanılan süre':'Time used','Kalan süre':'Time left','Aşan süre':'Overdue','Durum':'Status','Süre':'Duration','İşlem':'Action','Tarih':'Date','Sil':'Delete'
    };
    for (const [tr,en,unit,period] of [['Dakikalık','Minute','dakika','minute'],['Saatlik','Hourly','saat','hour'],['Günlük','Daily','gün','day'],['Haftalık','Weekly','hafta','week'],['Aylık','Monthly','ay','month']]) {
        labels[tr+' fiyat'+(tr==='Aylık'?' (30 gün)':'')]=en+' rate'+(tr==='Aylık'?' (30 days)':'');
        labels[tr+' km sınırı']=en+' km limit';
        labels['Fiyat / '+unit]='Price / '+period;
    }
    // Wait for the original markup before saving captions for later language changes.
    document.addEventListener('DOMContentLoaded',()=>{
        // Bind only initial UI labels. Never replace typed values or data returned by the API.
        const bindings=[];
        // Remember the original captions before changing the language.
        function bind(node,property) {
            const raw=node[property], key=raw?.trim();
            if (!Object.hasOwn(labels,key)) return;
            const translated=raw.replace(key,labels[key]);
            bindings.push(en=>{
                if (node[property]===raw || node[property]===translated) node[property]=en?translated:raw;
            });
        }
        for (const element of document.querySelectorAll('h1,h2,h3,th,label,.end-head b,button,button span,p,.help,.info,option[value],.check')) {
            if (element.closest('tbody,.leaflet-container,#campaignList')) continue;
            for (const child of element.childNodes) if (child.nodeType===Node.TEXT_NODE) bind(child,'nodeValue');
        }
        for (const el of document.querySelectorAll('[placeholder]')) bind(el,'placeholder');
        for (const el of document.querySelectorAll('[title]')) bind(el,'title');
        for (const el of document.querySelectorAll('[aria-label]')) bind(el,'ariaLabel');
        // Apply the saved panel theme and translate its controls.
        window.applyPanelPreferences=(lang,mode)=>{
            root.dataset.mode=mode;
            root.lang=lang;
            for (const update of bindings) update(lang==='en');
        };
        const host=parent.document.documentElement;
        window.applyPanelPreferences(host.lang,host.dataset.mode);
    });
})();

// Leave native select, multiline, OTP and button actions to their own controls.
document.addEventListener('keydown', event => {
    const input = event.target;
    if (event.key !== 'Enter' || event.isComposing || event.defaultPrevented ||
        event.ctrlKey || event.altKey || event.metaKey || event.shiftKey ||
        !input.matches('input:not([type=checkbox],[type=radio],[type=file])')) return;
    const scope = input.closest('#campaignForm, #aracSilForm, #aracForm, .column-search');
    if (!scope) return;
    const fields = [...scope.querySelectorAll('input:not([readonly],[type=hidden],[type=checkbox],[type=radio]), select, textarea, #fuelTypeToggle, #transmissionToggle, #pickEnd')]
        .filter(field => !field.disabled && field.getClientRects().length);
    const index = fields.indexOf(input);
    if (index < 0) return;
    event.preventDefault();
    if (!event.repeat) fields[index + 1]?.focus();
});
