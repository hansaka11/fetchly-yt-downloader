// Runs before the stylesheet renders anything: apply the saved theme, or follow the system setting.
(function () {
  try {
    var saved = localStorage.getItem('theme');
    var dark = saved ? saved === 'dark' : window.matchMedia('(prefers-color-scheme: dark)').matches;
    if (dark) document.documentElement.classList.add('dark');
    if (saved) {
      // Match the phone's status bar to the saved theme from the first frame.
      var metas = document.querySelectorAll('meta[name="theme-color"]');
      for (var i = 0; i < metas.length; i++) metas[i].setAttribute('content', dark ? '#191b20' : '#f2f3f5');
    }
  } catch (e) {
    // Storage can be unavailable (private mode, blocked cookies); the light theme is fine.
  }
})();
