// Compatibility for cached member pages. Web notifications stay in the page.
window.JetRentWebPush = {
  // Return a compatibility object without creating a new subscription.
  autoRegister: () => ({ sync() {}, stop() {} }),
  // Keep the retired notification action safe for cached pages.
  disable: async () => {},
  // Tell cached pages that background push is unavailable.
  available: () => false,
  // Tell older pages that background push is disabled.
  isEnabled: async () => false,
};
