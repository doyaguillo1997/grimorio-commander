import { createScopedAuthClient, formatAuthError } from '/auth.js';

const playerAuth = createScopedAuthClient({ appName: 'topcut-player', persistence: 'session' });
const THEME_STORAGE_KEY = 'commander-calc-theme';

const $ = (id) => document.getElementById(id);

const els = {
  gate: $('play-gate'),
  gateError: $('play-gate-error'),
  googleBtn: $('btn-play-google'),
  gateThemeBtn: $('btn-play-gate-theme'),
  shell: $('play-shell'),
  userName: $('play-user-name'),
  themeBtn: $('btn-play-theme'),
  logoutBtn: $('btn-play-logout'),
  // Home
  homeStats: $('play-home-stats'),
  homeNext: $('play-home-next'),
  homeRecent: $('play-home-recent'),
  quickQrBtn: $('btn-play-quick-qr'),
  // Tournaments
  tournamentsUpcoming: $('play-tournaments-upcoming'),
  tournamentsResults: $('play-tournaments-results'),
  // Explore
  storeSearch: $('play-store-search'),
  formatChips: $('play-format-chips'),
  storesList: $('play-stores-list'),
  // Prizes
  recordsGrid: $('play-records-grid'),
  prizesSummary: $('play-prizes-summary'),
  prizesList: $('play-prizes-list'),
  // QR Sheet
  qrBtn: $('btn-play-qr'),
  qrDialog: $('play-qr-dialog'),
  qrCloseBtn: $('btn-play-qr-close'),
  qrSimBtn: $('btn-play-qr-sim'),
  // Detail Sheet
  detailDialog: $('play-detail-dialog'),
  detailFormat: $('play-detail-format'),
  detailTitle: $('play-detail-title'),
  detailOrganizer: $('play-detail-organizer'),
  detailMeta: $('play-detail-meta'),
  detailPrizes: $('play-detail-prizes'),
  detailCloseBtn: $('btn-play-detail-close'),
  detailCtaBtn: $('btn-play-detail-cta'),
  // Toast
  toast: $('play-toast'),
};

// Preview-only sample data (personal records, joined tournaments, prizes, stores & published events).
// Deliberately excludes active leagues and per-store rankings.
const PREVIEW_RECORDS = [
  { label: 'Mejor puesto', value: '1º', sub: 'FNM Modern · Dic', highlight: true },
  { label: 'Mejor racha', value: '7 V', sub: 'En partidos 1v1', highlight: true },
  { label: 'Winrate global', value: '62%', sub: '34V · 19D · 2E' },
  { label: 'Podios Top 4', value: '6', sub: 'En 14 torneos' },
  { label: 'Torneos jugados', value: '14', sub: 'Temporada actual' },
  { label: 'Formato habitual', value: 'Modern', sub: '8 participaciones' },
];

const PREVIEW_HOME_STATS = [
  { label: 'Torneos jugados', value: '14', sub: '2 próximos inscritos' },
  { label: 'Winrate', value: '62%', sub: '34V · 19D · 2E' },
  { label: 'Mejor racha', value: '7 V', sub: 'Victorias seguidas', highlight: true },
  { label: 'Premios ganados', value: '186 €', sub: 'Cartas, crédito y sobres', highlight: true },
];

const PREVIEW_UPCOMING = [
  {
    id: 'up-1',
    name: 'Commander Pod Nocturno',
    organizer: 'La Forja del Dado',
    city: 'Madrid',
    format: 'Commander',
    dateLabel: 'Vie 09 Ene · 19:00',
    entryFee: '10 €',
    seats: '12 / 16 plazas',
    statusLabel: 'Plaza confirmada',
    prizes: [
      '1º · Crédito en tienda 45 €',
      '2º-4º · 1 sobre Collector o 15 € en crédito',
      'Sorteo · Carta foil promocional entre todos',
    ],
  },
  {
    id: 'up-2',
    name: 'Sábado Modern Suizo',
    organizer: 'Nexo Juegos',
    city: 'Barcelona',
    format: 'Modern',
    dateLabel: 'Sáb 17 Ene · 11:00',
    entryFee: '15 €',
    seats: '18 / 24 plazas',
    statusLabel: 'Plaza confirmada',
    prizes: [
      '1º · Fetchland foil + 50 € crédito',
      '2º · 40 € crédito en tienda',
      '3º-4º · 20 € crédito en tienda',
    ],
  },
];

