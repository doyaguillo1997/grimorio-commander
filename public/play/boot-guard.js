(function () {
  try {
    var theme = localStorage.getItem('commander-calc-theme');
    if (theme === 'space-marines' || theme === 'light') {
      document.documentElement.dataset.theme = 'space-marines';
    }
    if (localStorage.getItem('topcut:play-had-session') === '1') {
      document.documentElement.dataset.authBoot = 'pending';
    }
  } catch {
    // Ignore storage errors (private mode / restricted context)
  }
})();
