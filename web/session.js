(() => {
  const key = 'jetrent_session';
  localStorage.removeItem('jetrent_web_user');
  localStorage.removeItem('jetrent_web_session_expires');
  // Recover this tab's session data and ignore invalid JSON.
  function read() {
    try { return JSON.parse(sessionStorage.getItem(key) || 'null'); } catch { return null; }
  }
  // Return the user only if the session belongs to this API and has not expired.
  function getUser() {
    const current = read();
    return current?.expiresAt > Date.now() && current.server === window.JETRENT_API_URL ? current.user : null;
  }
  // Store the customer and valid session details for this browser tab.
  function setUser(user, credentials) {
    const {token,expiresAt} = credentials || read() || {};
    if (token && expiresAt > Date.now()) sessionStorage.setItem(key,JSON.stringify({user,token,expiresAt,server:window.JETRENT_API_URL}));
  }
  // Remove the local session and payment draft before asking the API to revoke the token.
  function clear() {
    const current = read();
    sessionStorage.removeItem(key);
    sessionStorage.removeItem('jetrent_web_payment_draft');
    if (current?.token && current.server === window.JETRENT_API_URL) {
      fetch(current.server+'/logout',{keepalive:true,method:'POST',headers:{Authorization:'Bearer '+current.token}}).catch(()=>{});
    }
  }
  // Check the destination and account before attaching the token to an API request.
  async function request(url, options={}) {
    const target = new URL(url);
    if (target.origin !== new URL(window.JETRENT_API_URL).origin) throw Error('Invalid API');
    const headers = new Headers(options.headers);
    const user = getUser();
    const token = user && read().token;
    if (user && target.searchParams.getAll('email').some(value => value.trim().toLowerCase() !== user.email)) {
      throw Error('Session changed');
    }
    target.searchParams.delete('email');
    if (token) headers.set('Authorization','Bearer '+token);
    const response = await fetch(target.href,{...options,headers,redirect:'error'});
    if (response.status===401 && read()?.token && (!token || token===read().token)) {
      clear();
      window.dispatchEvent(new CustomEvent('jetrent-session-expired'));
    }
    return response;
  }
  // Keep the old session interface available without extending the token lifetime.
  window.JetRentSession = { getUser, setUser, clear, request, touch() {} };
  // Retire only JetRent's old push worker, leaving other service workers intact.
  const oldWorker = new URL('push-worker.js', document.currentScript.src);
  if (navigator.serviceWorker) {
    navigator.serviceWorker.getRegistration(new URL('./', oldWorker)).then(async registration => {
      if (registration?.active?.scriptURL !== oldWorker.href) return;
      const subscription = await registration.pushManager?.getSubscription();
      await subscription?.unsubscribe();
      await registration.unregister();
    }).catch(() => { /* The retired worker also removes itself on update. */ });
  }
})();
