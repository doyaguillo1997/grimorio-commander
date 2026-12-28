import { buildTournamentRecord, calcTemporalInsights } from './calc.mjs';

export const API_BASE =
  typeof location !== 'undefined' && location.protocol === 'app:'
    ? 'http://127.0.0.1:4173'
    : typeof location !== 'undefined' &&
        (location.protocol === 'http:' || location.protocol === 'https:') &&
        !location.hostname.endsWith('.github.io')
      ? ''
      : null;

export const HISTORY_KEY = 'mtg-tournament-history:v1';

let authTokenProvider = null;

export function setAuthTokenProvider(fn) {
  authTokenProvider = typeof fn === 'function' ? fn : null;
}

async function getAuthHeaders() {
  if (!authTokenProvider) return {};
  try {
    const token = await authTokenProvider();
    return token ? { Authorization: `Bearer ${token}` } : {};
  } catch {
    return {};
  }
}

async function fetchJsonWithTimeout(url, options = {}, timeoutMs = 2500) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const authHeaders = await getAuthHeaders();
    const res = await fetch(url, {
      ...options,
      signal: ctrl.signal,
      headers: {
        Accept: 'application/json',
        ...authHeaders,
        ...(options.headers || {}),
      },
    });
    const data = await res.json().catch(() => null);
    return { ok: res.ok, status: res.status, data };
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchPublicConfig() {
  if (API_BASE === null) return null;
  try {
    const { ok, data } = await fetchJsonWithTimeout(`${API_BASE}/api/config`, {}, 2000);
    return ok && data ? data : null;
  } catch {
    return null;
  }
}

export async function checkBackendHealth() {
  if (API_BASE === null) {
    return { mongo: false, firestore: false, authRequired: false, mode: 'local' };
  }
  try {
    const { ok, data } = await fetchJsonWithTimeout(`${API_BASE}/api/health`, {}, 2000);
    if (!ok || !data || (!data.mongo && !data.firestore)) {
      return { mongo: false, firestore: false, authRequired: Boolean(data?.authRequired), mode: 'local' };
    }
    return {
      mongo: Boolean(data.mongo),
      firestore: Boolean(data.firestore),
      authRequired: Boolean(data.authRequired),
      mode: data.firestore ? 'firestore' : 'mongo',
      dbName: data.dbName || undefined,
    };
  } catch {
    return { mongo: false, firestore: false, authRequired: false, mode: 'local' };
  }
}

export async function fetchProfile() {
  if (API_BASE === null) return null;
  try {
    const { ok, data } = await fetchJsonWithTimeout(`${API_BASE}/api/profile`, {}, 2500);
    return ok && data?.profile ? data.profile : null;
  } catch {
    return null;
  }
}

export async function saveProfile(patch = {}) {
  if (API_BASE === null) return null;
  try {
    const { ok, data } = await fetchJsonWithTimeout(
      `${API_BASE}/api/profile`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      },
      2500
    );
    return ok && data?.profile ? data.profile : null;
  } catch {
    return null;
  }
}

function readLocalHistory() {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeLocalHistory(items) {
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(items));
  } catch {
    // Ignore storage quota errors
  }
}

