(() => {
  const key = 'jetrent_language';
  // Read the saved language and use Turkish when no English preference exists.
  const read = () => localStorage.getItem(key) === 'en' ? 'en' : 'tr';
  // Reapply the saved language when a tab or history entry becomes visible again.
  function watch(apply) {
    // History can restore the previous DOM and JS state without rerunning page scripts.
    const sync = () => {
      const saved = read();
      if (saved !== document.documentElement.lang) apply(saved);
    };
    window.addEventListener('pageshow', sync);
    window.addEventListener('popstate', sync);
    window.addEventListener('storage', event => {
      if (event.key === key || event.key === null) sync();
    });
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) sync();
    });
  }
  // Keep the code request and delivery guidance together in both interface languages.
  const otpMessages = {
      TR: {
          requested: 'E-posta adresiniz sistemde kayıtlıysa doğrulama kodu gönderilecektir. Henüz hesabınız yoksa hesap oluşturun.',
          signup: 'Bu adresle yeni hesap oluşturulabiliyorsa doğrulama kodu gönderilecektir.',
          unavailable: 'Doğrulama e-postası gönderilemedi. Bir dakika sonra tekrar deneyin.',
          title: 'Kodunuz henüz ulaşmadı mı?',
          body: 'E-postayı gelen kutunuzda göremiyorsanız spam veya gereksiz e-posta klasörünü de kontrol edin.',
      },
      EN: {
          requested: 'If your email address is registered, a verification code will be sent. If you do not have an account, please create one.',
          signup: 'If this address can be used for a new account, a verification code will be sent.',
          unavailable: 'Could not send the verification email. Try again in a minute.',
          title: 'Still waiting for your code?',
          body: 'If you don’t see the email in your inbox, check your spam or junk folder.',
      },
  };
  window.JetRentLanguage = { otpMessages, read, watch, /* Store the selected language so other views can use it. */ save: language => localStorage.setItem(key, language) };
})();
