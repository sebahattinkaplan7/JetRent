// Check the panel entry context before running its protected controls.
if (window === window.parent || typeof window.parent.adminFetch !== 'function') {
    location.replace('/yonetici.html');
} else {
    window.adminFetch = window.parent.adminFetch;
}
