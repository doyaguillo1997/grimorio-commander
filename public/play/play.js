import { createScopedAuthClient, formatAuthError } from '/auth.js';

const playerAuth = createScopedAuthClient({ appName: 'topcut-player', persistence: 'session' });
const THEME_STORAGE_KEY = 'commander-calc-theme';
const PENDING_CODE_KEY = 'topcut_pending_join_code';
const FORMATS = ['Todos', 'Commander', 'Modern', 'Standard', 'Pauper', 'Pioneer', 'Draft', 'Sealed'];

const $ = (id) => document.getElementById(id);

const els = {
  gate: $('play-gate'),
  gateError: $('play-gate-error'),
  googleBtn: $('btn-play-google'),
  gateThemeBtn: $('btn-play-gate-theme'),
  shell: $('play-shell'),
  main: $('play-main'),
  userName: $('play-user-name'),
  themeBtn: $('btn-play-theme'),
  logoutBtn: $('btn-play-logout'),
  // Active Round
  activeRoundHome: $('play-active-round-home'),
  activeRoundTournaments: $('play-active-round-tournaments'),
  roundDialog: $('play-round-dialog'),
  roundBadge: $('play-round-badge'),
  roundTitle: $('play-round-title'),
  roundSubtitle: $('play-round-subtitle'),
  roundDialogTimer: $('play-round-dialog-timer'),
  roundDialogTimerSub: $('play-round-dialog-timer-sub'),
  roundMeta: $('play-round-meta'),
  roundCloseBtn: $('btn-play-round-close'),
  roundDetailBtn: $('btn-play-round-detail'),
  // Home
  homeStats: $('play-home-stats'),
  homeNext: $('play-home-next'),
  homeRecent: $('play-home-recent'),
  quickQrBtn: $('btn-play-quick-qr'),
  // Tournaments
  tournamentsUpcoming: $('play-tournaments-upcoming'),
  tournamentsResults: $('play-tournaments-results'),
  // Explore
  storesRefreshBtn: $('btn-play-stores-refresh'),
  linkedStoresWrap: $('play-linked-stores-wrap'),
  linkedStores: $('play-linked-stores'),
  storeSearch: $('play-store-search'),
  formatChips: $('play-format-chips'),
  storesList: $('play-stores-list'),
  // Prizes
  recordsGrid: $('play-records-grid'),
  prizesSummary: $('play-prizes-summary'),
  prizesList: $('play-prizes-list'),
  // QR + Code Sheet
  qrBtn: $('btn-play-qr'),
  qrDialog: $('play-qr-dialog'),
  qrCloseBtn: $('btn-play-qr-close'),
  qrVideo: $('play-qr-video'),
  qrCanvas: $('play-qr-canvas'),
  qrScanline: $('play-qr-scanline'),
  qrGlyph: $('play-qr-glyph'),
  qrStatus: $('play-qr-status'),
  qrCameraBtn: $('btn-play-qr-camera'),
  codeForm: $('play-code-form'),
  codeInput: $('play-code-input'),
  codeSubmitBtn: $('btn-play-code-submit'),
  qrPreview: $('play-qr-preview'),
  // Detail Sheet
  detailDialog: $('play-detail-dialog'),
  detailFormat: $('play-detail-format'),
  detailTitle: $('play-detail-title'),
  detailOrganizer: $('play-detail-organizer'),
  detailMeta: $('play-detail-meta'),
  detailPrizes: $('play-detail-prizes'),
  detailCloseBtn: $('btn-play-detail-close'),
  detailCtaBtn: $('btn-play-detail-cta'),
  detailSecondaryBtn: $('btn-play-detail-secondary'),
  // Toast
  toast: $('play-toast'),
};

let activePlayer = null;
let activeTab = 'home';
let activeTournamentSubtab = 'upcoming';
let activeFormatChip = 'Todos';
let openStoreSlug = '';
let verifyingSession = false;
let toastTimer = null;

let myActiveTournamentId = null;
let myRegistrations = [];
let directoryOrganizers = [];
let linkedStoresData = [];
let searchDebounceTimer = null;

let qrStream = null;
let qrScanActive = false;
let qrRafId = null;
let qrBusy = false;
let jsqrLoadPromise = null;
let roundTimerInterval = null;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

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

function showToast(msg) {
  if (!els.toast) return;
  els.toast.textContent = msg;
  els.toast.classList.remove('hidden');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => els.toast.classList.add('hidden'), 3200);
}

function showGateError(msg = '') {
  if (!els.gateError) return;
  els.gateError.textContent = msg;
  els.gateError.classList.toggle('hidden', !msg);
}

function formatMoney(amount, currency = 'eur') {
  const num = Number(amount);
  if (!Number.isFinite(num)) return '—';
  const symbol = currency === 'usd' ? '$' : '€';
  return `${num.toFixed(2).replace('.', ',')} ${symbol}`;
}

