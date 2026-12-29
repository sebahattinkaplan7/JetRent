(() => {
    'use strict';
    // Find the page element needed by the current control.
    const $ = selector => document.querySelector(selector);
    const sections = new Map([['#araclar','admin'],['#kampanyalar','kampanya'],['#onaylar','onay']]);
    const frame = $('#panel');
    let token = sessionStorage.getItem('jetAdmin');
    let challengeId, renewalTimer, version = 0;
    const page = Array.from(crypto.getRandomValues(new Uint8Array(16)),n=>n.toString(16).padStart(2,'0')).join('');
    let leaving = false;
    if (performance.getEntriesByType('navigation')[0]?.type !== 'reload') token = null;

    // Manage keyboard input and pasted digits across the verification boxes.
    function digitGroup(id) {
        const group = $('#'+id+'Digits');
        // Create six individually focusable inputs that work together as one code.
        const inputs = Array.from({length:6},(_,index)=>{
            const input = document.createElement('input');
            input.id = index ? id+'-'+index : id;
            input.inputMode = 'numeric';
            input.autocomplete = index ? 'off' : 'one-time-code';
            input.maxLength = index ? 1 : 6;
            input.pattern = '[0-9]';
            input.required = id === 'code';
            input.setAttribute('aria-label',(index+1)+'. rakam');
            input.addEventListener('focus',()=>input.select());
            input.addEventListener('click',()=>input.select());
            // Keep one digit per box and move focus as the administrator types.
            input.addEventListener('input',()=>{
                if (!input.value) return;
                const digits = input.value.replace(/\D/g,'');
                input.value = '';
                fill(index,digits);
            });
            // Distribute a pasted verification code across the group.
            input.addEventListener('paste',event=>{
                event.preventDefault();
                const digits = event.clipboardData.getData('text').replace(/\D/g,'').slice(0,6);
                fill(digits.length===6 ? 0 : index,digits);
            });
            // Support correcting a code with Backspace and the arrow keys.
            input.addEventListener('keydown',event=>{
                if (event.key==='Backspace' && !input.value && index) {
                    event.preventDefault();
                    inputs[index-1].value='';
                    inputs[index-1].focus();
                }
                if (event.key==='ArrowLeft' || event.key==='ArrowRight') {
                    event.preventDefault();
                    inputs[index+(event.key==='ArrowLeft' ? -1 : 1)]?.focus();
                }
            });
            group.append(input);
            return input;
        });
        // Distribute the supplied digits across the code fields.
        function fill(start,digits) {
            if (!digits) return;
            for (let i=0;i<digits.length && start+i<inputs.length;i++) inputs[start+i].value=digits[i];
            inputs[Math.min(start+digits.length,5)].focus();
        }
        return {
            // Join the individual digits into a single verification value.
            value:()=>inputs.map(input=>input.value).join(''),
            // Empty the verification boxes before another login attempt.
            clear:()=>inputs.forEach(input=>{input.value='';}),
            // Check that every required digit has been entered.
            requireAll:required=>inputs.forEach(input=>{input.required=required;})
        };
    }
    const code = digitGroup('code');
    const factor = digitGroup('factor');

    let language = localStorage.getItem('jetAdminLanguage') === 'en' ? 'en' : 'tr';
    // Choose the Turkish or English text for the current interface.
    const t = (tr,en) => language === 'en' ? en : tr;
    const errors = new Map([
        ['Oturum süreniz doldu. Tekrar giriş yapın.','Your session has expired. Sign in again.'],
        ['Oturum geçersiz. Tekrar giriş yapın.','Invalid session. Sign in again.'],
        ['Çok fazla deneme. Lütfen daha sonra tekrar deneyin.','Too many attempts. Try again later.'],
        ['Yönetici giriş bilgileri doğrulanamadı. E-posta ve şifrenizi kontrol edin.','Check your administrator email and password.'],
        ['Kod gönderilemedi. Bir dakika sonra tekrar giriş yapın.','Could not send the code. Try signing in again in one minute.'],
        ['Kod geçersiz veya süresi doldu.','The code is invalid or has expired.'],
        ['Deneme sınırına ulaştınız. 15 dakika sonra tekrar giriş yapın.','Attempt limit reached. Sign in again in 15 minutes.'],
        ['Yerel çıkış yapıldı. Sunucuda çıkış doğrulanamadı.','Signed out locally. Server sign-out could not be confirmed.'],
        ['Giriş yapılamadı.','Sign-in failed.'],
        ['Sunucuya ulaşılamadı. Lütfen tekrar deneyin.','Could not reach the server. Please try again.']
    ]);
    // Show the sign-in failure beside the relevant controls.
    function showError(message) {
        $('#error').dataset.message = message;
        $('#error').textContent = t(message,errors.get(message) || message);
    }
    let theme = localStorage.getItem('jetAdminTheme') === 'dark' ? 'dark' : 'light';
    // Show the sign-in or verification step that matches the current state.
    function syncPanel() {
        frame.contentWindow?.applyPanelPreferences?.(language,theme);
    }
    const sidebar = $('aside');
    const menuButton = $('#menuToggle');
    const narrowMenu = window.matchMedia('(max-width:850px)');
    // Map the requested section to its navigation entry.
    const menuKey = () => narrowMenu.matches ? 'jetAdminMenuSmall' : 'jetAdminMenu';
    // Mark the active section in the administrator menu.
    function updateMenu() {
        const saved = localStorage.getItem(menuKey());
        const collapsed = saved === null ? narrowMenu.matches : saved === 'collapsed';
        sidebar.classList.toggle('collapsed', collapsed);
        menuButton.setAttribute('aria-expanded', String(!collapsed));
        menuButton.title = collapsed ? t('Menüyü genişlet','Expand menu') : t('Menüyü daralt','Collapse menu');
        menuButton.setAttribute('aria-label', menuButton.title);
    }
    // Expand or collapse the section menu for the current screen width.
    menuButton.onclick = () => {
        localStorage.setItem(menuKey(), sidebar.classList.contains('collapsed') ? 'expanded' : 'collapsed');
        updateMenu();
    };
    narrowMenu.addEventListener('change',updateMenu);
    // Refresh the language and theme controls from saved preferences.
    function updatePreferences() {
        updateMenu();
        document.documentElement.dataset.mode=theme;
        $('#languageLabel').textContent=t('Dil','Language');
        $('#themeLabel').textContent=t('Tema','Theme');
        const toggle=$('#themeToggle');
        toggle.title=theme==='light' ? t('Karanlık moda geç','Switch to dark mode') : t('Aydınlık moda geç','Switch to light mode');
        toggle.setAttribute('aria-label',toggle.title);
        $('.caption').textContent=t('Yönetici Paneli','Admin Panel');
        $('nav').setAttribute('aria-label',t('Yönetim bölümleri','Management'));
        const titles=[t('Araç Ekle','Add Vehicle'),t('Kampanya Ekle','Add Campaign'),t('Kiralama onayları','Rental approvals'),t('Çıkış yap','Sign out')];
        document.querySelectorAll('nav a,#logout').forEach((item,i)=>{
            item.querySelector('span').textContent=item.title=titles[i];
            item.setAttribute('aria-label',titles[i]);
            if (item.hasAttribute('aria-current')) frame.title=titles[i];
        });
        syncPanel();
    }
    // Save the new theme and synchronize the embedded panel.
    $('#themeToggle').onclick=()=>{
        theme=theme==='light' ? 'dark' : 'light';
        localStorage.setItem('jetAdminTheme',theme);
        updatePreferences();
    };
    frame.addEventListener('load',syncPanel);
    // Update translated labels and keep the selected language in sync.
    function applyLanguage() {
        updatePreferences();
        document.documentElement.lang = language;
        document.title = 'JetRent | '+t('Yönetici Paneli','Admin Panel');
        $('.languages').setAttribute('aria-label',t('Dil seçimi','Language'));
        for (const option of document.querySelectorAll('[data-lang]')) {
            option.setAttribute('aria-pressed',String(option.dataset.lang === language));
        }
        $('h1').textContent = t('Yönetici Paneli','Admin Panel');
        $('#credentials p').textContent = t('Yönetici hesabınızla giriş yapın.','Sign in with your administrator account.');
        $('label[for=email]').textContent = t('E-posta','Email');
        $('label[for=password]').textContent = t('Şifre','Password');
        $('#email').placeholder = t('E-posta adresiniz','Your email address');
        $('#password').placeholder = t('Şifreniz','Your password');
        $('#eye').setAttribute('aria-label',t('Şifreyi göster','Show password'));
        $('#factorLabel legend').textContent = t('Doğrulama uygulaması kodu','Authenticator app code');
        $('#verification legend').textContent = t('E-posta doğrulama kodu','Email verification code');
        $('#beforeEmail').textContent = t('','Enter the 6-digit code sent to ');
        $('#afterEmail').textContent = t(' adresine gönderdiğimiz 6 haneli kodu girin. Kod 5 dakika geçerlidir.','. The code is valid for 5 minutes.');
        $('#back').textContent = t('Girişe dön','Back to sign in');
        for (const group of document.querySelectorAll('.digits')) {
            group.querySelectorAll('input').forEach((input,i)=>input.setAttribute('aria-label',t((i+1)+'. rakam','Digit '+(i+1))));
        }
        const signIn = $('#credentials button[type=submit]');
        const verify = $('#verification button:not([type=button])');
        signIn.textContent = signIn.disabled ? t('Giriş kontrol ediliyor…','Signing in…') : t('Giriş yap','Sign in');
        verify.textContent = verify.disabled ? t('Doğrulanıyor…','Verifying…') : t('Doğrula ve giriş yap','Verify and sign in');
        showError($('#error').dataset.message || '');
    }
    for (const option of document.querySelectorAll('[data-lang]')) {
        // Remember the chosen language and refresh the panel captions.
        option.onclick = () => {
            language = option.dataset.lang;
            localStorage.setItem('jetAdminLanguage',language);
            applyLanguage();
        };
    }
    applyLanguage();

    // Toggle password visibility without changing the typed password.
    function showPassword(show) {
        $('#password').type = show ? 'text' : 'password';
        $('#eye').setAttribute('aria-pressed',String(show));
    }
    $('#eye').onclick = () => showPassword($('#password').type === 'password');

    // Return to the credential form and show the reason for signing in again.
    function login(message = '') {
        version++;
        clearTimeout(renewalTimer);
        token = challengeId = null;
        sessionStorage.removeItem('jetAdmin');
        sessionStorage.removeItem('jetAdminUntil');
        showPassword(false);
        $('aside').hidden = frame.hidden = $('nav').hidden = $('#logout').hidden = true;
        frame.removeAttribute('srcdoc');
        $('#entry').hidden = $('#credentials').hidden = false;
        $('#verification').hidden = $('#factorLabel').hidden = true;
        factor.requireAll(false);
        $('#password').value = '';
        factor.clear();
        code.clear();
        $('#status').textContent = $('#recipient').textContent = '';
        showError(message);
        $('#email').focus();
    }

    // Contact the administrator session endpoint for the current page.
    function sessionRequest(current,closing) {
        return fetch('/api/admin/session',{
            method:'POST',cache:'no-store',redirect:'error',keepalive:closing,
            headers:{Authorization:'Bearer '+current,'Content-Type':'application/json'},
            body:JSON.stringify({page,closing})
        });
    }

    // Keep the active panel session valid while the administrator is using it.
    async function renew() {
        clearTimeout(renewalTimer);
        const current = token;
        if (!current || leaving) return;
        let delay = 4 * 60000;
        try {
            const response = await sessionRequest(current,false);
            if (current !== token || leaving) return;
            if ([401,403].includes(response.status)) return login('Oturum geçersiz. Tekrar giriş yapın.');
            if (!response.ok) throw Error();
            const data = await response.json();
            if (current !== token || leaving) return;
            if (data.token) {
                token = data.token;
                sessionStorage.setItem('jetAdmin',token);
            }
            sessionStorage.setItem('jetAdminUntil',String(data.expiresAt));
        } catch {
            if (current !== token || leaving) return;
            if (Number(sessionStorage.getItem('jetAdminUntil')) <= Date.now())
                return login('Oturum süreniz doldu. Tekrar giriş yapın.');
            delay = 15000;
        }
        renewalTimer = setTimeout(renew,delay);
    }
    // Notify the server when the manager leaves this panel.
    window.addEventListener('pagehide',()=>{
        leaving = true;
        clearTimeout(renewalTimer);
        if (token) void sessionRequest(token,true).catch(()=>{});
    });
    // Check the session again when browser history restores the page.
    window.addEventListener('pageshow',event=>{
        if (event.persisted) { leaving = false; login(); }
    });

    // Attach the administrator session to protected API requests.
    window.adminFetch = async (url, options = {}) => {
        const endpoint = new URL(url, location.href);
        if (!token || endpoint.origin !== location.origin || !endpoint.pathname.startsWith('/api/')) {
            throw Error('Geçersiz yönetim isteği.');
        }
        const current = token;
        const headers = new Headers(options.headers);
        headers.set('Authorization','Bearer '+current);
        // Send panel requests with the current session and handle expired authorization.
        const response = await fetch(endpoint,{...options, headers, redirect:'error', cache:'no-store'});
        if (token === current && [401,403].includes(response.status)) login('Oturum geçersiz. Tekrar giriş yapın.');
        return response;
    };

    // Load the selected protected panel and update the active menu item.
    async function openSection() {
        if (!token) return;
        const id = ++version;
        const hash = sections.has(location.hash) ? location.hash : '#araclar';
        frame.hidden = true;
        frame.removeAttribute('srcdoc');
        $('#entry').hidden = true;
        $('#status').textContent = t('Panel yükleniyor…','Loading panel…');
        try {
            const response = await window.adminFetch('/api/admin/panel/'+sections.get(hash));
            if (!response.ok) throw Error();
            const html = await response.text();
            if (id !== version) return;
            for (const link of document.querySelectorAll('nav a')) {
                if (link.hash === hash) {
                    link.setAttribute('aria-current','page');
                    frame.title = link.textContent;
                } else link.removeAttribute('aria-current');
            }
            $('#status').textContent = '';
            frame.srcdoc = html;
            $('aside').hidden = frame.hidden = $('nav').hidden = $('#logout').hidden = false;
        } catch {
            if (id !== version) return;
            $('aside').hidden = $('#logout').hidden = false;
            $('#status').textContent = t('Panel yüklenemedi. Lütfen sayfayı yenileyin.','Unable to load the panel. Refresh the page.');
        }
    }
    // Open the protected section named by the new URL fragment.
    window.addEventListener('hashchange',openSection);
    $('#back').onclick = () => login();
    // Sign out and return the panel to its credential form.
    $('#logout').onclick = async () => {
        const current = token;
        login();
        try {
            const response = await fetch('/logout',{method:'POST',keepalive:true,headers:{Authorization:'Bearer '+current}});
            if (!response.ok && response.status !== 401) throw Error();
        } catch {
            if (!token) showError('Yerel çıkış yapıldı. Sunucuda çıkış doğrulanamadı.');
        }
    };
    // Submit the current sign-in step and show any verification errors.
    async function submit(event) {
        event.preventDefault();
        const form = event.currentTarget;
        const button = form.querySelector('button:not([type=button])');
        if (button.disabled) return;
        const verify = form.id === 'verification';
        const email = $('#email').value.trim();
        const body = verify ? {challengeId,kod:code.value()} :
            {email,sifre:$('#password').value,totp:$('#factor').required ? factor.value() : undefined};
        showPassword(false);
        button.disabled = $('#back').disabled = true;
        $('#email').readOnly = $('#password').readOnly = true;
        applyLanguage();
        showError('');
        try {
            // Choose between a password check and a challenge response based on the submitted form.
            const response = await fetch(verify ? '/admin-verify' : '/admin-login',{
                method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),redirect:'error'
            });
            const data = await response.json();
            if (data.totpRequired && !verify) {
                $('#factorLabel').hidden = false;
                factor.requireAll(true);
                $('#factor').focus();
                return;
            }
            if (!response.ok) {
                showError(data.hata || 'Giriş yapılamadı.');
                if (verify && response.status === 429) {
                    login('Deneme sınırına ulaştınız. 15 dakika sonra tekrar giriş yapın.');
                } else if (verify) {
                    code.clear();
                    $('#code').focus();
                }
                return;
            }
            if (!verify && data.challengeId) {
                challengeId = data.challengeId;
                $('#password').value = '';
                factor.clear();
                $('#recipient').textContent = email;
                form.hidden = true;
                $('#verification').hidden = false;
                $('#code').focus();
                return;
            }
            if (!verify || !data.token || !(data.expiresAt > Date.now())) throw Error();
            challengeId = null;
            code.clear();
            token = data.token;
            sessionStorage.setItem('jetAdmin',token);
            sessionStorage.setItem('jetAdminUntil',String(data.expiresAt));
            await renew();
            await openSection();
        } catch {
            showError('Sunucuya ulaşılamadı. Lütfen tekrar deneyin.');
        } finally {
            button.disabled = $('#back').disabled = false;
            applyLanguage();
            $('#email').readOnly = $('#password').readOnly = false;
        }
    }
    $('#credentials').onsubmit = $('#verification').onsubmit = submit;
    if (token) void renew().then(openSection);
    else login();
})();

document.getElementById('email').addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.isComposing && !event.defaultPrevented) {
        event.preventDefault();
        if (!event.repeat) document.getElementById('password').focus();
    }
});
