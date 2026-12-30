import { THEME_STORAGE_KEY } from './constants.js';

export function createThemeController({
  btnThemeToggle,
  themeToggleLabel,
  getCurrentUser,
  fetchProfile,
  saveProfile,
}) {
  function normalizeTheme(themeName) {
    if (themeName === 'space-marines' || themeName === 'light') {
      return 'space-marines';
    }
    return 'chaos';
  }

  function getCurrentTheme() {
    return document.documentElement.dataset.theme === 'space-marines' ? 'space-marines' : 'chaos';
  }

  function applyTheme(themeName = 'chaos') {
    const safeTheme = normalizeTheme(themeName);
    if (safeTheme === 'chaos') {
      delete document.documentElement.dataset.theme;
    } else {
      document.documentElement.dataset.theme = 'space-marines';
    }
    const isDark = safeTheme === 'chaos';
    if (btnThemeToggle) {
      btnThemeToggle.setAttribute('aria-pressed', isDark ? 'true' : 'false');
      btnThemeToggle.title = isDark
        ? 'Cambiar a modo claro (Marines Espaciales)'
        : 'Cambiar a modo oscuro (El Caos)';
    }
    if (themeToggleLabel) {
      themeToggleLabel.textContent = isDark ? 'Oscuro' : 'Claro';
    }
  }

  function loadLocalTheme() {
    try {
      const saved = localStorage.getItem(THEME_STORAGE_KEY);
      applyTheme(saved || 'chaos');
    } catch {
      applyTheme('chaos');
    }
  }

  async function loadUserTheme() {
    if (!getCurrentUser()) {
      loadLocalTheme();
      return;
    }
    const profile = await fetchProfile();
    const savedTheme = profile?.preferences?.theme;
    if (savedTheme) {
      const next = normalizeTheme(savedTheme);
      applyTheme(next);
      try {
        localStorage.setItem(THEME_STORAGE_KEY, next);
      } catch {
        // ignore storage errors
      }
    } else {
      loadLocalTheme();
    }
  }

  btnThemeToggle?.addEventListener('click', async () => {
    const next = getCurrentTheme() === 'chaos' ? 'space-marines' : 'chaos';
    applyTheme(next);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      // ignore storage errors
    }
    if (getCurrentUser()) {
      await saveProfile({ preferences: { theme: next } });
    }
  });

  return {
    normalizeTheme,
    getCurrentTheme,
    applyTheme,
    loadLocalTheme,
    loadUserTheme,
  };
}
