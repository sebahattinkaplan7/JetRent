(() => {
  // Select the initial sign-in or registration tab from the incoming link.
  const params = new URLSearchParams(location.search);
  let mode = params.get('mode') === 'signup' ? 'signup' : 'login';
  let language = window.JetRentLanguage.read();
  let pendingEmail = '';
  let pendingProfile = null;
  // Find the page element needed by the current control.
  const $ = (selector) => document.querySelector(selector);
  const loginForm = $('#auth-page-login');
  const signupForm = $('#auth-page-signup');
  const otpForm = $('#auth-page-otp');
  const digits = [...otpForm.querySelectorAll('.code-cells input')];
  // Split a pasted verification code across the individual input boxes.
  function enterDigits(index, value) {
    const numbers = value.replace(/\D/g, '').slice(0, 4);
    if (!numbers) return;
    const start = numbers.length === 4 ? 0 : index;
    [...numbers].forEach((digit, i) => {
      if (digits[start + i]) digits[start + i].value = digit;
    });
    digits[Math.min(start + numbers.length, 3)].focus();
  }
  // Connect each input to its neighbours so typing and correcting a code feel like one field.
  digits.forEach((cell, index) => {
    cell.addEventListener('focus', () => cell.select());
    cell.addEventListener('click', () => cell.select());
    // Advance the cursor after accepting one code digit.
    cell.addEventListener('input', () => {
      const value = cell.value;
      cell.value = '';
      enterDigits(index, value);
    });
    // Handle a pasted code separately from ordinary keyboard entry.
    cell.addEventListener('paste', event => {
      event.preventDefault();
      enterDigits(index, event.clipboardData.getData('text'));
    });
    // Support correcting digits and moving between adjacent boxes.
    cell.addEventListener('keydown', event => {
      if (event.key === 'Backspace' && !cell.value && index > 0) {
        event.preventDefault();
        digits[index - 1].value = '';
        digits[index - 1].focus();
      }
      if (event.key === 'ArrowLeft') digits[index - 1]?.focus();
      if (event.key === 'ArrowRight') digits[index + 1]?.focus();
    });
  });
  const hint = $('#otp-hint');
  let hintTimer;
  let requestVersion = 0;
  // Remove the previous verification hint when the sign-in step changes.
  function clearHint() {
    requestVersion++;
    clearTimeout(hintTimer);
    hint.hidden = true;
  }
  window.addEventListener('pagehide', clearHint);
  const message = $('#auth-page-message');
  const registration = $('#login-registration');
  const createAccount = $('#create-account-from-otp');
  const apiBases = [window.JETRENT_API_URL];
  // Determine which page to open after authentication.
  const nextTarget = () => {
    const fallback = new URL('./index.html', location.href);
    try {
      const target = new URL(params.get('next') || fallback.href, location.href);
      return target.origin === location.origin && !target.pathname.endsWith('/auth.html') ? target.href : fallback.href;
    } catch { return fallback.href; }
  };
  $('#return-link').href = nextTarget();
  // Choose the Turkish or English text for the current interface.
  const t = (tr, en) => language === 'en' ? en : tr;
  // Change the button caption while preserving its existing child elements.
  const setButtonText = (button, text) => {
    const icon = button.querySelector('span[aria-hidden="true"]');
    button.textContent = icon ? `${text} ` : text;
    if (icon) button.append(icon);
  };

  // Update translated labels and keep the selected language in sync.
  function applyLanguage() {
    document.documentElement.lang = language;
    const copy = window.JetRentLanguage.otpMessages[language.toUpperCase()];
    if (message.dataset.otpRequest) showRequestMessage();
    if (message.dataset.mailError) showMailError();
    if (message.dataset.missingCustomer) showMissingCustomer();
    createAccount.textContent = t('Hesap Oluştur', 'Create Account');
    $('#otp-hint-title').textContent = copy.title;
    $('#otp-hint-body').textContent = copy.body;
    document.title = language === 'en' ? 'JetRent | Sign in' : 'JetRent | Giriş yap';
    $('.auth-art-kicker').textContent = t('ARAÇ KİRALAMADA YENİ DÖNEM', 'A NEW WAY TO RENT');
    $('.auth-page-art-copy h1').innerHTML = t('Yola çıkmak<br>için <em>iyi bir gün.</em>', 'A great day<br>to <em>hit the road.</em>');
    $('.auth-page-art-copy p').textContent = t('JetRent ile aracını seç, kolayca kirala ve yolculuğuna hemen başla.', 'Choose your car with JetRent, book with ease, and start your journey.');
    const benefits = [...document.querySelectorAll('.auth-page-benefits span')];
    [t('Hızlı kiralama', 'Quick rentals'), t('Güvenli ödeme', 'Secure payments'), t('7/24 destek', '24/7 support')].forEach((label, index) => {
      if (benefits[index]?.childNodes[1]) benefits[index].childNodes[1].textContent = ` ${label}`;
    });
    $('#return-link').setAttribute('aria-label', t('Önceki sayfaya dön', 'Back to previous page'));
    $('#return-link').title = t('Geri', 'Back');
    $('#auth-page-tabs').setAttribute('aria-label', t('Hesap işlemi', 'Account options'));
    $('#auth-page-tab-login').textContent = t('Giriş yap', 'Sign in');
    $('#auth-page-tab-signup').textContent = t('Hesap oluştur', 'Create account');
    setButtonText(loginForm.querySelector('button[type="submit"]'), t('Giriş kodu gönder', 'Send sign-in code'));
    setButtonText(signupForm.querySelector('button[type="submit"]'), t('Giriş kodu gönder', 'Send sign-in code'));
    setButtonText(otpForm.querySelector('button[type="submit"]'), t('Kodu doğrula', 'Verify code'));
    document.querySelectorAll('[data-label-tr]').forEach((label) => {
      if (label.firstChild?.nodeType === Node.TEXT_NODE) label.firstChild.textContent = label.dataset[`label${language === 'en' ? 'En' : 'Tr'}`];
    });
    document.querySelectorAll('.auth-page-form-wrap input').forEach((input) => {
      if (input.name === 'email') input.placeholder = t('ornek@mail.com', 'name@example.com');
      if (input.name === 'ad') input.placeholder = t('Adın', 'First name');
      if (input.name === 'soyad') input.placeholder = t('Soyadın', 'Last name');
      if (input.name === 'telefon') input.placeholder = t('05XX XXX XX XX', 'Your phone number');
    });
    $('#auth-page-otp-label').firstChild.textContent = t('E-posta doğrulama kodu', 'Email verification code');
    $('#auth-page-login-switch').firstChild.textContent = t('Hesabın yok mu? ', 'Don’t have an account? ');
    $('#auth-page-signup-switch').firstChild.textContent = t('Zaten hesabın var mı? ', 'Already have an account? ');
    $('#auth-page-show-signup').textContent = t('Hesap oluştur', 'Create account');
    $('#auth-page-show-login').textContent = t('Giriş yap', 'Sign in');
    $('#auth-page-resend').textContent = t('Kodu tekrar gönder', 'Resend code');
    digits.forEach((cell, i) => cell.setAttribute('aria-label', t('Kod hanesi ', 'Code digit ') + (i + 1) + ' / 4'));
    $('.auth-phone-screen>b').textContent = t('BMW 3 Serisi', 'BMW 3 Series');
    $('.auth-phone-screen>small').textContent = t('İstanbul · Otomatik', 'Istanbul · Automatic');
    $('.auth-phone-price').innerHTML = t('2.450 TL <small>/ gün</small>', '2,450 TRY <small>/ day</small>');
    $('.auth-phone-rent').firstChild.textContent = t('Aracı kirala ', 'Rent this car ');
  }

  // Show validation or delivery feedback with the appropriate visual state.
  function setMessage(text = '', tone = 'error') {
    delete message.dataset.otpRequest;
    delete message.dataset.mailError;
    delete message.dataset.missingCustomer;
    message.classList.toggle('success', tone === 'success');
    window.JetRentFeedback.message(message, text, tone);
  }

  // Switch between registration and login while keeping only the active form visible.
  function setMode(nextMode) {
    clearHint();
    pendingEmail = '';
    pendingProfile = null;
    otpForm.reset();
    otpForm.querySelector('button[type="submit"]').disabled = false;
    registration.hidden = true;
    createAccount.disabled = false;
    mode = nextMode;
    document.body.dataset.authMode = mode;
    params.set('mode', mode);
    history.replaceState(history.state, '', `${location.pathname}?${params.toString()}`);
    loginForm.classList.toggle('hidden', mode !== 'login');
    signupForm.classList.toggle('hidden', mode !== 'signup');
    otpForm.classList.add('hidden');
    $('#auth-page-login-switch').classList.toggle('hidden', mode !== 'login');
    $('#auth-page-signup-switch').classList.toggle('hidden', mode !== 'signup');
    $('#auth-page-title').textContent = mode === 'signup'
      ? t('Yeni hesap oluştur', 'Create a new account')
      : t('Mevcut hesap girişi', 'Existing account login');
    $('#auth-page-tab-login').setAttribute('aria-selected', String(mode === 'login'));
    $('#auth-page-tab-signup').setAttribute('aria-selected', String(mode === 'signup'));
    $('#auth-page-tabs').classList.remove('hidden');
    setMessage();
  }

  // Keep the login form available when the local server cannot find the customer.
  function showMissingCustomer() {
    setMessage(t('Bu e-posta adresi sistemde kayıtlı değil. Lütfen önce hesap oluşturun.',
      'This email address is not registered. Please create an account first.'));
    message.dataset.missingCustomer = 'true';
  }

  // Keep service outages separate from the neutral account notice.
  function showMailError() {
    setMessage(window.JetRentLanguage.otpMessages[language.toUpperCase()].unavailable);
    message.dataset.mailError = 'true';
  }

  // Never claim delivery or reveal whether the address belongs to a member.
  function showRequestMessage(sent = message.dataset.otpRequest === 'sent') {
    if (sent) {
      setMessage(t('Doğrulama kodu e-posta adresinize gönderildi.', 'A verification code was sent to your email address.'), 'info');
      message.dataset.otpRequest = 'sent';
      return;
    }
    const copy = window.JetRentLanguage.otpMessages[language.toUpperCase()];
    setMessage(mode === 'login' ? copy.requested : copy.signup, 'info');
    message.dataset.otpRequest = 'true';
  }

  // Move from the account form to the four-digit verification step.
  function showOtp(email, sent) {
    pendingEmail = email;
    registration.hidden = sent || mode !== 'login';
    loginForm.classList.add('hidden');
    signupForm.classList.add('hidden');
    otpForm.classList.remove('hidden');
    $('#auth-page-login-switch').classList.add('hidden');
    $('#auth-page-signup-switch').classList.add('hidden');
    $('#auth-page-tabs').classList.add('hidden');
    $('#auth-page-title').textContent = t('E-postanı doğrula', 'Verify your email');
    $('#auth-page-destination').textContent = email;
    otpForm.reset();
    digits[0].focus();
    showRequestMessage(sent);
  }

  // Send the request to the JetRent API and handle unsuccessful responses.
  async function api(path, body) {
    let failure;
    for (const base of apiBases) {
      try {
        const response = await fetch(`${base}${path}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        let data = null;
        try { data = await response.json(); } catch { /* The API may return an empty response body. */ }
        if (path === '/kod-gonder' && response.status === 404 && data?.code === 'CUSTOMER_NOT_REGISTERED') {
          throw Object.assign(new Error(), { missingCustomer: true });
        }
        if (response.status === 503 && path !== '/kod-dogrula') throw Object.assign(new Error(), { mailUnavailable: true });
        if (response.status === 429) throw new Error(t('Çok fazla deneme. Lütfen biraz bekleyip tekrar deneyin.', 'Too many attempts. Please wait before trying again.'));
        if (path === '/kod-dogrula' && response.status === 400) throw new Error(t('Kod yanlış veya süresi doldu.', 'The code is incorrect or has expired.'));
        if (!response.ok) throw new Error(data?.hata || data?.message || data?.error || `İstek başarısız (${response.status})`);
        return data;
      } catch (error) { failure = error; }
    }
    throw failure || new Error('Sunucuya ulaşılamadı.');
  }

  // Collect the active form values and request the correct email challenge.
  async function sendCode(email, isSignup, profile = null) {
    clearHint();
    const version = requestVersion;
    const form = isSignup ? signupForm : loginForm;
    const button = form.querySelector('button[type="submit"]');
    const original = button.innerHTML;
    button.disabled = true;
    button.textContent = t('Kod gönderiliyor…', 'Sending code…');
    setMessage();
    try {
      // Send the registration fields only when the customer chose to sign up.
      let result;
      if (isSignup) await api('/kayit-ol', { ...profile, email, dil: language.toUpperCase() });
      else result = await api('/kod-gonder', { email, dil: language.toUpperCase() });
      if (version !== requestVersion) return;
      pendingProfile = profile;
      showOtp(email, result?.code === 'LOGIN_CODE_SENT');
      hintTimer = setTimeout(() => {
        if (version === requestVersion) hint.hidden = false;
      }, 30000);
      const resend = $('#auth-page-resend');
      resend.disabled = true;
      setTimeout(() => { resend.disabled = false; },60000);
    } catch (error) {
      if (version !== requestVersion) return;
      if (error.missingCustomer || error.mailUnavailable) {
        if (!isSignup && pendingEmail) setMode('login');
        return error.missingCustomer ? showMissingCustomer() : showMailError();
      }
      setMessage(error.message || t('Kod gönderilemedi. Sunucu bağlantısını kontrol et.', 'Could not send the code. Check your server connection.'));
    } finally {
      button.disabled = false;
      button.innerHTML = original;
    }
  }

  // Request a login code for an existing email address.
  loginForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const email = new FormData(loginForm).get('email').toString().trim().toLowerCase();
    void sendCode(email, false);
  });

  // Collect and validate the new customer's registration fields before requesting a code.
  signupForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const form = new FormData(signupForm);
    const profile = {
      ad: form.get('ad').toString().trim(),
      soyad: form.get('soyad').toString().trim(),
      telefon: form.get('telefon').toString().trim(),
    };
    const email = form.get('email').toString().trim().toLowerCase();
    void sendCode(email, true, profile);
  });

  // Verify the submitted code for the active mode and save the session on success.
  otpForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = otpForm.querySelector('button[type="submit"]');
    const version = requestVersion;
    button.disabled = true;
    createAccount.disabled = true;
    setMessage(t('Kod doğrulanıyor…', 'Verifying code…'), 'info');
    try {
      const kod = digits.map(cell => cell.value).join('');
      // Wait for server verification before saving a customer session or navigating away.
      const profile = await api('/kod-dogrula', { email: pendingEmail, kod, purpose: pendingProfile ? 'signup' : 'login' });
      if (version !== requestVersion) return;
      registration.hidden = true;
      clearHint();
      const user = {
        email: profile?.email || pendingEmail,
        ad: profile?.ad || pendingProfile?.ad || pendingEmail.split('@')[0],
        soyad: profile?.soyad || pendingProfile?.soyad || '',
        telefon: profile?.telefon || pendingProfile?.telefon || '',
      };
      window.JetRentSession.setUser(user,profile);
      setMessage(t('Giriş başarılı. Siteye yönlendiriliyorsun…', 'Signed in. Redirecting…'), 'success');
      const memberUrl = `./member.html${params.has('api') ? `?api=${encodeURIComponent(params.get('api'))}` : ''}`;
      window.setTimeout(() => location.replace(memberUrl), 650);
    } catch (error) {
      if (version !== requestVersion) return;
      createAccount.disabled = false;
      setMessage(error.message || t('Kod doğrulanamadı. Tekrar deneyin.', 'Could not verify the code. Please try again.'));
      button.disabled = false;
    }
  });

  // Preserve the typed address. The registration form still requests its own signup challenge.
  createAccount.addEventListener('click', () => {
    const email = pendingEmail;
    setMode('signup');
    signupForm.elements.email.value = email;
    signupForm.elements.ad.focus();
  });

  // Resend the current challenge or switch forms using the account navigation links.
  $('#auth-page-resend').addEventListener('click', () => {
    if (!otpForm.querySelector('button[type="submit"]').disabled) void sendCode(pendingEmail, mode === 'signup', pendingProfile);
  });
  $('#auth-page-show-signup').addEventListener('click', () => setMode('signup'));
  $('#auth-page-show-login').addEventListener('click', () => setMode('login'));
  $('#auth-page-tab-login').addEventListener('click', () => setMode('login'));
  $('#auth-page-tab-signup').addEventListener('click', () => setMode('signup'));
  window.JetRentLanguage.watch(next => {
    language = next;
    applyLanguage();
    $('#auth-page-title').textContent = !otpForm.classList.contains('hidden')
      ? t('E-postanı doğrula', 'Verify your email')
      : mode === 'signup' ? t('Yeni hesap oluştur', 'Create a new account') : t('Mevcut hesap girişi', 'Existing account login');
  });
  applyLanguage();
  setMode(mode);
})();
