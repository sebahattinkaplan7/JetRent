/* Website frontend configuration. Keep API server code in the backend project. */
// Use the website host for the API, including when the site runs on another development machine.
window.JETRENT_API_URL = `${location.protocol === 'https:' ? 'https:' : 'http:'}//${location.hostname || 'localhost'}:3000`;
