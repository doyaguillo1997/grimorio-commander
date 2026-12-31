import { getPermissionsForRole, normalizeEmail } from '../lib/admin-metrics.mjs';
import { defaultOrgIdForUser } from '../db/firestore/collections.mjs';

/**
 * Declarative manifest for the 3 independent portals in TopCut's modular monolith.
 * Each portal owns its UI prefix, API prefix, auth guard, and role namespace so any
 * portal can later be extracted to its own Cloud Run service without changing callers.
 */
export const PORTAL_MANIFEST = Object.freeze({
  store: Object.freeze({
    id: 'store',
    uiPath: '/',
    apiPrefixes: Object.freeze([
      '/api/tournaments',
      '/api/insights',
      '/api/profile',
      '/api/account/',
      '/api/store/',
      '/api/salt-scores',
      '/api/meta-staples',
    ]),
    status: 'active',
    authMode: 'firebase-user',
    registrationAllowed: true,
  }),
  admin: Object.freeze({
    id: 'admin',
    uiPath: '/admin',
    apiPrefixes: Object.freeze(['/api/admin/']),
    status: 'active',
    authMode: 'google-allowlist-only',
    registrationAllowed: false,
  }),
  player: Object.freeze({
    id: 'player',
    uiPath: '/play',
    apiPrefixes: Object.freeze(['/api/player/']),
    status: 'preview',
    authMode: 'google-allowlist-only',
    registrationAllowed: false,
  }),
});

/**
 * Classifies an incoming request path into its owning portal module.
 */
export function detectPortalFromPath(pathname = '/') {
  const p = String(pathname || '/');
  if (p === '/admin' || p.startsWith('/admin/') || p === '/api/admin' || p.startsWith('/api/admin/')) {
    return 'admin';
  }
  if (
    p === '/play' ||
    p.startsWith('/play/') ||
    p === '/player' ||
    p.startsWith('/player/') ||
    p === '/api/player' ||
    p.startsWith('/api/player/')
  ) {
    return 'player';
  }
  if (
    p === '/' ||
    p === '/index.html' ||
    p === '/store' ||
    p.startsWith('/store/') ||
    p === '/api/tournaments' ||
    p.startsWith('/api/tournaments/') ||
    p === '/api/insights' ||
    p === '/api/profile' ||
    p === '/api/account' ||
    p.startsWith('/api/account/') ||
    p === '/api/store' ||
    p.startsWith('/api/store/') ||
    p === '/api/salt-scores' ||
    p === '/api/meta-staples'
  ) {
    return 'store';
  }
  return 'shared';
}

/**
 * Resolves the effective authorization context for a single identity strictly inside
 * one portal. The same Google email can operate simultaneously as:
 *   - Store user (scoped strictly to its own or invited workspace) on /
 *   - Player (participant role, isolated from store/admin) on /play
 *   - Admin (allowlist-only, verified Google login, no self-registration) on /admin
 * Privileges never bleed across portals.
 */
export function resolvePortalRole({
  portal,
  user = null,
  isAdminRecord = false,
  adminRole = null,
  isOwnerEmail = false,
  workspaceRole = 'owner',
} = {}) {
  const target = String(portal || '');

  if (target === 'admin') {
    if (!user || !user.email || !user.emailVerified) return null;
    if (user.signInProvider !== 'google.com') return null;
    if (isOwnerEmail) {
      return {
        portal: 'admin',
        role: 'owner',
        source: 'env',
        protected: true,
        isAdminContext: true,
        isStoreContext: false,
        isPlayerContext: false,
        permissions: getPermissionsForRole('owner'),
      };
    }
    if (isAdminRecord) {
      const normalizedRole = ['owner', 'admin', 'viewer'].includes(String(adminRole))
        ? String(adminRole)
        : 'viewer';
      return {
        portal: 'admin',
        role: normalizedRole,
        source: 'firestore',
        protected: false,
        isAdminContext: true,
        isStoreContext: false,
        isPlayerContext: false,
        permissions: getPermissionsForRole(normalizedRole),
      };
    }
    return null;
  }

  if (target === 'store') {
    if (!user || !user.uid) return null;
    const role = ['owner', 'editor', 'viewer'].includes(String(workspaceRole))
      ? String(workspaceRole)
      : 'viewer';
    return {
      portal: 'store',
      role,
      isAdminContext: false,
      isStoreContext: true,
      isPlayerContext: false,
      canManageAdmins: false,
    };
  }

  if (target === 'player') {
    if (!user || !user.uid) return null;
    return {
      portal: 'player',
      role: 'player',
      isAdminContext: false,
      isStoreContext: false,
      isPlayerContext: true,
      canManageAdmins: false,
    };
  }

  return null;
}