const PREVIEW_RESULTS = [
  {
    id: 'res-1',
    name: 'FNM Modern Especial Invierno',
    organizer: 'La Forja del Dado',
    format: 'Modern',
    dateLabel: '19 Dic 2026',
    rank: 1,
    rankLabel: '1º',
    record: '4-0',
    prizeText: 'Fetchland + 35 € crédito',
    prizeValue: 68,
    prizeCategory: 'Cartas + Crédito',
  },
  {
    id: 'res-2',
    name: 'Commander Mesa Abierta',
    organizer: 'El Bastión de Cartas',
    format: 'Commander',
    dateLabel: '12 Dic 2026',
    rank: 2,
    rankLabel: '2º',
    record: '2-1',
    prizeText: 'Crédito en tienda 25 €',
    prizeValue: 25,
    prizeCategory: 'Crédito',
  },
  {
    id: 'res-3',
    name: 'Draft Nocturno de Colección',
    organizer: 'Nexo Juegos',
    format: 'Draft',
    dateLabel: '05 Dic 2026',
    rank: 3,
    rankLabel: '3º',
    record: '2-1',
    prizeText: '3 sobres de Play',
    prizeValue: 18,
    prizeCategory: 'Sobres',
  },
  {
    id: 'res-4',
    name: 'Pauper de Domingo',
    organizer: 'La Forja del Dado',
    format: 'Pauper',
    dateLabel: '29 Nov 2026',
    rank: 5,
    rankLabel: '5º',
    record: '2-2',
    prizeText: '1 sobre promocional',
    prizeValue: 5,
    prizeCategory: 'Sobres',
  },
];

const PREVIEW_PRIZES = [
  {
    id: 'pr-1',
    tournament: 'FNM Modern Especial Invierno',
    organizer: 'La Forja del Dado',
    dateLabel: '19 Dic 2026',
    rankLabel: '1º',
    rank: 1,
    reward: 'Scalding Tarn (MH2)',
    kind: 'Carta',
    value: '33 €',
  },
  {
    id: 'pr-2',
    tournament: 'FNM Modern Especial Invierno',
    organizer: 'La Forja del Dado',
    dateLabel: '19 Dic 2026',
    rankLabel: '1º',
    rank: 1,
    reward: 'Crédito en tienda',
    kind: 'Crédito',
    value: '35 €',
  },
  {
    id: 'pr-3',
    tournament: 'Commander Mesa Abierta',
    organizer: 'El Bastión de Cartas',
    dateLabel: '12 Dic 2026',
    rankLabel: '2º',
    rank: 2,
    reward: 'Crédito en tienda',
    kind: 'Crédito',
    value: '25 €',
  },
  {
    id: 'pr-4',
    tournament: 'Draft Nocturno de Colección',
    organizer: 'Nexo Juegos',
    dateLabel: '05 Dic 2026',
    rankLabel: '3º',
    rank: 3,
    reward: '3× Sobre de Play',
    kind: 'Sobres',
    value: '18 €',
  },
  {
    id: 'pr-5',
    tournament: 'Open Standard Otoño',
    organizer: 'El Bastión de Cartas',
    dateLabel: '15 Nov 2026',
    rankLabel: '2º',
    rank: 2,
    reward: 'Sheoldred, the Apocalypse',
    kind: 'Carta',
    value: '55 €',
  },
  {
    id: 'pr-6',
    tournament: 'Showdown Commander',
    organizer: 'Nexo Juegos',
    dateLabel: '02 Nov 2026',
    rankLabel: '4º',
    rank: 4,
    reward: 'Crédito en tienda',
    kind: 'Crédito',
    value: '20 €',
  },
];

const PREVIEW_FORMATS = ['Todos', 'Commander', 'Modern', 'Standard', 'Pauper', 'Draft', 'Sealed'];

