(() => {
  const key = 'jetrent_theme';
  const root = document.documentElement;
  const meta = document.querySelector('meta[name="theme-color"]');
  const authLayout = document.body.classList.contains('auth-page-body')
    ? matchMedia('(max-width: 760px), (max-width: 950px) and (max-height: 520px) and (pointer: coarse)')
    : null;
  const toggle = document.querySelector('#theme-toggle, #profile-theme-toggle');
  const colors = authLayout ? ['#f2f7fd', '#07101d']
    : toggle ? ['#ffffff', '#101b2b'] : ['#f5f7fb', '#101a29'];

  // Apply the selected color scheme to the document and its switch.
  function apply(theme) {
    root.dataset.theme = document.body.dataset.theme = theme;
    if (authLayout) root.style.colorScheme = authLayout.matches ? theme : '';
    meta.content = colors[theme === 'dark' ? 1 : 0];
    toggle?.dispatchEvent(new Event('themechange'));
  }

  // A history restore can bring back a stale DOM. Only an explicit choice writes to storage.
  function sync() {
    let theme = root.dataset.theme || 'light';
    try {
      theme = localStorage.getItem(key) === 'dark' ? 'dark' : 'light';
    } catch { /* Keep the current theme if storage is blocked. */ }
    apply(authLayout && !authLayout.matches ? 'light' : theme);
  }

  toggle?.addEventListener('click', () => {
    const theme = root.dataset.theme === 'dark' ? 'light' : 'dark';
    apply(theme);
    try {
      localStorage.setItem(key, theme);
      localStorage.setItem('jetrent_theme_selected', 'true');
    } catch { /* The toggle still works for this page. */ }
  });
  window.addEventListener('pageshow', sync);
  window.addEventListener('popstate', sync);
  window.addEventListener('storage', event => {
    if (event.key === key || event.key === null) sync();
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) sync();
  });
  authLayout?.addEventListener('change', sync);
  sync();
})();
