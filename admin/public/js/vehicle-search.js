// Location search for the vehicle editor. Never send admin credentials to the geocoder.
function setupVehicleSearch(map, selectPlace, resetPoint, getLanguage) {
    // Check whether location suggestions should use English labels.
    const en = () => getLanguage() === 'en';
    const input = document.getElementById('acikAdres');
    const list = document.getElementById('placeResults');
    const district = document.getElementById('ilce');
    const city = document.getElementById('sehir');
    const school = /(?:okul|lise|kolej|üniversite|universite|fakülte|anaokul|school|university)/i;
    const hospital = /(?:hastane|sağlık|saglik|klinik|hospital|clinic|tıp merkezi)/i;
    const suffix = /(?:^|\s)(mahalle(?:si)?|mah|mh|köyü?|koyu|ilçe(?:si)?|ilce(?:si)?|beldesi|semt[i]?)\.?(?=\s|,|$)/giu;
    const kindsEn = {
        school:'School',university:'University',college:'College',kindergarten:'Kindergarten',
        pharmacy:'Pharmacy',hospital:'Hospital',clinic:'Clinic',doctors:'Health centre',
        town:'Town',suburb:'Neighbourhood',neighbourhood:'Neighbourhood',quarter:'Neighbourhood',
        village:'Village',hamlet:'Hamlet',city:'City',district:'District',county:'County',
        state:'Province',country:'Country',bus_stop:'Bus stop',street:'Street'
    };
    const grades = {pharmacy:'Eczane',school:'Okul',university:'Üniversite',college:'Kolej',kindergarten:'Anaokulu',
        hospital:'Hastane',clinic:'Klinik',doctors:'Sağlık merkezi',town:'İlçe',suburb:'Mahalle',
        neighbourhood:'Mahalle',quarter:'Mahalle',village:'Köy',hamlet:'Köy',city:'Şehir',
        district:'İlçe',county:'İlçe',state:'İl',country:'Ülke',bus_stop:'Durak',street:'Sokak'};
    // Normalize location text before matching or removing duplicates.
    const key = s=>String(s||'').toLocaleLowerCase('tr').normalize('NFD').replace(/\p{M}/gu,'').replace(/ı/g,'i').trim();
    // Keep one suggestion for each distinct place.
    const unique = values=>[...new Set(values.filter(Boolean))].join(', ');
    let timer, controller, choices = [], active = -1, enterPending = false;
    // Dismiss the results and reset the highlighted choice.
    function close() {
        clearTimeout(timer);
        controller?.abort();
        controller = null;
        choices = [];
        enterPending = false;
        active = -1;
        list.hidden = true;
        list.replaceChildren();
        input.removeAttribute('aria-activedescendant');
        input.setAttribute('aria-expanded','false');
    }
    // Show feedback inside the vehicle location search box.
    function message(text) {
        list.textContent = text;
        list.hidden = false;
        input.setAttribute('aria-expanded','true');
    }
    // Apply the chosen place and close the list of matches.
    function choose(index) {
        const feature = choices[index];
        if (!feature) return;
        close();
        const p = feature.properties;
        const [lng,lat] = feature.geometry.coordinates;
        const kind = p.osm_value;
        const zoom = p.type==='country' ? 6 : p.type==='state' ? 10 :
            kind==='city' ? 12 : kind==='town' || p.type==='county' ? 14 :
            ['district','locality'].includes(p.type) || ['village','hamlet'].includes(kind) ? 16 :
            p.type==='street' ? 17 : 18;
        const point = L.latLng(lat,lng);
        map.setView(point,zoom,{animate:false});
        const province = p.countrycode==='CY' ? p.county : p.state;
        const town = p.city?.split('/')[0];
        const county = [p.county,town,kind==='town' && p.name].find(v=>v && key(v)!==key(province));
        selectPlace(point, {
            type:p.osm_value || p.type, name:p.name, display_name:unique([p.name,p.locality,p.district,town,p.county,province,p.country]),
            address:{state:province,city:province || town || p.name,county,city_district:county,
                suburb:p.district,neighbourhood:p.locality,road:p.street,house_number:p.housenumber,
                postcode:p.postcode,country:p.country}
        });
        input.blur();
    }
    // Mark the suggestion that keyboard navigation will select.
    function highlight(index) {
        if (!choices.length) return;
        active = (index+choices.length)%choices.length;
        Array.from(list.children).forEach((row,i)=>row.setAttribute('aria-selected',String(i===active)));
        const item = list.children[active];
        input.setAttribute('aria-activedescendant',item.id);
        item.scrollIntoView({block:'nearest'});
    }
    // Look up matching places for the current address input.
    async function search() {
        const raw = input.value.trim();
        if (raw.length<2 || controller) return;
        const request = new AbortController();
        controller = request;
        const timeout = setTimeout(()=>request.abort(),8500);
        const query = raw.toLocaleLowerCase('tr');
        const institution = /(?:eczane|pharmacy)/i.test(query) ? /^pharmacy$/ : school.test(query) ? /^(school|university|college|kindergarten)$/ :
            hospital.test(query) ? /^(hospital|clinic|doctors|healthcare)$/ : null;
        const area = !institution && query.match(suffix);
        const term = area ? query.replace(suffix,' ').replace(/\s+/g,' ').trim() : raw;
        const center = map.getCenter();
        message(en()?'Searching for a location…':'Konum aranıyor…');
        try {
            const params = new URLSearchParams({q:term || raw,limit:'12',lang:en()?'en':'default',
                lat:center.lat.toFixed(2),lon:center.lng.toFixed(2),zoom:Math.min(map.getZoom(),10)});
            if (area) for (const layer of ['city','district','locality','county','other']) params.append('layer',layer);
            const response = await fetch('https://photon.komoot.io/api/?'+params,{
                signal:request.signal,credentials:'omit',referrerPolicy:'no-referrer'
            });
            if (!response.ok) throw Error();
            const {features} = await response.json();
            if (controller!==request) return;
            const preferred = [key(city.value),key(district.value)].filter(Boolean);
            // Rank location matches by how closely they match the search.
            const score = ({properties:p})=>{
                const kind = p.osm_value;
                const region = [p.city,p.district,p.county,p.state].map(key);
                return (institution?.test(kind)?100:0) + (area && ['city','district','county','locality'].includes(p.type)?50:0)
                    + (key(p.name)===key(term)?20:0) + (preferred.some(name=>region.includes(name))?6:0)
                    + (['TR','CY'].includes(p.countrycode)?3:0) - (kind==='bus_stop'?10:0);
            };
            choices = features.filter(f=>{
                const [x,y]=f.geometry?.coordinates || [];
                return f.properties && Number.isFinite(x) && Number.isFinite(y) && Math.abs(x)<=180 && Math.abs(y)<85.05;
            }).sort((a,b)=>score(b)-score(a)).slice(0,8);
            if (!choices.length) {
                message(en()?'No places found. Try including the city or district.':'Yer bulunamadı. İl veya ilçe adını da yazarak deneyin.');
                return;
            }
            if (enterPending || choices.length===1) return choose(0);
            list.replaceChildren();
            choices.forEach(({properties:p},index)=>{
                const row=document.createElement('div');
                row.id='place-'+index;
                row.setAttribute('role','option');
                const title=document.createElement('strong'), info=document.createElement('small');
                title.textContent=facilityLabel({ ...p, class:p.osm_value },getLanguage()) || unique([p.street,p.housenumber]) || p.city;
                const kinds=en()?kindsEn:grades;
                const type=kinds[p.osm_value] || kinds[p.type];
                info.textContent=unique([type,p.locality,p.district,p.city,p.county,p.state,p.country].filter(v=>v!==title.textContent));
                row.append(title,info);
                row.addEventListener('mousedown',e=>e.preventDefault());
                row.addEventListener('click',()=>choose(index));
                list.append(row);
            });
        } catch {
            if (controller===request) message(en()?'Search is unavailable. Try again or select a point on the map.':'Arama servisine ulaşılamadı. Tekrar deneyin veya haritadan seçin.');
        } finally {
            clearTimeout(timeout);
            if (controller===request) { controller=null; enterPending=false; }
        }
    }
    input.addEventListener('input',()=>{
        close();
        resetPoint();
        if (input.value.trim().length>=2) timer=setTimeout(search,650);
    });
    // Handle keyboard navigation while leaving ordinary text entry to the browser.
    input.addEventListener('keydown',event=>{
        if (event.isComposing) return;
        if (event.key==='Enter') {
            event.preventDefault();
            if (choices.length) choose(Math.max(active,0));
            else {
                clearTimeout(timer);
                enterPending=true;
                void search();
            }
        } else if (event.key==='Escape') {
            event.stopPropagation();
            close();
        } else if (choices.length && ['ArrowUp','ArrowDown'].includes(event.key)) {
            event.preventDefault();
            highlight(active<0 ? (event.key==='ArrowUp'?choices.length-1:0) : active+(event.key==='ArrowUp'?-1:1));
        }
    });
    document.addEventListener('pointerdown',e=>{if (!e.target.closest('#mapAddressSearch')) close();});
    document.getElementById('clearAddressButton').addEventListener('click',()=>{
        close();
        resetPoint();
        city.value=district.value=input.value='';
        input.focus();
    });
    // Refresh location labels when the panel language changes.
    close.onLanguageChange = () => {
        if (list.hidden && !controller) return;
        close();
        if (document.activeElement===input && input.value.trim().length>=2) timer=setTimeout(search,180);
    };
    return close;
}