const PREVIEW_STORES = [
  {
    id: 'st-1',
    name: 'La Forja del Dado',
    type: 'Tienda',
    city: 'Madrid · Chamberí',
    events: [
      {
        id: 'pub-1',
        name: 'FNM Modern Suizo',
        organizer: 'La Forja del Dado',
        city: 'Madrid',
        format: 'Modern',
        dateLabel: 'Vie 09 Ene · 18:30',
        entryFee: '12 €',
        seats: '14 / 24 plazas',
        prizes: ['1º · 60 € crédito en tienda', '2º · 35 € crédito en tienda', 'Top 4 · Sobre promo foil'],
      },
      {
        id: 'pub-2',
        name: 'Commander Casual Pods',
        organizer: 'La Forja del Dado',
        city: 'Madrid',
        format: 'Commander',
        dateLabel: 'Dom 11 Ene · 17:00',
        entryFee: '8 €',
        seats: '8 / 16 plazas',
        prizes: ['Participación · 1 sobre', 'Ganadores de mesa · Carta promo'],
      },
    ],
  },
  {
    id: 'st-2',
    name: 'Nexo Juegos',
    type: 'Tienda',
    city: 'Barcelona · Eixample',
    events: [
      {
        id: 'pub-3',
        name: 'Draft de Viernes',
        organizer: 'Nexo Juegos',
        city: 'Barcelona',
        format: 'Draft',
        dateLabel: 'Vie 16 Ene · 19:00',
        entryFee: '18 €',
        seats: '6 / 8 plazas',
        prizes: ['1º · 4 sobres', '2º · 2 sobres', '3º-4º · 1 sobre'],
      },
      {
        id: 'pub-4',
        name: 'Presentación Sealed',
        organizer: 'Nexo Juegos',
        city: 'Barcelona',
        format: 'Sealed',
        dateLabel: 'Sáb 24 Ene · 10:30',
        entryFee: '32 €',
        seats: '22 / 32 plazas',
        prizes: ['1º-2º · Caja bundle', 'Top 8 · Sobres por victoria'],
      },
    ],
  },
  {
    id: 'st-3',
    name: 'El Bastión de Cartas',
    type: 'Club',
    city: 'Valencia · Ruzafa',
    events: [
      {
        id: 'pub-5',
        name: 'Standard Showdown',
        organizer: 'El Bastión de Cartas',
        city: 'Valencia',
        format: 'Standard',
        dateLabel: 'Sáb 17 Ene · 16:30',
        entryFee: '10 €',
        seats: '10 / 20 plazas',
        prizes: ['1º · Promo Showdown + 40 € crédito', 'Top 4 · Sobres promocionales'],
      },
      {
        id: 'pub-6',
        name: 'Pauper Abierto',
        organizer: 'El Bastión de Cartas',
        city: 'Valencia',
        format: 'Pauper',
        dateLabel: 'Dom 18 Ene · 11:00',
        entryFee: '6 €',
        seats: '9 / 16 plazas',
        prizes: ['1º-4º · Bote en crédito de tienda'],
      },
    ],
  },
];

let activePlayer = null;
let activeTab = 'home';
let activeTournamentSubtab = 'upcoming';
let activeFormatChip = 'Todos';
let openStoreId = PREVIEW_STORES[0].id;
let verifyingSession = false;
let toastTimer = null;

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
  toastTimer = setTimeout(() => els.toast.classList.add('hidden'), 2800);
}

function showGateError(msg = '') {
  if (!els.gateError) return;
  els.gateError.textContent = msg;
  els.gateError.classList.toggle('hidden', !msg);
}

