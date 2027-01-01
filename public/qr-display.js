import { getIdToken, initFirebaseAuth } from './auth.js';

const PUBLIC_CONFIG_CACHE_KEY = 'topcut:public-config:v1';
const POLL_INTERVAL_MS = 15_000;

const titleEl = document.getElementById('qr-display-title');
const metaEl = document.getElementById('qr-display-meta');
const statusEl = document.getElementById('qr-display-status');
const stageEl = document.getElementById('qr-display-stage');
const svgEl = document.getElementById('qr-display-svg');
const codeEl = document.getElementById('qr-display-code');
const fsBtn = document.getElementById('qr-display-fs-btn');
const refreshBtn = document.getElementById('qr-display-refresh-btn');

const params = new URLSearchParams(window.location.search);
const tournamentId = String(params.get('id') || '').trim();
const orgId = String(params.get('org') || '').trim();

let pollTimer = null;
let stopped = false;

function finishAuthBoot() {
  delete document.documentElement.dataset.authBoot;
}

function renderSafeSvg(container, svgMarkup) {
  if (!container) return;
  container.textContent = '';
  if (!svgMarkup || typeof svgMarkup !== 'string') return;
  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(svgMarkup, 'image/svg+xml');
    const svg = doc.documentElement;
    if (svg && svg.nodeName.toLowerCase() === 'svg') {
      container.appendChild(document.importNode(svg, true));
    }
  } catch {
    // ignore malformed SVG
  }
}

function clearDisplay() {
  if (svgEl) svgEl.textContent = '';
  if (codeEl) codeEl.textContent = '------';
  stageEl?.classList.add('hidden');
}

function showStatus(msg) {
  clearDisplay();
  if (statusEl) {
    statusEl.textContent = msg;
    statusEl.classList.remove('hidden');
  }
}

function stopPolling() {
  stopped = true;
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}

function readCachedConfig() {
  try {
    const raw = localStorage.getItem(PUBLIC_CONFIG_CACHE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function saveCachedConfig(cfg) {
  try {
    if (cfg && typeof cfg === 'object') {
      localStorage.setItem(PUBLIC_CONFIG_CACHE_KEY, JSON.stringify(cfg));
    }
  } catch {
    // ignore storage errors
  }
}

async function fetchPublicConfig() {
  const res = await fetch('/api/config', { cache: 'no-store' });
  if (!res.ok) return null;
  const data = await res.json();
  saveCachedConfig(data);
  return data;
}

async function loadQr() {
  if (!tournamentId) {
    titleEl.textContent = 'Enlace inválido';
    showStatus('Falta el identificador del torneo.');
    stopPolling();
    return;
  }

  const headers = {};
  const token = await getIdToken().catch(() => '');
  if (token) headers.Authorization = `Bearer ${token}`;
  if (orgId) headers['X-Organization-Id'] = orgId;

  let res;
  try {
    res = await fetch(`/api/tournaments/${encodeURIComponent(tournamentId)}/qr`, {
      headers,
      cache: 'no-store',
    });
  } catch {
    showStatus('Sin conexión. Pulsa «Actualizar» para reintentar.');
    return;
  }

  const data = await res.json().catch(() => ({}));
  if (res.status === 401 || res.status === 403) {
    titleEl.textContent = 'Sesión requerida';
    showStatus('Inicia sesión en la pestaña principal de TopCut y vuelve a abrir esta pantalla.');
    stopPolling();
    return;
  }
  if (res.status === 400 || data?.status === 'closed') {
    titleEl.textContent = data?.name || 'Torneo finalizado';
    metaEl.textContent = '';
    showStatus('Torneo finalizado — acceso cerrado');
    stopPolling();
    return;
  }
  if (!res.ok || !data?.ok) {
    titleEl.textContent = 'Acceso no disponible';
    showStatus(data?.error || 'No se pudo cargar el código QR del torneo.');
    return;
  }

  titleEl.textContent = data.name || 'Únete al torneo';
  metaEl.textContent = data.status === 'in_progress' ? 'En curso' : 'Inscripciones abiertas';
  statusEl?.classList.add('hidden');
  renderSafeSvg(svgEl, data.qrSvg);
  codeEl.textContent = data.joinCodeFormatted || data.joinCode || '------';
  stageEl?.classList.remove('hidden');
}

function startPolling() {
  if (pollTimer || stopped) return;
  pollTimer = setInterval(() => {
    if (!document.hidden && !stopped) loadQr();
  }, POLL_INTERVAL_MS);
}

fsBtn?.addEventListener('click', async () => {
  try {
    if (!document.fullscreenElement) await document.documentElement.requestFullscreen();
    else await document.exitFullscreen();
  } catch {
    // fullscreen unsupported or blocked
  }
});

refreshBtn?.addEventListener('click', () => {
  stopped = false;
  loadQr().then(startPolling);
});

window.addEventListener('beforeunload', () => {
  stopPolling();
  clearDisplay();
});

const bootFailSafe = setTimeout(finishAuthBoot, 8000);

(async function boot() {
  if (!tournamentId) {
    clearTimeout(bootFailSafe);
    finishAuthBoot();
    loadQr();
    return;
  }

  const cached = readCachedConfig();
  const configPromise = fetchPublicConfig().catch(() => null);
  const cfg = cached?.firebaseConfig ? cached : await configPromise;
  if (cached?.firebaseConfig) configPromise.catch(() => null);

  if (cfg?.firebaseConfig) {
    await initFirebaseAuth(cfg.firebaseConfig).catch(() => null);
  }
  clearTimeout(bootFailSafe);
  finishAuthBoot();
  loadQr().then(startPolling);
})();
