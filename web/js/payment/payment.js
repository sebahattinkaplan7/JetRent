(() => {
  // Find the page element needed by the current control.
  const $ = (selector) => document.querySelector(selector);
  const query = new URLSearchParams(location.search);
  const apiBase = window.JETRENT_API_URL;
  if (!window.JetRentSession.getUser()) { location.replace('./auth.html'); return; }
  const draftKey = 'jetrent_web_payment_draft';
  const { currencyLabel } = window.JetRentCurrency;
  const language = localStorage.getItem('jetrent_language') === 'en' ? 'en' : 'tr';
  const isEnglish = language === 'en';
  // Choose the checkout text for the active language.
  const translate = (tr, en) => isEnglish ? en : tr;
  document.documentElement.lang = language;
  if (isEnglish) {
    document.querySelectorAll('[data-en]').forEach((element) => { element.textContent = element.dataset.en; });
    document.querySelectorAll('[data-en-label]').forEach((element) => { element.setAttribute('aria-label', element.dataset.enLabel); });
    document.querySelectorAll('[data-en-placeholder]').forEach((element) => { element.placeholder = element.dataset.enPlaceholder; });
  }
  // Format an amount with the selected currency and language.
  const money = (value, currency) => `${Number(value || 0).toLocaleString(translate('tr-TR', 'en-GB'), { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currencyLabel(currency, language)}`;
  // Escape checkout values before composing summary markup.
  const safe = (value) => String(value ?? '').replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
  // Read the calendar and clock fields in the vehicle's time zone.
  const zonedParts = (value, timeZone) => Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(value)).map(({ type, value: part }) => [type, part]));
  let draft;
  try { draft = JSON.parse(sessionStorage.getItem(draftKey) || 'null'); } catch { draft = null; }
  const returnQuery = new URLSearchParams({ api: apiBase });
  if (draft?.rental) { returnQuery.set('returnCarId', String(draft.rental.carId)); returnQuery.set('pickupAt', draft.rental.pickupAt); returnQuery.set('returnAt', draft.rental.returnAt); }
  const back = `./member.html?${returnQuery.toString()}`;
  document.querySelectorAll('.checkout-back,.checkout-missing a').forEach((a) => { a.href = back; });
  if (!draft?.rental || !draft?.payment || !draft.userEmail) {
    $('#checkout-layout').hidden = true;
    $('#checkout-missing').hidden = false;
    return;
  }
  const rental = draft.rental, payment = draft.payment;
  let activePayment = { ...payment }, activeCoupon = '';
  const dateFormat = new Intl.DateTimeFormat(translate('tr-TR', 'en-GB'), {
    timeZone: rental.timeZone || 'Europe/Istanbul', day: '2-digit', month: 'short',
    year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  });
  $('#pickup-time').textContent = dateFormat.format(new Date(rental.pickupAt));
  $('#return-time').textContent = dateFormat.format(new Date(rental.returnAt));
  $('#rental-name').textContent = [rental.marka, rental.model].filter(Boolean).join(' ') || translate('Araç', 'Vehicle');
  $('#rental-plate').textContent = rental.plaka || '';
  const image = $('#rental-photo');
  // Substitute the JetRent logo when the vehicle photo cannot be displayed.
  const showLogo = () => {
    image.classList.add('missing-photo');
    image.src = './assets/header-car-monogram.svg?v=4';
  };
  if (draft.photo) {
    image.addEventListener('error', showLogo, { once: true });
    image.src = draft.photo;
  } else showLogo();

  // Format the rental summary in the selected currency.
  function renderCosts() {
    const currency = activePayment.currency || 'TRY';
    const discount = Math.max(0, payment.charge - activePayment.charge);
    $('#cost-charge').textContent = money(payment.charge, currency);
    $('#discount-row').hidden = !discount;
    $('#cost-discount').textContent = '−' + money(discount, currency);
    const confirmation = activeCoupon ? translate(
      `${activeCoupon} kodlu kupon uygulandı · ${money(discount, currency)} indirim`,
      `Coupon ${activeCoupon} applied · ${money(discount, currency)} off`
    ) : '';
    window.JetRentFeedback.message($('#applied-coupon'), confirmation, 'success');
    $('#cost-service').textContent = money(activePayment.serviceFee, currency);
    $('#cost-deposit').textContent = money(activePayment.provision, currency);
    $('#cost-total').textContent = $('#button-total').textContent = money(activePayment.total, currency);
  }

  let couponRequestId = 0;
  const couponInput = $('#coupon-code'), couponStatus = $('#coupon-status');
  try { localStorage.removeItem('jetrent_selected_coupon'); } catch {}
  couponInput.value = '';
  couponStatus.hidden = true;
  const nameInput = $('#payer-name'), numberInput = $('#card-number'), expiryInput = $('#card-expiry'), cvcInput = $('#card-cvc');
  // Clear the previous coupon calculation when the selection changes.
  const resetCoupon = () => {
    couponRequestId += 1;
    activeCoupon = '';
    activePayment = { ...payment };
    couponStatus.hidden = true;
    $('#checkout-pay').disabled = false;
    renderCosts();
  };
  // Clear the payment inputs after leaving the current payment step.
  const clearCardFields = () => {
    nameInput.value = numberInput.value = expiryInput.value = cvcInput.value = couponInput.value = '';
    resetCoupon();
    $('#checkout-message').hidden = true;
  };
  window.addEventListener('pageshow', clearCardFields);
  $('#payer-email').value = draft.userEmail;
  renderCosts();
  // Display the result of validating the entered coupon.
  const showCoupon = message => window.JetRentFeedback.message(couponStatus, message, 'error');
  // Ask the server to validate the code before updating the displayed total.
  const applyCoupon = async (value) => {
    const code = String(value || '').trim().toUpperCase(); if (!code) return showCoupon(translate('Kupon kodunu gir.', 'Enter a coupon code.'));
    const requestId = ++couponRequestId;
    $('#checkout-pay').disabled = true;
    try {
      const actualRentalMinutes = Math.floor((new Date(rental.returnAt).getTime() - new Date(rental.pickupAt).getTime()) / 60000);
      const response = await window.JetRentSession.request(`${apiBase}/api/kampanya-dogrula`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kod: code, email: draft.userEmail, arac_id: rental.carId, tutar: payment.charge, sure_dakika: actualRentalMinutes, para_birimi: payment.currency || 'TRY', provizyon: payment.provision }) });
      const result = await response.json().catch(() => ({})); if (requestId !== couponRequestId) return;
      if (!response.ok) throw new Error(translate(result.hata || 'Kupon kullanılamadı.', 'This coupon could not be applied. Check its terms and try again.'));
      couponStatus.hidden = true;
      activeCoupon = result.kod || code;
      activePayment = { ...payment, charge: Number(result.kira_tutari), serviceFee: Number(result.hizmet_bedeli), total: Number(result.toplam_tutar) };
      renderCosts();
    } catch (error) {
      if (requestId !== couponRequestId) return;
      resetCoupon();
      showCoupon(error.message || translate('Kupon doğrulanamadı.', 'Could not verify the coupon.'));
    } finally {
      if (requestId === couponRequestId) $('#checkout-pay').disabled = false;
    }
  };
  // Apply the coupon by button or keyboard and clear its result if the input changes.
  $('#coupon-apply').addEventListener('click', () => applyCoupon(couponInput.value));
  couponInput.addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); applyCoupon(couponInput.value); } });
  couponInput.addEventListener('input', resetCoupon);
  // Show the payment result or validation error near the checkout form.
  const showMessage = (message) => window.JetRentFeedback.message($('#checkout-message'), message, 'error');
  // Format the card number, expiry and security code as the customer types.
  numberInput.addEventListener('input', () => { const digits = numberInput.value.replace(/\D/g, '').slice(0, 19); numberInput.value = digits.replace(/(.{4})/g, '$1 ').trim(); });
  expiryInput.addEventListener('input', () => { const digits = expiryInput.value.replace(/\D/g, '').slice(0, 4); expiryInput.value = digits.length > 2 ? `${digits.slice(0, 2)}/${digits.slice(2)}` : digits; });
  cvcInput.addEventListener('input', () => { cvcInput.value = cvcInput.value.replace(/\D/g, '').slice(0, 4); });
  // Check the card number digits locally before allowing the form to continue.
  const luhnValid = (digits) => { if (digits.length < 12 || digits.length > 19) return false; let sum = 0, twice = false; for (let i = digits.length - 1; i >= 0; i--) { let n = Number(digits[i]); if (twice && (n *= 2) > 9) n -= 9; sum += n; twice = !twice; } return sum % 10 === 0; };
  // Disable repeat submissions while the current request is in progress.
  const setBusy = (busy) => { couponInput.disabled = $('#coupon-apply').disabled = busy; const button = $('#checkout-pay'); button.disabled = busy; button.querySelector('span').textContent = busy ? translate('İşleniyor…', 'Processing…') : translate('Ödemeyi tamamla', 'Complete payment'); };
  // Collect the chosen vehicle, dates and payment reference for the booking request.
  const rentalPayload = (status, reference) => ({
    time_zone: rental.timeZone || 'Europe/Istanbul',
    arac_id: rental.carId, gun_sayisi: rental.days, saat_sayisi: rental.hours,
    toplam_tutar: activePayment.total, kira_tutari: activePayment.charge, kiralama_ucreti: activePayment.charge,
    original_kira_tutari: payment.charge,
    hizmet_bedeli: activePayment.serviceFee, provizyon: activePayment.provision,
    promo_code: activeCoupon || null,
    kupon_indirimi: Math.max(0, Number(payment.charge || 0) - Number(activePayment.charge || 0)),
    email: String(draft.userEmail).trim().toLowerCase(), musteri_adi: nameInput.value.trim(), customer_name: nameInput.value.trim(), user_name: nameInput.value.trim(),
    marka: rental.marka, model: rental.model, arac_adi: [rental.marka, rental.model].filter(Boolean).join(' '), plaka: rental.plaka || null,
    currency: activePayment.currency || 'TRY', pickup_at: new Date(rental.pickupAt).toISOString(), return_at: new Date(rental.returnAt).toISOString(),
    pickup_date: `${zonedParts(rental.pickupAt, rental.timeZone || 'Europe/Istanbul').year}-${zonedParts(rental.pickupAt, rental.timeZone || 'Europe/Istanbul').month}-${zonedParts(rental.pickupAt, rental.timeZone || 'Europe/Istanbul').day}`,
    pickup_time: `${zonedParts(rental.pickupAt, rental.timeZone || 'Europe/Istanbul').hour}:${zonedParts(rental.pickupAt, rental.timeZone || 'Europe/Istanbul').minute}`,
    return_date: `${zonedParts(rental.returnAt, rental.timeZone || 'Europe/Istanbul').year}-${zonedParts(rental.returnAt, rental.timeZone || 'Europe/Istanbul').month}-${zonedParts(rental.returnAt, rental.timeZone || 'Europe/Istanbul').day}`,
    return_time: `${zonedParts(rental.returnAt, rental.timeZone || 'Europe/Istanbul').hour}:${zonedParts(rental.returnAt, rental.timeZone || 'Europe/Istanbul').minute}`,
    days: rental.days, minutes: rental.minutes, hours: rental.hours, rentalStartAt: rental.rentalStartAt, rentalEndAt: rental.rentalEndAt,
    km_limit: rental.kmLimit ?? null, totalPrice: activePayment.total,
    payment_status: status, payment_provider: 'demo', payment_reference: reference, approval_requested: status === 'demo_paid', language,
  });
  // Present the result of checkout and the available next action.
  const showResult = (approved, reference, submittedPayment, rentalReference) => {
    clearCardFields();
    document.querySelectorAll('.checkout-brand, #checkout-layout').forEach((section) => {
      section.hidden = true;
    });
    const result = $('#checkout-result');
    result.classList.toggle('is-declined', !approved);
    const title = approved ? translate('Ödeme başarılı oldu', 'Payment successful') : translate('Ödeme başarısız oldu', 'Payment failed');
    const notice = approved
      ? translate('Aracı alış ve teslim edeceğiniz sürelere lütfen dikkat edin. Teslim zamanını veya KM sınırını aşmanız ekstra ücretlendirmeye neden olur.', 'Please check your pickup and return times. Returning the vehicle late or exceeding the mileage limit will incur extra charges.')
      : translate('Ödeme başarısız oldu. Kartınızı kontrol edin veya başka bir kartla tekrar deneyin.', 'Check your card details or try another card.');
    const action = approved ? translate('Tamamlandı', 'Done') : translate('Geri dön', 'Go back');
    const resultHref = approved ? `./member.html?view=rentals&api=${encodeURIComponent(apiBase)}` : back;
    result.innerHTML = `
      <div class="checkout-result-icon ${approved ? 'is-approved' : 'is-declined'}" aria-hidden="true">${approved ? '&#10003;' : '&#215;'}</div>
      <h1>${title}</h1>
      <h2 class="checkout-result-car">${safe([rental.marka, rental.model].filter(Boolean).join(' ') || translate('Araç', 'Vehicle'))}</h2>
      <strong class="checkout-result-amount">${safe(money(submittedPayment.total, submittedPayment.currency))}</strong>
      <div class="checkout-notice ${approved ? 'is-warning' : 'is-error'}"><span aria-hidden="true">ⓘ</span><p>${notice}</p></div>
      ${rentalReference ? `<span class="checkout-reference">${translate("Kiralama no", "Rental no")} · ${safe(rentalReference)}</span>` : ""}
      <span class="checkout-reference">${translate('İşlem no', 'Transaction reference')}: ${safe(reference)}</span>
      <div class="checkout-result-actions"><a href="${safe(resultHref)}">${action}</a></div>`;
    result.hidden = false;
  };
  // Check the draft and card fields before requesting the rental.
  $('#checkout-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    if ($('#checkout-pay').disabled) return;
    const digits = numberInput.value.replace(/\D/g, ''), expiry = expiryInput.value.trim(), cvc = cvcInput.value.trim();
    const [monthText, yearText] = expiry.split('/'), month = Number(monthText), year = Number(yearText), now = new Date();
    const expiryValid = /^\d{2}\/\d{2}$/.test(expiry) && month >= 1 && month <= 12 && (2000 + year > now.getFullYear() || (2000 + year === now.getFullYear() && month >= now.getMonth() + 1));
    if (!nameInput.value.trim() || !luhnValid(digits) || !expiryValid || !/^\d{3,4}$/.test(cvc)) { showMessage(translate('Kart bilgilerini kontrol et. Geçerli kart numarası, ileri tarihli AA/YY ve 3 veya 4 haneli CVC gir.', 'Check the card details. Enter a valid card number, a current or future expiry date (MM/YY) and a 3- or 4-digit CVC.')); return; }
    couponRequestId += 1;
    setBusy(true); $('#checkout-message').hidden = true;
    const reference = `DEMO-${Date.now()}`;
    try {
      if (digits !== '4000000000000002') {
        const rentalsResponse = await window.JetRentSession.request(`${apiBase}/api/kiralamalar?email=${encodeURIComponent(draft.userEmail)}`, { headers: { 'Cache-Control': 'no-cache' } });
        if (rentalsResponse.ok) {
          // Compare the checkout interval with the latest reservations before continuing.
          const rentalData = await rentalsResponse.json().catch(() => null);
          const existingRentals = Array.isArray(rentalData) ? rentalData : rentalData?.rentals ?? rentalData?.kiralamalar ?? rentalData?.data?.rentals ?? rentalData?.data?.kiralamalar ?? [];
          const overlaps = (Array.isArray(existingRentals) ? existingRentals : []).some((item) => {
            const status = String(item?.status ?? item?.rental_status ?? item?.rentalStatus ?? item?.durum ?? '').toLowerCase().trim().replace(/[\s-]+/g, '_');
            if (['cancelled', 'canceled', 'cancel', 'cancelled_by_admin', 'canceled_by_admin', 'cancelled_by_user', 'canceled_by_user', 'cancel_requested_rejected', 'cancellation_approved', 'cancel_approved', 'iptal_onaylandi', 'iptal_edildi', 'iptal', 'completed', 'complete', 'tamamlandi', 'returned', 'expired', 'rejected', 'declined', 'pickup_denied'].includes(status) || String(item?.payment_status ?? item?.paymentStatus ?? '').toLowerCase() === 'failed') return false;
            const startValue = item?.rentalStartAt ?? item?.rental_start_at ?? item?.pickupAt ?? item?.pickup_at ?? (item?.pickup_date ? `${item.pickup_date}T${item.pickup_time || '00:00'}` : null);
            const endValue = item?.rentalEndAt ?? item?.rental_end_at ?? item?.returnAt ?? item?.return_at ?? (item?.return_date ? `${item.return_date}T${item.return_time || '00:00'}` : null);
            const start = typeof startValue === 'number' ? startValue : Date.parse(startValue || '');
            const end = typeof endValue === 'number' ? endValue : Date.parse(endValue || '');
            return String(item?.id ?? '') !== String(rental.id ?? '') && Number.isFinite(start) && Number.isFinite(end) && start > 0 && end > start
              && start < new Date(rental.returnAt).getTime() && end > new Date(rental.pickupAt).getTime();
          });
          if (overlaps) {
            showMessage(translate('Bu tarih aralığında aktif bir kiralamanız var. Aynı zaman diliminde farklı bir araç kiralayamazsınız.', 'You already have a rental during these dates. You cannot rent a different car for the same period.'));
            return;
          }
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 500));
      const declined = digits === '4000000000000002';
      const submittedPayment = activePayment;
      const response = await window.JetRentSession.request(`${apiBase}/api/kiralamalar`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(rentalPayload(declined ? 'failed' : 'demo_paid', reference)) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(translate(data?.hata || data?.message || 'İşlem kaydedilemedi. Yeniden deneyebilirsin.', 'Could not save the rental request. Please try again.'));
      if (!declined) { sessionStorage.removeItem(draftKey); try { localStorage.removeItem('jetrent_selected_coupon'); } catch {} }
      showResult(!declined, reference, submittedPayment, data.rentalReference);
    } catch (error) { showMessage(error.message || translate('İşlem tamamlanamadı. Lütfen yeniden dene.', 'Could not complete the request. Please try again.')); }
    finally { setBusy(false); }
  });
})();




