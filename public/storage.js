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
let cloudAuthRequired = true;
let activeWorkspaceUid = '';

export function setAuthTokenProvider(fn) {
  authTokenProvider = typeof fn === 'function' ? fn : null;
}

export function setActiveWorkspaceUid(uid) {
  activeWorkspaceUid = String(uid || '').trim();
}

export function getActiveWorkspaceUid() {
  return activeWorkspaceUid;
}

export function isCloudAuthRequired() {
  return cloudAuthRequired;
}

export function clearLocalSessionCache() {
  try {
    localStorage.removeItem(HISTORY_KEY);
  } catch {
    // Ignore storage errors
  }
}

async function getAuthHeaders() {
  const headers = {};
  if (authTokenProvider) {
    try {
      const token = await authTokenProvider();
      if (token) headers.Authorization = `Bearer ${token}`;
    } catch {
      // ignore token error
    }
  }
  if (activeWorkspaceUid) {
    headers['X-Workspace-Uid'] = activeWorkspaceUid;
  }
  return headers;
}

async function fetchJsonWithTimeout(url, options = {}, timeoutMs = 4000) {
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
  if (API_BASE === null) {
    cloudAuthRequired = true;
    return null;
  }
  try {
    const { ok, data } = await fetchJsonWithTimeout(`${API_BASE}/api/config`, {}, 2500);
    if (ok && data) {
      cloudAuthRequired = data.authRequired !== false;
      return data;
    }
    return null;
  } catch {
    return null;
  }
}

export async function checkBackendHealth() {
  if (API_BASE === null) {
    return { mongo: false, firestore: false, authRequired: true, mode: 'local' };
  }
  try {
    const { ok, data } = await fetchJsonWithTimeout(`${API_BASE}/api/health`, {}, 2500);
    if (!ok || !data || (!data.mongo && !data.firestore)) {
      return {
        mongo: false,
        firestore: false,
        authRequired: data?.authRequired !== false,
        mode: 'local',
      };
    }
    cloudAuthRequired = data.authRequired === false && Boolean(data.mongo) ? false : true;
    return {
      mongo: Boolean(data.mongo),
      firestore: Boolean(data.firestore),
      authRequired: Boolean(data.authRequired),
      mode: data.firestore ? 'firestore' : 'mongo',
      dbName: data.dbName || undefined,
    };
  } catch {
    return { mongo: false, firestore: false, authRequired: true, mode: 'local' };
  }
}

export async function fetchProfile() {
  if (API_BASE === null) return null;
  try {
    const { ok, data } = await fetchJsonWithTimeout(`${API_BASE}/api/profile`, {}, 3000);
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
      3000
    );
    return ok && data?.profile ? data.profile : null;
  } catch {
    return null;
  }
}

export async function fetchWorkspaces() {
  if (API_BASE === null) return [];
  try {
    const { ok, data } = await fetchJsonWithTimeout(`${API_BASE}/api/account/workspaces`, {}, 3500);
    return ok && Array.isArray(data?.workspaces) ? data.workspaces : [];
  } catch {
    return [];
  }
}

export async function fetchAccountMembers() {
  if (API_BASE === null) return { ok: false, members: [] };
  try {
    const { ok, data } = await fetchJsonWithTimeout(`${API_BASE}/api/account/members`, {}, 3500);
    return {
      ok: Boolean(ok && data?.ok),
      members: Array.isArray(data?.members) ? data.members : [],
      error: data?.error || '',
    };
  } catch {
    return { ok: false, members: [], error: 'Error de conexión' };
  }
}

export async function addAccountMember({ email, role = 'viewer', displayName = '' }) {
  if (API_BASE === null) return { ok: false, error: 'Servicio no disponible' };
  const { ok, data } = await fetchJsonWithTimeout(
    `${API_BASE}/api/account/members`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, role, displayName }),
    },
    4000
  );
  return {
    ok: Boolean(ok && data?.ok),
    member: data?.member || null,
    error: data?.error || (ok ? '' : 'No se pudo añadir el acceso.'),
  };
}

export async function updateAccountMemberRole(memberId, role) {
  if (API_BASE === null) return { ok: false, error: 'Servicio no disponible' };
  const { ok, data } = await fetchJsonWithTimeout(
    `${API_BASE}/api/account/members/${encodeURIComponent(memberId)}`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ role }),
    },
    4000
  );
  return {
    ok: Boolean(ok && data?.ok),
    member: data?.member || null,
    error: data?.error || (ok ? '' : 'No se pudo actualizar el rol.'),
  };
}