function rankClass(rank) {
  if (rank === 1) return 'is-gold';
  if (rank === 2) return 'is-silver';
  if (rank === 3) return 'is-bronze';
  if (rank <= 4) return 'is-top4';
  return '';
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

function makeUpcomingCard(ev, { hero = false } = {}) {
  const card = el('article', `play-card${hero ? ' play-card-hero' : ''}`);
  const row = el('div', 'play-card-row');
  const info = el('div');
  info.append(
    el('span', 'play-pill play-pill-accent', ev.format),
    el('h3', 'play-card-title', ev.name),
    el('p', 'play-card-sub', `${ev.organizer} · ${ev.city}`)
  );
  row.append(info, el('span', 'play-pill play-pill-positive', ev.statusLabel));

  const meta = el('div', 'play-card-meta');
  meta.append(
    el('span', '', ev.dateLabel),
    el('span', '', ev.entryFee),
    el('span', '', ev.seats)
  );

  const foot = el('div', 'play-card-foot');
  foot.appendChild(el('span', 'field-hint', 'Torneo al que te has unido'));
  const btn = el('button', 'mac-btn mac-btn-secondary play-btn-sm', 'Ver detalle');
  btn.type = 'button';
  btn.addEventListener('click', () => openDetailSheet(ev, { joined: true }));
  foot.appendChild(btn);

  card.append(row, meta, foot);
  return card;
}

function makeResultCard(res) {
  const card = el('article', 'play-card');
  const row = el('div', 'play-card-row');
  const left = el('div', 'play-result-left');
  left.appendChild(el('span', `play-rank-badge ${rankClass(res.rank)}`, res.rankLabel));

  const info = el('div', 'play-result-info');
  info.append(
    el('h3', 'play-card-title', res.name),
    el('p', 'play-card-sub', `${res.organizer} · ${res.format} · ${res.dateLabel}`)
  );
  left.appendChild(info);

  row.append(left, el('span', 'play-pill play-pill-muted', res.record));

  const foot = el('div', 'play-card-foot');
  foot.append(
    el('span', 'play-prize-line', res.prizeText),
    el('span', 'field-hint', `${res.prizeValue} €`)
  );

  card.append(row, foot);
  return card;
}

function renderHome() {
  renderStatGrid(els.homeStats, PREVIEW_HOME_STATS);

  els.homeNext.textContent = '';
  els.homeNext.appendChild(makeUpcomingCard(PREVIEW_UPCOMING[0], { hero: true }));

  els.homeRecent.textContent = '';
  for (const res of PREVIEW_RESULTS.slice(0, 2)) {
    els.homeRecent.appendChild(makeResultCard(res));
  }
}

function renderTournaments() {
  els.tournamentsUpcoming.textContent = '';
  for (const ev of PREVIEW_UPCOMING) {
    els.tournamentsUpcoming.appendChild(makeUpcomingCard(ev));
  }

  els.tournamentsResults.textContent = '';
  for (const res of PREVIEW_RESULTS) {
    els.tournamentsResults.appendChild(makeResultCard(res));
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
  for (const fmt of PREVIEW_FORMATS) {
    const chip = el('button', `play-chip${fmt === activeFormatChip ? ' is-active' : ''}`, fmt);
    chip.type = 'button';
    chip.setAttribute('aria-pressed', String(fmt === activeFormatChip));
    chip.addEventListener('click', () => {
      activeFormatChip = fmt;
      renderFormatChips();
    });
    els.formatChips.appendChild(chip);
  }
}

function renderStores() {
  els.storesList.textContent = '';
  for (const store of PREVIEW_STORES) {
    const isOpen = store.id === openStoreId;
    const card = el('article', `play-card play-store-card${isOpen ? ' is-open' : ''}`);

    const toggle = el('button', 'play-store-toggle');
    toggle.type = 'button';
    toggle.setAttribute('aria-expanded', String(isOpen));

    const info = el('div', 'play-store-info');
    info.append(
      el('span', 'play-store-title', store.name),
      el('span', 'play-store-meta', `${store.type} · ${store.city}`)
    );

    const right = el('div', 'play-store-right');
    right.append(
      el('span', 'play-pill play-pill-accent', `${store.events.length} publicados`),
      makeChevronSvg()
    );

    toggle.append(info, right);
    toggle.addEventListener('click', () => {
      openStoreId = openStoreId === store.id ? '' : store.id;
      renderStores();
    });

    card.appendChild(toggle);

    if (isOpen) {
      const list = el('div', 'play-store-events');
      for (const ev of store.events) {
        const row = el('div', 'play-store-event');
        const head = el('div', 'play-card-row');
        const evInfo = el('div');
        evInfo.append(
          el('strong', 'play-card-title', ev.name),
          el('p', 'play-card-sub', ev.dateLabel)
        );
        head.append(evInfo, el('span', 'play-pill play-pill-muted', ev.format));

        const meta = el('div', 'play-card-meta');
        meta.append(el('span', '', ev.entryFee), el('span', '', ev.seats));

        const actions = el('div', 'play-event-actions');
        const detailBtn = el('button', 'mac-btn mac-btn-secondary play-btn-sm', 'Detalle');
        detailBtn.type = 'button';
        detailBtn.addEventListener('click', () => openDetailSheet(ev, { joined: false }));

        const joinBtn = el('button', 'mac-btn mac-btn-primary play-btn-sm', 'Apuntarse');
        joinBtn.type = 'button';
        joinBtn.addEventListener('click', () => {
          showToast('Vista previa: la inscripción estará disponible próximamente.');
        });
        actions.append(detailBtn, joinBtn);

        row.append(head, meta, actions);
        list.appendChild(row);
      }
      card.appendChild(list);
    }

    els.storesList.appendChild(card);
  }
}

function renderPrizes() {
  renderStatGrid(els.recordsGrid, PREVIEW_RECORDS);

  els.prizesSummary.textContent = '';
  const summaryCard = el('article', 'play-card play-prize-hero');
  summaryCard.append(
    el('span', 'play-stat-label', 'Total en premios (vista previa)'),
    el('strong', 'play-prize-total', '186 €')
  );
  const breakdown = el('div', 'play-breakdown-row');
  for (const [label, val] of [
    ['Cartas', '88 €'],
    ['Crédito tienda', '80 €'],
    ['Sobres', '18 €'],
  ]) {
    const chip = el('span', 'play-breakdown-chip');
    chip.append(document.createTextNode(`${label} `), el('strong', '', val));
    breakdown.appendChild(chip);
  }
  summaryCard.appendChild(breakdown);
  els.prizesSummary.appendChild(summaryCard);

  els.prizesList.textContent = '';
  for (const p of PREVIEW_PRIZES) {
    const card = el('article', 'play-card');
    const row = el('div', 'play-card-row');
    const left = el('div', 'play-result-left');
    left.appendChild(el('span', `play-rank-badge ${rankClass(p.rank)}`, p.rankLabel));

    const info = el('div', 'play-result-info');
    info.append(
      el('h3', 'play-card-title', p.reward),
      el('p', 'play-card-sub', `${p.tournament} · ${p.dateLabel}`)
    );
    left.appendChild(info);

    const right = el('div');
    right.style.textAlign = 'right';
    right.append(
      el('strong', 'play-card-title', p.value),
      el('p', 'play-card-sub', p.kind)
    );
    row.append(left, right);
    card.appendChild(row);
    els.prizesList.appendChild(card);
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
  window.scrollTo({ top: 0, behavior: 'auto' });
}

function openQrSheet() {
  if (!els.qrDialog) return;
  if (typeof els.qrDialog.showModal === 'function') {
    if (!els.qrDialog.open) els.qrDialog.showModal();
  } else {
    els.qrDialog.setAttribute('open', '');
  }
}

function closeQrSheet() {
  if (!els.qrDialog) return;
  if (typeof els.qrDialog.close === 'function' && els.qrDialog.open) {
    els.qrDialog.close();
  } else {
    els.qrDialog.removeAttribute('open');
  }
}

function openDetailSheet(ev, { joined = false } = {}) {
  if (!els.detailDialog) return;
  els.detailFormat.textContent = ev.format;
  els.detailTitle.textContent = ev.name;
  els.detailOrganizer.textContent = `${ev.organizer}${ev.city ? ` · ${ev.city}` : ''}`;

  els.detailMeta.textContent = '';
  for (const [k, v] of [
    ['Fecha y hora', ev.dateLabel],
    ['Inscripción', ev.entryFee],
    ['Plazas', ev.seats],
    ['Estado', joined ? 'Plaza confirmada' : 'Publicado'],
  ]) {
    const cell = el('div', 'play-detail-cell');
    cell.append(el('span', '', k), el('strong', '', v));
    els.detailMeta.appendChild(cell);
  }

  els.detailPrizes.textContent = '';
  for (const line of ev.prizes || []) {
    els.detailPrizes.appendChild(el('div', 'play-detail-prize-row', line));
  }

  els.detailCtaBtn.textContent = joined
    ? 'Plaza confirmada (vista previa)'
    : 'Apuntarse (vista previa)';
  els.detailCtaBtn.onclick = () => {
    showToast(
      joined
        ? 'Vista previa: la gestión de inscripciones llegará pronto.'
        : 'Vista previa: la inscripción estará disponible próximamente.'
    );
  };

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
  activePlayer = null;
  els.shell.classList.add('hidden');
  els.gate.classList.remove('hidden');
}

function showShell(player) {
  activePlayer = player;
  els.userName.textContent = player.displayName || player.email || 'Jugador';
  els.gate.classList.add('hidden');
  els.shell.classList.remove('hidden');
  renderHome();
  renderTournaments();
  renderFormatChips();
  renderStores();
  renderPrizes();
  setActiveTab(activeTab);
}

async function apiGetMe() {
  const token = await playerAuth.getIdToken();
  const res = await fetch('/api/player/me', {
    headers: {
      Accept: 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
  });
  const data = await res.json().catch(() => null);
  return { ok: res.ok, status: res.status, data };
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
    showShell(data.player);
  } finally {
    verifyingSession = false;
  }
}

function bindDialogBackdropDismiss(dialogEl, closeFn) {
  dialogEl?.addEventListener('click', (e) => {
    if (e.target === dialogEl) closeFn();
  });
}

async function boot() {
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

  els.qrBtn?.addEventListener('click', openQrSheet);
  els.quickQrBtn?.addEventListener('click', openQrSheet);
  els.qrCloseBtn?.addEventListener('click', closeQrSheet);
  els.qrSimBtn?.addEventListener('click', () => {
    showToast('Vista previa: el escáner QR se activará próximamente.');
  });
  els.detailCloseBtn?.addEventListener('click', closeDetailSheet);
  bindDialogBackdropDismiss(els.qrDialog, closeQrSheet);
  bindDialogBackdropDismiss(els.detailDialog, closeDetailSheet);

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
