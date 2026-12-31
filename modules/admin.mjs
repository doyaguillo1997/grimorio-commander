import {
  ACCOUNT_STATUSES,
  ADMIN_ROLES,
  PLAN_TIERS,
  aggregateServiceCosts,
  computeGlobalAdminStats,
  computeUserConsumption,
  extractTournamentStats,
  isValidEmail,
  normalizeEmail,
} from '../lib/admin-metrics.mjs';

const ALLOWED_SERVICE_CURRENCIES = ['EUR', 'USD'];

/**
 * Independent Admin Portal API module (/api/admin/*).
 * Enforces verified Google-only allowlist auth with no self-registration.
 * Can be mounted inside server.mjs or in a standalone HTTP server later.
 */
export function createAdminModule({
  store,
  env = process.env,
  ownerEmails,
  requireAdmin,
  auditLog,
  sendJson,
  isJsonContentType,
  readJsonBody,
  sanitizeHttpsUrl,
  unavailableMsg,
  adminNoIndexHeaders = { 'X-Robots-Tag': 'noindex, nofollow' },
  adminFetchImpl,
  adminTokenProvider,
}) {
  async function readCombinedAdminList() {
    const list = [];
    const seen = new Set();
    for (const email of ownerEmails) {
      seen.add(email);
      list.push({
        id: `env:${email}`,
        email,
        displayName: 'Propietario (Entorno)',
        role: 'owner',
        source: 'env',
        protected: true,
        active: true,
      });
    }
    if (typeof store.listAdminUsers === 'function') {
      const dbAdmins = await store.listAdminUsers();
      for (const rec of dbAdmins) {
        const email = normalizeEmail(rec.email);
        if (!email || seen.has(email)) continue;
        seen.add(email);
        list.push({
          ...rec,
          email,
          source: 'firestore',
          protected: false,
          active: rec.active !== false,
        });
      }
    }
    return list;
  }

  function validateAdminServicePayload(body) {
    if (body.monthlyCostUsd !== undefined && body.monthlyCostUsd !== null && body.monthlyCostUsd !== '') {
      const parsedCost = Number(body.monthlyCostUsd);
      if (!Number.isFinite(parsedCost) || parsedCost < 0) {
        return 'Coste mensual inválido (debe ser >= 0)';
      }
    }
    if (body.currency !== undefined && body.currency !== null && String(body.currency).trim() !== '') {
      const cur = String(body.currency).trim().toUpperCase();
      if (!ALLOWED_SERVICE_CURRENCIES.includes(cur)) {
        return `Divisa inválida. Valores permitidos: ${ALLOWED_SERVICE_CURRENCIES.join(', ')}`;
      }
    }
    if (body.consoleUrl !== undefined && String(body.consoleUrl || '').trim() !== '') {
      if (!sanitizeHttpsUrl(String(body.consoleUrl))) {
        return 'La URL de consola debe empezar por https://';
      }
    }
    return null;
  }

  function handles(pathname) {
    return pathname.startsWith('/api/admin/');
  }

  async function handle(req, res, url, pathname, corsHeaders) {
    if (!handles(pathname)) return false;

    if (!store.isConnected()) {
      sendJson(req, res, 503, { ok: false, error: unavailableMsg }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
      return true;
    }

    if (req.method === 'GET' && pathname === '/api/admin/me') {
      const admin = await requireAdmin(req, res, corsHeaders);
      if (!admin) return true;
      sendJson(req, res, 200, { ok: true, admin }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
      return true;
    }

    if (req.method === 'GET' && pathname === '/api/admin/overview') {
      const admin = await requireAdmin(req, res, corsHeaders, 'stats:read');
      if (!admin) return true;
      const [{ users, tournamentsByUser, membersByUser }, admins, customServices] = await Promise.all([
        typeof store.listAllUsersDataForAdmin === 'function'
          ? store.listAllUsersDataForAdmin()
          : { users: [], tournamentsByUser: new Map(), membersByUser: new Map() },
        readCombinedAdminList(),
        typeof store.listAdminServices === 'function' ? store.listAdminServices() : [],
      ]);
      const stats = computeGlobalAdminStats({ users, tournamentsByUser, membersByUser, admins });
      const costs = await aggregateServiceCosts({
        env,
        globalTotals: stats.totals,
        customServices,
        ...(adminFetchImpl ? { fetchImpl: adminFetchImpl } : {}),
        ...(adminTokenProvider ? { tokenProvider: adminTokenProvider } : {}),
      });
      sendJson(
        req,
        res,
        200,
        {
          ok: true,
          totals: stats.totals,
          byCurrency: stats.byCurrency,
          byFormat: stats.byFormat,
          byMonth: stats.byMonth,
          topUsers: stats.topUsers,
          costSummary: {
            totalMonthlyCost: costs.totalMonthlyCost,
            totalsByCurrency: costs.totalsByCurrency,
            hasMixedCurrencies: costs.hasMixedCurrencies,
            currency: costs.currency,
            mode: costs.mode,
            generatedAt: costs.generatedAt,
          },
        },
        { corsHeaders, extraHeaders: adminNoIndexHeaders }
      );
      return true;
    }

    if (req.method === 'GET' && pathname === '/api/admin/costs') {
      const admin = await requireAdmin(req, res, corsHeaders, 'costs:read');
      if (!admin) return true;
      const [{ users, tournamentsByUser, membersByUser }, admins, customServices] = await Promise.all([
        typeof store.listAllUsersDataForAdmin === 'function'
          ? store.listAllUsersDataForAdmin()
          : { users: [], tournamentsByUser: new Map(), membersByUser: new Map() },
        readCombinedAdminList(),
        typeof store.listAdminServices === 'function' ? store.listAdminServices() : [],
      ]);
      const stats = computeGlobalAdminStats({ users, tournamentsByUser, membersByUser, admins });
      const costs = await aggregateServiceCosts({
        env,
        globalTotals: stats.totals,
        customServices,
        ...(adminFetchImpl ? { fetchImpl: adminFetchImpl } : {}),
        ...(adminTokenProvider ? { tokenProvider: adminTokenProvider } : {}),
      });
      sendJson(req, res, 200, { ok: true, ...costs }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
      return true;
    }

    if (pathname === '/api/admin/services') {
      if (req.method === 'GET') {
        const admin = await requireAdmin(req, res, corsHeaders, 'costs:read');
        if (!admin) return true;
        const services = typeof store.listAdminServices === 'function' ? await store.listAdminServices() : [];
        sendJson(req, res, 200, { ok: true, services }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
        return true;
      }
      if (req.method === 'POST') {
        const admin = await requireAdmin(req, res, corsHeaders, 'admins:manage');
        if (!admin) return true;
        if (!isJsonContentType(req)) {
          sendJson(req, res, 415, { ok: false, error: 'Content-Type debe ser application/json' }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
          return true;
        }
        let body;
        try {
          body = await readJsonBody(req);
        } catch (err) {
          sendJson(req, res, err.statusCode || 400, { ok: false, error: err.message }, {
            corsHeaders,
            extraHeaders: { ...adminNoIndexHeaders, ...(err.statusCode === 413 ? { Connection: 'close' } : {}) },
          });
          return true;
        }
        if (typeof store.upsertAdminService !== 'function') {
          sendJson(req, res, 501, { ok: false, error: 'No soportado en este backend' }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
          return true;
        }
        const validationErr = validateAdminServicePayload(body);
        if (validationErr) {
          sendJson(req, res, 400, { ok: false, error: validationErr }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
          return true;
        }
        try {
          const hasRawId = body.id !== undefined && body.id !== null && String(body.id).trim() !== '';
          const requestedId = hasRawId ? String(body.id).replace(/[^a-zA-Z0-9_-]/g, '') : '';
          if (hasRawId && !requestedId) {
            sendJson(req, res, 400, { ok: false, error: 'ID de servicio inválido' }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
            return true;
          }
          const prev = requestedId && typeof store.listAdminServices === 'function'
            ? (await store.listAdminServices()).find((s) => s.id === requestedId) || null
            : null;
          const existing = Boolean(prev);
          const normalizedCurrency =
            body.currency === undefined || body.currency === null || String(body.currency).trim() === ''
              ? String(prev?.currency || 'USD').trim().toUpperCase()
              : String(body.currency).trim().toUpperCase();
          const service = await store.upsertAdminService({
            ...(prev || {}),
            ...body,
            ...(requestedId ? { id: requestedId } : {}),
            currency: normalizedCurrency,
            updatedBy: admin.email,
          });
          await auditLog(existing ? 'service.updated' : 'service.added', admin, service.name, {
            id: service.id,
            monthlyCostUsd: service.monthlyCostUsd,
            currency: service.currency || normalizedCurrency,
          });
          sendJson(req, res, existing ? 200 : 201, { ok: true, service }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
        } catch (err) {
          sendJson(req, res, 400, { ok: false, error: err.message }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
        }
        return true;
      }
    }

    const adminServiceMatch = pathname.match(/^\/api\/admin\/services\/([^/]+)$/);
    if (adminServiceMatch && req.method === 'PUT') {
      const admin = await requireAdmin(req, res, corsHeaders, 'admins:manage');
      if (!admin) return true;
      if (!isJsonContentType(req)) {
        sendJson(req, res, 415, { ok: false, error: 'Content-Type debe ser application/json' }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
        return true;
      }
      let body;
      try {
        body = await readJsonBody(req);
      } catch (err) {
        sendJson(req, res, err.statusCode || 400, { ok: false, error: err.message }, {
          corsHeaders,
          extraHeaders: { ...adminNoIndexHeaders, ...(err.statusCode === 413 ? { Connection: 'close' } : {}) },
        });
        return true;
      }
      if (typeof store.upsertAdminService !== 'function') {
        sendJson(req, res, 501, { ok: false, error: 'No soportado en este backend' }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
        return true;
      }
      const id = String(adminServiceMatch[1] || '').replace(/[^a-zA-Z0-9_-]/g, '');
      const currentServices = typeof store.listAdminServices === 'function' ? await store.listAdminServices() : [];
      const prev = currentServices.find((s) => s.id === id);
      if (!prev) {
        sendJson(req, res, 404, { ok: false, error: 'Servicio no encontrado' }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
        return true;
      }
      const validationErr = validateAdminServicePayload(body);
      if (validationErr) {
        sendJson(req, res, 400, { ok: false, error: validationErr }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
        return true;
      }
      try {
        const normalizedCurrency =
          body.currency === undefined || body.currency === null || String(body.currency).trim() === ''
            ? String(prev.currency || 'USD').trim().toUpperCase()
            : String(body.currency).trim().toUpperCase();
        const service = await store.upsertAdminService({
          ...prev,
          ...body,
          id,
          currency: normalizedCurrency,
          updatedBy: admin.email,
        });
        await auditLog('service.updated', admin, service.name, {
          id: service.id,
          monthlyCostUsd: service.monthlyCostUsd,
          currency: service.currency || normalizedCurrency,
        });
        sendJson(req, res, 200, { ok: true, service }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
      } catch (err) {
        sendJson(req, res, 400, { ok: false, error: err.message }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
      }
      return true;
    }

    if (req.method === 'DELETE' && adminServiceMatch) {
      const admin = await requireAdmin(req, res, corsHeaders, 'admins:manage');
      if (!admin) return true;
      const id = adminServiceMatch[1];
      const deleted = typeof store.removeAdminService === 'function' ? await store.removeAdminService(id) : false;
      if (!deleted) {
        sendJson(req, res, 404, { ok: false, error: 'Servicio no encontrado' }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
        return true;
      }
      await auditLog('service.removed', admin, id);
      sendJson(req, res, 200, { ok: true }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
      return true;
    }

    if (req.method === 'GET' && pathname === '/api/admin/users') {
      const admin = await requireAdmin(req, res, corsHeaders, 'users:read');
      if (!admin) return true;
      const [{ users, tournamentsByUser, membersByUser }, admins] = await Promise.all([
        typeof store.listAllUsersDataForAdmin === 'function'
          ? store.listAllUsersDataForAdmin()
          : { users: [], tournamentsByUser: new Map(), membersByUser: new Map() },
        readCombinedAdminList(),
      ]);
      const stats = computeGlobalAdminStats({ users, tournamentsByUser, membersByUser, admins });
      const q = String(url.searchParams.get('q') || '').trim().toLowerCase();
      const tier = String(url.searchParams.get('tier') || '').trim().toLowerCase();
      let list = stats.users;
      if (q) {
        list = list.filter((u) =>
          `${u.email} ${u.displayName} ${u.uid}`.toLowerCase().includes(q)
        );
      }
      if (tier && tier !== 'all') {
        list = list.filter((u) => (u.adminMeta?.planTier || u.suggestedPlan?.tier) === tier);
      }
      sendJson(req, res, 200, { ok: true, users: list, totals: stats.totals }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
      return true;
    }

    const adminUserMatch = pathname.match(/^\/api\/admin\/users\/([^/]+)$/);
    if (adminUserMatch) {
      const targetUid = adminUserMatch[1];
      if (req.method === 'GET') {
        const admin = await requireAdmin(req, res, corsHeaders, 'users:read');
        if (!admin) return true;
        const { users, tournamentsByUser, membersByUser } =
          typeof store.listAllUsersDataForAdmin === 'function'
            ? await store.listAllUsersDataForAdmin()
            : { users: [], tournamentsByUser: new Map(), membersByUser: new Map() };
        const userRec = users.find((u) => u.uid === targetUid);
        if (!userRec) {
          sendJson(req, res, 404, { ok: false, error: 'Usuario no encontrado' }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
          return true;
        }
        const tournaments = tournamentsByUser.get(targetUid) || [];
        const members = membersByUser.get(targetUid) || [];
        const summary = computeUserConsumption(userRec, tournaments, members);
        const recentTournaments = [...tournaments]
          .sort((a, b) => String(b.playedAt || '').localeCompare(String(a.playedAt || '')))
          .slice(0, 25)
          .map((t) => {
            const st = extractTournamentStats(t);
            return {
              id: t.id,
              name: t.name || 'Torneo',
              playedAt: t.playedAt || '',
              format: t.format || 'commander',
              currency: t.currency || 'eur',
              players: st.players,
              totalRevenue: st.revenue,
              totalCost: st.cost,
              netProfit: st.netProfit,
              prizeMarket: st.prizeMarket,
              prizeCost: st.prizeCost,
            };
          });
        sendJson(
          req,
          res,
          200,
          { ok: true, user: summary, members, recentTournaments },
          { corsHeaders, extraHeaders: adminNoIndexHeaders }
        );
        return true;
      }
      if (req.method === 'PATCH') {
        const admin = await requireAdmin(req, res, corsHeaders, 'users:manage');
        if (!admin) return true;
        if (!isJsonContentType(req)) {
          sendJson(req, res, 415, { ok: false, error: 'Content-Type debe ser application/json' }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
          return true;
        }
        let body;
        try {
          body = await readJsonBody(req);
        } catch (err) {
          sendJson(req, res, err.statusCode || 400, { ok: false, error: err.message }, {
            corsHeaders,
            extraHeaders: { ...adminNoIndexHeaders, ...(err.statusCode === 413 ? { Connection: 'close' } : {}) },
          });
          return true;
        }
        if (typeof store.updateUserAdminMeta !== 'function') {
          sendJson(req, res, 501, { ok: false, error: 'No soportado en este backend' }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
          return true;
        }
        if ('planTier' in body && body.planTier !== null && body.planTier !== '' && !PLAN_TIERS.includes(String(body.planTier))) {
          sendJson(req, res, 400, { ok: false, error: `Plan inválido. Valores permitidos: ${PLAN_TIERS.join(', ')}` }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
          return true;
        }
        if ('status' in body && !ACCOUNT_STATUSES.includes(String(body.status))) {
          sendJson(req, res, 400, { ok: false, error: `Estado inválido. Valores permitidos: ${ACCOUNT_STATUSES.join(', ')}` }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
          return true;
        }
        try {
          const adminMeta = await store.updateUserAdminMeta(targetUid, body, admin.email);
          await auditLog('user.meta_updated', admin, targetUid, {
            planTier: adminMeta.planTier ?? null,
            status: adminMeta.status || 'active',
          });
          sendJson(req, res, 200, { ok: true, adminMeta }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
        } catch (err) {
          sendJson(req, res, 400, { ok: false, error: err.message }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
        }
        return true;
      }
    }

    if (pathname === '/api/admin/iam') {
      if (req.method === 'GET') {
        const admin = await requireAdmin(req, res, corsHeaders, 'admins:manage');
        if (!admin) return true;
        const admins = await readCombinedAdminList();
        sendJson(req, res, 200, { ok: true, admins }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
        return true;
      }
      if (req.method === 'POST') {
        const admin = await requireAdmin(req, res, corsHeaders, 'admins:manage');
        if (!admin) return true;
        if (!isJsonContentType(req)) {
          sendJson(req, res, 415, { ok: false, error: 'Content-Type debe ser application/json' }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
          return true;
        }
        let body;
        try {
          body = await readJsonBody(req);
        } catch (err) {
          sendJson(req, res, err.statusCode || 400, { ok: false, error: err.message }, {
            corsHeaders,
            extraHeaders: { ...adminNoIndexHeaders, ...(err.statusCode === 413 ? { Connection: 'close' } : {}) },
          });
          return true;
        }
        const email = normalizeEmail(body.email);
        if (!isValidEmail(email)) {
          sendJson(req, res, 400, { ok: false, error: 'Introduce un email de Google válido' }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
          return true;
        }
        if (ownerEmails.has(email)) {
          sendJson(req, res, 409, { ok: false, error: 'Este email ya es propietario por configuración de entorno' }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
          return true;
        }
        const role = body.role === undefined || body.role === null || body.role === '' ? 'viewer' : String(body.role);
        if (!ADMIN_ROLES.includes(role)) {
          sendJson(req, res, 400, { ok: false, error: `Rol de administrador inválido. Valores permitidos: ${ADMIN_ROLES.join(', ')}` }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
          return true;
        }
        const currentAdmins = await readCombinedAdminList();
        const existingTarget = currentAdmins.find((a) => a.email === email);
        const ownersCount = currentAdmins.filter((a) => a.role === 'owner' && a.active !== false).length;
        if (existingTarget && existingTarget.role === 'owner' && role !== 'owner' && ownersCount <= 1) {
          sendJson(req, res, 400, { ok: false, error: 'Debe existir al menos un propietario activo' }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
          return true;
        }
        const created = await store.upsertAdminUser({
          email,
          role,
          displayName: String(body.displayName || '').trim().slice(0, 100),
          addedBy: admin.email,
        });
        await auditLog(existingTarget ? 'admin.updated' : 'admin.added', admin, email, existingTarget ? { from: existingTarget.role, to: role } : { role });
        sendJson(req, res, existingTarget ? 200 : 201, { ok: true, admin: created }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
        return true;
      }
    }

    const adminIamMatch = pathname.match(/^\/api\/admin\/iam\/([^/]+)$/);
    if (adminIamMatch) {
      const targetId = adminIamMatch[1];
      const admin = await requireAdmin(req, res, corsHeaders, 'admins:manage');
      if (!admin) return true;
      const currentAdmins = await readCombinedAdminList();
      const target = currentAdmins.find(
        (a) => a.id === targetId || a.email === normalizeEmail(targetId)
      );
      if (!target) {
        sendJson(req, res, 404, { ok: false, error: 'Administrador no encontrado' }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
        return true;
      }
      if (target.protected || target.source === 'env') {
        sendJson(req, res, 400, { ok: false, error: 'Los propietarios definidos por entorno están protegidos' }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
        return true;
      }
      const ownersCount = currentAdmins.filter((a) => a.role === 'owner' && a.active !== false).length;

      if (req.method === 'PATCH') {
        if (!isJsonContentType(req)) {
          sendJson(req, res, 415, { ok: false, error: 'Content-Type debe ser application/json' }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
          return true;
        }
        let body;
        try {
          body = await readJsonBody(req);
        } catch (err) {
          sendJson(req, res, err.statusCode || 400, { ok: false, error: err.message }, {
            corsHeaders,
            extraHeaders: { ...adminNoIndexHeaders, ...(err.statusCode === 413 ? { Connection: 'close' } : {}) },
          });
          return true;
        }
        const nextRole = String(body.role || '');
        if (!ADMIN_ROLES.includes(nextRole)) {
          sendJson(req, res, 400, { ok: false, error: 'Rol de administrador inválido' }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
          return true;
        }
        if (target.role === 'owner' && nextRole !== 'owner' && ownersCount <= 1) {
          sendJson(req, res, 400, { ok: false, error: 'Debe existir al menos un propietario activo' }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
          return true;
        }
        const updated = await store.upsertAdminUser({
          email: target.email,
          role: nextRole,
          displayName: body.displayName ?? target.displayName,
          addedBy: target.addedBy || admin.email,
        });
        await auditLog('admin.updated', admin, target.email, { from: target.role, to: nextRole });
        sendJson(req, res, 200, { ok: true, admin: updated }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
        return true;
      }

      if (req.method === 'DELETE') {
        if (target.role === 'owner' && ownersCount <= 1) {
          sendJson(req, res, 400, { ok: false, error: 'No puedes eliminar al último propietario activo' }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
          return true;
        }
        const deleted = await store.removeAdminUser(target.id);
        if (!deleted) {
          sendJson(req, res, 404, { ok: false, error: 'Administrador no encontrado' }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
          return true;
        }
        await auditLog('admin.removed', admin, target.email, { previousRole: target.role });
        sendJson(req, res, 200, { ok: true }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
        return true;
      }
    }

    if (req.method === 'GET' && pathname === '/api/admin/verifications') {
      const admin = await requireAdmin(req, res, corsHeaders, 'users:read');
      if (!admin) return true;
      if (typeof store.listStoreVerificationRequests !== 'function') {
        sendJson(req, res, 200, { ok: true, requests: [] }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
        return true;
      }
      const status = String(url.searchParams.get('status') || 'all').trim().toLowerCase();
      const limit = Math.min(200, Math.max(1, Math.trunc(Number(url.searchParams.get('limit')) || 100)));
      const requests = await store.listStoreVerificationRequests({ status, limit });
      sendJson(req, res, 200, { ok: true, requests }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
      return true;
    }

    const verifDecisionMatch = pathname.match(/^\/api\/admin\/verifications\/([^/]+)\/decision$/);
    if (req.method === 'POST' && verifDecisionMatch) {
      const admin = await requireAdmin(req, res, corsHeaders, 'users:manage');
      if (!admin) return true;
      if (typeof store.decideStoreVerificationRequest !== 'function') {
        sendJson(req, res, 501, { ok: false, error: 'Verificaciones no soportadas en este backend' }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
        return true;
      }
      if (!isJsonContentType(req)) {
        sendJson(req, res, 415, { ok: false, error: 'Content-Type debe ser application/json' }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
        return true;
      }
      let body;
      try {
        body = await readJsonBody(req);
      } catch (err) {
        sendJson(req, res, err.statusCode || 400, { ok: false, error: err.message }, {
          corsHeaders,
          extraHeaders: { ...adminNoIndexHeaders, ...(err.statusCode === 413 ? { Connection: 'close' } : {}) },
        });
        return true;
      }
      try {
        const result = await store.decideStoreVerificationRequest(verifDecisionMatch[1], {
          decision: body.decision,
          reason: body.reason || '',
          actorEmail: admin.email,
        });
        await auditLog(
          body.decision === 'approve' ? 'store.verification_approved' : 'store.verification_rejected',
          admin,
          result.store?.name || result.request?.storeId || verifDecisionMatch[1],
          {
            requestId: result.request?.id,
            storeId: result.request?.storeId,
            method: result.request?.method,
            ...(body.reason ? { reason: String(body.reason).slice(0, 200) } : {}),
          }
        );
        sendJson(req, res, 200, { ok: true, ...result }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
      } catch (err) {
        sendJson(req, res, err.statusCode || 400, { ok: false, error: err.message }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
      }
      return true;
    }

    if (req.method === 'GET' && pathname === '/api/admin/audit') {
      const admin = await requireAdmin(req, res, corsHeaders, 'audit:read');
      if (!admin) return true;
      const limit = Math.min(300, Math.max(1, Math.trunc(Number(url.searchParams.get('limit')) || 100)));
      const logs = typeof store.listAdminAuditLogs === 'function' ? await store.listAdminAuditLogs({ limit }) : [];
      sendJson(req, res, 200, { ok: true, logs }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
      return true;
    }

    sendJson(req, res, 404, { ok: false, error: 'Endpoint de administración no encontrado' }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
    return true;
  }

  return {
    id: 'admin',
    apiPrefix: '/api/admin/',
    handles,
    handle,
    readCombinedAdminList,
  };
}