/**
 * Builds reusable portal-scoped authentication & authorization guards backed by
 * an injected store adapter. Keeps each portal strictly isolated.
 */
export function createPortalAuthGuards({
  store,
  authRequired,
  allowEmailPasswordAuth = false,
  ownerEmails,
  playerAllowedEmails = new Set(),
  workspaceRoles,
  adminRoles,
  sendJson,
  extractBearerToken,
  auditLog,
  adminNoIndexHeaders,
  playerNoIndexHeaders = { 'X-Robots-Tag': 'noindex, nofollow' },
}) {
  async function requireUser(req, res, corsHeaders, { extraHeaders = {} } = {}) {
    if (!authRequired) return { uid: 'local', email: '', emailVerified: false, displayName: 'Local', photoURL: '' };
    const token = extractBearerToken(req);
    if (!token) {
      sendJson(req, res, 401, { ok: false, error: 'Inicia sesión para continuar' }, { corsHeaders, extraHeaders });
      return null;
    }
    try {
      const decoded = await store.verifyIdToken(token);
      if (!decoded || !decoded.uid) {
        sendJson(req, res, 401, { ok: false, error: 'Sesión inválida o caducada' }, { corsHeaders, extraHeaders });
        return null;
      }
      return {
        uid: String(decoded.uid),
        email: normalizeEmail(decoded.email || ''),
        emailVerified: decoded.email_verified === true,
        displayName: decoded.name || '',
        photoURL: typeof decoded.picture === 'string' ? decoded.picture : '',
        signInProvider: String(decoded.firebase?.sign_in_provider || ''),
      };
    } catch {
      sendJson(req, res, 401, { ok: false, error: 'Sesión inválida o caducada' }, { corsHeaders, extraHeaders });
      return null;
    }
  }

  async function requireStoreUser(req, res, corsHeaders, opts = {}) {
    const user = await requireUser(req, res, corsHeaders, opts);
    if (!user) return null;
    if (authRequired && !allowEmailPasswordAuth && user.signInProvider !== 'google.com') {
      sendJson(
        req,
        res,
        403,
        {
          ok: false,
          code: 'google_signin_required',
          error: 'Actualmente el acceso solo está disponible con cuenta de Google.',
        },
        { corsHeaders, extraHeaders: opts.extraHeaders || {} }
      );
      return null;
    }
    return user;
  }

  async function ensureAccountNotSuspended(req, res, targetUid, corsHeaders) {
    if (!authRequired || typeof store.getUserAdminStatus !== 'function') return true;
    const status = await store.getUserAdminStatus(targetUid);
    if (status === 'suspended') {
      sendJson(
        req,
        res,
        403,
        { ok: false, error: 'Esta cuenta está suspendida temporalmente.' },
        { corsHeaders }
      );
      return false;
    }
    return true;
  }

  async function resolveWorkspaceAccess(req, res, user, corsHeaders, { requiredAccess = 'read' } = {}) {
    const ownOrgId = defaultOrgIdForUser(user.uid);
    const requested = String(req.headers['x-organization-id'] || '').trim();
    if (!requested || requested === ownOrgId) {
      const portalContext = resolvePortalRole({ portal: 'store', user, workspaceRole: 'owner' });
      if (!portalContext) {
        sendJson(req, res, 401, { ok: false, error: 'Inicia sesión para continuar' }, { corsHeaders });
        return null;
      }
      return {
        organizationId: ownOrgId,
        ownerUid: user.uid,
        role: portalContext.role,
        isShared: false,
        portalContext,
      };
    }
    if (!authRequired || typeof store.getOrganizationAccess !== 'function') {
      sendJson(req, res, 403, { ok: false, error: 'Acceso a organización compartida no disponible' }, { corsHeaders });
      return null;
    }
    if (!user.email || !user.emailVerified) {
      sendJson(
        req,
        res,
        403,
        { ok: false, error: 'Verifica tu correo de Google para acceder a organizaciones compartidas' },
        { corsHeaders }
      );
      return null;
    }
    const access = await store.getOrganizationAccess({
      organizationId: requested,
      uid: user.uid,
      email: user.email,
      emailVerified: user.emailVerified,
      displayName: user.displayName,
    });
    if (!access) {
      sendJson(req, res, 403, { ok: false, error: 'No tienes acceso a esta organización' }, { corsHeaders });
      return null;
    }
    const role = workspaceRoles.includes(String(access.role)) ? String(access.role) : 'viewer';
    if (requiredAccess === 'manage' && role !== 'owner') {
      sendJson(
        req,
        res,
        403,
        { ok: false, error: 'Solo el propietario puede gestionar miembros de esta organización' },
        { corsHeaders }
      );
      return null;
    }
    if (requiredAccess === 'write' && role !== 'owner' && role !== 'editor') {
      sendJson(
        req,
        res,
        403,
        { ok: false, error: 'Tu acceso en esta organización es de solo lectura' },
        { corsHeaders }
      );
      return null;
    }
    const portalContext = resolvePortalRole({ portal: 'store', user, workspaceRole: role });
    if (!portalContext) {
      sendJson(req, res, 401, { ok: false, error: 'Inicia sesión para continuar' }, { corsHeaders });
      return null;
    }
    return {
      organizationId: access.organizationId || requested,
      ownerUid: access.ownerUid || '',
      role: portalContext.role,
      isShared: !access.isOwn,
      portalContext,
    };
  }

  async function resolveAdminIdentity(user) {
    if (!user || !user.email || !user.emailVerified) return null;
    const isOwnerEmail = ownerEmails.has(user.email);
    if (isOwnerEmail) {
      const ctx = resolvePortalRole({ portal: 'admin', user, isOwnerEmail: true });
      if (!ctx) return null;
      return {
        uid: user.uid,
        email: user.email,
        displayName: user.displayName || user.email,
        ...ctx,
      };
    }
    if (typeof store.getAdminUserByEmail === 'function') {
      const record = await store.getAdminUserByEmail(user.email);
      if (record && record.active !== false) {
        const role = adminRoles.includes(String(record.role)) ? String(record.role) : 'viewer';
        const ctx = resolvePortalRole({
          portal: 'admin',
          user,
          isAdminRecord: true,
          adminRole: role,
        });
        if (!ctx) return null;
        return {
          uid: user.uid,
          email: user.email,
          displayName: record.displayName || user.displayName || user.email,
          ...ctx,
        };
      }
    }
    return null;
  }

  async function requireAdmin(req, res, corsHeaders, permission = null) {
    const user = await requireUser(req, res, corsHeaders, { extraHeaders: adminNoIndexHeaders });
    if (!user) return null;
    if (user.signInProvider !== 'google.com') {
      await auditLog('admin.login_denied', { email: user.email || user.uid, role: 'non-google' }, '/admin', {
        reason: 'non_google_provider',
        provider: user.signInProvider || 'missing',
      });
      sendJson(
        req,
        res,
        403,
        { ok: false, code: 'non_google_provider', error: 'El portal de administración requiere iniciar sesión con una cuenta de Google.' },
        { corsHeaders, extraHeaders: adminNoIndexHeaders }
      );
      return null;
    }
    if (!user.email || !user.emailVerified) {
      await auditLog('admin.login_denied', { email: user.email || user.uid, role: 'unverified' }, '/admin', {
        reason: 'email_not_verified',
      });
      sendJson(
        req,
        res,
        403,
        { ok: false, code: 'email_not_verified', error: 'Se requiere una cuenta de Google con correo verificado para acceder a /admin.' },
        { corsHeaders, extraHeaders: adminNoIndexHeaders }
      );
      return null;
    }
    const admin = await resolveAdminIdentity(user);
    if (!admin) {
      let cleanup = null;
      let deletedOrphanAuthUser = false;
      if (typeof store.deleteOrphanAuthUserIfNoAppData === 'function') {
        cleanup = await store.deleteOrphanAuthUserIfNoAppData(user.uid, { email: user.email }).catch((err) => ({
          deleted: false,
          reason: err?.code || err?.message || 'delete_failed',
        }));
        deletedOrphanAuthUser = Boolean(cleanup?.deleted);
      }
      const skipAuditReasons = new Set([
        'has_app_data',
        'has_shared_workspace_access',
        'existing_auth_account',
      ]);
      await auditLog('admin.login_denied', { email: user.email, role: 'none' }, '/admin', {
        reason: 'not_in_allowlist',
        ...(deletedOrphanAuthUser ? { deletedOrphanAuthUser: true } : {}),
        ...(cleanup && !cleanup.deleted && cleanup.reason && !skipAuditReasons.has(cleanup.reason)
          ? { orphanCleanupReason: String(cleanup.reason).slice(0, 120) }
          : {}),
      });
      sendJson(
        req,
        res,
        403,
        { ok: false, code: 'not_in_allowlist', error: 'No tienes permisos de administrador. El acceso es solo por invitación.' },
        { corsHeaders, extraHeaders: adminNoIndexHeaders }
      );
      return null;
    }
    if (permission && !admin.permissions.includes(permission)) {
      sendJson(
        req,
        res,
        403,
        { ok: false, error: 'Tu rol de administrador no tiene permiso para esta acción.' },
        { corsHeaders, extraHeaders: adminNoIndexHeaders }
      );
      return null;
    }
    return admin;
  }

  async function resolvePlayerPreviewIdentity(user) {
    if (!user || !user.email || !user.emailVerified || user.signInProvider !== 'google.com') {
      return null;
    }
    let allowed = playerAllowedEmails.has(user.email) || ownerEmails.has(user.email);
    if (!allowed && typeof store.getAdminUserByEmail === 'function') {
      const record = await store.getAdminUserByEmail(user.email);
      if (record && record.active !== false && String(record.role) === 'owner') {
        allowed = true;
      }
    }
    if (!allowed) return null;
    const ctx = resolvePortalRole({ portal: 'player', user });
    if (!ctx) return null;
    return {
      uid: user.uid,
      email: user.email,
      displayName: user.displayName || user.email,
      photoURL: user.photoURL || '',
      ...ctx,
    };
  }

  async function requirePlayer(req, res, corsHeaders) {
    const user = await requireUser(req, res, corsHeaders, { extraHeaders: playerNoIndexHeaders });
    if (!user) return null;
    if (user.signInProvider !== 'google.com') {
      await auditLog('player.login_denied', { email: user.email || user.uid, role: 'non-google' }, '/play', {
        reason: 'non_google_provider',
        provider: user.signInProvider || 'missing',
      });
      sendJson(
        req,
        res,
        403,
        {
          ok: false,
          module: 'player',
          code: 'non_google_provider',
          error: 'El portal de jugadores requiere iniciar sesión con una cuenta de Google.',
        },
        { corsHeaders, extraHeaders: playerNoIndexHeaders }
      );
      return null;
    }
    if (!user.email || !user.emailVerified) {
      await auditLog('player.login_denied', { email: user.email || user.uid, role: 'unverified' }, '/play', {
        reason: 'email_not_verified',
      });
      sendJson(
        req,
        res,
        403,
        {
          ok: false,
          module: 'player',
          code: 'email_not_verified',
          error: 'Se requiere una cuenta de Google con correo verificado para acceder a /play.',
        },
        { corsHeaders, extraHeaders: playerNoIndexHeaders }
      );
      return null;
    }
    const player = await resolvePlayerPreviewIdentity(user);
    if (!player) {
      let cleanup = null;
      let deletedOrphanAuthUser = false;
      if (typeof store.deleteOrphanAuthUserIfNoAppData === 'function') {
        cleanup = await store.deleteOrphanAuthUserIfNoAppData(user.uid, { email: user.email }).catch((err) => ({
          deleted: false,
          reason: err?.code || err?.message || 'delete_failed',
        }));
        deletedOrphanAuthUser = Boolean(cleanup?.deleted);
      }
      const skipAuditReasons = new Set([
        'has_app_data',
        'has_shared_workspace_access',
        'existing_auth_account',
      ]);
      await auditLog('player.login_denied', { email: user.email, role: 'none' }, '/play', {
        reason: 'not_in_allowlist',
        ...(deletedOrphanAuthUser ? { deletedOrphanAuthUser: true } : {}),
        ...(cleanup && !cleanup.deleted && cleanup.reason && !skipAuditReasons.has(cleanup.reason)
          ? { orphanCleanupReason: String(cleanup.reason).slice(0, 120) }
          : {}),
      });
      sendJson(
        req,
        res,
        403,
        {
          ok: false,
          module: 'player',
          code: 'not_in_allowlist',
          error: 'No tienes permisos para acceder al portal de jugadores. Acceso en vista previa privada.',
        },
        { corsHeaders, extraHeaders: playerNoIndexHeaders }
      );
      return null;
    }
    return player;
  }

  return {
    requireUser,
    requireStoreUser,
    ensureAccountNotSuspended,
    resolveWorkspaceAccess,
    resolveAdminIdentity,
    requireAdmin,
    resolvePlayerPreviewIdentity,
    requirePlayer,
  };
}