export async function removeAccountMember(memberId) {
  if (API_BASE === null) return { ok: false, error: 'Servicio no disponible' };
  const { ok, data } = await fetchJsonWithTimeout(
    `${API_BASE}/api/account/members/${encodeURIComponent(memberId)}`,
    { method: 'DELETE' },
    4000
  );
  return {
    ok: Boolean(ok && data?.ok),
    error: data?.error || (ok ? '' : 'No se pudo revocar el acceso.'),
  };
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
      const { ok, status, data } = await fetchJsonWithTimeout(`${API_BASE}/api/tournaments${qs}`, {}, 4000);
      if (ok && data && Array.isArray(data.items)) {
        return { source: data.source || 'firestore', items: data.items };
      }
      if (cloudAuthRequired || status === 401) {
        return { source: 'none', items: [] };
      }
    } catch {
      if (cloudAuthRequired) return { source: 'none', items: [] };
    }
  }
  if (cloudAuthRequired) return { source: 'none', items: [] };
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
      const { ok, status, data } = await fetchJsonWithTimeout(`${API_BASE}/api/insights${qs}`, {}, 4000);
      if (ok && data && data.insights) {
        return {
          source: data.source || (cloudAuthRequired ? 'firestore' : 'mongo'),
          insights: data.insights,
          mongoAggregation: data.mongoAggregation ?? null,
        };
      }
      if (cloudAuthRequired || status === 401) {
        return { source: 'none', insights: calcTemporalInsights([], currency), mongoAggregation: null };
      }
    } catch {
      if (cloudAuthRequired) {
        return { source: 'none', insights: calcTemporalInsights([], currency), mongoAggregation: null };
      }
    }
  }
  if (API_BASE !== null && eventType && eventType !== 'all') {
    try {
      const { ok, status, data } = await fetchJsonWithTimeout(
        `${API_BASE}/api/tournaments${buildQueryParams({ format, eventType, from, to })}`,
        {},
        4000
      );
      if (ok && data && Array.isArray(data.items)) {
        const insights = calcTemporalInsights(data.items, currency);
        return { source: data.source || (cloudAuthRequired ? 'firestore' : 'mongo'), insights, mongoAggregation: null };
      }
      if (cloudAuthRequired || status === 401) {
        return { source: 'none', insights: calcTemporalInsights([], currency), mongoAggregation: null };
      }
    } catch {
      if (cloudAuthRequired) {
        return { source: 'none', insights: calcTemporalInsights([], currency), mongoAggregation: null };
      }
    }
  }
  if (cloudAuthRequired) {
    return { source: 'none', insights: calcTemporalInsights([], currency), mongoAggregation: null };
  }
  const filtered = filterLocalHistory(readLocalHistory(), { format, eventType, from, to });
  const insights = calcTemporalInsights(filtered, currency);
  return { source: 'local', insights, mongoAggregation: null };
}

export async function saveTournament(payload) {
  const record = buildTournamentRecord(payload);

  if (API_BASE !== null) {
    const { ok, status, data } = await fetchJsonWithTimeout(
      `${API_BASE}/api/tournaments`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(record),
      },
      4500
    );
    if (ok && data && data.item) {
      return { source: cloudAuthRequired ? 'firestore' : 'mongo', item: data.item };
    }
    if (cloudAuthRequired) {
      throw new Error(
        status === 401
          ? 'Inicia sesión para guardar torneos en tu cuenta.'
          : data?.error || 'No se pudo guardar el torneo en el servidor.'
      );
    }
  }

  if (cloudAuthRequired) {
    throw new Error('Inicia sesión para guardar torneos en tu cuenta.');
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
  if (!cloudAuthRequired) {
    const current = readLocalHistory();
    const next = current.filter((item) => String(item.id || item._id || '') !== targetId);
    if (next.length !== current.length) {
      writeLocalHistory(next);
    }
  }

  if (API_BASE !== null && targetId && !targetId.startsWith('local-')) {
    try {
      const { ok, data } = await fetchJsonWithTimeout(
        `${API_BASE}/api/tournaments/${encodeURIComponent(targetId)}`,
        { method: 'DELETE' },
        4000
      );
      if (ok) return { ok: true, source: cloudAuthRequired ? 'firestore' : 'mongo' };
      if (cloudAuthRequired) {
        return { ok: false, source: 'none', error: data?.error || 'No se pudo eliminar el torneo.' };
      }
      return { ok: false, source: 'none', error: data?.error || 'No se pudo eliminar el torneo.' };
    } catch {
      if (cloudAuthRequired) {
        return { ok: false, source: 'none', error: 'Error de conexión al eliminar el torneo.' };
      }
    }
  }
  return cloudAuthRequired
    ? { ok: false, source: 'none', error: 'Inicia sesión para eliminar torneos.' }
    : { ok: true, source: 'local' };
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
