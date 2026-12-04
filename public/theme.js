/* Apply the saved theme before first paint so the app never flashes. */
(function () {
  try {
    var stored = localStorage.getItem('clarity.theme') || 'system';
    var dark =
      stored === 'dark' ||
      (stored === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
  } catch (error) {
    /* Storage can be blocked; the default theme is fine. */
  }
})();