function filterLocalHistory(items, filters = {}) {
  const fmt = filters.format && filters.format !== 'all' ? String(filters.format).toLowerCase() : '';
  const evt =
    filters.eventType && filters.eventType !== 'all' ? String(filters.eventType).toLowerCase() : '';
  const cur = filters.currency && filters.currency !== 'all' ? String(filters.currency).toLowerCase() : '';
  const from = filters.from ? String(filters.from).trim() : '';
  const to = filters.to ? String(filters.to).trim() : '';
  const q = filters.q ? String(filters.q).trim().toLowerCase() : '';

  return items
    .filter((item) => {
      if (!item || typeof item !== 'object') return false;
      if (fmt && String(item.format || item.config?.format || '').toLowerCase() !== fmt) {
        return false;
      }
      if (evt && String(item.eventType || '').toLowerCase() !== evt) {
        return false;
      }
      if (cur && String(item.currency || item.config?.currency || 'eur').toLowerCase() !== cur) {
        return false;
      }
      const playedAt = String(item.playedAt || '');
      if (from && playedAt < from) return false;
      if (to && playedAt > to) return false;
      if (q) {
        const hay = [
          item.name || '',
          item.notes || '',
          Array.isArray(item.tags) ? item.tags.join(' ') : '',
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    })
    .sort((a, b) => {
      const dateCmp = String(b.playedAt || '').localeCompare(String(a.playedAt || ''));
      if (dateCmp !== 0) return dateCmp;
      return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
    });
}

function buildQueryParams(filters = {}) {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(filters)) {
    if (v !== undefined && v !== null && v !== '' && v !== 'all') {
      params.set(k, String(v));
    }
  }
  const qs = params.toString();
  return qs ? `?${qs}` : '';
}

export async function listHistory(filters = {}) {
  if (API_BASE !== null) {
    try {
      const qs = buildQueryParams(filters);
      const { ok, data } = await fetchJsonWithTimeout(`${API_BASE}/api/tournaments${qs}`, {}, 2500);
      if (ok && data && Array.isArray(data.items)) {
        return { source: 'mongo', items: data.items };
      }
    } catch {
      // Fall back to localStorage
    }
  }
  const items = filterLocalHistory(readLocalHistory(), filters);
  return { source: 'local', items };
}

/**
 * @param {{ currency?: string, format?: string, eventType?: string, from?: string, to?: string }} [options]
 */
export async function fetchInsightsData({ currency = 'eur', format, eventType, from, to } = {}) {
  if (API_BASE !== null && (!eventType || eventType === 'all')) {
    try {
      const qs = buildQueryParams({ currency, format, from, to });
      const { ok, data } = await fetchJsonWithTimeout(`${API_BASE}/api/insights${qs}`, {}, 2500);
      if (ok && data && data.insights) {
        return {
          source: 'mongo',
          insights: data.insights,
          mongoAggregation: data.mongoAggregation ?? null,
        };
      }
    } catch {
      // Fall back to localStorage
    }
  }
  if (API_BASE !== null && eventType && eventType !== 'all') {
    try {
      const { ok, data } = await fetchJsonWithTimeout(
        `${API_BASE}/api/tournaments${buildQueryParams({ format, eventType, from, to })}`,
        {},
        2500
      );
      if (ok && data && Array.isArray(data.items)) {
        const insights = calcTemporalInsights(data.items, currency);
        return { source: 'mongo', insights, mongoAggregation: null };
      }
    } catch {
      // Fall back to localStorage
    }
  }
  const filtered = filterLocalHistory(readLocalHistory(), { format, eventType, from, to });
  const insights = calcTemporalInsights(filtered, currency);
  return { source: 'local', insights, mongoAggregation: null };
}

export async function saveTournament(payload) {
  const record = buildTournamentRecord(payload);

  if (API_BASE !== null) {
    try {
      const { ok, data } = await fetchJsonWithTimeout(
        `${API_BASE}/api/tournaments`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(record),
        },
        2500
      );
      if (ok && data && data.item) {
        return { source: 'mongo', item: data.item };
      }
    } catch {
      // Fall back to localStorage
    }
  }

  const item = {
    ...record,
    id: `local-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    createdAt: new Date().toISOString(),
  };
  const current = readLocalHistory();
  current.unshift(item);
  writeLocalHistory(current);
  return { source: 'local', item };
}

export async function deleteHistoryItem(id) {
  const targetId = String(id || '');
  const current = readLocalHistory();
  const next = current.filter((item) => String(item.id || item._id || '') !== targetId);
  if (next.length !== current.length) {
    writeLocalHistory(next);
  }

  if (API_BASE !== null && targetId && !targetId.startsWith('local-')) {
    try {
      const { ok } = await fetchJsonWithTimeout(
        `${API_BASE}/api/tournaments/${encodeURIComponent(targetId)}`,
        { method: 'DELETE' },
        2500
      );
      if (ok) return { ok: true, source: 'mongo' };
    } catch {
      // Local deletion already applied
    }
  }
  return { ok: true, source: 'local' };
}

function daysAgoIso(days) {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return d.toISOString().slice(0, 10);
}

export async function seedSampleHistory() {
  const samples = [
    {
      name: 'FNM Commander · Mesas Casual',
      playedAt: daysAgoIso(80),
      format: 'commander',
      eventType: 'fnm',
      plannedPlayers: 16,
      actualPlayers: 16,
      tags: ['commander', 'vales', 'sellado'],
      notes: 'Cuatro mesas completas con alta rotación de crédito en tienda.',
      config: {
        players: 16,
        currency: 'eur',
        profitMode: 'entry',
        fixedEntryFee: 10,
        extraCosts: 10,
        roundingStep: 1,
        format: 'commander',
        prizes: [
          {
            id: 'seed-1',
            kind: 'voucher',
            name: 'Vale tienda 1º (40 €)',
            place: '1º',
            qty: 1,
            faceValue: 40,
            storeMarginPct: 40,
          },
          {
            id: 'seed-2',
            kind: 'voucher',
            name: 'Vale tienda 2º (25 €)',
            place: '2º',
            qty: 1,
            faceValue: 25,
            storeMarginPct: 40,
          },
          {
            id: 'seed-3',
            kind: 'sealed',
            name: 'Sobre Play (Top 3-4)',
            place: '3º-4º',
            qty: 1,
            manualCost: 3.4,
            marketValue: 5.5,
          },
          {
            id: 'seed-4',
            kind: 'sealed',
            name: 'Sobre Play participación',
            place: 'Participación',
            qty: 16,
            manualCost: 3.4,
            marketValue: 5.5,
          },
        ],
      },
    },
    {
      name: 'Commander Noche Casual',
      playedAt: daysAgoIso(62),
      format: 'commander',
      eventType: 'weekly',
      plannedPlayers: 12,
      actualPlayers: 16,
      tags: ['casual', 'stock-parado', 'sorteo'],
      notes: 'Liquidamos 2 tapetes antiguos y un precon parado en sorteos.',
      config: {
        players: 16,
        currency: 'eur',
        profitMode: 'entry',
        fixedEntryFee: 8,
        extraCosts: 5,
        roundingStep: 1,
        format: 'commander',
        prizes: [
          {
            id: 'seed-5',
            kind: 'sealed',
            name: 'Sobre Play participación',
            place: 'Participación',
            qty: 16,
            manualCost: 3.4,
            marketValue: 5.5,
          },
          {
            id: 'seed-6',
            kind: 'raffle',
            name: 'Tapete evento anterior (stock)',
            place: 'Sorteo',
            qty: 2,
            manualCost: 4,
            marketValue: 18,
            isDeadStock: true,
          },
          {
            id: 'seed-7',
            kind: 'raffle',
            name: 'Deck Commander parado',
            place: 'Sorteo',
            qty: 1,
            manualCost: 14,
            marketValue: 38,
            isDeadStock: true,
          },
        ],
      },
    },
    {
      name: 'Commander Presupuesto · Jueves',
      playedAt: daysAgoIso(45),
      format: 'commander',
      eventType: 'weekly',
      plannedPlayers: 12,
      actualPlayers: 12,
      tags: ['budget', 'vales', 'sorteo'],
      notes: 'Mesas económicas con vales de tienda y promos.',
      config: {
        players: 12,
        currency: 'eur',
        profitMode: 'entry',
        fixedEntryFee: 6,
        extraCosts: 0,
        roundingStep: 0.5,
        format: 'commander',
        prizes: [
          {
            id: 'seed-8',
            kind: 'voucher',
            name: 'Vale tienda 1º (25 €)',
            place: '1º',
            qty: 1,
            faceValue: 25,
            storeMarginPct: 40,
          },
          {
            id: 'seed-9',
            kind: 'voucher',
            name: 'Vale tienda 2º (15 €)',
            place: '2º',
            qty: 1,
            faceValue: 15,
            storeMarginPct: 40,
          },
          {
            id: 'seed-10',
            kind: 'voucher',
            name: 'Vale tienda 3º-4º (10 €)',
            place: '3º-4º',
            qty: 1,
            faceValue: 10,
            storeMarginPct: 40,
          },
          {
            id: 'seed-11',
            kind: 'raffle',
            name: 'Promo Foil FNM (stock)',
            place: 'Sorteo',
            qty: 3,
            manualCost: 1.5,
            marketValue: 6,
            isDeadStock: true,
          },
        ],
      },
    },
    {
      name: 'Torneo cEDH · Gran Premio',
      playedAt: daysAgoIso(30),
      format: 'commander',
      eventType: 'rcq',
      plannedPlayers: 24,
      actualPlayers: 28,
      tags: ['cedh', 'competitivo', 'staples'],
      notes: '7 mesas completas con staples top Commander y Reserved List.',
      config: {
        players: 28,
        currency: 'eur',
        profitMode: 'entry',
        fixedEntryFee: 20,
        extraCosts: 45,
        roundingStep: 1,
        format: 'commander',
        prizes: [
          {
            id: 'seed-12',
            kind: 'card',
            name: 'Ancient Tomb',
            setCode: 'TMP',
            setName: 'Tempest',
            finish: 'nonfoil',
            place: '1º',
            qty: 1,
            prices: { eur: '105.00', eur_foil: '210.00', usd: '115.00', usd_foil: '230.00' },
            manualPrice: 126,
          },
          {
            id: 'seed-13',
            kind: 'voucher',
            name: 'Vale tienda 2º (60 €)',
            place: '2º',
            qty: 1,
            faceValue: 60,
            storeMarginPct: 40,
          },
          {
            id: 'seed-14',
            kind: 'sealed',
            name: 'Sobre Collector (3º-4º)',
            place: '3º-4º',
            qty: 1,
            manualCost: 17.5,
            marketValue: 26,
          },
          {
            id: 'seed-15',
            kind: 'sealed',
            name: 'Sobre Play (5º-8º)',
            place: '5º-8º',
            qty: 1,
            manualCost: 3.4,
            marketValue: 5.5,
          },
        ],
      },
    },
    {
      name: 'Especial Commander Precon',
      playedAt: daysAgoIso(15),
      format: 'commander',
      eventType: 'special',
      plannedPlayers: 24,
      actualPlayers: 20,
      tags: ['precon', 'sellado', 'tapetes'],
      notes: 'Torneo cerrado con mazos preconstruidos + sorteo de tapetes.',
      config: {
        players: 20,
        currency: 'eur',
        profitMode: 'entry',
        fixedEntryFee: 30,
        extraCosts: 20,
        roundingStep: 1,
        format: 'commander',
        prizes: [
          {
            id: 'seed-16',
            kind: 'sealed',
            name: 'Mazo Commander Precon (kit)',
            place: 'Participación',
            qty: 20,
            manualCost: 18.5,
            marketValue: 28,
          },
          {
            id: 'seed-17',
            kind: 'sealed',
            name: 'Sobre Play bote premios',
            place: 'Top 8',
            qty: 1,
            manualCost: 3.4,
            marketValue: 5.5,
          },
          {
            id: 'seed-18',
            kind: 'raffle',
            name: 'Tapete edición especial (stock)',
            place: 'Sorteo',
            qty: 2,
            manualCost: 6,
            marketValue: 22,
            isDeadStock: true,
          },
        ],
      },
    },
    {
      name: 'Liga Commander · Jornada 3',
      playedAt: daysAgoIso(3),
      format: 'commander',
      eventType: 'league',
      plannedPlayers: 16,
      actualPlayers: 12,
      tags: ['liga', 'baja-asistencia'],
      notes: 'Tres mesas por puente festivo; ajustar tramo base a 12.',
      config: {
        players: 12,
        currency: 'eur',
        profitMode: 'entry',
        fixedEntryFee: 15,
        extraCosts: 15,
        roundingStep: 1,
        format: 'commander',
        prizes: [
          {
            id: 'seed-19',
            kind: 'card',
            name: 'Rhystic Study',
            setCode: 'WOT',
            setName: 'Enchanting Tales',
            finish: 'nonfoil',
            place: '1º',
            qty: 1,
            prices: { eur: '38.00', eur_foil: '60.00', usd: '42.00', usd_foil: '66.00' },
            manualPrice: 34,
          },
          {
            id: 'seed-20',
            kind: 'sealed',
            name: 'Sobre Collector 2º',
            place: '2º',
            qty: 2,
            manualCost: 17.5,
            marketValue: 26,
          },
          {
            id: 'seed-21',
            kind: 'sealed',
            name: 'Sobre Play 3º-4º',
            place: '3º-4º',
            qty: 1,
            manualCost: 3.4,
            marketValue: 5.5,
          },
        ],
      },
    },
  ];

  let count = 0;
  for (const sample of samples) {
    await saveTournament(sample);
    count += 1;
  }
  return count;
}

export function exportHistoryJson(items = []) {
  const payload = JSON.stringify(items, null, 2);
  const blob = new Blob([payload], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const today = new Date().toISOString().slice(0, 10);
  a.href = url;
  a.download = `torneos-mtg-${today}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