function formatEventLabel(fmt) {
  const s = String(fmt || 'commander').toLowerCase();
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function scoringModeLabel(ev) {
  const mode = ev?.tournamentRules?.scoringMode || '';
  if (mode === 'rcq_mtr') return 'RCQ / MTR (3-1-0)';
  if (mode === 'simplified_1v1') return '1v1 Simplificado (3-1-0)';
  if (mode === 'commander_custom') {
    const p = ev?.tournamentRules?.points || { win: 5, draw: 1, loss: 0 };
    return `Commander (${p.win}-${p.draw}-${p.loss})`;
  }
  if (mode === 'commander_simplified') return 'Commander Simplificado';
  return formatEventLabel(ev?.format);
}

function seatsLabel(ev) {
  if (ev?.registeredCount === null || ev?.registeredCount === undefined) {
    return Number(ev?.capacity) > 0 ? `Aforo ${ev.capacity}` : 'Plazas abiertas';
  }
  if (Number(ev?.capacity) > 0) return `${ev.registeredCount} / ${ev.capacity} plazas`;
  return `${ev.registeredCount} inscritos`;
}

function makeChevronSvg() {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2.2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.classList.add('play-chevron');
  const poly = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
  poly.setAttribute('points', '6 9 12 15 18 9');
  svg.appendChild(poly);
  return svg;
}

function renderStatGrid(container, stats) {
  if (!container) return;
  container.textContent = '';
  for (const s of stats) {
    const tile = el('div', `play-stat-tile${s.highlight ? ' is-highlight' : ''}`);
    tile.append(
      el('span', 'play-stat-label', s.label),
      el('strong', 'play-stat-value', s.value),
      el('span', 'play-stat-sub', s.sub)
    );
    container.appendChild(tile);
  }
}

function makeEmptyCard(message, ctaLabel = '', onClick = null) {
  const card = el('article', 'play-card play-empty-card');
  card.appendChild(el('p', '', message));
  if (ctaLabel && typeof onClick === 'function') {
    const btn = el('button', 'mac-btn mac-btn-secondary play-btn-sm', ctaLabel);
    btn.type = 'button';
    btn.addEventListener('click', onClick);
    card.appendChild(btn);
  }
  return card;
}

async function apiFetch(path, options = {}) {
  const token = await playerAuth.getIdToken();
  const headers = {
    Accept: 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(options.headers || {}),
  };
  const res = await fetch(path, { ...options, headers });
  const data = await res.json().catch(() => null);
  return { ok: res.ok, status: res.status, data };
}

function makeRegistrationCard(item, { hero = false } = {}) {
  const reg = item.registration || {};
  const ev = item.tournament || {};
  const card = el('article', `play-card${hero ? ' play-card-hero' : ''}`);
  const row = el('div', 'play-card-row');
  const info = el('div');
  info.append(
    el('span', 'play-pill play-pill-accent', formatEventLabel(ev.format)),
    el('h3', 'play-card-title', ev.name || 'Torneo'),
    el('p', 'play-card-sub', ev.organizationName || 'Organizador')
  );

  const isDropped = reg.status === 'dropped';
  const statusPillText =
    ev.status === 'closed'
      ? 'Finalizado'
      : isDropped
        ? 'Drop'
        : reg.status === 'checked_in'
          ? 'Check-in OK'
          : 'Inscrito';
  const statusPillCls =
    ev.status === 'closed' || isDropped
      ? 'play-pill play-pill-muted'
      : reg.status === 'checked_in'
        ? 'play-pill play-pill-positive'
        : 'play-pill play-pill-accent';
  row.append(info, el('span', statusPillCls, statusPillText));

  const meta = el('div', 'play-card-meta');
  meta.append(
    el('span', '', ev.playedAt || '—'),
    el('span', '', formatMoney(ev.entryFee, ev.currency)),
    el('span', '', seatsLabel(ev))
  );

  const foot = el('div', 'play-card-foot');
  const hintText =
    ev.id && myActiveTournamentId && ev.id === myActiveTournamentId
      ? 'Torneo activo ahora'
      : scoringModeLabel(ev);
  foot.appendChild(el('span', 'field-hint', hintText));
  const btn = el('button', 'mac-btn mac-btn-secondary play-btn-sm', 'Ver detalle');
  btn.type = 'button';
  btn.addEventListener('click', () => openDetailSheet(ev, { registration: isDropped ? null : reg }));
  foot.appendChild(btn);

  card.append(row, meta, foot);
  return card;
}

function getActiveInProgressItem() {
  const candidates = myRegistrations.filter(
    (it) => it.registration?.status !== 'dropped' && it.tournament?.status === 'in_progress'
  );
  if (candidates.length === 0) return null;
  if (myActiveTournamentId) {
    const exact = candidates.find((it) => it.tournament?.id === myActiveTournamentId);
    if (exact) return exact;
  }
  return candidates[0];
}

function getRoundTimerInfo(ev) {
  const endsRaw = ev?.roundEndsAt;
  if (endsRaw) {
    const endMs = Date.parse(endsRaw);
    if (Number.isFinite(endMs)) {
      const diffSec = Math.floor((endMs - Date.now()) / 1000);
      if (diffSec <= 0) {
        return { text: '00:00', expired: true, live: false, sub: 'Tiempo de ronda finalizado' };
      }
      const mins = Math.floor(diffSec / 60);
      const secs = diffSec % 60;
      const hrs = Math.floor(mins / 60);
      const text = hrs > 0
        ? `${hrs}:${String(mins % 60).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
        : `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
      return { text, expired: false, live: true, sub: 'Cuenta atrás en directo' };
    }
  }
  const dur = Number(ev?.roundDurationMinutes);
  if (Number.isFinite(dur) && dur > 0) {
    return { text: `${Math.round(dur)} min`, expired: false, live: false, sub: 'Duración configurada por la tienda' };
  }
  return { text: '--:--', expired: false, live: false, sub: 'Sin temporizador activo' };
}

function stopRoundTimer() {
  if (roundTimerInterval) {
    clearInterval(roundTimerInterval);
    roundTimerInterval = null;
  }
}

function updateLiveRoundTimers() {
  const activeItem = getActiveInProgressItem();
  if (!activeItem) {
    stopRoundTimer();
    return;
  }
  const info = getRoundTimerInfo(activeItem.tournament);
  for (const node of document.querySelectorAll('[data-live-round-timer]')) {
    node.textContent = info.text;
    node.classList.toggle('is-expired', info.expired);
  }
  if (els.roundDialog?.open && els.roundDialogTimer) {
    els.roundDialogTimer.textContent = info.text;
    els.roundDialogTimer.classList.toggle('is-expired', info.expired);
    if (els.roundDialogTimerSub) els.roundDialogTimerSub.textContent = info.sub;
  }
  if (!info.live) {
    stopRoundTimer();
  }
}

function buildActiveRoundCard(item) {
  const ev = item.tournament || {};
  const roundNum = Number(ev.currentRound) || 0;
  const timer = getRoundTimerInfo(ev);

  const card = el('article', 'play-round-card');
  const head = el('div', 'play-round-head');
  const liveWrap = el('div', 'play-round-live');
  liveWrap.append(
    el('span', 'play-live-dot'),
    el('span', 'play-pill play-pill-positive play-pill-compact', 'En curso')
  );
  head.append(liveWrap, el('span', 'play-pill play-pill-accent play-pill-compact', formatEventLabel(ev.format)));

  const body = el('div', 'play-round-body');
  const info = el('div', 'play-round-info');
  info.append(
    el('strong', 'play-round-label', roundNum > 0 ? `Ronda ${roundNum}` : 'Ronda actual'),
    el('span', 'play-card-title', ev.name || 'Torneo activo'),
    el('span', 'play-card-sub', ev.organizationName || 'Organizador')
  );

  const timerBox = el('div', 'play-round-timer');
  const digits = el('strong', `play-round-timer-digits${timer.expired ? ' is-expired' : ''}`, timer.text);
  digits.setAttribute('data-live-round-timer', 'true');
  timerBox.append(el('span', 'play-round-timer-caption', 'Tiempo'), digits);
  body.append(info, timerBox);

  const btn = el('button', 'mac-btn mac-btn-primary play-full-btn', 'Ver ronda');
  btn.type = 'button';
  btn.addEventListener('click', () => openRoundSheet(item));

  card.append(head, body, btn);
  return card;
}

function renderActiveRoundSlots() {
  const activeItem = getActiveInProgressItem();
  const slots = [els.activeRoundHome, els.activeRoundTournaments].filter(Boolean);
  for (const slot of slots) {
    slot.textContent = '';
    if (activeItem) {
      slot.appendChild(buildActiveRoundCard(activeItem));
      slot.classList.remove('hidden');
    } else {
      slot.classList.add('hidden');
    }
  }
  stopRoundTimer();
  if (activeItem && getRoundTimerInfo(activeItem.tournament).live) {
    roundTimerInterval = setInterval(updateLiveRoundTimers, 1000);
  }
}

function openRoundSheet(item) {
  if (!els.roundDialog || !item) return;
  const ev = item.tournament || {};
  const reg = item.registration || {};
  const roundNum = Number(ev.currentRound) || 0;
  const timer = getRoundTimerInfo(ev);

  if (els.roundBadge) els.roundBadge.textContent = 'En curso';
  if (els.roundTitle) els.roundTitle.textContent = roundNum > 0 ? `Ronda ${roundNum}` : 'Ronda actual';
  if (els.roundSubtitle) {
    els.roundSubtitle.textContent = [ev.name, ev.organizationName].filter(Boolean).join(' · ');
  }
  if (els.roundDialogTimer) {
    els.roundDialogTimer.textContent = timer.text;
    els.roundDialogTimer.classList.toggle('is-expired', timer.expired);
  }
  if (els.roundDialogTimerSub) els.roundDialogTimerSub.textContent = timer.sub;

  if (els.roundMeta) {
    els.roundMeta.textContent = '';
    for (const [k, v] of [
      ['Formato', formatEventLabel(ev.format)],
      ['Sistema', scoringModeLabel(ev)],
      ['Tu estado', reg.status === 'checked_in' ? 'Check-in OK' : 'Inscrito'],
      ['Plazas', seatsLabel(ev)],
    ]) {
      const cell = el('div', 'play-detail-cell');
      cell.append(el('span', '', k), el('strong', '', v));
      els.roundMeta.appendChild(cell);
    }
  }

  if (els.roundDetailBtn) {
    els.roundDetailBtn.onclick = () => {
      closeRoundSheet();
      openDetailSheet(ev, { registration: reg });
    };
  }

  if (typeof els.roundDialog.showModal === 'function') {
    if (!els.roundDialog.open) els.roundDialog.showModal();
  } else {
    els.roundDialog.setAttribute('open', '');
  }
}

function closeRoundSheet() {
  if (!els.roundDialog) return;
  if (typeof els.roundDialog.close === 'function' && els.roundDialog.open) {
    els.roundDialog.close();
  } else {
    els.roundDialog.removeAttribute('open');
  }
}

function renderHome() {
  renderActiveRoundSlots();
  const activeList = myRegistrations.filter(
    (it) => it.tournament?.status !== 'closed' && it.registration?.status !== 'dropped'
  );
  const closedList = myRegistrations.filter((it) => it.tournament?.status === 'closed');
  const checkedInCount = activeList.filter((it) => it.registration?.status === 'checked_in').length;

  renderStatGrid(els.homeStats, [
    { label: 'Próximos / Activos', value: String(activeList.length), sub: checkedInCount ? `${checkedInCount} con check-in` : 'Sin check-in aún', highlight: activeList.length > 0 },
    { label: 'Tiendas vinculadas', value: String(linkedStoresData.length), sub: 'Auto-unión en 1 toque' },
    { label: 'Torneos cerrados', value: String(closedList.length), sub: 'En tu historial' },
    { label: 'Torneo activo', value: myActiveTournamentId ? 'Sí' : 'No', sub: myActiveTournamentId ? '1 plaza activa' : 'Libre para jugar' },
  ]);

  els.homeNext.textContent = '';
  if (activeList.length > 0) {
    els.homeNext.appendChild(makeRegistrationCard(activeList[0], { hero: true }));
  } else {
    els.homeNext.appendChild(
      makeEmptyCard('Todavía no estás inscrito en ningún torneo próximo.', 'Escanear QR / Código', openQrSheet)
    );
  }

  els.homeRecent.textContent = '';
  if (closedList.length > 0) {
    for (const item of closedList.slice(0, 3)) {
      els.homeRecent.appendChild(makeRegistrationCard(item));
    }
  } else {
    els.homeRecent.appendChild(
      makeEmptyCard('Cuando cierren tus torneos aparecerán aquí.')
    );
  }
}

function renderTournaments() {
  const upcoming = myRegistrations.filter((it) => it.tournament?.status !== 'closed');
  const closed = myRegistrations.filter((it) => it.tournament?.status === 'closed');

  els.tournamentsUpcoming.textContent = '';
  if (upcoming.length > 0) {
    for (const item of upcoming) {
      els.tournamentsUpcoming.appendChild(makeRegistrationCard(item));
    }
  } else {
    els.tournamentsUpcoming.appendChild(
      makeEmptyCard('No tienes torneos próximos.', 'Buscar tiendas', () => setActiveTab('explore'))
    );
  }

  els.tournamentsResults.textContent = '';
  if (closed.length > 0) {
    for (const item of closed) {
      els.tournamentsResults.appendChild(makeRegistrationCard(item));
    }
  } else {
    els.tournamentsResults.appendChild(
      makeEmptyCard('Aún no tienes resultados registrados en torneos cerrados.')
    );
  }
  setTournamentSubtab(activeTournamentSubtab);
}

function setTournamentSubtab(tab) {
  activeTournamentSubtab = tab === 'results' ? 'results' : 'upcoming';
  for (const btn of document.querySelectorAll('[data-tournaments-tab]')) {
    const isAct = btn.getAttribute('data-tournaments-tab') === activeTournamentSubtab;
    btn.classList.toggle('is-active', isAct);
    btn.setAttribute('aria-selected', String(isAct));
  }
  els.tournamentsUpcoming.classList.toggle('hidden', activeTournamentSubtab !== 'upcoming');
  els.tournamentsResults.classList.toggle('hidden', activeTournamentSubtab !== 'results');
}

function renderFormatChips() {
  els.formatChips.textContent = '';
  for (const fmt of FORMATS) {
    const chip = el('button', `play-chip${fmt === activeFormatChip ? ' is-active' : ''}`, fmt);
    chip.type = 'button';
    chip.setAttribute('aria-pressed', String(fmt === activeFormatChip));
    chip.addEventListener('click', () => {
      activeFormatChip = fmt;
      renderFormatChips();
      loadOrganizers();
    });
    els.formatChips.appendChild(chip);
  }
}

function buildOrganizerCard(org, { isLinkedSection = false } = {}) {
  const slug = org.slug || '';
  const events = Array.isArray(org.tournaments) ? org.tournaments : [];
  const joined = Boolean(org.joinedStore || isLinkedSection);
  const isOpen = isLinkedSection || slug === openStoreSlug;

  const card = el('article', `play-card play-store-card${isOpen ? ' is-open' : ''}`);
  const toggle = el('button', 'play-store-toggle');
  toggle.type = 'button';
  toggle.setAttribute('aria-expanded', String(isOpen));

  const info = el('div', 'play-store-info');
  const titleRow = el('div', 'play-store-title-row');
  const tier = Number(org.verificationTier) || 0;
  const fallbackLabel =
    org.isStore || org.type === 'store'
      ? 'Tienda sin verificar · Tier 0'
      : 'Organizador sin verificar';
  const verifyLabel = org.verificationBadgeLabel || fallbackLabel;
  const verifyPill = el(
    'span',
    `play-pill play-pill-compact ${tier >= 1 ? 'play-pill-verified' : 'play-pill-unverified'}`,
    verifyLabel
  );
  titleRow.append(el('span', 'play-store-title', org.name || 'Organizador'), verifyPill);
  info.append(
    titleRow,
    el('span', 'play-store-meta', [org.type, org.city, org.zoneCode].filter(Boolean).join(' · ') || 'Organizador')
  );

  const right = el('div', 'play-store-right');
  right.append(
    el('span', `play-pill ${joined ? 'play-pill-positive' : 'play-pill-accent'}`, `${events.length} publicados`),
    makeChevronSvg()
  );
  toggle.append(info, right);
  toggle.addEventListener('click', () => {
    openStoreSlug = openStoreSlug === slug ? '' : slug;
    renderStores();
  });
  card.appendChild(toggle);

  if (isOpen) {
    const list = el('div', 'play-store-events');

    const storeActionRow = el('div', 'play-store-event');
    const storeBtns = el('div', 'play-event-actions');
    const linkBtn = el(
      'button',
      `mac-btn ${joined ? 'mac-btn-secondary' : 'mac-btn-primary'} play-btn-sm`,
      joined ? 'Vinculado ✓ (salir)' : 'Unirme a tienda'
    );
    linkBtn.type = 'button';
    linkBtn.addEventListener('click', () => toggleStoreLink(slug, joined));
    storeBtns.appendChild(linkBtn);
    storeActionRow.appendChild(storeBtns);
    list.appendChild(storeActionRow);

    if (events.length === 0) {
      const emptyRow = el('div', 'play-store-event');
      emptyRow.appendChild(el('span', 'field-hint', 'No hay torneos publicados en este momento.'));
      list.appendChild(emptyRow);
    } else {
      for (const ev of events) {
        const row = el('div', 'play-store-event');
        const head = el('div', 'play-card-row');
        const evInfo = el('div');
        evInfo.append(
          el('strong', 'play-card-title', ev.name || 'Torneo'),
          el('p', 'play-card-sub', `${ev.playedAt || '—'} · ${scoringModeLabel(ev)}`)
        );
        head.append(evInfo, el('span', 'play-pill play-pill-muted', formatEventLabel(ev.format)));

        const meta = el('div', 'play-card-meta');
        meta.append(el('span', '', formatMoney(ev.entryFee, ev.currency)), el('span', '', seatsLabel(ev)));

        const actions = el('div', 'play-event-actions');
        const detailBtn = el('button', 'mac-btn mac-btn-secondary play-btn-sm', 'Detalle');
        detailBtn.type = 'button';
        detailBtn.addEventListener('click', () => openDetailSheet(ev, {
          registration: ev.isRegistered ? { status: ev.myRegistrationStatus || 'registered' } : null,
          storeJoined: joined,
        }));

        const joinLabel = ev.isRegistered
          ? 'Inscrito · Ver'
          : joined
            ? 'Unirme automático'
            : 'Apuntarse';
        const joinBtn = el(
          'button',
          `mac-btn ${ev.isRegistered ? 'mac-btn-secondary' : 'mac-btn-primary'} play-btn-sm`,
          joinLabel
        );
        joinBtn.type = 'button';
        joinBtn.addEventListener('click', () => {
          if (ev.isRegistered) {
            openDetailSheet(ev, { registration: { status: ev.myRegistrationStatus || 'registered' }, storeJoined: joined });
          } else {
            joinTournamentFromStore(ev.id, joined ? 'store_auto' : 'store_directory');
          }
        });
        actions.append(detailBtn, joinBtn);
        row.append(head, meta, actions);
        list.appendChild(row);
      }
    }
    card.appendChild(list);
  }
  return card;
}

function renderStores() {
  if (els.linkedStoresWrap && els.linkedStores) {
    els.linkedStores.textContent = '';
    els.linkedStoresWrap.classList.toggle('hidden', linkedStoresData.length === 0);
    for (const item of linkedStoresData) {
      els.linkedStores.appendChild(
        buildOrganizerCard(
          { ...(item.organizer || {}), tournaments: item.tournaments || [], joinedStore: true },
          { isLinkedSection: true }
        )
      );
    }
  }

  els.storesList.textContent = '';
  if (directoryOrganizers.length === 0) {
    els.storesList.appendChild(
      makeEmptyCard('No se encontraron tiendas públicas con ese filtro.')
    );
    return;
  }
  for (const org of directoryOrganizers) {
    els.storesList.appendChild(buildOrganizerCard(org));
  }
}

function renderPrizes() {
  const closedCount = myRegistrations.filter((it) => it.tournament?.status === 'closed').length;
  renderStatGrid(els.recordsGrid, [
    { label: 'Torneos inscritos', value: String(myRegistrations.length), sub: 'Total histórico', highlight: myRegistrations.length > 0 },
    { label: 'Finalizados', value: String(closedCount), sub: 'Completados' },
    { label: 'Tiendas seguidas', value: String(linkedStoresData.length), sub: 'Con auto-unión' },
    { label: 'Estado actual', value: myActiveTournamentId ? 'Jugando' : 'Libre', sub: myActiveTournamentId ? 'Torneo activo' : 'Disponible' },
  ]);

  els.prizesSummary.textContent = '';
  const summaryCard = el('article', 'play-card play-prize-hero');
  summaryCard.append(
    el('span', 'play-stat-label', 'Resumen de premios'),
    el('strong', 'play-prize-total', '0,00 €'),
    el('p', 'play-card-sub', 'Los premios se acumularán al cerrar tus torneos.')
  );
  els.prizesSummary.appendChild(summaryCard);

  els.prizesList.textContent = '';
  els.prizesList.appendChild(makeEmptyCard('Aún no hay premios liquidados en tu historial.'));
}

async function loadRegistrations() {
  const { ok, data } = await apiFetch('/api/player/registrations');
  if (!ok || !data?.ok) return;
  myActiveTournamentId = data.activeTournamentId || null;
  myRegistrations = Array.isArray(data.items) ? data.items : [];
  renderHome();
  renderTournaments();
  renderPrizes();
}

async function loadOrganizers() {
  const params = new URLSearchParams();
  const q = String(els.storeSearch?.value || '').trim();
  if (q) params.set('q', q);
  if (activeFormatChip && activeFormatChip !== 'Todos') {
    params.set('format', activeFormatChip.toLowerCase());
  }
  const qs = params.toString();
  const { ok, data } = await apiFetch(`/api/player/organizers${qs ? `?${qs}` : ''}`);
  if (!ok || !data?.ok) return;
  linkedStoresData = Array.isArray(data.linkedStores) ? data.linkedStores : [];
  directoryOrganizers = Array.isArray(data.organizers) ? data.organizers : [];
  if (!openStoreSlug && directoryOrganizers.length > 0) {
    openStoreSlug = directoryOrganizers[0].slug || '';
  }
  renderHome();
  renderStores();
  renderPrizes();
}

async function toggleStoreLink(slug, currentlyJoined) {
  if (!slug) return;
  const { ok, data } = await apiFetch(`/api/player/organizers/${encodeURIComponent(slug)}/join`, {
    method: currentlyJoined ? 'DELETE' : 'POST',
  });
  if (!ok) {
    showToast(data?.error || 'No se pudo actualizar la vinculación con la tienda.');
    return;
  }
  showToast(
    currentlyJoined
      ? 'Has salido de esta tienda.'
      : 'Vinculado a la tienda. Ya puedes unirte en un toque.'
  );
  await loadOrganizers();
}

async function joinTournamentFromStore(tournamentId, source = 'store_directory') {
  const { ok, data } = await apiFetch(`/api/player/tournaments/${encodeURIComponent(tournamentId)}/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ source }),
  });
  if (!ok) {
    showToast(data?.error || 'No se pudo completar la inscripción.');
    return;
  }
  showToast(
    data.alreadyJoined
      ? 'Ya estabas inscrito en este torneo.'
      : data.autoJoined
        ? 'Unido automáticamente desde tu tienda.'
        : 'Plaza confirmada en el torneo.'
  );
  await Promise.all([loadRegistrations(), loadOrganizers()]);
}

async function checkInTournament(tournamentId) {
  const { ok, data } = await apiFetch(`/api/player/tournaments/${encodeURIComponent(tournamentId)}/check-in`, {
    method: 'POST',
  });
  if (!ok) {
    showToast(data?.error || 'No se pudo completar el check-in.');
    return;
  }
  showToast(data.alreadyCheckedIn ? 'Ya tenías check-in confirmado.' : 'Check-in confirmado. ¡Suerte en las rondas!');
  closeDetailSheet();
  await Promise.all([loadRegistrations(), loadOrganizers()]);
}

async function leaveTournament(tournamentId) {
  const { ok, data } = await apiFetch(`/api/player/tournaments/${encodeURIComponent(tournamentId)}/register`, {
    method: 'DELETE',
  });
  if (!ok) {
    showToast(data?.error || 'No se pudo salir del torneo.');
    return;
  }
  showToast(data.dropped ? 'Te has retirado (drop) del torneo.' : 'Has liberado tu plaza.');
  closeDetailSheet();
  await Promise.all([loadRegistrations(), loadOrganizers()]);
}

function setQrPreview(msg = '', kind = '') {
  if (!els.qrPreview) return;
  if (!msg) {
    els.qrPreview.textContent = '';
    els.qrPreview.classList.add('hidden');
    return;
  }
  els.qrPreview.textContent = msg;
  els.qrPreview.className = `play-qr-preview${kind ? ` is-${kind}` : ''}`;
}

function loadJsQr() {
  if (typeof window.jsQR === 'function') return Promise.resolve(window.jsQR);
  if (jsqrLoadPromise) return jsqrLoadPromise;
  jsqrLoadPromise = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = '/play/vendor/jsqr.js';
    s.async = true;
    s.onload = () => {
      if (typeof window.jsQR === 'function') resolve(window.jsQR);
      else reject(new Error('jsQR no disponible'));
    };
    s.onerror = () => reject(new Error('No se pudo cargar el lector QR local'));
    document.head.appendChild(s);
  });
  return jsqrLoadPromise;
}

function stopCamera() {
  qrScanActive = false;
  if (qrRafId) {
    cancelAnimationFrame(qrRafId);
    qrRafId = null;
  }
  if (qrStream) {
    for (const track of qrStream.getTracks()) {
      track.stop();
    }
    qrStream = null;
  }
  if (els.qrVideo) {
    els.qrVideo.srcObject = null;
    els.qrVideo.classList.add('hidden');
  }
  els.qrScanline?.classList.add('hidden');
  els.qrGlyph?.classList.remove('hidden');
  if (els.qrCameraBtn) els.qrCameraBtn.textContent = 'Activar cámara';
}

async function handleJoinByCode(rawCode, source = 'code') {
  const code = String(rawCode || '').trim();
  if (!code || qrBusy) return;
  qrBusy = true;
  setQrPreview('Buscando torneo…', '');
  try {
    const { ok, data } = await apiFetch('/api/player/join-by-code', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code, source }),
    });
    if (!ok || !data?.ok) {
      setQrPreview(data?.error || 'Código inválido o torneo no disponible.', 'error');
      return;
    }
    stopCamera();
    if (els.codeInput) els.codeInput.value = '';
    const msg = data.alreadyJoined
      ? `Ya estabas inscrito en ${data.tournament?.name || 'el torneo'}.`
      : `Te has unido a ${data.tournament?.name || 'el torneo'} (${data.codeFormatted || data.code}).`;
    setQrPreview(msg, 'ok');
    showToast(msg);
    await Promise.all([loadRegistrations(), loadOrganizers()]);
    closeQrSheet();
    setActiveTab('tournaments');
    setTournamentSubtab('upcoming');
    if (data.tournament) {
      openDetailSheet(data.tournament, { registration: data.registration || { status: 'registered' } });
    }
  } finally {
    qrBusy = false;
  }
}

async function startCameraScanner() {
  if (qrScanActive) {
    stopCamera();
    return;
  }
  setQrPreview('');
  if (!navigator.mediaDevices?.getUserMedia) {
    if (els.qrStatus) {
      els.qrStatus.textContent = 'Tu navegador no permite usar la cámara aquí. Introduce el código único debajo.';
    }
    return;
  }
  try {
    qrStream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' } },
      audio: false,
    });
    if (els.qrVideo) {
      els.qrVideo.srcObject = qrStream;
      await els.qrVideo.play();
      els.qrVideo.classList.remove('hidden');
    }
    els.qrGlyph?.classList.add('hidden');
    els.qrScanline?.classList.remove('hidden');
    if (els.qrCameraBtn) els.qrCameraBtn.textContent = 'Detener cámara';
    if (els.qrStatus) els.qrStatus.textContent = 'Apunta al código QR del torneo…';
    qrScanActive = true;

    let detector = null;
    if ('BarcodeDetector' in window) {
      try {
        detector = new window.BarcodeDetector({ formats: ['qr_code'] });
      } catch {
        detector = null;
      }
    }
    let jsqrFn = null;
    if (!detector) {
      try {
        jsqrFn = await loadJsQr();
      } catch {
        stopCamera();
        if (els.qrStatus) {
          els.qrStatus.textContent = 'No se pudo iniciar el lector QR. Escribe el código de 6 caracteres.';
        }
        return;
      }
    }

    const canvas = els.qrCanvas;
    const ctx = canvas ? canvas.getContext('2d', { willReadFrequently: true }) : null;

    const scanFrame = async () => {
      if (!qrScanActive || !els.qrVideo) return;
      if (els.qrVideo.readyState >= 2) {
        try {
          let detected = '';
          if (detector) {
            const barcodes = await detector.detect(els.qrVideo);
            if (barcodes && barcodes.length > 0) detected = barcodes[0].rawValue || '';
          } else if (jsqrFn && canvas && ctx) {
            const w = els.qrVideo.videoWidth;
            const h = els.qrVideo.videoHeight;
            if (w > 0 && h > 0) {
              canvas.width = w;
              canvas.height = h;
              ctx.drawImage(els.qrVideo, 0, 0, w, h);
              const imgData = ctx.getImageData(0, 0, w, h);
              const hit = jsqrFn(imgData.data, w, h, { inversionAttempts: 'dontInvert' });
              if (hit?.data) detected = hit.data;
            }
          }
          if (detected) {
            await handleJoinByCode(detected, 'qr');
            return;
          }
        } catch {
          // continue scanning next frame
        }
      }
      qrRafId = requestAnimationFrame(scanFrame);
    };
    qrRafId = requestAnimationFrame(scanFrame);
  } catch {
    stopCamera();
    if (els.qrStatus) {
      els.qrStatus.textContent = 'Permiso de cámara denegado. Usa el código único de 6 caracteres debajo.';
    }
  }
}

function setActiveTab(tab) {
  const allowed = ['home', 'tournaments', 'explore', 'prizes'];
  activeTab = allowed.includes(tab) ? tab : 'home';

  for (const panel of document.querySelectorAll('[data-play-panel]')) {
    panel.classList.toggle('hidden', panel.getAttribute('data-play-panel') !== activeTab);
  }
  for (const btn of document.querySelectorAll('[data-play-tab]')) {
    const isAct = btn.getAttribute('data-play-tab') === activeTab;
    btn.classList.toggle('is-active', isAct);
    if (isAct) btn.setAttribute('aria-current', 'page');
    else btn.removeAttribute('aria-current');
  }
  if (els.main) els.main.scrollTo({ top: 0, behavior: 'auto' });
  window.scrollTo({ top: 0, behavior: 'auto' });
}

function openQrSheet() {
  if (!els.qrDialog) return;
  setQrPreview('');
  if (typeof els.qrDialog.showModal === 'function') {
    if (!els.qrDialog.open) els.qrDialog.showModal();
  } else {
    els.qrDialog.setAttribute('open', '');
  }
}

function closeQrSheet() {
  stopCamera();
  if (!els.qrDialog) return;
  if (typeof els.qrDialog.close === 'function' && els.qrDialog.open) {
    els.qrDialog.close();
  } else {
    els.qrDialog.removeAttribute('open');
  }
}

function openDetailSheet(ev, { registration = null, storeJoined = false } = {}) {
  if (!els.detailDialog || !ev) return;
  els.detailFormat.textContent = formatEventLabel(ev.format);
  els.detailTitle.textContent = ev.name || 'Detalle del torneo';
  els.detailOrganizer.textContent = [ev.organizationName, ev.zoneCode].filter(Boolean).join(' · ');

  els.detailMeta.textContent = '';
  const stateLabel =
    ev.status === 'closed'
      ? 'Finalizado'
      : registration?.status === 'checked_in'
        ? 'Check-in OK'
        : registration
          ? 'Plaza confirmada'
          : ev.status === 'in_progress'
            ? 'En curso'
            : 'Publicado';

  for (const [k, v] of [
    ['Fecha', ev.playedAt || '—'],
    ['Inscripción', formatMoney(ev.entryFee, ev.currency)],
    ['Plazas', seatsLabel(ev)],
    ['Sistema', scoringModeLabel(ev)],
    ['Estado', stateLabel],
    ['Ronda actual', ev.currentRound ? `Ronda ${ev.currentRound}` : 'Previa'],
  ]) {
    const cell = el('div', 'play-detail-cell');
    cell.append(el('span', '', k), el('strong', '', v));
    els.detailMeta.appendChild(cell);
  }

  els.detailPrizes.textContent = '';
  const prizes = Array.isArray(ev.publicPrizes) ? ev.publicPrizes : [];
  if (prizes.length === 0) {
    els.detailPrizes.appendChild(el('div', 'play-detail-prize-row', 'Premios por anunciar por la tienda.'));
  } else {
    for (const p of prizes) {
      const label = [p.place, p.qty > 1 ? `${p.qty}×` : '', p.name || p.kind].filter(Boolean).join(' ');
      els.detailPrizes.appendChild(el('div', 'play-detail-prize-row', label));
    }
  }

  els.detailSecondaryBtn.classList.add('hidden');
  els.detailSecondaryBtn.onclick = null;

  if (ev.status === 'closed') {
    els.detailCtaBtn.textContent = 'Torneo finalizado';
    els.detailCtaBtn.disabled = true;
    els.detailCtaBtn.onclick = null;
  } else if (registration) {
    els.detailCtaBtn.disabled = registration.status === 'checked_in';
    els.detailCtaBtn.textContent =
      registration.status === 'checked_in' ? 'Check-in confirmado ✓' : 'Hacer check-in';
    els.detailCtaBtn.onclick =
      registration.status === 'checked_in' ? null : () => checkInTournament(ev.id);

    els.detailSecondaryBtn.textContent = ev.status === 'in_progress' ? 'Retirarme (drop)' : 'Liberar plaza';
    els.detailSecondaryBtn.classList.remove('hidden');
    els.detailSecondaryBtn.onclick = () => leaveTournament(ev.id);
  } else {
    els.detailCtaBtn.disabled = false;
    els.detailCtaBtn.textContent = storeJoined ? 'Unirme automático' : 'Apuntarse al torneo';
    els.detailCtaBtn.onclick = async () => {
      closeDetailSheet();
      await joinTournamentFromStore(ev.id, storeJoined ? 'store_auto' : 'store_directory');
    };
  }

  if (typeof els.detailDialog.showModal === 'function') {
    if (!els.detailDialog.open) els.detailDialog.showModal();
  } else {
    els.detailDialog.setAttribute('open', '');
  }
}

function closeDetailSheet() {
  if (!els.detailDialog) return;
  if (typeof els.detailDialog.close === 'function' && els.detailDialog.open) {
    els.detailDialog.close();
  } else {
    els.detailDialog.removeAttribute('open');
  }
}

function showGate() {
  stopCamera();
  stopRoundTimer();
  activePlayer = null;
  document.documentElement.classList.remove('play-shell-open');
  document.body.classList.remove('play-shell-open');
  els.shell.classList.add('hidden');
  els.gate.classList.remove('hidden');
}

async function showShell(player) {
  activePlayer = player;
  myActiveTournamentId = player.activeTournamentId || null;
  els.userName.textContent = player.displayName || player.email || 'Jugador';
  document.documentElement.classList.add('play-shell-open');
  document.body.classList.add('play-shell-open');
  els.gate.classList.add('hidden');
  els.shell.classList.remove('hidden');
  renderFormatChips();
  setActiveTab(activeTab);
  await Promise.all([loadRegistrations(), loadOrganizers()]);

  // Auto-resolve pending QR deep link (?code=XXXXXX) saved before Google sign-in
  let pendingCode = '';
  try {
    pendingCode = sessionStorage.getItem(PENDING_CODE_KEY) || '';
    if (pendingCode) sessionStorage.removeItem(PENDING_CODE_KEY);
  } catch {
    pendingCode = '';
  }
  if (pendingCode) {
    openQrSheet();
    if (els.codeInput) els.codeInput.value = pendingCode;
    await handleJoinByCode(pendingCode, 'qr');
  }
}

async function apiGetMe() {
  return apiFetch('/api/player/me');
}

async function verifyPlayerSession() {
  if (verifyingSession) return;
  const user = playerAuth.getCurrentUser();
  if (!user) {
    showGate();
    return;
  }
  verifyingSession = true;
  try {
    const { ok, data } = await apiGetMe();
    if (!ok || !data?.ok || !data?.player) {
      const msg =
        data?.error || 'No tienes permisos para acceder al portal de jugadores. Acceso en vista previa privada.';
      await playerAuth.signOutUser();
      showGate();
      showGateError(msg);
      return;
    }
    showGateError('');
    await showShell(data.player);
  } finally {
    verifyingSession = false;
  }
}

function bindDialogBackdropDismiss(dialogEl, closeFn) {
  dialogEl?.addEventListener('click', (e) => {
    if (e.target === dialogEl) closeFn();
  });
}

function captureDeepLinkCode() {
  try {
    const params = new URLSearchParams(window.location.search);
    const code = params.get('code') || params.get('join') || '';
    if (code) {
      sessionStorage.setItem(PENDING_CODE_KEY, code.trim());
      params.delete('code');
      params.delete('join');
      const nextQs = params.toString();
      const nextUrl = `${window.location.pathname}${nextQs ? `?${nextQs}` : ''}${window.location.hash}`;
      window.history.replaceState(null, '', nextUrl);
    }
  } catch {
    // ignore storage/history errors
  }
}

async function boot() {
  captureDeepLinkCode();
  try {
    applyTheme(localStorage.getItem(THEME_STORAGE_KEY) || 'chaos');
  } catch {
    applyTheme('chaos');
  }

  els.gateThemeBtn?.addEventListener('click', toggleTheme);
  els.themeBtn?.addEventListener('click', toggleTheme);

  for (const btn of document.querySelectorAll('[data-play-tab]')) {
    btn.addEventListener('click', () => setActiveTab(btn.getAttribute('data-play-tab')));
  }
  for (const btn of document.querySelectorAll('[data-play-jump]')) {
    btn.addEventListener('click', () => {
      const target = String(btn.getAttribute('data-play-jump') || '');
      if (target.startsWith('tournaments:')) {
        setActiveTab('tournaments');
        setTournamentSubtab(target.split(':')[1]);
      } else {
        setActiveTab(target);
      }
    });
  }
  for (const btn of document.querySelectorAll('[data-tournaments-tab]')) {
    btn.addEventListener('click', () => setTournamentSubtab(btn.getAttribute('data-tournaments-tab')));
  }

  els.storesRefreshBtn?.addEventListener('click', () => loadOrganizers());
  els.storeSearch?.addEventListener('input', () => {
    if (searchDebounceTimer) clearTimeout(searchDebounceTimer);
    searchDebounceTimer = setTimeout(() => loadOrganizers(), 250);
  });

  els.qrBtn?.addEventListener('click', openQrSheet);
  els.quickQrBtn?.addEventListener('click', openQrSheet);
  els.qrCloseBtn?.addEventListener('click', closeQrSheet);
  els.qrDialog?.addEventListener('close', stopCamera);
  els.qrCameraBtn?.addEventListener('click', startCameraScanner);
  els.codeForm?.addEventListener('submit', (e) => {
    e.preventDefault();
    handleJoinByCode(els.codeInput?.value || '', 'code');
  });

  els.roundCloseBtn?.addEventListener('click', closeRoundSheet);
  els.detailCloseBtn?.addEventListener('click', closeDetailSheet);
  bindDialogBackdropDismiss(els.qrDialog, closeQrSheet);
  bindDialogBackdropDismiss(els.roundDialog, closeRoundSheet);
  bindDialogBackdropDismiss(els.detailDialog, closeDetailSheet);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stopCamera();
  });

  els.logoutBtn?.addEventListener('click', async () => {
    await playerAuth.signOutUser();
    showGate();
    showGateError('');
  });

  const configRes = await fetch('/api/config', { headers: { Accept: 'application/json' } }).catch(() => null);
  const config = configRes && configRes.ok ? await configRes.json().catch(() => null) : null;
  if (!config || !config.firebase) {
    if (els.googleBtn) els.googleBtn.disabled = true;
    showGateError('Autenticación de Google no configurada en este entorno.');
    return;
  }

  playerAuth.onAuthUserChanged((user) => {
    if (user) verifyPlayerSession();
    else showGate();
  });

  await playerAuth.initFirebaseAuth(config.firebase);

  els.googleBtn?.addEventListener('click', async () => {
    showGateError('');
    try {
      await playerAuth.signInWithGoogle({ promptSelectAccount: true });
    } catch (err) {
      showGateError(formatAuthError(err));
    }
  });
}

boot();
