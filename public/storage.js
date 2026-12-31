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
let activeOrganizationId = '';

export function setAuthTokenProvider(fn) {
  authTokenProvider = typeof fn === 'function' ? fn : null;
}

export function setActiveOrganizationId(orgId) {
  activeOrganizationId = String(orgId || '').trim();
}

export function getActiveOrganizationId() {
  return activeOrganizationId;
}

// Legacy aliases kept so external imports continue working seamlessly.
export const setActiveWorkspaceUid = setActiveOrganizationId;
export const getActiveWorkspaceUid = getActiveOrganizationId;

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
  if (activeOrganizationId) {
    headers['X-Organization-Id'] = activeOrganizationId;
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

const PUBLIC_CONFIG_CACHE_KEY = 'topcut:public-config:v1';

export function getCachedPublicConfig() {
  try {
    const raw = localStorage.getItem(PUBLIC_CONFIG_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed?.firebase?.apiKey && parsed?.firebase?.projectId) {
      cloudAuthRequired = parsed.authRequired !== false;
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

export async function fetchPublicConfig() {
  if (API_BASE === null) {
    cloudAuthRequired = true;
    return null;
  }
  try {
    const { ok, data } = await fetchJsonWithTimeout(`${API_BASE}/api/config`, {}, 4000);
    if (ok && data) {
      cloudAuthRequired = data.authRequired !== false;
      try {
        localStorage.setItem(
          PUBLIC_CONFIG_CACHE_KEY,
          JSON.stringify({
            authRequired: cloudAuthRequired,
            allowEmailPasswordAuth: data.allowEmailPasswordAuth === true,
            firebase: data.firebase || null,
          })
        );
      } catch {
        // Ignore storage quota errors
      }
      return data;
    }
    return null;
  } catch {
    return null;
  }
}

export async function checkBackendHealth() {
  if (API_BASE === null) {
    return { firestore: false, authRequired: true, mode: 'unavailable' };
  }
  try {
    const { ok, data } = await fetchJsonWithTimeout(`${API_BASE}/api/health`, {}, 2500);
    if (!ok || !data || !data.firestore) {
      return {
        firestore: false,
        authRequired: data?.authRequired !== false,
        mode: 'unavailable',
      };
    }
    cloudAuthRequired = data.authRequired !== false;
    return {
      firestore: true,
      authRequired: cloudAuthRequired,
      mode: 'firestore',
    };
  } catch {
    return { firestore: false, authRequired: true, mode: 'unavailable' };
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
      const { ok, data } = await fetchJsonWithTimeout(`${API_BASE}/api/tournaments${qs}`, {}, 15000);
      if (ok && data && Array.isArray(data.items)) {
        return { source: 'firestore', items: data.items };
      }
    } catch {
      // No local persistence fallback; return empty state cleanly.
    }
  }
  return { source: 'none', items: [] };
}

/**
 * @param {{ currency?: string, format?: string, eventType?: string, from?: string, to?: string }} [options]
 */
export async function fetchInsightsData({ currency = 'eur', format, eventType, from, to } = {}) {
  if (API_BASE !== null && (!eventType || eventType === 'all')) {
    try {
      const qs = buildQueryParams({ currency, format, from, to });
      const { ok, data } = await fetchJsonWithTimeout(`${API_BASE}/api/insights${qs}`, {}, 4000);
      if (ok && data && data.insights) {
        return {
          source: 'firestore',
          insights: data.insights,
          summary: data.summary ?? null,
        };
      }
    } catch {
      // Fall through to empty insights
    }
  }
  if (API_BASE !== null && eventType && eventType !== 'all') {
    try {
      const { ok, data } = await fetchJsonWithTimeout(
        `${API_BASE}/api/tournaments${buildQueryParams({ format, eventType, from, to })}`,
        {},
        4000
      );
      if (ok && data && Array.isArray(data.items)) {
        const insights = calcTemporalInsights(data.items, currency);
        return { source: 'firestore', insights, summary: null };
      }
    } catch {
      // Fall through to empty insights
    }
  }
  return { source: 'none', insights: calcTemporalInsights([], currency), summary: null };
}

export async function saveTournament(payload) {
  const record = buildTournamentRecord(payload);
  if (payload?.status) record.status = payload.status;
  if (payload?.tournamentRules && typeof payload.tournamentRules === 'object') {
    record.tournamentRules = payload.tournamentRules;
  }

  if (API_BASE === null) {
    throw new Error('Inicia sesión para guardar torneos en tu cuenta.');
  }

  const { ok, status, data } = await fetchJsonWithTimeout(
    `${API_BASE}/api/tournaments`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(record),
    },
    15000
  );
  if (ok && data && data.item) {
    return { source: 'firestore', item: data.item };
  }
  throw new Error(
    status === 401
      ? 'Inicia sesión para crear torneos en tu cuenta.'
      : data?.error || 'No se pudo crear el torneo en el servidor.'
  );
}

export async function updateTournament(id, patch = {}) {
  const targetId = String(id || '').trim();
  if (API_BASE === null || !targetId) {
    return { ok: false, error: 'Inicia sesión para actualizar el torneo.' };
  }
  try {
    const { ok, data } = await fetchJsonWithTimeout(
      `${API_BASE}/api/tournaments/${encodeURIComponent(targetId)}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      },
      15000
    );
    if (ok && data?.ok && data.item) {
      return { ok: true, item: data.item };
    }
    return { ok: false, error: data?.error || 'No se pudo actualizar el torneo.' };
  } catch {
    return { ok: false, error: 'Error de conexión al actualizar el torneo.' };
  }
}

export async function updateTournamentStatus(id, status, extra = {}) {
  const targetId = String(id || '').trim();
  if (API_BASE === null || !targetId) {
    return { ok: false, error: 'Inicia sesión para actualizar el estado del torneo.' };
  }
  try {
    const { ok, data } = await fetchJsonWithTimeout(
      `${API_BASE}/api/tournaments/${encodeURIComponent(targetId)}/status`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status, ...extra }),
      },
      15000
    );
    if (ok && data?.ok) {
      return { ok: true, item: data.item || null };
    }
    return { ok: false, error: data?.error || 'No se pudo actualizar el estado del torneo.' };
  } catch {
    return { ok: false, error: 'Error de conexión al actualizar el estado.' };
  }
}

export async function fetchOrganizationProfile() {
  if (API_BASE === null) return null;
  try {
    const { ok, data } = await fetchJsonWithTimeout(`${API_BASE}/api/account/organization`, {}, 3500);
    return ok && data?.organization ? data.organization : null;
  } catch {
    return null;
  }
}

export async function fetchAccountOrganizationFull() {
  if (API_BASE === null) return { organization: null, store: null };
  try {
    const { ok, data } = await fetchJsonWithTimeout(`${API_BASE}/api/account/organization`, {}, 8000);
    if (!ok || !data) return { organization: null, store: null };
    return {
      organization: data.organization || null,
      store: data.store || null,
    };
  } catch {
    return { organization: null, store: null };
  }
}

export async function activateStoreProfile(payload = {}) {
  if (API_BASE === null) return { ok: false, error: 'Servicio no disponible' };
  try {
    const { ok, data } = await fetchJsonWithTimeout(
      `${API_BASE}/api/store/activate`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      },
      15000
    );
    return {
      ok: Boolean(ok && data?.ok),
      store: data?.store || null,
      organization: data?.organization || null,
      progressPct: data?.progressPct ?? 0,
      error: data?.error || (ok ? '' : 'No se pudo activar el perfil de tienda.'),
    };
  } catch {
    return { ok: false, error: 'Error de conexión al activar el perfil de tienda.' };
  }
}

export async function updateStoreProfile(patch = {}) {
  if (API_BASE === null) return { ok: false, error: 'Servicio no disponible' };
  try {
    const { ok, data } = await fetchJsonWithTimeout(
      `${API_BASE}/api/store/profile`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      },
      15000
    );
    return {
      ok: Boolean(ok && data?.ok),
      store: data?.store || null,
      error: data?.error || (ok ? '' : 'No se pudo actualizar la tienda.'),
    };
  } catch {
    return { ok: false, error: 'Error de conexión al actualizar la tienda.' };
  }
}

export async function fetchStoreVerification() {
  if (API_BASE === null) return { ok: false, store: null, progressPct: 0, latestRequest: null };
  try {
    const { ok, data } = await fetchJsonWithTimeout(`${API_BASE}/api/store/verification`, {}, 10000);
    return ok && data?.ok
      ? {
          ok: true,
          store: data.store || null,
          progressPct: data.progressPct ?? 0,
          latestRequest: data.latestRequest || null,
        }
      : { ok: false, store: null, progressPct: 0, latestRequest: null };
  } catch {
    return { ok: false, store: null, progressPct: 0, latestRequest: null };
  }
}

export async function requestGooglePhoneVerification(payload = {}) {
  if (API_BASE === null) return { ok: false, error: 'Servicio no disponible' };
  try {
    const { ok, data } = await fetchJsonWithTimeout(
      `${API_BASE}/api/store/verification/google-phone/request`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      },
      15000
    );
    return ok && data?.ok
      ? { ok: true, ...data }
      : { ok: false, error: data?.error || 'No se pudo solicitar la verificación por teléfono.' };
  } catch {
    return { ok: false, error: 'Error de conexión.' };
  }
}

export async function confirmGooglePhoneVerification(payload = {}) {
  if (API_BASE === null) return { ok: false, error: 'Servicio no disponible' };
  try {
    const { ok, data } = await fetchJsonWithTimeout(
      `${API_BASE}/api/store/verification/google-phone/confirm`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      },
      15000
    );
    return ok && data?.ok
      ? { ok: true, ...data }
      : { ok: false, error: data?.error || 'Código incorrecto o caducado.' };
  } catch {
    return { ok: false, error: 'Error de conexión.' };
  }
}

export async function requestDomainEmailVerification(payload = {}) {
  if (API_BASE === null) return { ok: false, error: 'Servicio no disponible' };
  try {
    const { ok, data } = await fetchJsonWithTimeout(
      `${API_BASE}/api/store/verification/domain-email/request`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      },
      15000
    );
    return ok && data?.ok
      ? { ok: true, ...data }
      : { ok: false, error: data?.error || 'No se pudo solicitar la verificación por dominio.' };
  } catch {
    return { ok: false, error: 'Error de conexión.' };
  }
}

export async function confirmDomainEmailVerification(payload = {}) {
  if (API_BASE === null) return { ok: false, error: 'Servicio no disponible' };
  try {
    const { ok, data } = await fetchJsonWithTimeout(
      `${API_BASE}/api/store/verification/domain-email/confirm`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      },
      15000
    );
    return ok && data?.ok
      ? { ok: true, ...data }
      : { ok: false, error: data?.error || 'Código incorrecto o caducado.' };
  } catch {
    return { ok: false, error: 'Error de conexión.' };
  }
}

export async function startSocialDmVerification(payload = {}) {
  if (API_BASE === null) return { ok: false, error: 'Servicio no disponible' };
  try {
    const { ok, data } = await fetchJsonWithTimeout(
      `${API_BASE}/api/store/verification/social-dm/start`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      },
      15000
    );
    return ok && data?.ok
      ? { ok: true, ...data }
      : { ok: false, error: data?.error || 'No se pudo generar el código temporal.' };
  } catch {
    return { ok: false, error: 'Error de conexión.' };
  }
}

export async function submitSocialDmVerification(payload = {}) {
  if (API_BASE === null) return { ok: false, error: 'Servicio no disponible' };
  try {
    const { ok, data } = await fetchJsonWithTimeout(
      `${API_BASE}/api/store/verification/social-dm/submit`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      },
      15000
    );
    return ok && data?.ok
      ? { ok: true, ...data }
      : { ok: false, error: data?.error || 'No se pudo enviar la solicitud de revisión.' };
  } catch {
    return { ok: false, error: 'Error de conexión.' };
  }
}

export async function updateOrganizationProfile(patch = {}) {
  if (API_BASE === null) return { ok: false, error: 'Servicio no disponible' };
  try {
    const { ok, data } = await fetchJsonWithTimeout(
      `${API_BASE}/api/account/organization`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      },
      15000
    );
    return {
      ok: Boolean(ok && data?.ok),
      organization: data?.organization || null,
      error: data?.error || (ok ? '' : 'No se pudo actualizar la organización.'),
    };
  } catch {
    return { ok: false, error: 'Error de conexión al actualizar la organización.' };
  }
}

export async function checkOrganizationSlug(slug, name = '') {
  if (API_BASE === null) return { ok: false, error: 'Servicio no disponible' };
  const params = new URLSearchParams({ slug: String(slug || '') });
  if (name) params.set('name', String(name));
  try {
    const { ok, data } = await fetchJsonWithTimeout(
      `${API_BASE}/api/account/organization/slug-check?${params.toString()}`,
      {},
      5000
    );
    if (!ok || !data?.ok) {
      return { ok: false, error: data?.error || 'No se pudo comprobar el slug.' };
    }
    return {
      ok: true,
      slug: data.slug || '',
      valid: Boolean(data.valid),
      available: Boolean(data.available),
      ownedBySelf: Boolean(data.ownedBySelf),
      reason: data.reason || '',
      suggestedSlug: data.suggestedSlug || '',
    };
  } catch {
    return { ok: false, error: 'Error de conexión al comprobar el slug.' };
  }
}

export async function updateTournamentVisibility(id, visibilityPatch = {}) {
  const targetId = String(id || '').trim();
  if (API_BASE === null || !targetId) {
    return { ok: false, error: 'Inicia sesión para actualizar la visibilidad del torneo.' };
  }
  try {
    const { ok, data } = await fetchJsonWithTimeout(
      `${API_BASE}/api/tournaments/${encodeURIComponent(targetId)}/visibility`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(visibilityPatch),
      },
      15000
    );
    if (ok && data?.ok) {
      return { ok: true, item: data.item || null };
    }
    return { ok: false, error: data?.error || 'No se pudo actualizar la visibilidad del torneo.' };
  } catch {
    return { ok: false, error: 'Error de conexión al actualizar la visibilidad.' };
  }
}

export async function fetchTournamentById(id) {
  const targetId = String(id || '').trim();
  if (API_BASE === null || !targetId) return { ok: false, error: 'Torneo no disponible' };
  try {
    const { ok, data } = await fetchJsonWithTimeout(
      `${API_BASE}/api/tournaments/${encodeURIComponent(targetId)}`,
      {},
      15000
    );
    return ok && data?.item ? { ok: true, item: data.item } : { ok: false, error: data?.error || 'No se pudo cargar el torneo.' };
  } catch {
    return { ok: false, error: 'Error de conexión al cargar el torneo.' };
  }
}

export async function updateTournamentRules(id, rulesPatch = {}) {
  const targetId = String(id || '').trim();
  if (API_BASE === null || !targetId) return { ok: false, error: 'Servicio no disponible' };
  try {
    const { ok, data } = await fetchJsonWithTimeout(
      `${API_BASE}/api/tournaments/${encodeURIComponent(targetId)}/rules`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(rulesPatch),
      },
      15000
    );
    return ok && data?.item ? { ok: true, item: data.item } : { ok: false, error: data?.error || 'No se pudieron guardar las reglas.' };
  } catch {
    return { ok: false, error: 'Error de conexión al guardar las reglas.' };
  }
}

export async function fetchTournamentQr(id) {
  const targetId = String(id || '').trim();
  if (API_BASE === null || !targetId) return { ok: false, error: 'Servicio no disponible' };
  try {
    const { ok, data } = await fetchJsonWithTimeout(
      `${API_BASE}/api/tournaments/${encodeURIComponent(targetId)}/qr`,
      {},
      15000
    );
    return ok && data?.ok ? { ok: true, ...data } : { ok: false, error: data?.error || 'No se pudo obtener el QR.' };
  } catch {
    return { ok: false, error: 'Error de conexión al obtener el QR.' };
  }
}

export async function regenerateTournamentQr(id) {
  const targetId = String(id || '').trim();
  if (API_BASE === null || !targetId) return { ok: false, error: 'Servicio no disponible' };
  try {
    const { ok, data } = await fetchJsonWithTimeout(
      `${API_BASE}/api/tournaments/${encodeURIComponent(targetId)}/qr/regenerate`,
      { method: 'POST' },
      15000
    );
    return ok && data?.ok ? { ok: true, ...data } : { ok: false, error: data?.error || 'No se pudo regenerar el código.' };
  } catch {
    return { ok: false, error: 'Error de conexión al regenerar el código.' };
  }
}

export async function fetchTournamentRegistrations(id) {
  const targetId = String(id || '').trim();
  if (API_BASE === null || !targetId) return { ok: false, registrations: [] };
  try {
    const { ok, data } = await fetchJsonWithTimeout(
      `${API_BASE}/api/tournaments/${encodeURIComponent(targetId)}/registrations`,
      {},
      15000
    );
    return ok && Array.isArray(data?.registrations)
      ? { ok: true, registrations: data.registrations }
      : { ok: false, registrations: [], error: data?.error || 'No se pudieron cargar los inscritos.' };
  } catch {
    return { ok: false, registrations: [], error: 'Error de conexión al cargar inscritos.' };
  }
}

export async function addTournamentRegistration(id, payload = {}) {
  const targetId = String(id || '').trim();
  if (API_BASE === null || !targetId) return { ok: false, error: 'Servicio no disponible' };
  try {
    const { ok, data } = await fetchJsonWithTimeout(
      `${API_BASE}/api/tournaments/${encodeURIComponent(targetId)}/registrations`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      },
      15000
    );
    return ok && data?.ok
      ? { ok: true, registration: data.registration, alreadyJoined: Boolean(data.alreadyJoined) }
      : { ok: false, error: data?.error || 'No se pudo inscribir al jugador.' };
  } catch {
    return { ok: false, error: 'Error de conexión al inscribir jugador.' };
  }
}

export async function updateTournamentRegistration(id, participantId, patch = {}) {
  const targetId = String(id || '').trim();
  const pid = String(participantId || '').trim();
  if (API_BASE === null || !targetId || !pid) return { ok: false, error: 'Servicio no disponible' };
  try {
    const { ok, data } = await fetchJsonWithTimeout(
      `${API_BASE}/api/tournaments/${encodeURIComponent(targetId)}/registrations/${encodeURIComponent(pid)}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      },
      15000
    );
    return ok && data?.ok
      ? { ok: true, registration: data.registration }
      : { ok: false, error: data?.error || 'No se pudo actualizar la inscripción.' };
  } catch {
    return { ok: false, error: 'Error de conexión al actualizar la inscripción.' };
  }
}

export async function removeTournamentRegistration(id, participantId) {
  const targetId = String(id || '').trim();
  const pid = String(participantId || '').trim();
  if (API_BASE === null || !targetId || !pid) return { ok: false, error: 'Servicio no disponible' };
  try {
    const { ok, data } = await fetchJsonWithTimeout(
      `${API_BASE}/api/tournaments/${encodeURIComponent(targetId)}/registrations/${encodeURIComponent(pid)}`,
      { method: 'DELETE' },
      15000
    );
    return ok && data?.ok
      ? { ok: true, removed: Boolean(data.removed), dropped: Boolean(data.dropped) }
      : { ok: false, error: data?.error || 'No se pudo retirar al jugador.' };
  } catch {
    return { ok: false, error: 'Error de conexión al retirar al jugador.' };
  }
}

export async function fetchStorePlayers() {
  if (API_BASE === null) return { ok: false, players: [] };
  try {
    const { ok, data } = await fetchJsonWithTimeout(`${API_BASE}/api/account/store-players`, {}, 4000);
    return ok && Array.isArray(data?.players)
      ? { ok: true, players: data.players }
      : { ok: false, players: [] };
  } catch {
    return { ok: false, players: [] };
  }
}

export async function deleteHistoryItem(id) {
  const targetId = String(id || '');
  if (API_BASE !== null && targetId) {
    try {
      const { ok, data } = await fetchJsonWithTimeout(
        `${API_BASE}/api/tournaments/${encodeURIComponent(targetId)}`,
        { method: 'DELETE' },
        4000
      );
      if (ok) return { ok: true, source: 'firestore' };
      return { ok: false, source: 'none', error: data?.error || 'No se pudo eliminar el torneo.' };
    } catch {
      return { ok: false, source: 'none', error: 'Error de conexión al eliminar el torneo.' };
    }
  }
  return { ok: false, source: 'none', error: 'Inicia sesión para eliminar torneos.' };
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
