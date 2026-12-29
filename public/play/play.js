const THEME_STORAGE_KEY = 'commander-calc-theme';

function applyTheme(theme) {
  if (theme === 'space-marines' || theme === 'light') {
    document.documentElement.dataset.theme = 'space-marines';
  } else {
    delete document.documentElement.dataset.theme;
  }
}

function toggleTheme() {
  const isLight = document.documentElement.dataset.theme === 'space-marines';
  const next = isLight ? 'chaos' : 'space-marines';
  applyTheme(next);
  try {
    localStorage.setItem(THEME_STORAGE_KEY, next);
  } catch {
    // ignore storage errors
  }
}

async function syncModuleStatus() {
  const copyEl = document.getElementById('play-status-copy');
  const badgeEl = document.getElementById('play-status-badge');
  try {
    const res = await fetch('/api/player/status', { headers: { Accept: 'application/json' } });
    if (!res.ok) return;
    const data = await res.json();
    if (badgeEl && data?.status === 'coming-soon') {
      badgeEl.textContent = 'Próximamente';
    }
    if (copyEl && typeof data?.message === 'string' && data.message.trim()) {
      copyEl.textContent = data.message.trim();
    }
  } catch {
    // Keep static coming-soon copy when offline
  }
}

function boot() {
  try {
    applyTheme(localStorage.getItem(THEME_STORAGE_KEY) || 'chaos');
  } catch {
    applyTheme('chaos');
  }
  document.getElementById('btn-play-theme')?.addEventListener('click', toggleTheme);
  syncModuleStatus();
}

boot();
