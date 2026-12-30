const PLAYER_NOINDEX_HEADERS = { 'X-Robots-Tag': 'noindex, nofollow' };
const SAFE_PLAYER_RESOURCE_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;

function buildPlannedEndpoints(authEnabled) {
  return [
    { method: 'GET', path: '/api/player/status', auth: false, status: 'active' },
    { method: 'GET', path: '/api/player/me', auth: true, status: authEnabled ? 'active' : 'coming-soon' },
    { method: 'GET', path: '/api/player/profile', auth: true, status: 'coming-soon' },
    { method: 'PUT', path: '/api/player/profile', auth: true, status: 'coming-soon' },
    { method: 'GET', path: '/api/player/tournaments', auth: false, status: 'coming-soon' },
    { method: 'GET', path: '/api/player/tournaments/:id', auth: false, status: 'coming-soon' },
    { method: 'GET', path: '/api/player/registrations', auth: true, status: 'coming-soon' },
    { method: 'POST', path: '/api/player/tournaments/:id/register', auth: true, status: 'coming-soon' },
    { method: 'DELETE', path: '/api/player/tournaments/:id/register', auth: true, status: 'coming-soon' },
  ];
}

/**
 * Independent Participant Portal API module (/api/player/*).
 * Phase 1.5 (current): Private preview gated by Google allowlist on /api/player/me.
 * Admin and store roles never grant elevated access in this module.
 */
export function createPlayerModule({
  store = null,
  sendJson,
  requirePlayer = null,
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
          status: authEnabled ? 'preview' : 'coming-soon',
          enabled: Boolean(authEnabled),
          authEnabled: Boolean(authEnabled),
          registrationAllowed: !authEnabled,
          apiVersion: 'v1',
          message: authEnabled
            ? 'Vista previa privada del portal de jugadores.'
            : 'El portal de participantes estará disponible próximamente.',
          endpoints: buildPlannedEndpoints(Boolean(authEnabled)),
        },
        { corsHeaders, extraHeaders: playerNoIndexHeaders }
      );
      return true;
    }

    if (pathname === '/api/player/me') {
      if (req.method !== 'GET') return sendMethodNotAllowed(req, res, corsHeaders, ['GET']);
      if (!authEnabled) {
        return sendComingSoon(req, res, corsHeaders, {
          code: 'player_auth_disabled',
          error: 'El acceso de participantes estará disponible próximamente.',
        });
      }
      if (store && typeof store.isConnected === 'function' && !store.isConnected()) {
        sendJson(
          req,
          res,
          503,
          { ok: false, module: 'player', error: unavailableMsg },
          { corsHeaders, extraHeaders: playerNoIndexHeaders }
        );
        return true;
      }
      const player = await requirePlayer(req, res, corsHeaders);
      if (!player) return true;
      sendJson(
        req,
        res,
        200,
        { ok: true, module: 'player', player },
        { corsHeaders, extraHeaders: playerNoIndexHeaders }
      );
      return true;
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
