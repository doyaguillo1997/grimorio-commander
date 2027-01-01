import { formatJoinCode, normalizeJoinCode } from '../lib/join-codes.mjs';
import {
  normalizeTournamentRules,
  normalizeTournamentStatus,
  toPublicTournamentDetailView,
  toPublicTournamentView,
} from '../lib/tournament-privacy.mjs';

const PLAYER_NOINDEX_HEADERS = { 'X-Robots-Tag': 'noindex, nofollow' };
const SAFE_PLAYER_RESOURCE_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;

const PLAYER_ORG_TYPE_ALIASES = {
  store: 'tienda store comercio',
  club: 'club asociacion',
  organizer: 'organizador organizacion organizer',
};

function normalizeSearchText(val) {
  return String(val || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function buildEndpoints(authEnabled) {
  const s = authEnabled ? 'active' : 'coming-soon';
  return [
    { method: 'GET', path: '/api/player/status', auth: false, status: 'active' },
    { method: 'GET', path: '/api/player/me', auth: true, status: s },
    { method: 'GET', path: '/api/player/profile', auth: true, status: s },
    { method: 'PUT', path: '/api/player/profile', auth: true, status: s },
    { method: 'GET', path: '/api/player/organizers', auth: true, status: s },
    { method: 'POST', path: '/api/player/organizers/:slug/join', auth: true, status: s },
    { method: 'DELETE', path: '/api/player/organizers/:slug/join', auth: true, status: s },
    { method: 'GET', path: '/api/player/tournaments', auth: true, status: s },
    { method: 'GET', path: '/api/player/tournaments/:id', auth: true, status: s },
    { method: 'GET', path: '/api/player/join-code/:code', auth: true, status: s },
    { method: 'POST', path: '/api/player/join-by-code', auth: true, status: s },
    { method: 'GET', path: '/api/player/registrations', auth: true, status: s },
    { method: 'POST', path: '/api/player/tournaments/:id/register', auth: true, status: s },
    { method: 'POST', path: '/api/player/tournaments/:id/check-in', auth: true, status: s },
    { method: 'DELETE', path: '/api/player/tournaments/:id/register', auth: true, status: s },
  ];
}

function defaultIsJsonContentType(req) {
  const ct = String(req.headers?.['content-type'] || '').toLowerCase();
  return ct.includes('application/json');
}

function evaluateCanJoin(eventDoc, existingReg) {
  if (existingReg && existingReg.status !== 'dropped') {
    return { canJoin: false, alreadyJoined: true, reason: 'already_joined' };
  }
  const status = normalizeTournamentStatus(eventDoc.status, 'draft');
  if (status === 'closed') {
    return { canJoin: false, alreadyJoined: false, reason: 'tournament_closed' };
  }
  const rules = normalizeTournamentRules(eventDoc.tournamentRules, eventDoc.format || 'commander');
  if (status === 'in_progress' && !rules.allowLateEntry) {
    return { canJoin: false, alreadyJoined: false, reason: 'tournament_in_progress' };
  }
  if (!rules.allowSelfJoin) {
    return { canJoin: false, alreadyJoined: false, reason: 'self_join_disabled' };
  }
  const capacity = Math.max(0, Math.floor(Number(eventDoc.capacity) || 0));
  const registered = Math.max(0, Math.floor(Number(eventDoc.registeredCount) || 0));
  if (capacity > 0 && registered >= capacity) {
    return { canJoin: false, alreadyJoined: false, reason: 'tournament_full' };
  }
  return { canJoin: true, alreadyJoined: false, reason: '' };
}

/**
 * Independent Participant Portal API module (/api/player/*).
 * Phase 1: Real join/registration/directory endpoints gated by the private Google allowlist guard.
 * Admin and store roles never grant elevated access in this module.
 */
export function createPlayerModule({
  store = null,
  sendJson,
  requirePlayer = null,
  isJsonContentType = defaultIsJsonContentType,
  readJsonBody = null,
  authEnabled = false,
  unavailableMsg = 'Firestore no disponible',
  playerNoIndexHeaders = PLAYER_NOINDEX_HEADERS,
} = {}) {
  if (authEnabled && typeof requirePlayer !== 'function') {
    throw new Error('Player auth enabled requires a requirePlayer guard.');
  }

  function handles(pathname) {
    return pathname === '/api/player' || pathname.startsWith('/api/player/');
  }

  function sendJsonResp(req, res, status, payload, corsHeaders, extra = {}) {
    sendJson(req, res, status, payload, {
      corsHeaders,
      extraHeaders: { ...playerNoIndexHeaders, ...extra },
    });
    return true;
  }

  function sendInvalidId(req, res, corsHeaders) {
    return sendJsonResp(
      req,
      res,
      400,
      {
        ok: false,
        module: 'player',
        code: 'invalid_tournament_id',
        error: 'ID de torneo inválido.',
      },
      corsHeaders
    );
  }

  function sendMethodNotAllowed(req, res, corsHeaders, allowed) {
    return sendJsonResp(
      req,
      res,
      405,
      {
        ok: false,
        module: 'player',
        code: 'method_not_allowed',
        error: `Método HTTP no permitido. Usa: ${allowed.join(', ')}`,
      },
      corsHeaders,
      { Allow: allowed.join(', ') }
    );
  }

  function sendComingSoon(req, res, corsHeaders, { code, error }) {
    return sendJsonResp(
      req,
      res,
      501,
      {
        ok: false,
        module: 'player',
        status: 'coming-soon',
        authEnabled: Boolean(authEnabled),
        code,
        error,
      },
      corsHeaders
    );
  }

  async function requireAuthAndStore(req, res, corsHeaders, disabledCode, disabledMsg) {
    if (!authEnabled) {
      sendComingSoon(req, res, corsHeaders, { code: disabledCode, error: disabledMsg });
      return null;
    }
    if (store && typeof store.isConnected === 'function' && !store.isConnected()) {
      sendJsonResp(req, res, 503, { ok: false, module: 'player', error: unavailableMsg }, corsHeaders);
      return null;
    }
    const player = await requirePlayer(req, res, corsHeaders);
    return player || null;
  }

  async function parseJsonPayload(req, res, corsHeaders) {
    if (!isJsonContentType(req)) {
      sendJsonResp(
        req,
        res,
        415,
        { ok: false, module: 'player', error: 'Content-Type debe ser application/json' },
        corsHeaders
      );
      return null;
    }
    if (typeof readJsonBody !== 'function') {
      return {};
    }
    try {
      return await readJsonBody(req);
    } catch (err) {
      sendJsonResp(
        req,
        res,
        err.statusCode || 400,
        { ok: false, module: 'player', error: err.message },
        corsHeaders,
        err.statusCode === 413 ? { Connection: 'close' } : {}
      );
      return null;
    }
  }

  async function handle(req, res, url, pathname, corsHeaders) {
    if (!handles(pathname)) return false;

    if (pathname === '/api/player/status') {
      if (req.method !== 'GET') return sendMethodNotAllowed(req, res, corsHeaders, ['GET']);
      return sendJsonResp(
        req,
        res,
        200,
        {
          ok: true,
          module: 'player',
          portal: 'player',
          status: authEnabled ? 'preview' : 'coming-soon',
          enabled: Boolean(authEnabled),
          authEnabled: Boolean(authEnabled),
          registrationAllowed: !authEnabled,
          apiVersion: 'v1',
          message: authEnabled
            ? 'Vista previa privada del portal de jugadores.'
            : 'El portal de participantes estará disponible próximamente.',
          endpoints: buildEndpoints(Boolean(authEnabled)),
        },
        corsHeaders
      );
    }

    if (pathname === '/api/player/me') {
      if (req.method !== 'GET') return sendMethodNotAllowed(req, res, corsHeaders, ['GET']);
      const player = await requireAuthAndStore(
        req,
        res,
        corsHeaders,
        'player_auth_disabled',
        'El acceso de participantes estará disponible próximamente.'
      );
      if (!player) return true;
      let profile = null;
      if (typeof store?.ensurePlayerProfile === 'function') {
        profile = await store.ensurePlayerProfile(player.uid, {
          email: player.email,
          displayName: player.displayName,
          photoURL: player.photoURL,
        });
      }
      return sendJsonResp(
        req,
        res,
        200,
        {
          ok: true,
          module: 'player',
          player: {
            ...player,
            displayName: profile?.displayName || player.displayName,
            preferredFormat: profile?.preferredFormat || '',
            city: profile?.city || '',
            activeTournamentId: profile?.activeTournamentId || null,
          },
        },
        corsHeaders
      );
    }

    if (pathname === '/api/player/profile') {
      if (req.method !== 'GET' && req.method !== 'PUT') {
        return sendMethodNotAllowed(req, res, corsHeaders, ['GET', 'PUT']);
      }
      const player = await requireAuthAndStore(
        req,
        res,
        corsHeaders,
        'player_auth_disabled',
        'El perfil de participante estará disponible próximamente.'
      );
      if (!player) return true;
      if (req.method === 'GET') {
        const profile =
          typeof store?.ensurePlayerProfile === 'function'
            ? await store.ensurePlayerProfile(player.uid, {
                email: player.email,
                displayName: player.displayName,
                photoURL: player.photoURL,
              })
            : { uid: player.uid, displayName: player.displayName, email: player.email, activeTournamentId: null };
        return sendJsonResp(req, res, 200, { ok: true, module: 'player', profile }, corsHeaders);
      }
      const body = await parseJsonPayload(req, res, corsHeaders);
      if (!body) return true;
      if (typeof store?.updatePlayerProfile !== 'function') {
        return sendJsonResp(req, res, 501, { ok: false, module: 'player', error: 'Perfil no disponible' }, corsHeaders);
      }
      try {
        const profile = await store.updatePlayerProfile(player.uid, {
          displayName: body.displayName,
          ...(body.preferredFormat !== undefined ? { preferredFormat: body.preferredFormat } : {}),
          ...(body.city !== undefined ? { city: body.city } : {}),
        });
        return sendJsonResp(req, res, 200, { ok: true, module: 'player', profile }, corsHeaders);
      } catch (err) {
        return sendJsonResp(req, res, err.statusCode || 400, { ok: false, module: 'player', error: err.message }, corsHeaders);
      }
    }

    const orgJoinMatch = pathname.match(/^\/api\/player\/organizers\/([^/]+)\/join$/);
    if (orgJoinMatch) {
      const rawSlug = String(orgJoinMatch[1] || '').trim().toLowerCase();
      if (!/^[a-z0-9-]{3,64}$/.test(rawSlug)) {
        return sendJsonResp(
          req,
          res,
          400,
          { ok: false, module: 'player', code: 'invalid_organizer_slug', error: 'Slug de organizador inválido.' },
          corsHeaders
        );
      }
      if (req.method !== 'POST' && req.method !== 'DELETE') {
        return sendMethodNotAllowed(req, res, corsHeaders, ['POST', 'DELETE']);
      }
      const player = await requireAuthAndStore(
        req,
        res,
        corsHeaders,
        'player_auth_disabled',
        'La vinculación con tiendas estará disponible próximamente.'
      );
      if (!player) return true;
      if (typeof store?.resolveListedOrganizationBySlug !== 'function') {
        return sendJsonResp(req, res, 501, { ok: false, module: 'player', error: 'Directorio no disponible' }, corsHeaders);
      }
      const resolved = await store.resolveListedOrganizationBySlug(rawSlug);
      if (!resolved) {
        return sendJsonResp(
          req,
          res,
          404,
          { ok: false, module: 'player', code: 'organizer_not_found', error: 'Tienda u organizador no encontrado.' },
          corsHeaders
        );
      }
      if (req.method === 'POST') {
        const link = await store.joinStoreForPlayer({
          organizationId: resolved.organizationId,
          playerUid: player.uid,
          displayName: player.displayName,
          email: player.email,
          source: 'self_follow',
        });
        return sendJsonResp(
          req,
          res,
          link.alreadyLinked ? 200 : 201,
          {
            ok: true,
            module: 'player',
            joined: true,
            alreadyLinked: Boolean(link.alreadyLinked),
            organizer: link.organization,
          },
          corsHeaders
        );
      }
      await store.leaveStoreForPlayer({
        organizationId: resolved.organizationId,
        playerUid: player.uid,
      });
      return sendJsonResp(req, res, 200, { ok: true, module: 'player', joined: false }, corsHeaders);
    }

    if (pathname === '/api/player/organizers') {
      if (req.method !== 'GET') return sendMethodNotAllowed(req, res, corsHeaders, ['GET']);
      const player = await requireAuthAndStore(
        req,
        res,
        corsHeaders,
        'player_module_coming_soon',
        'El buscador de organizadores estará disponible próximamente.'
      );
      if (!player) return true;

      const q = String(url?.searchParams?.get('q') || '').trim();
      const qNorm = normalizeSearchText(q);
      const zoneCode = String(url?.searchParams?.get('zone') || '').trim();
      const type = String(url?.searchParams?.get('type') || '').trim().toLowerCase();
      const format = String(url?.searchParams?.get('format') || '').trim().toLowerCase();

      const [linkedRaw, searchedOrgs, allPublicEvents, myRegs] = await Promise.all([
        typeof store?.listPlayerStores === 'function' ? store.listPlayerStores(player.uid) : [],
        typeof store?.searchPublicOrganizations === 'function'
          ? store.searchPublicOrganizations({ q, zoneCode, type, limit: 100 })
          : [],
        typeof store?.listPublicTournaments === 'function'
          ? store.listPublicTournaments({ zoneCode, format, includeInProgress: true, limit: 100 })
          : [],
        typeof store?.listPlayerRegistrations === 'function'
          ? store.listPlayerRegistrations(player.uid)
          : [],
      ]);

      const linkedSlugs = new Set(
        linkedRaw.map((l) => String(l.organization?.slug || '').toLowerCase()).filter(Boolean)
      );
      const regByTid = new Map();
      for (const item of myRegs) {
        if (item?.registration?.status && item.registration.status !== 'dropped') {
          regByTid.set(String(item.registration.tournamentId), item.registration);
        }
      }

      const eventsBySlug = new Map();
      for (const ev of allPublicEvents) {
        const slug = String(ev.organizationSlug || '').toLowerCase();
        if (!slug) continue;
        if (!eventsBySlug.has(slug)) eventsBySlug.set(slug, []);
        const reg = regByTid.get(String(ev.id)) || null;
        const joinedStore = linkedSlugs.has(slug);
        eventsBySlug.get(slug).push({
          ...ev,
          isRegistered: Boolean(reg),
          myRegistrationStatus: reg?.status || null,
          joinedStore,
          autoJoinReady: joinedStore && !reg,
        });
      }

      // Merge any listed org referenced by public tournaments that wasn't already returned
      const mergedOrgs = Array.isArray(searchedOrgs) ? [...searchedOrgs] : [];
      const seenOrgSlugs = new Set(
        mergedOrgs.map((o) => String(o?.slug || '').toLowerCase()).filter(Boolean)
      );
      if (typeof store?.getPublicOrganizationBySlug === 'function') {
        const missingSlugs = Array.from(eventsBySlug.keys()).filter((s) => !seenOrgSlugs.has(s));
        if (missingSlugs.length > 0) {
          const extras = await Promise.all(
            missingSlugs.map((slug) => store.getPublicOrganizationBySlug(slug).catch(() => null))
          );
          for (const extra of extras) {
            if (!extra?.slug) continue;
            const slugLower = String(extra.slug).toLowerCase();
            if (seenOrgSlugs.has(slugLower)) continue;
            seenOrgSlugs.add(slugLower);
            mergedOrgs.push(extra);
          }
        }
      }

      const getEffectiveType = (org) =>
        org?.isStore ? 'store' : String(org?.type || 'organizer').toLowerCase();

      const matchQuery = (org) => {
        if (!qNorm) return true;
        const effType = getEffectiveType(org);
        const hay = normalizeSearchText(
          [
            org.name,
            org.city,
            org.country,
            org.zoneCode,
            org.slug,
            org.description,
            effType,
            PLAYER_ORG_TYPE_ALIASES[effType] || '',
          ].join(' ')
        );
        return hay.includes(qNorm);
      };

      const organizers = mergedOrgs
        .filter((org) => !type || getEffectiveType(org) === type)
        .filter((org) => matchQuery(org))
        .map((org) => {
          const slug = String(org.slug || '').toLowerCase();
          const tournaments = eventsBySlug.get(slug) || [];
          return {
            ...org,
            joinedStore: linkedSlugs.has(slug),
            tournamentsCount: tournaments.length,
            tournaments,
          };
        })
        .filter((org) => !format || org.tournaments.length > 0)
        .sort((a, b) =>
          String(a.name || '').localeCompare(String(b.name || ''), 'es', { sensitivity: 'base' })
        );

      const linkedStores = linkedRaw
        .map((l) => {
          const org = l.organization || {};
          const slug = String(org.slug || '').toLowerCase();
          const tournaments = slug ? eventsBySlug.get(slug) || [] : [];
          return {
            joinedAt: l.joinedAt || null,
            tournamentsJoinedCount: l.tournamentsJoinedCount || 0,
            organizer: org,
            tournaments,
          };
        })
        .filter((item) => item.organizer?.slug);

      return sendJsonResp(
        req,
        res,
        200,
        { ok: true, module: 'player', linkedStores, organizers },
        corsHeaders
      );
    }

    const joinCodeLookupMatch = pathname.match(/^\/api\/player\/join-code\/([^/]+)$/);
    if (joinCodeLookupMatch) {
      if (req.method !== 'GET') return sendMethodNotAllowed(req, res, corsHeaders, ['GET']);
      const player = await requireAuthAndStore(
        req,
        res,
        corsHeaders,
        'player_auth_disabled',
        'La búsqueda por código estará disponible próximamente.'
      );
      if (!player) return true;
      const code = normalizeJoinCode(joinCodeLookupMatch[1]);
      if (!code) {
        return sendJsonResp(
          req,
          res,
          400,
          { ok: false, module: 'player', code: 'invalid_join_code', error: 'Código de torneo inválido (usa 6 caracteres).' },
          corsHeaders
        );
      }
      if (typeof store?.resolveTournamentByJoinCode !== 'function') {
        return sendJsonResp(req, res, 501, { ok: false, module: 'player', error: 'Códigos no disponibles' }, corsHeaders);
      }
      const found = await store.resolveTournamentByJoinCode(code);
      if (!found || normalizeTournamentStatus(found.eventDoc?.status, 'draft') === 'draft') {
        return sendJsonResp(
          req,
          res,
          404,
          { ok: false, module: 'player', code: 'join_code_not_found', error: 'No se encontró ningún torneo activo con ese código.' },
          corsHeaders
        );
      }
      const [existingReg, storeJoined] = await Promise.all([
        typeof store?.getPlayerRegistrationForTournament === 'function'
          ? store.getPlayerRegistrationForTournament(found.tournamentId, player.uid)
          : null,
        typeof store?.isPlayerLinkedToStore === 'function' && found.eventDoc.organizationId
          ? store.isPlayerLinkedToStore(found.eventDoc.organizationId, player.uid)
          : false,
      ]);
      const eligibility = evaluateCanJoin(found.eventDoc, existingReg);
      return sendJsonResp(
        req,
        res,
        200,
        {
          ok: true,
          module: 'player',
          code: found.code,
          codeFormatted: found.codeFormatted,
          tournament: toPublicTournamentView(found.eventDoc),
          storeJoined: Boolean(storeJoined),
          ...eligibility,
        },
        corsHeaders
      );
    }

    if (pathname === '/api/player/join-by-code') {
      if (req.method !== 'POST') return sendMethodNotAllowed(req, res, corsHeaders, ['POST']);
      const player = await requireAuthAndStore(
        req,
        res,
        corsHeaders,
        'player_auth_disabled',
        'La unión por código QR estará disponible próximamente.'
      );
      if (!player) return true;
      const body = await parseJsonPayload(req, res, corsHeaders);
      if (!body) return true;
      const code = normalizeJoinCode(String(body.code || ''));
      if (!code) {
        return sendJsonResp(
          req,
          res,
          400,
          { ok: false, module: 'player', code: 'invalid_join_code', error: 'Código de torneo inválido (usa 6 caracteres).' },
          corsHeaders
        );
      }
      const source = body.source === 'qr' ? 'qr' : 'code';
      if (
        typeof store?.resolveTournamentByJoinCode !== 'function' ||
        typeof store?.registerPlayerForTournament !== 'function'
      ) {
        return sendJsonResp(req, res, 501, { ok: false, module: 'player', error: 'Inscripciones no disponibles' }, corsHeaders);
      }
      const found = await store.resolveTournamentByJoinCode(code);
      if (!found || normalizeTournamentStatus(found.eventDoc?.status, 'draft') === 'draft') {
        return sendJsonResp(
          req,
          res,
          404,
          { ok: false, module: 'player', code: 'join_code_not_found', error: 'No se encontró ningún torneo con ese código.' },
          corsHeaders
        );
      }
      try {
        const result = await store.registerPlayerForTournament({
          tournamentId: found.tournamentId,
          player,
          joinedVia: source,
        });
        return sendJsonResp(
          req,
          res,
          result.alreadyJoined ? 200 : 201,
          {
            ok: true,
            module: 'player',
            code: found.code,
            codeFormatted: formatJoinCode(found.code),
            ...result,
          },
          corsHeaders
        );
      } catch (err) {
        return sendJsonResp(
          req,
          res,
          err.statusCode || 400,
          { ok: false, module: 'player', error: err.message, ...(err.code ? { code: err.code } : {}) },
          corsHeaders
        );
      }
    }

    if (pathname === '/api/player/tournaments') {
      if (req.method !== 'GET') return sendMethodNotAllowed(req, res, corsHeaders, ['GET']);
      const player = await requireAuthAndStore(
        req,
        res,
        corsHeaders,
        'player_module_coming_soon',
        'El listado de torneos para participantes estará disponible próximamente.'
      );
      if (!player) return true;
      const organizerSlug = String(url?.searchParams?.get('organizerSlug') || '').trim().toLowerCase();
      const zoneCode = String(url?.searchParams?.get('zoneCode') || '').trim();
      const format = String(url?.searchParams?.get('format') || '').trim().toLowerCase();
      const [events, myRegs, linkedRaw] = await Promise.all([
        typeof store?.listPublicTournaments === 'function'
          ? store.listPublicTournaments({ organizerSlug, zoneCode, format, includeInProgress: true, limit: 50 })
          : [],
        typeof store?.listPlayerRegistrations === 'function'
          ? store.listPlayerRegistrations(player.uid)
          : [],
        typeof store?.listPlayerStores === 'function' ? store.listPlayerStores(player.uid) : [],
      ]);
      const regByTid = new Map();
      for (const item of myRegs) {
        if (item?.registration?.status && item.registration.status !== 'dropped') {
          regByTid.set(String(item.registration.tournamentId), item.registration);
        }
      }
      const linkedSlugs = new Set(
        linkedRaw.map((l) => String(l.organization?.slug || '').toLowerCase()).filter(Boolean)
      );
      const items = events.map((ev) => {
        const reg = regByTid.get(String(ev.id)) || null;
        return {
          ...ev,
          isRegistered: Boolean(reg),
          myRegistrationStatus: reg?.status || null,
          storeJoined: linkedSlugs.has(String(ev.organizationSlug || '').toLowerCase()),
        };
      });
      return sendJsonResp(req, res, 200, { ok: true, module: 'player', items }, corsHeaders);
    }

    if (pathname === '/api/player/registrations') {
      if (req.method !== 'GET') return sendMethodNotAllowed(req, res, corsHeaders, ['GET']);
      const player = await requireAuthAndStore(
        req,
        res,
        corsHeaders,
        'player_auth_disabled',
        'Las inscripciones de participantes estarán disponibles próximamente.'
      );
      if (!player) return true;
      const [profile, items] = await Promise.all([
        typeof store?.getPlayerProfile === 'function' ? store.getPlayerProfile(player.uid) : null,
        typeof store?.listPlayerRegistrations === 'function'
          ? store.listPlayerRegistrations(player.uid)
          : [],
      ]);
      return sendJsonResp(
        req,
        res,
        200,
        {
          ok: true,
          module: 'player',
          activeTournamentId: profile?.activeTournamentId || null,
          items,
        },
        corsHeaders
      );
    }

    const checkInMatch = pathname.match(/^\/api\/player\/tournaments\/([^/]+)\/check-in$/);
    if (checkInMatch) {
      if (!SAFE_PLAYER_RESOURCE_ID_RE.test(checkInMatch[1])) {
        return sendInvalidId(req, res, corsHeaders);
      }
      if (req.method !== 'POST') return sendMethodNotAllowed(req, res, corsHeaders, ['POST']);
      const player = await requireAuthAndStore(
        req,
        res,
        corsHeaders,
        'player_auth_disabled',
        'El check-in de participantes estará disponible próximamente.'
      );
      if (!player) return true;
      if (typeof store?.checkInPlayerForTournament !== 'function') {
        return sendJsonResp(req, res, 501, { ok: false, module: 'player', error: 'Check-in no disponible' }, corsHeaders);
      }
      try {
        const result = await store.checkInPlayerForTournament({
          tournamentId: checkInMatch[1],
          playerUid: player.uid,
        });
        return sendJsonResp(req, res, 200, { ok: true, module: 'player', ...result }, corsHeaders);
      } catch (err) {
        return sendJsonResp(
          req,
          res,
          err.statusCode || 400,
          { ok: false, module: 'player', error: err.message, ...(err.code ? { code: err.code } : {}) },
          corsHeaders
        );
      }
    }

    const registerMatch = pathname.match(/^\/api\/player\/tournaments\/([^/]+)\/register$/);
    if (registerMatch) {
      if (!SAFE_PLAYER_RESOURCE_ID_RE.test(registerMatch[1])) {
        return sendInvalidId(req, res, corsHeaders);
      }
      if (req.method !== 'POST' && req.method !== 'DELETE') {
        return sendMethodNotAllowed(req, res, corsHeaders, ['POST', 'DELETE']);
      }
      const player = await requireAuthAndStore(
        req,
        res,
        corsHeaders,
        'player_auth_disabled',
        'La inscripción a torneos estará disponible próximamente.'
      );
      if (!player) return true;
      if (req.method === 'POST') {
        if (typeof store?.registerPlayerForTournament !== 'function') {
          return sendJsonResp(req, res, 501, { ok: false, module: 'player', error: 'Inscripciones no disponibles' }, corsHeaders);
        }
        let body = {};
        if (String(req.headers?.['content-type'] || '').trim()) {
          const parsed = await parseJsonPayload(req, res, corsHeaders);
          if (!parsed) return true;
          body = parsed;
        }
        const source = body.source === 'store_auto' ? 'store_auto' : 'store_directory';
        try {
          const result = await store.registerPlayerForTournament({
            tournamentId: registerMatch[1],
            player,
            joinedVia: source,
          });
          return sendJsonResp(
            req,
            res,
            result.alreadyJoined ? 200 : 201,
            { ok: true, module: 'player', ...result },
            corsHeaders
          );
        } catch (err) {
          return sendJsonResp(
            req,
            res,
            err.statusCode || 400,
            { ok: false, module: 'player', error: err.message, ...(err.code ? { code: err.code } : {}) },
            corsHeaders
          );
        }
      }
      if (typeof store?.unregisterPlayerFromTournament !== 'function') {
        return sendJsonResp(req, res, 501, { ok: false, module: 'player', error: 'Bajas no disponibles' }, corsHeaders);
      }
      try {
        const result = await store.unregisterPlayerFromTournament({
          tournamentId: registerMatch[1],
          playerUid: player.uid,
        });
        return sendJsonResp(req, res, 200, { ok: true, module: 'player', ...result }, corsHeaders);
      } catch (err) {
        return sendJsonResp(req, res, err.statusCode || 400, { ok: false, module: 'player', error: err.message }, corsHeaders);
      }
    }

    const tournamentDetailMatch = pathname.match(/^\/api\/player\/tournaments\/([^/]+)$/);
    if (tournamentDetailMatch) {
      if (!SAFE_PLAYER_RESOURCE_ID_RE.test(tournamentDetailMatch[1])) {
        return sendInvalidId(req, res, corsHeaders);
      }
      if (req.method !== 'GET') return sendMethodNotAllowed(req, res, corsHeaders, ['GET']);
      const player = await requireAuthAndStore(
        req,
        res,
        corsHeaders,
        'player_module_coming_soon',
        'El detalle de torneo para participantes estará disponible próximamente.'
      );
      if (!player) return true;
      if (typeof store?.getPublicTournamentById !== 'function') {
        return sendJsonResp(req, res, 404, { ok: false, module: 'player', error: 'Torneo no encontrado' }, corsHeaders);
      }
      const tid = tournamentDetailMatch[1];
      const base = await store.getPublicTournamentById(tid);
      if (!base) {
        return sendJsonResp(req, res, 404, { ok: false, module: 'player', error: 'Torneo no encontrado' }, corsHeaders);
      }
      const myReg =
        typeof store?.getPlayerRegistrationForTournament === 'function'
          ? await store.getPlayerRegistrationForTournament(tid, player.uid)
          : null;
      const regs =
        base.publicVisibility?.showAttendeesList && typeof store?.listTournamentRegistrations === 'function'
          ? (await store.listTournamentRegistrations(tid)) || []
          : [];
      const detail = toPublicTournamentDetailView(base, {
        registrations: regs
          .filter((r) => r.status !== 'dropped')
          .map((r) => ({ displayName: r.displayName, registeredAt: r.registeredAt })),
      });
      const isActiveReg = Boolean(myReg && myReg.status !== 'dropped');
      return sendJsonResp(
        req,
        res,
        200,
        {
          ok: true,
          module: 'player',
          tournament: detail,
          myRegistration: isActiveReg
            ? {
                participantId: myReg.participantId,
                displayName: myReg.displayName,
                status: myReg.status,
                joinedVia: myReg.joinedVia,
                paid: Boolean(myReg.paid),
                registeredAt: myReg.registeredAt || null,
                checkedInAt: myReg.checkedInAt || null,
              }
            : null,
        },
        corsHeaders
      );
    }

    return sendJsonResp(
      req,
      res,
      404,
      { ok: false, module: 'player', error: 'Endpoint de participante no encontrado' },
      corsHeaders
    );
  }

  return {
    id: 'player',
    apiPrefix: '/api/player/',
    handles,
    handle,
  };
}
