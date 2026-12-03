// Runs before the stylesheet renders anything: apply the saved theme, or follow the system setting.
(function () {
  try {
    var saved = localStorage.getItem('theme');
    var dark = saved ? saved === 'dark' : window.matchMedia('(prefers-color-scheme: dark)').matches;
    if (dark) document.documentElement.classList.add('dark');
  } catch (e) {
    // Storage can be unavailable (private mode, blocked cookies); the light theme is fine.
  }
})();
