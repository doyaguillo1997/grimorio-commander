const PLAYER_NOINDEX_HEADERS = { 'X-Robots-Tag': 'noindex, nofollow' };
const SAFE_PLAYER_RESOURCE_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;

const PLANNED_ENDPOINTS = Object.freeze([
  Object.freeze({ method: 'GET', path: '/api/player/status', auth: false, status: 'active' }),
  Object.freeze({ method: 'GET', path: '/api/player/me', auth: true, status: 'coming-soon' }),
  Object.freeze({ method: 'GET', path: '/api/player/profile', auth: true, status: 'coming-soon' }),
  Object.freeze({ method: 'PUT', path: '/api/player/profile', auth: true, status: 'coming-soon' }),
  Object.freeze({ method: 'GET', path: '/api/player/tournaments', auth: false, status: 'coming-soon' }),
  Object.freeze({ method: 'GET', path: '/api/player/tournaments/:id', auth: false, status: 'coming-soon' }),
  Object.freeze({ method: 'GET', path: '/api/player/registrations', auth: true, status: 'coming-soon' }),
  Object.freeze({ method: 'POST', path: '/api/player/tournaments/:id/register', auth: true, status: 'coming-soon' }),
  Object.freeze({ method: 'DELETE', path: '/api/player/tournaments/:id/register', auth: true, status: 'coming-soon' }),
]);

/**
 * Independent Participant Portal API module (/api/player/*).
 * Phase 1 (current): Coming-soon contract without login or DB writes.
 * Phase 2 (future Option 1): Plug in player auth guard + players/{uid} collection;
 * admin and store roles never grant elevated access in this module.
 */
export function createPlayerModule({
  sendJson,
  authEnabled = false,
  playerNoIndexHeaders = PLAYER_NOINDEX_HEADERS,
} = {}) {
  if (authEnabled) {
    throw new Error('Player auth is not implemented yet (Phase 2). Keep authEnabled: false.');
  }

  function handles(pathname) {
    return pathname === '/api/player' || pathname.startsWith('/api/player/');
  }

  function sendInvalidId(req, res, corsHeaders) {
    sendJson(
      req,
      res,
      400,
      {
        ok: false,
        module: 'player',
        code: 'invalid_tournament_id',
        error: 'ID de torneo inválido.',
      },
      { corsHeaders, extraHeaders: playerNoIndexHeaders }
    );
    return true;
  }

  function sendMethodNotAllowed(req, res, corsHeaders, allowed) {
    sendJson(
      req,
      res,
      405,
      {
        ok: false,
        module: 'player',
        code: 'method_not_allowed',
        error: `Método HTTP no permitido. Usa: ${allowed.join(', ')}`,
      },
      {
        corsHeaders,
        extraHeaders: { ...playerNoIndexHeaders, Allow: allowed.join(', ') },
      }
    );
    return true;
  }

  function sendComingSoon(req, res, corsHeaders, { code, error }) {
    sendJson(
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
      { corsHeaders, extraHeaders: playerNoIndexHeaders }
    );
    return true;
  }

  async function handle(req, res, _url, pathname, corsHeaders) {
    if (!handles(pathname)) return false;

    if (pathname === '/api/player/status') {
      if (req.method !== 'GET') return sendMethodNotAllowed(req, res, corsHeaders, ['GET']);
      sendJson(
        req,
        res,
        200,
        {
          ok: true,
          module: 'player',
          portal: 'player',
          status: 'coming-soon',
          enabled: false,
          authEnabled: Boolean(authEnabled),
          registrationAllowed: true,
          apiVersion: 'v1',
          message: 'El portal de participantes estará disponible próximamente.',
          endpoints: PLANNED_ENDPOINTS,
        },
        { corsHeaders, extraHeaders: playerNoIndexHeaders }
      );
      return true;
    }

    if (pathname === '/api/player/me') {
      if (req.method !== 'GET') return sendMethodNotAllowed(req, res, corsHeaders, ['GET']);
      return sendComingSoon(req, res, corsHeaders, {
        code: 'player_auth_disabled',
        error: 'El acceso de participantes estará disponible próximamente.',
      });
    }

    if (pathname === '/api/player/profile') {
      if (req.method !== 'GET' && req.method !== 'PUT') {
        return sendMethodNotAllowed(req, res, corsHeaders, ['GET', 'PUT']);
      }
      return sendComingSoon(req, res, corsHeaders, {
        code: 'player_auth_disabled',
        error: 'El perfil de participante estará disponible próximamente.',
      });
    }

    if (pathname === '/api/player/tournaments') {
      if (req.method !== 'GET') return sendMethodNotAllowed(req, res, corsHeaders, ['GET']);
      return sendComingSoon(req, res, corsHeaders, {
        code: 'player_module_coming_soon',
        error: 'El listado de torneos para participantes estará disponible próximamente.',
      });
    }

    if (pathname === '/api/player/registrations') {
      if (req.method !== 'GET') return sendMethodNotAllowed(req, res, corsHeaders, ['GET']);
      return sendComingSoon(req, res, corsHeaders, {
        code: 'player_auth_disabled',
        error: 'Las inscripciones de participantes estarán disponibles próximamente.',
      });
    }

    const registerMatch = pathname.match(/^\/api\/player\/tournaments\/([^/]+)\/register$/);
    if (registerMatch) {
      if (!SAFE_PLAYER_RESOURCE_ID_RE.test(registerMatch[1])) {
        return sendInvalidId(req, res, corsHeaders);
      }
      if (req.method !== 'POST' && req.method !== 'DELETE') {
        return sendMethodNotAllowed(req, res, corsHeaders, ['POST', 'DELETE']);
      }
      return sendComingSoon(req, res, corsHeaders, {
        code: 'player_auth_disabled',
        error: 'La inscripción a torneos estará disponible próximamente.',
      });
    }

    const tournamentDetailMatch = pathname.match(/^\/api\/player\/tournaments\/([^/]+)$/);
    if (tournamentDetailMatch) {
      if (!SAFE_PLAYER_RESOURCE_ID_RE.test(tournamentDetailMatch[1])) {
        return sendInvalidId(req, res, corsHeaders);
      }
      if (req.method !== 'GET') return sendMethodNotAllowed(req, res, corsHeaders, ['GET']);
      return sendComingSoon(req, res, corsHeaders, {
        code: 'player_module_coming_soon',
        error: 'El detalle de torneo para participantes estará disponible próximamente.',
      });
    }

    sendJson(
      req,
      res,
      404,
      { ok: false, module: 'player', error: 'Endpoint de participante no encontrado' },
      { corsHeaders, extraHeaders: playerNoIndexHeaders }
    );
    return true;
  }

  return {
    id: 'player',
    apiPrefix: '/api/player/',
    handles,
    handle,
  };
}
