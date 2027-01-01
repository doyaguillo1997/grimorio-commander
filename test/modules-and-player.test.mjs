import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { spawnSync } from 'node:child_process';
import { createAppServer, parseServiceModules } from '../server.mjs';
import { createScopedAuthClient } from '../public/auth.js';
import {
  PORTAL_MANIFEST,
  detectPortalFromPath,
  resolvePortalRole,
} from '../modules/portal-identity.mjs';
import { createPlayerModule } from '../modules/player.mjs';
import { mergeTournamentForStaff, splitTournamentRecord } from '../lib/tournament-privacy.mjs';
import { defaultOrgIdForUser } from '../db/firestore/collections.mjs';

function createMockMultiPortalStore({ connected = true, adminUsers = {} } = {}) {
  const events = new Map();
  const financials = new Map();
  const profiles = new Map();
  const adminUsersMap = new Map(Object.entries(adminUsers));
  const auditLogs = [];
  const deletedAuthUids = [];
  let seq = 1;

  const tokens = {
    'tok-sysadmin': {
      uid: 'u-sysadmin',
      email: 'owner@company.test',
      email_verified: true,
      name: 'Sysadmin Dual',
      firebase: { sign_in_provider: 'google.com' },
    },
    'tok-alice': {
      uid: 'u-alice',
      email: 'alice@shop.test',
      email_verified: true,
      name: 'Alice Shop',
      firebase: { sign_in_provider: 'google.com' },
    },
    'tok-stranger': {
      uid: 'u-stranger',
      email: 'newbie@gmail.test',
      email_verified: true,
      name: 'New Google',
      firebase: { sign_in_provider: 'google.com' },
    },
    'tok-sysadmin-no-provider': {
      uid: 'u-sysadmin-noprovider',
      email: 'owner@company.test',
      email_verified: true,
      name: 'Sysadmin Missing Provider',
    },
    'tok-sysadmin-password': {
      uid: 'u-sysadmin-pw',
      email: 'owner@company.test',
      email_verified: true,
      name: 'Sysadmin Password',
      firebase: { sign_in_provider: 'password' },
    },
    'tok-sysadmin-unverified': {
      uid: 'u-sysadmin-unverified',
      email: 'owner@company.test',
      email_verified: false,
      name: 'Sysadmin Unverified',
      firebase: { sign_in_provider: 'google.com' },
    },
    'tok-player-allowed': {
      uid: 'u-player-allowed',
      email: 'beta@player.test',
      email_verified: true,
      name: 'Beta Player',
      picture: 'https://lh3.googleusercontent.com/a/beta',
      firebase: { sign_in_provider: 'google.com' },
    },
    'tok-fs-owner': {
      uid: 'u-fs-owner',
      email: 'fsowner@company.test',
      email_verified: true,
      name: 'Firestore Owner',
      firebase: { sign_in_provider: 'google.com' },
    },
    'tok-fs-viewer': {
      uid: 'u-fs-viewer',
      email: 'viewer@company.test',
      email_verified: true,
      name: 'Firestore Viewer',
      firebase: { sign_in_provider: 'google.com' },
    },
  };

  return {
    backend: 'firestore',
    deletedAuthUids,
    auditLogs,
    isConnected: () => connected,
    getDbName: () => 'mock-portal-firestore',
    async connect() {
      return { connected, dbName: 'mock-portal-firestore' };
    },
    async verifyIdToken(token) {
      const user = tokens[token];
      if (!user) throw new Error('Invalid token');
      return user;
    },
    async getUserProfile(uid) {
      return profiles.get(uid) || { uid, preferences: { theme: 'chaos' } };
    },
    async ensurePlayerProfile(uid, { email = '', displayName = '', photoURL = '' } = {}) {
      const prev = profiles.get(`player:${uid}`);
      if (prev) return prev;
      const next = {
        uid,
        email,
        displayName: displayName || 'Jugador',
        photoURL,
        preferredFormat: '',
        city: '',
        activeTournamentId: null,
      };
      profiles.set(`player:${uid}`, next);
      return next;
    },
    async updatePlayerProfile(uid, { displayName, preferredFormat, city } = {}) {
      const cleanName = String(displayName ?? '').trim().slice(0, 80);
      if (!cleanName || /@/.test(cleanName)) {
        const err = new Error('El nombre de jugador no puede estar vacío ni contener un correo');
        err.statusCode = 400;
        throw err;
      }
      const prev = profiles.get(`player:${uid}`) || { uid, preferredFormat: '', city: '', activeTournamentId: null };
      const next = {
        ...prev,
        displayName: cleanName,
        ...(preferredFormat !== undefined ? { preferredFormat: String(preferredFormat || '').trim().toLowerCase() } : {}),
        ...(city !== undefined ? { city: String(city || '').trim().slice(0, 80) } : {}),
      };
      profiles.set(`player:${uid}`, next);
      return next;
    },
    async getUserAdminStatus(uid) {
      return profiles.get(uid)?.adminMeta?.status || 'active';
    },
    async deleteOrphanAuthUserIfNoAppData(uid) {
      const hasData =
        profiles.has(uid) || Array.from(events.values()).some((ev) => ev.createdByUid === uid);
      if (hasData) return { deleted: false, reason: 'has_app_data' };
      deletedAuthUids.push(uid);
      return { deleted: true };
    },
    async upsertUserProfile(uid, patch = {}) {
      const next = { ...(profiles.get(uid) || { uid }), ...patch, uid };
      profiles.set(uid, next);
      return next;
    },
    async listTournaments(_filters = {}, { organizationId } = {}) {
      const out = [];
      for (const ev of events.values()) {
        if (ev.organizationId !== organizationId) continue;
        out.push(mergeTournamentForStaff(ev, financials.get(`${organizationId}/${ev.id}`) || null));
      }
      return out;
    },
    async insertTournament(doc, { organizationId, uid, status = 'draft', ownerMeta } = {}) {
      const orgId = organizationId || defaultOrgIdForUser(uid);
      const id = `t-${seq++}`;
      const { eventDoc, financialDoc } = splitTournamentRecord(doc, {
        tournamentId: id,
        organizationId: orgId,
        createdByUid: uid,
        status,
      });
      events.set(id, { id, ...eventDoc });
      financials.set(`${orgId}/${id}`, { id, ...financialDoc });
      if (!profiles.has(uid)) {
        profiles.set(uid, { uid, email: ownerMeta?.email || '', displayName: ownerMeta?.displayName || '' });
      }
      return mergeTournamentForStaff({ id, ...eventDoc }, financialDoc);
    },
    async deleteTournament(id, { organizationId } = {}) {
      const ev = events.get(id);
      if (!ev || ev.organizationId !== organizationId) return false;
      events.delete(id);
      financials.delete(`${organizationId}/${id}`);
      return true;
    },
    async aggregateOrganizationSummary(_filters = {}, { organizationId } = {}) {
      const count = Array.from(events.values()).filter((ev) => ev.organizationId === organizationId).length;
      return { byFormat: [], byMonth: [], totals: { tournaments: count } };
    },
    async getOrganizationAccess() {
      return null;
    },
    async listOrganizationsForUser() {
      return [];
    },
    async listAdminUsers() {
      return Array.from(adminUsersMap.values());
    },
    async getAdminUserByEmail(email) {
      return adminUsersMap.get(String(email || '').trim().toLowerCase()) || null;
    },
    async appendAdminAuditLog(entry) {
      auditLogs.push(entry);
    },
    async listAdminAuditLogs() {
      return [];
    },
    async listAdminServices() {
      return [];
    },
    async listAllUsersDataForAdmin() {
      return { users: [], tournamentsByUser: new Map(), membersByUser: new Map() };
    },
    async close() {},
  };
}

describe('Modular Portal Architecture & Identity Isolation', () => {
  it('declares all 3 independent portals and classifies request paths accurately', () => {
    assert.deepEqual(Object.keys(PORTAL_MANIFEST).sort(), ['admin', 'player', 'store']);
    assert.equal(PORTAL_MANIFEST.admin.registrationAllowed, false);
    assert.equal(PORTAL_MANIFEST.player.status, 'preview');
    assert.equal(PORTAL_MANIFEST.player.authMode, 'google-allowlist-only');
    assert.equal(PORTAL_MANIFEST.player.registrationAllowed, false);
    assert.equal(PORTAL_MANIFEST.store.status, 'active');

    assert.equal(detectPortalFromPath('/admin'), 'admin');
    assert.equal(detectPortalFromPath('/admin/admin.js'), 'admin');
    assert.equal(detectPortalFromPath('/api/admin'), 'admin');
    assert.equal(detectPortalFromPath('/api/admin/overview'), 'admin');
    assert.equal(detectPortalFromPath('/play'), 'player');
    assert.equal(detectPortalFromPath('/play/play.js'), 'player');
    assert.equal(detectPortalFromPath('/api/player'), 'player');
    assert.equal(detectPortalFromPath('/api/player/status'), 'player');
    assert.equal(detectPortalFromPath('/'), 'store');
    assert.equal(detectPortalFromPath('/api/tournaments'), 'store');
    assert.equal(detectPortalFromPath('/api/tournaments/abc'), 'store');
    assert.equal(detectPortalFromPath('/api/account'), 'store');
    assert.equal(detectPortalFromPath('/api/account/members'), 'store');
    assert.equal(detectPortalFromPath('/api/insights'), 'store');
    assert.equal(detectPortalFromPath('/api/health'), 'shared');
  });

  it('resolves strict non-bleeding roles for the same Google email across all 3 portals', () => {
    const sysadminUser = {
      uid: 'u-sysadmin',
      email: 'owner@company.test',
      emailVerified: true,
      signInProvider: 'google.com',
    };

    const adminCtx = resolvePortalRole({
      portal: 'admin',
      user: sysadminUser,
      isOwnerEmail: true,
    });
    assert.equal(adminCtx.portal, 'admin');
    assert.equal(adminCtx.role, 'owner');
    assert.equal(adminCtx.isAdminContext, true);
    assert.equal(adminCtx.isStoreContext, false);
    assert.equal(adminCtx.isPlayerContext, false);
    assert.ok(adminCtx.permissions.includes('admins:manage'));

    const storeCtx = resolvePortalRole({
      portal: 'store',
      user: sysadminUser,
      isOwnerEmail: true,
      workspaceRole: 'viewer',
    });
    assert.equal(storeCtx.portal, 'store');
    assert.equal(storeCtx.role, 'viewer');
    assert.equal(storeCtx.isAdminContext, false);
    assert.equal(storeCtx.canManageAdmins, false);

    const playerCtx = resolvePortalRole({
      portal: 'player',
      user: sysadminUser,
      isOwnerEmail: true,
    });
    assert.equal(playerCtx.portal, 'player');
    assert.equal(playerCtx.role, 'player');
    assert.equal(playerCtx.isAdminContext, false);
    assert.equal(playerCtx.isStoreContext, false);
    assert.equal(playerCtx.canManageAdmins, false);

    // Non-Google, missing provider, or unverified email rejected in admin portal even if owner email
    assert.equal(
      resolvePortalRole({
        portal: 'admin',
        user: { ...sysadminUser, signInProvider: 'password' },
        isOwnerEmail: true,
      }),
      null
    );
    assert.equal(
      resolvePortalRole({
        portal: 'admin',
        user: { ...sysadminUser, signInProvider: '' },
        isOwnerEmail: true,
      }),
      null
    );
    assert.equal(
      resolvePortalRole({
        portal: 'admin',
        user: { uid: sysadminUser.uid, email: sysadminUser.email, emailVerified: true },
        isOwnerEmail: true,
      }),
      null
    );
    assert.equal(
      resolvePortalRole({
        portal: 'admin',
        user: { ...sysadminUser, emailVerified: false },
        isOwnerEmail: true,
      }),
      null
    );
  });

  it('keeps Dockerfile packaging aligned with ./modules directory', () => {
    const dockerfile = fs.readFileSync('Dockerfile', 'utf8');
    assert.ok(dockerfile.includes('COPY --chown=node:node modules ./modules'));
  });
});

describe('Multi-Portal Runtime, /play Coming-Soon & /api/player/* Contracts', () => {
  let app;
  let store;
  let baseUrl;

  before(async () => {
    store = createMockMultiPortalStore({ connected: true });
    app = await createAppServer({
      store,
      authRequired: true,
      rateLimitMax: 100,
      env: {
        ...process.env,
        ADMIN_OWNER_EMAILS: 'owner@company.test',
        GOOGLE_CLOUD_PROJECT: 'tournament-calc-mtg',
      },
      adminTokenProvider: async () => '',
    });
    await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${app.server.address().port}`;
  });

  after(async () => {
    if (app) await app.close();
  });

  it('reports module statuses on /api/health without leaking dbName in Firestore mode', async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal('dbName' in body, false);
    assert.deepEqual(body.modules, {
      store: 'active',
      admin: 'active',
      player: 'preview',
    });
  });

  it('treats the same sysadmin email as admin on /api/admin/* and normal isolated user on /api/tournaments', async () => {
    const aliceH = { Authorization: 'Bearer tok-alice', 'Content-Type': 'application/json' };
    const sysH = { Authorization: 'Bearer tok-sysadmin', 'Content-Type': 'application/json' };

    // Alice creates a tournament in her store account
    const aliceRes = await (
      await fetch(`${baseUrl}/api/tournaments`, {
        method: 'POST',
        headers: aliceH,
        body: JSON.stringify({ name: 'Alice Private Event', playedAt: '2026-12-20', format: 'commander', currency: 'eur' }),
      })
    ).json();
    assert.equal(aliceRes.ok, true);

    // Same email is admin owner on /api/admin/me
    const adminMe = await fetch(`${baseUrl}/api/admin/me`, { headers: sysH });
    assert.equal(adminMe.status, 200);
    assert.equal((await adminMe.json()).admin.role, 'owner');

    // Same email acting as store user cannot see or delete Alice's tournament or spoof her workspace
    const sysList = await (await fetch(`${baseUrl}/api/tournaments`, { headers: sysH })).json();
    assert.equal(sysList.items.length, 0);

    const sysDeleteAlice = await fetch(`${baseUrl}/api/tournaments/${aliceRes.item.id}`, {
      method: 'DELETE',
      headers: sysH,
    });
    assert.equal(sysDeleteAlice.status, 404);

    const sysSpoofWs = await fetch(`${baseUrl}/api/tournaments`, {
      headers: { ...sysH, 'X-Organization-Id': 'org_u-alice' },
    });
    assert.equal(sysSpoofWs.status, 403);

    // Missing sign_in_provider claim must fail closed on /api/admin/* even for owner email
    const missingProviderRes = await fetch(`${baseUrl}/api/admin/me`, {
      headers: { Authorization: 'Bearer tok-sysadmin-no-provider' },
    });
    assert.equal(missingProviderRes.status, 403);
    assert.equal((await missingProviderRes.json()).code, 'non_google_provider');

    // Stranger Google account cannot self-register via /admin
    const strangerRes = await fetch(`${baseUrl}/api/admin/me`, {
      headers: { Authorization: 'Bearer tok-stranger' },
    });
    assert.equal(strangerRes.status, 403);
    assert.equal((await strangerRes.json()).code, 'not_in_allowlist');
    assert.deepEqual(store.deletedAuthUids, ['u-stranger']);
  });

  it('serves /play mobile-first preview portal with Google allowlist gate, zero cross-links, and no leagues/rankings', async () => {
    for (const route of ['/play', '/play/', '/player', '/player/']) {
      const res = await fetch(`${baseUrl}${route}`);
      assert.equal(res.status, 200, `${route} must return 200`);
      assert.equal(res.headers.get('x-robots-tag'), 'noindex, nofollow');
      assert.ok(res.headers.get('content-security-policy')?.includes("object-src 'none'"));
      assert.ok(res.headers.get('permissions-policy')?.includes('camera=(self)'), `${route} must allow same-origin camera for QR scanner`);
      const html = await res.text();
      assert.ok(html.includes('viewport-fit=cover'), `${route} must set viewport-fit=cover`);
      assert.ok(html.includes('/play/boot-guard.js'), `${route} must load /play/boot-guard.js`);
      assert.ok(html.includes('play-boot-loader'), `${route} must include pre-paint boot loader`);
      assert.ok(html.includes('/play/play.js'), `${route} must load /play/play.js`);
      assert.ok(html.includes('Identificarse con Google'), `${route} must offer Google Sign-In`);
      assert.ok(html.includes('play-bottom-nav'), `${route} must include mobile bottom navigation`);
      assert.ok(html.includes('play-qr-dialog'), `${route} must include QR scanner dialog`);
      assert.ok(html.includes('play-code-form'), `${route} must include unique tournament code form`);
      assert.ok(html.includes('play-store-search'), `${route} must include organizer search UI`);
      assert.ok(html.includes('play-type-chips'), `${route} must include organizer type filter chips`);
      assert.ok(html.includes('play-tournaments-active'), `${route} must include active tournament section`);
      assert.ok(html.includes('play-view-profile'), `${route} must include edit profile view`);
      assert.ok(html.includes('play-profile-form'), `${route} must include edit profile form`);
      assert.ok(html.includes('play-records-grid'), `${route} must include personal records grid`);
      assert.ok(html.includes('play-prizes-list'), `${route} must include prizes list`);
      assert.equal(html.includes('type="password"'), false);
      assert.equal(/Crear cuenta|Registrarse/i.test(html), false);
      assert.equal(html.includes('/admin'), false);
      assert.equal(/href=["']\/["']/.test(html), false);
      assert.equal(/<script(?![^>]*src=)/i.test(html), false);
    }

    // Store & admin routes keep camera=() disabled
    const storeHome = await fetch(`${baseUrl}/`);
    assert.ok(storeHome.headers.get('permissions-policy')?.includes('camera=()'));
    const adminHome = await fetch(`${baseUrl}/admin`);
    assert.ok(adminHome.headers.get('permissions-policy')?.includes('camera=()'));

    // Local jsQR vendor bundle is served under /play/vendor/jsqr.js with noindex and camera=(self)
    const jsqrRes = await fetch(`${baseUrl}/play/vendor/jsqr.js`);
    assert.equal(jsqrRes.status, 200);
    assert.equal(jsqrRes.headers.get('x-robots-tag'), 'noindex, nofollow');
    assert.ok(jsqrRes.headers.get('content-type')?.includes('javascript'));

    for (const storeRoute of ['/store', '/store/']) {
      const res = await fetch(`${baseUrl}${storeRoute}`);
      assert.equal(res.status, 200, `${storeRoute} must return 200`);
      const html = await res.text();
      assert.ok(html.includes('/app.js'));
      assert.ok(html.includes('/styles.css'));
    }

    assert.equal((await fetch(`${baseUrl}/play/play.css`)).status, 200);
    assert.equal((await fetch(`${baseUrl}/play/play.js`)).status, 200);
    assert.equal((await fetch(`${baseUrl}/play/.env`)).status, 403);

    // Cross-portal static traversal attempts must return 403 (never silently serve store /index.html)
    const port = app.server.address().port;
    const rawStatus = (rawPath) =>
      new Promise((resolve) => {
        const req = http.request({ host: '127.0.0.1', port, path: rawPath, method: 'GET' }, (res) => {
          res.resume();
          res.on('end', () => resolve(res.statusCode));
        });
        req.end();
      });
    assert.equal(await rawStatus('/play/%2e%2e/index.html'), 403);
    assert.equal(await rawStatus('/admin/%2e%2e/index.html'), 403);

    // Frontend hygiene, camera only in /play/play.js, no leagues/per-store rankings, no innerHTML, and no cross-links
    for (const file of ['public/play/index.html', 'public/play/play.css', 'public/play/play.js', 'public/play/boot-guard.js']) {
      const content = fs.readFileSync(file, 'utf8');
      assert.equal(/% margen/i.test(content), false, `Forbidden "% margen" in ${file}`);
      assert.equal(/eldar/i.test(content), false, `Forbidden "eldar" in ${file}`);
      assert.equal(/<input[^>]*type=["']date["']/i.test(content), false, `Forbidden type="date" in ${file}`);
      assert.equal(content.includes('/admin'), false, `Play file ${file} must not link to /admin`);
      assert.equal(/ligas?\s+activas?|clasificaci[oó]n\s+en\s+cada\s+tienda/i.test(content), false, `Play file ${file} must exclude leagues/store rankings`);
      assert.equal(/innerHTML/i.test(content), false, `Play file ${file} must avoid innerHTML`);
    }
    for (const file of ['public/index.html', 'public/app.js', 'public/admin/index.html', 'public/admin/admin.js']) {
      const content = fs.readFileSync(file, 'utf8');
      assert.equal(/getUserMedia|mediaDevices/i.test(content), false, `Non-play file ${file} must not access camera`);
    }

    const playJs = fs.readFileSync('public/play/play.js', 'utf8');
    assert.ok(playJs.includes("import { createScopedAuthClient, formatAuthError } from '/auth.js';"));
    assert.ok(playJs.includes("createScopedAuthClient({ appName: 'topcut-player', persistence: 'local' })"));
    assert.equal(/^\s*(?:await\s+)?(?:signOutUser|signInWithGoogle|initFirebaseAuth|getIdToken|getCurrentUser|onAuthUserChanged)\(/m.test(playJs), false);

    for (const file of [
      'public/index.html',
      'public/app.js',
      'public/auth.js',
      'public/admin/index.html',
      'public/admin/admin.js',
    ]) {
      const content = fs.readFileSync(file, 'utf8');
      assert.equal(content.includes('/play'), false, `${file} must not link to /play`);
      assert.equal(content.includes('/api/player'), false, `${file} must not call /api/player`);
    }
  });

  it('enforces Google-only allowlist parity on /api/player/me and isolates player identity', async () => {
    const pStore = createMockMultiPortalStore({
      connected: true,
      adminUsers: {
        'fsowner@company.test': { email: 'fsowner@company.test', role: 'owner', active: true },
        'viewer@company.test': { email: 'viewer@company.test', role: 'viewer', active: true },
      },
    });
    // Alice already has app data (store profile) so denying her on /play must NOT delete her Auth user
    await pStore.upsertUserProfile('u-alice', { email: 'alice@shop.test', displayName: 'Alice Shop' });

    const pApp = await createAppServer({
      store: pStore,
      authRequired: true,
      rateLimitMax: 100,
      env: {
        ...process.env,
        ADMIN_OWNER_EMAILS: 'owner@company.test',
        PLAYER_ALLOWED_EMAILS: 'beta@player.test',
      },
      adminTokenProvider: async () => '',
    });
    await new Promise((resolve) => pApp.server.listen(0, '127.0.0.1', resolve));
    const pUrl = `http://127.0.0.1:${pApp.server.address().port}`;
    try {
      // 401 without token
      assert.equal((await fetch(`${pUrl}/api/player/me`)).status, 401);

      // 403 non_google_provider (password or missing provider claim, even for owner email)
      for (const tok of ['tok-sysadmin-no-provider', 'tok-sysadmin-password']) {
        const res = await fetch(`${pUrl}/api/player/me`, { headers: { Authorization: `Bearer ${tok}` } });
        assert.equal(res.status, 403);
        const body = await res.json();
        assert.equal(body.module, 'player');
        assert.equal(body.code, 'non_google_provider');
      }

      // 403 email_not_verified
      const unvRes = await fetch(`${pUrl}/api/player/me`, {
        headers: { Authorization: 'Bearer tok-sysadmin-unverified' },
      });
      assert.equal(unvRes.status, 403);
      assert.equal((await unvRes.json()).code, 'email_not_verified');

      // 403 not_in_allowlist for non-owner Firestore viewer
      const viewerRes = await fetch(`${pUrl}/api/player/me`, {
        headers: { Authorization: 'Bearer tok-fs-viewer' },
      });
      assert.equal(viewerRes.status, 403);
      assert.equal((await viewerRes.json()).code, 'not_in_allowlist');

      // 403 not_in_allowlist for stranger -> orphan Auth user deleted
      const strangerRes = await fetch(`${pUrl}/api/player/me`, {
        headers: { Authorization: 'Bearer tok-stranger' },
      });
      assert.equal(strangerRes.status, 403);
      assert.equal((await strangerRes.json()).code, 'not_in_allowlist');
      assert.ok(pStore.deletedAuthUids.includes('u-stranger'));

      // 403 not_in_allowlist for Alice (existing store user) -> Auth user preserved
      const aliceRes = await fetch(`${pUrl}/api/player/me`, {
        headers: { Authorization: 'Bearer tok-alice' },
      });
      assert.equal(aliceRes.status, 403);
      assert.equal((await aliceRes.json()).code, 'not_in_allowlist');
      assert.equal(pStore.deletedAuthUids.includes('u-alice'), false);

      // 200 for ADMIN_OWNER_EMAILS, PLAYER_ALLOWED_EMAILS, and Firestore adminUsers owner
      for (const tok of ['tok-sysadmin', 'tok-player-allowed', 'tok-fs-owner']) {
        const res = await fetch(`${pUrl}/api/player/me`, {
          headers: { Authorization: `Bearer ${tok}` },
        });
        assert.equal(res.status, 200, `${tok} must be authorized on /api/player/me`);
        const body = await res.json();
        assert.equal(body.ok, true);
        assert.equal(body.module, 'player');
        assert.equal(body.player.portal, 'player');
        assert.equal(body.player.role, 'player');
        assert.equal(body.player.isAdminContext, false);
        assert.equal(body.player.isStoreContext, false);
        assert.equal(body.player.isPlayerContext, true);
        assert.equal(body.player.canManageAdmins, false);
      }

      // Audit logs captured player.login_denied events
      assert.ok(pStore.auditLogs.some((l) => l.action === 'player.login_denied' && l.target === '/play'));

      // GET / PUT /api/player/profile validates displayName and saves preferredFormat + city
      const pAuthH = { Authorization: 'Bearer tok-player-allowed', 'Content-Type': 'application/json' };
      const getProfRes = await fetch(`${pUrl}/api/player/profile`, { headers: pAuthH });
      assert.equal(getProfRes.status, 200);
      assert.equal((await getProfRes.json()).profile.displayName, 'Beta Player');

      const badProfRes = await fetch(`${pUrl}/api/player/profile`, {
        method: 'PUT',
        headers: pAuthH,
        body: JSON.stringify({ displayName: 'bad@email.com' }),
      });
      assert.equal(badProfRes.status, 400);

      const putProfRes = await fetch(`${pUrl}/api/player/profile`, {
        method: 'PUT',
        headers: pAuthH,
        body: JSON.stringify({ displayName: 'Beta Pro', preferredFormat: 'modern', city: 'Madrid' }),
      });
      assert.equal(putProfRes.status, 200);
      const savedProf = (await putProfRes.json()).profile;
      assert.equal(savedProf.displayName, 'Beta Pro');
      assert.equal(savedProf.preferredFormat, 'modern');
      assert.equal(savedProf.city, 'Madrid');
    } finally {
      await pApp.close();
    }
  });

  it('exposes Fase 1 /api/player/* contracts with 200 status, 401/200 auth gates, 405 methods & 404 unknown', async () => {
    const statusRes = await fetch(`${baseUrl}/api/player/status`);
    assert.equal(statusRes.status, 200);
    assert.equal(statusRes.headers.get('x-robots-tag'), 'noindex, nofollow');
    assert.equal(statusRes.headers.get('cache-control'), 'no-store');
    const statusBody = await statusRes.json();
    assert.equal(statusBody.ok, true);
    assert.equal(statusBody.module, 'player');
    assert.equal(statusBody.status, 'preview');
    assert.equal(statusBody.enabled, true);
    assert.equal(statusBody.authEnabled, true);
    assert.equal(statusBody.registrationAllowed, false);
    assert.ok(Array.isArray(statusBody.endpoints) && statusBody.endpoints.length >= 10);
    assert.equal(statusBody.endpoints.find((e) => e.path === '/api/player/me')?.status, 'active');
    assert.equal(statusBody.endpoints.find((e) => e.path === '/api/player/join-by-code')?.status, 'active');

    const authProtectedChecks = [
      ['GET', '/api/player/profile'],
      ['PUT', '/api/player/profile'],
      ['GET', '/api/player/organizers'],
      ['POST', '/api/player/organizers/la-forja/join'],
      ['GET', '/api/player/tournaments'],
      ['GET', '/api/player/tournaments/event-123'],
      ['GET', '/api/player/join-code/K7M9P2'],
      ['POST', '/api/player/join-by-code'],
      ['GET', '/api/player/registrations'],
      ['POST', '/api/player/tournaments/event-123/register'],
      ['POST', '/api/player/tournaments/event-123/check-in'],
      ['DELETE', '/api/player/tournaments/event-123/register'],
    ];
    for (const [method, path] of authProtectedChecks) {
      const res = await fetch(`${baseUrl}${path}`, { method });
      assert.equal(res.status, 401, `${method} ${path} must return 401 without token`);
      const body = await res.json();
      assert.equal(body.ok, false);
    }

    const methodChecks = [
      ['POST', '/api/player/status', 'GET'],
      ['POST', '/api/player/me', 'GET'],
      ['DELETE', '/api/player/profile', 'GET, PUT'],
      ['DELETE', '/api/player/tournaments', 'GET'],
      ['POST', '/api/player/tournaments/event-123', 'GET'],
      ['GET', '/api/player/tournaments/event-123/register', 'POST, DELETE'],
      ['GET', '/api/player/tournaments/event-123/check-in', 'POST'],
      ['GET', '/api/player/join-by-code', 'POST'],
    ];
    for (const [method, path, allow] of methodChecks) {
      const res = await fetch(`${baseUrl}${path}`, { method });
      assert.equal(res.status, 405, `${method} ${path} must return 405`);
      assert.equal(res.headers.get('allow'), allow);
    }

    const unknownRes = await fetch(`${baseUrl}/api/player/does-not-exist`);
    assert.equal(unknownRes.status, 404);
    assert.equal((await unknownRes.json()).module, 'player');

    const bareRes = await fetch(`${baseUrl}/api/player`);
    assert.equal(bareRes.status, 404);
    assert.equal(bareRes.headers.get('x-robots-tag'), 'noindex, nofollow');
    assert.equal((await bareRes.json()).module, 'player');

    // Malformed IDs return 400 invalid_tournament_id
    const port = app.server.address().port;
    const rawReq = (rawPath, method = 'GET', headers = {}) =>
      new Promise((resolve) => {
        const req = http.request({ host: '127.0.0.1', port, path: rawPath, method, headers }, (res) => {
          let body = '';
          res.on('data', (chunk) => { body += chunk; });
          res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
        });
        req.end();
      });
    for (const [method, rawPath] of [
      ['POST', '/api/player/tournaments/bad%20id/register'],
      ['GET', '/api/player/tournaments/foo%00bar'],
      ['DELETE', '/api/player/tournaments/a!b/register'],
    ]) {
      const resp = await rawReq(rawPath, method);
      assert.equal(resp.status, 400, `${method} ${rawPath} must return 400`);
      assert.equal(JSON.parse(resp.body).code, 'invalid_tournament_id');
    }

    // CORS preflight on /api/player/status: same-origin allowed, evil origin omitted
    const sameOriginPreflight = await rawReq('/api/player/status', 'OPTIONS', {
      Origin: baseUrl,
    });
    assert.equal(sameOriginPreflight.status, 204);
    assert.equal(sameOriginPreflight.headers['access-control-allow-origin'], baseUrl);

    const evilPreflight = await rawReq('/api/player/status', 'OPTIONS', {
      Origin: 'https://evil.example',
    });
    assert.equal(evilPreflight.status, 204);
    assert.equal(evilPreflight.headers['access-control-allow-origin'], undefined);

    // Passing authEnabled: true without a requirePlayer guard must fail fast
    assert.throws(
      () => createPlayerModule({ sendJson: () => {}, authEnabled: true }),
      /requires a requirePlayer guard/i
    );
  });

  it('keeps /api/player/status healthy when backing store is disconnected, returns 503 on /api/player/me, rate-limits, and supports standalone mounting', async () => {
    const offlineApp = await createAppServer({
      store: createMockMultiPortalStore({ connected: false }),
      authRequired: true,
      connectOnCreate: false,
      rateLimitMax: 3,
    });
    await new Promise((resolve) => offlineApp.server.listen(0, '127.0.0.1', resolve));
    const offlineUrl = `http://127.0.0.1:${offlineApp.server.address().port}`;
    try {
      const res1 = await fetch(`${offlineUrl}/api/player/status`);
      assert.equal(res1.status, 200);
      assert.equal((await res1.json()).status, 'preview');
      const resMe = await fetch(`${offlineUrl}/api/player/me`);
      assert.equal(resMe.status, 503);
      const res2 = await fetch(`${offlineUrl}/api/player/status`);
      assert.equal(res2.status, 200);
      const res3 = await fetch(`${offlineUrl}/api/player/status`);
      assert.equal(res3.status, 429);
      assert.ok(Number(res3.headers.get('retry-after')) >= 1);
    } finally {
      await offlineApp.close();
    }

    // Standalone microservice mount verification (zero coupling to server.mjs)
    const mod = createPlayerModule({
      sendJson: (_req, res, status, payload, { extraHeaders = {} } = {}) => {
        res.writeHead(status, { 'Content-Type': 'application/json', ...extraHeaders });
        res.end(JSON.stringify(payload));
      },
    });
    const standalone = http.createServer(async (req, res) => {
      const url = new URL(req.url || '/', 'http://localhost');
      const handled = await mod.handle(req, res, url, url.pathname, {});
      if (!handled) {
        res.writeHead(404);
        res.end();
      }
    });
    await new Promise((resolve) => standalone.listen(0, '127.0.0.1', resolve));
    const sUrl = `http://127.0.0.1:${standalone.address().port}`;
    try {
      const res = await fetch(`${sUrl}/api/player/status`);
      assert.equal(res.status, 200);
      assert.equal((await res.json()).module, 'player');

      // Standalone with authEnabled: false still returns 501 player_auth_disabled on /api/player/me
      const meDisabled = await fetch(`${sUrl}/api/player/me`);
      assert.equal(meDisabled.status, 501);
      assert.equal((await meDisabled.json()).code, 'player_auth_disabled');

      // Direct un-normalized dot-segment rejection on standalone module
      const badDot = await new Promise((resolve) => {
        const req = { method: 'POST' };
        const fakeRes = {
          writeHead(status) { this.status = status; },
          end(body) { resolve({ status: this.status, body: JSON.parse(body) }); },
        };
        mod.handle(req, fakeRes, new URL('http://localhost/api/player'), '/api/player/tournaments/../register', {});
      });
      assert.equal(badDot.status, 400);
      assert.equal(badDot.body.code, 'invalid_tournament_id');
    } finally {
      await new Promise((resolve) => standalone.close(resolve));
    }
  });
});

describe('Module Isolation: SERVICE_MODULES, players/{uid} Guard & Scoped Auth Client', () => {
  it('parses SERVICE_MODULES safely, defaults when empty, and rejects unknown modules', () => {
    assert.deepEqual(Array.from(parseServiceModules(undefined)).sort(), ['admin', 'player', 'store']);
    assert.deepEqual(Array.from(parseServiceModules('')).sort(), ['admin', 'player', 'store']);
    assert.deepEqual(Array.from(parseServiceModules('   ,  ')).sort(), ['admin', 'player', 'store']);
    assert.deepEqual(Array.from(parseServiceModules('player')), ['player']);
    assert.deepEqual(Array.from(parseServiceModules(' ADMIN , store ')).sort(), ['admin', 'store']);
    assert.deepEqual(Array.from(parseServiceModules(['admin'])), ['admin']);
    assert.throws(() => parseServiceModules('store,typo'), /Invalid SERVICE_MODULES entry "typo"/);
  });

  it('mounts only player portal and APIs when SERVICE_MODULES=player', async () => {
    const playerApp = await createAppServer({
      store: createMockMultiPortalStore({ connected: true }),
      authRequired: true,
      env: {
        ...process.env,
        SERVICE_MODULES: 'player',
        FIREBASE_API_KEY: 'test-key',
        FIREBASE_PROJECT_ID: 'test-proj',
      },
      adminTokenProvider: async () => '',
    });
    await new Promise((resolve) => playerApp.server.listen(0, '127.0.0.1', resolve));
    const url = `http://127.0.0.1:${playerApp.server.address().port}`;
    try {
      assert.equal(playerApp.modules.admin, null);
      assert.equal(playerApp.modules.store, null);
      assert.ok(playerApp.modules.player);

      const health = await (await fetch(`${url}/api/health`)).json();
      assert.deepEqual(health.modules, {
        store: 'disabled',
        admin: 'disabled',
        player: 'preview',
      });

      const cfg = await (await fetch(`${url}/api/config`)).json();
      assert.equal(cfg.firebase?.projectId, 'test-proj');

      assert.equal((await fetch(`${url}/play`)).status, 200);
      assert.equal((await fetch(`${url}/play/`)).status, 200);
      assert.equal((await fetch(`${url}/play/boot-guard.js`)).status, 200);
      assert.equal((await fetch(`${url}/play/play.css`)).status, 200);
      assert.equal((await fetch(`${url}/play/play.js`)).status, 200);
      assert.equal((await fetch(`${url}/auth.js`)).status, 200);
      assert.equal((await fetch(`${url}/styles.css`)).status, 200);
      assert.equal((await fetch(`${url}/favicon.svg`)).status, 200);
      assert.equal((await fetch(`${url}/api/player/status`)).status, 200);

      assert.equal((await fetch(`${url}/`)).status, 404);
      assert.equal((await fetch(`${url}/index.html`)).status, 404);
      assert.equal((await fetch(`${url}/app.js`)).status, 404);
      const adminPage = await fetch(`${url}/admin`);
      assert.equal(adminPage.status, 404);
      assert.equal(adminPage.headers.get('x-robots-tag'), 'noindex, nofollow');
      assert.equal((await fetch(`${url}/admin/admin.js`)).status, 404);
      assert.equal((await fetch(`${url}/api/admin/me`)).status, 404);
      assert.equal((await fetch(`${url}/api/tournaments`)).status, 404);
      assert.equal((await fetch(`${url}/api/account/profile`)).status, 404);
      assert.equal((await fetch(`${url}/api/insights`)).status, 404);
    } finally {
      await playerApp.close();
    }
  });

  it('mounts only admin portal and APIs when SERVICE_MODULES=admin', async () => {
    const adminApp = await createAppServer({
      store: createMockMultiPortalStore({ connected: true }),
      authRequired: true,
      serviceModules: 'admin',
      env: { ...process.env, SERVICE_MODULES: 'player', ADMIN_OWNER_EMAILS: 'owner@company.test' },
      adminTokenProvider: async () => '',
    });
    await new Promise((resolve) => adminApp.server.listen(0, '127.0.0.1', resolve));
    const url = `http://127.0.0.1:${adminApp.server.address().port}`;
    try {
      const health = await (await fetch(`${url}/api/health`)).json();
      assert.deepEqual(health.modules, {
        store: 'disabled',
        admin: 'active',
        player: 'disabled',
      });

      assert.equal((await fetch(`${url}/admin`)).status, 200);
      assert.equal((await fetch(`${url}/admin/`)).status, 200);
      assert.equal((await fetch(`${url}/admin/admin.js`)).status, 200);
      assert.equal((await fetch(`${url}/auth.js`)).status, 200);
      assert.equal((await fetch(`${url}/styles.css`)).status, 200);
      assert.equal((await fetch(`${url}/favicon.svg`)).status, 200);
      assert.equal((await fetch(`${url}/api/admin/me`)).status, 401);

      assert.equal((await fetch(`${url}/`)).status, 404);
      assert.equal((await fetch(`${url}/app.js`)).status, 404);
      const playPage = await fetch(`${url}/play`);
      assert.equal(playPage.status, 404);
      assert.equal(playPage.headers.get('x-robots-tag'), 'noindex, nofollow');
      assert.equal((await fetch(`${url}/play/play.js`)).status, 404);
      assert.equal((await fetch(`${url}/play/vendor/jsqr.js`)).status, 404);
      assert.equal((await fetch(`${url}/api/player/status`)).status, 404);
      assert.equal((await fetch(`${url}/api/tournaments`)).status, 404);
    } finally {
      await adminApp.close();
    }
  });

  it('mounts only store portal and blocks case/double-slash portal bypasses when SERVICE_MODULES=store', async () => {
    const storeApp = await createAppServer({
      store: createMockMultiPortalStore({ connected: true }),
      authRequired: true,
      serviceModules: 'store',
      env: {
        ...process.env,
        FIREBASE_API_KEY: 'store-key',
        FIREBASE_PROJECT_ID: 'store-proj',
      },
      adminTokenProvider: async () => '',
    });
    await new Promise((resolve) => storeApp.server.listen(0, '127.0.0.1', resolve));
    const port = storeApp.server.address().port;
    const url = `http://127.0.0.1:${port}`;
    const rawGet = (rawPath) =>
      new Promise((resolve) => {
        http.request({ host: '127.0.0.1', port, path: rawPath, method: 'GET' }, (res) => {
          res.resume();
          res.on('end', () => resolve({ status: res.statusCode, xRobots: res.headers['x-robots-tag'] }));
        }).end();
      });
    try {
      assert.ok(storeApp.modules.store);
      assert.equal(storeApp.modules.admin, null);
      assert.equal(storeApp.modules.player, null);

      const health = await (await fetch(`${url}/api/health`)).json();
      assert.deepEqual(health.modules, {
        store: 'active',
        admin: 'disabled',
        player: 'disabled',
      });

      const cfg = await (await fetch(`${url}/api/config`)).json();
      assert.equal(cfg.firebase?.projectId, 'store-proj');

      assert.equal((await fetch(`${url}/`)).status, 200);
      assert.equal((await fetch(`${url}/auth.js`)).status, 200);
      assert.equal((await fetch(`${url}/api/tournaments`)).status, 401);
      assert.equal((await rawGet('//api/health')).status, 200);

      for (const blockedPath of [
        '/admin',
        '/admin/',
        '/admin/index.html',
        '/ADMIN',
        '/ADMIN/index.html',
        '/Admin/admin.js',
        '//admin/index.html',
        '/play',
        '/play/',
        '/play/index.html',
        '/PLAY',
        '/PLAY/index.html',
        '/Play/play.js',
        '//play/index.html',
      ]) {
        const res = await rawGet(blockedPath);
        assert.equal(res.status, 404, `${blockedPath} must return 404 in store-only mode`);
        assert.equal(res.xRobots, 'noindex, nofollow', `${blockedPath} must send noindex header`);
      }

      assert.equal((await fetch(`${url}/api/admin/me`)).status, 404);
      assert.equal((await fetch(`${url}/api/player/status`)).status, 404);
    } finally {
      await storeApp.close();
    }
  });

  it('keeps Dockerfile ENV SERVICE_MODULES default aligned with all 3 modules', () => {
    const dockerfile = fs.readFileSync('Dockerfile', 'utf8');
    assert.ok(dockerfile.includes('ENV SERVICE_MODULES=store,player,admin'));
  });

  it('preserves players/{uid} accounts and splits tournament writes atomically in Firestore v2 store', () => {
    const loaderSrc = `
      export async function resolve(specifier, context, nextResolve) {
        if (specifier.startsWith('firebase-admin/')) {
          return { url: 'mock:' + specifier, shortCircuit: true };
        }
        return nextResolve(specifier, context);
      }
      export async function load(url, context, nextLoad) {
        if (url === 'mock:firebase-admin/app') {
          return {
            format: 'module',
            shortCircuit: true,
            source: 'export const getApps = () => [{ name: "mock" }]; export const initializeApp = () => ({ name: "mock" }); export const applicationDefault = () => ({});',
          };
        }
        if (url === 'mock:firebase-admin/firestore') {
          return {
            format: 'module',
            shortCircuit: true,
            source: 'export const getFirestore = () => globalThis.__mockDb; export const FieldValue = { increment: (n) => ({ __inc: n }) };',
          };
        }
        if (url === 'mock:firebase-admin/auth') {
          return {
            format: 'module',
            shortCircuit: true,
            source: 'export const getAuth = () => globalThis.__mockAuth;',
          };
        }
        return nextLoad(url, context);
      }
    `;
    const runSrc = `
      import assert from 'node:assert/strict';
      const state = { docs: new Map([['players/u-player', {}]]), throwOn: null, deleted: [], seq: 1 };
      const makeRef = (p) => ({
        id: p.split('/').pop(),
        path: p,
        async get() {
          if (state.throwOn === p) throw new Error('firestore_read_failed');
          return { id: p.split('/').pop(), exists: state.docs.has(p), data: () => state.docs.get(p) || {} };
        },
        async set(data, opts) {
          const prev = opts?.merge ? (state.docs.get(p) || {}) : {};
          state.docs.set(p, { ...prev, ...data });
        },
        async delete() {
          state.docs.delete(p);
        },
        collection(sub) {
          const prefix = p + '/' + sub + '/';
          return {
            doc(id) { return makeRef(prefix + (id || 'auto-' + state.seq++)); },
          };
        },
      });
      const makeQuery = (col, filters = []) => ({
        where(field, op, val) { return makeQuery(col, [...filters, [field, op, val]]); },
        orderBy() { return makeQuery(col, filters); },
        limit() { return makeQuery(col, filters); },
        async get() {
          const docs = [];
          for (const [k, v] of state.docs.entries()) {
            if (!k.startsWith(col + '/')) continue;
            if (k.slice(col.length + 1).includes('/')) continue;
            const ok = filters.every(([f, op, val]) => {
              if (op === '==') return v[f] === val;
              if (op === 'in') return Array.isArray(val) && val.includes(v[f]);
              if (op === '>=') return String(v[f] ?? '') >= String(val);
              if (op === '<=') return String(v[f] ?? '') <= String(val);
              return false;
            });
            if (ok) docs.push({ id: k.split('/').pop(), ref: makeRef(k), data: () => v });
          }
          return { empty: docs.length === 0, size: docs.length, docs };
        },
      });
      globalThis.__mockDb = {
        collection(col) {
          return {
            doc(id) { return makeRef(col + '/' + (id || 'auto-' + state.seq++)); },
            where(field, op, val) { return makeQuery(col, [[field, op, val]]); },
          };
        },
        async runTransaction(fn) {
          const tx = {
            get: (ref) => ref.get(),
            set: (ref, data, opts) => ref.set(data, opts),
            delete: (ref) => ref.delete(),
          };
          return fn(tx);
        },
        batch() {
          const ops = [];
          return {
            set(ref, data, opts) { ops.push(() => ref.set(data, opts)); },
            delete(ref) { ops.push(() => ref.delete()); },
            async commit() { for (const fn of ops) await fn(); },
          };
        },
      };
      globalThis.__mockAuth = {
        async getUser() { return { metadata: { creationTime: '2026-01-01T00:00:00Z', lastSignInTime: '2026-01-01T00:00:05Z' } }; },
        async deleteUser(uid) { state.deleted.push(uid); },
      };
      const { createFirestoreStore } = await import('./db/firestore.mjs');
      const { FORBIDDEN_PUBLIC_FINANCIAL_KEYS } = await import('./lib/tournament-privacy.mjs');
      const store = createFirestoreStore({ projectId: 'test-proj' });
      await store.connect();

      // Orphan guard
      assert.deepEqual(await store.deleteOrphanAuthUserIfNoAppData('u-player', { email: 'p@test.com' }), { deleted: false, reason: 'has_app_data' });
      assert.deepEqual(state.deleted, []);
      state.throwOn = 'players/u-err';
      assert.deepEqual(await store.deleteOrphanAuthUserIfNoAppData('u-err', { email: 'e@test.com' }), { deleted: false, reason: 'firestore_read_failed' });
      assert.deepEqual(state.deleted, []);
      state.throwOn = null;
      assert.deepEqual(await store.deleteOrphanAuthUserIfNoAppData('u-orphan', { email: 'o@test.com' }), { deleted: true });
      assert.deepEqual(state.deleted, ['u-orphan']);

      // Split tournament insert + privacy + lifecycle + stats
      const created = await store.insertTournament({
        name: 'Store FNM',
        playedAt: '2026-12-20',
        format: 'modern',
        currency: 'eur',
        actualPlayers: 16,
        notes: 'Privado',
        config: { players: 16, fixedEntryFee: 10, targetProfit: 40, prizes: [{ name: 'Sobre', qty: 4, storeMarginPct: 35, deadStock: true }] },
        metrics: { entryFee: 10, actualRevenue: 160, totalCost: 90, netProfit: 70, prizeMarket: 120, prizeCost: 70, deadStockLiquidatedCost: 20 },
      }, { organizationId: 'org_u-shop', uid: 'u-shop', ownerMeta: { email: 'shop@test.com', displayName: 'Shop' } });
      assert.equal(created.status, 'draft');
      assert.equal(created.organizationId, 'org_u-shop');

      const rawEvent = state.docs.get('tournaments/' + created.id);
      const rawFin = state.docs.get('organizations/org_u-shop/tournamentFinancials/' + created.id);
      assert.ok(rawEvent);
      assert.ok(rawFin);
      for (const k of FORBIDDEN_PUBLIC_FINANCIAL_KEYS) {
        assert.equal(k in rawEvent, false, 'Forbidden key leaked: ' + k);
      }
      assert.equal(rawFin.notes, 'Privado');
      assert.ok(state.docs.get('organizations/org_u-shop/stats/all'));
      assert.ok(state.docs.get('platformStats/all'));

      const started = await store.updateTournamentStatus(created.id, 'in_progress', { organizationId: 'org_u-shop', currentRound: 2 });
      assert.equal(started.status, 'in_progress');
      assert.equal(started.currentRound, 2);
      const pubView = await store.getPublicTournamentById(created.id);
      assert.equal(pubView.status, 'in_progress');
      assert.equal('notes' in pubView, false);
      assert.equal('netProfit' in pubView, false);

      assert.equal(await store.deleteTournament(created.id, { organizationId: 'org_u-shop' }), true);
      assert.equal(state.docs.has('tournaments/' + created.id), false);
      assert.equal(state.docs.has('organizations/org_u-shop/tournamentFinancials/' + created.id), false);

      // Default org never uses email as commercial name and starts unlisted
      const unnamedOrg = await store.ensureDefaultOrganization('u-nomail', { email: 'secret@store.test', displayName: '' });
      assert.equal(unnamedOrg.name, 'Mi tienda');
      assert.equal(unnamedOrg.listed, false);
      assert.equal(unnamedOrg.slug, null);

      // Slug reservation, collision (409), release, sync to active tournaments, and public search
      const shopOrg = await store.updateOrganizationProfile('org_u-shop', {
        name: 'Comarca Games',
        slug: 'comarca-games',
        listed: true,
        zoneCode: 'ES-28',
      }, { ownerUid: 'u-shop' });
      assert.equal(shopOrg.slug, 'comarca-games');
      assert.equal(state.docs.get('organizationSlugs/comarca-games').organizationId, 'org_u-shop');

      await assert.rejects(
        () => store.updateOrganizationProfile('org_u-nomail', { name: 'Other', slug: 'comarca-games', listed: true }, { ownerUid: 'u-nomail' }),
        (err) => err.statusCode === 409
      );

      // Public event created while listed inherits slug & listed status; draft stays hidden
      const tDraft = await store.insertTournament({
        name: 'Secret Draft',
        playedAt: '2026-12-28',
        format: 'modern',
        currency: 'eur',
      }, { organizationId: 'org_u-shop', uid: 'u-shop', status: 'draft' });
      const tPub = await store.insertTournament({
        name: 'Public Modern',
        playedAt: '2026-12-29',
        format: 'modern',
        currency: 'eur',
      }, { organizationId: 'org_u-shop', uid: 'u-shop', status: 'published' });

      const foundOrgs = await store.searchPublicOrganizations({ q: 'comar', zoneCode: 'ES-28' });
      assert.equal(foundOrgs.length, 1);
      assert.equal(foundOrgs[0].slug, 'comarca-games');
      assert.equal('ownerEmail' in foundOrgs[0], false);
      assert.equal('ownerUid' in foundOrgs[0], false);
      assert.equal('id' in foundOrgs[0], false);

      const pubList = await store.listPublicTournaments({ organizerSlug: 'comarca-games' });
      assert.equal(pubList.length, 1);
      assert.equal(pubList[0].id, tPub.id);
      assert.equal('organizationId' in pubList[0], false);
      assert.equal('actualPlayers' in pubList[0], false);
      assert.equal(pubList[0].organizationSlug, 'comarca-games');

      // Rename slug -> releases old slug and syncs active tournaments
      await store.updateOrganizationProfile('org_u-shop', { slug: 'comarca-madrid' }, { ownerUid: 'u-shop' });
      assert.equal(state.docs.has('organizationSlugs/comarca-games'), false);
      assert.equal(state.docs.get('organizationSlugs/comarca-madrid').organizationId, 'org_u-shop');
      assert.equal(state.docs.get('tournaments/' + tPub.id).organizationSlug, 'comarca-madrid');
      assert.equal(state.docs.get('tournaments/' + tDraft.id).organizationSlug, 'comarca-madrid');
      assert.equal(await store.getPublicOrganizationBySlug('comarca-games'), null);
      assert.equal((await store.getPublicOrganizationBySlug('comarca-madrid')).name, 'Comarca Games');

      // Unlist org -> hides org and its tournaments from public discovery
      await store.updateOrganizationProfile('org_u-shop', { listed: false }, { ownerUid: 'u-shop' });
      assert.equal((await store.listPublicTournaments({ organizerSlug: 'comarca-madrid' })).length, 0);
      assert.equal((await store.listPublicTournaments({})).length, 0);
      assert.equal((await store.searchPublicOrganizations({})).length, 0);
    `;
    const child = spawnSync(
      process.execPath,
      [
        '--no-warnings',
        '--experimental-loader',
        'data:text/javascript,' + encodeURIComponent(loaderSrc),
        '--input-type=module',
        '-e',
        runSrc,
      ],
      { encoding: 'utf8' }
    );
    assert.equal(child.status, 0, child.stderr || child.stdout);
  });

  it('isolates browser Firebase Auth sessions via createScopedAuthClient in public/auth.js and public/admin/admin.js', async () => {
    const defaultClient = createScopedAuthClient();
    const adminClient = createScopedAuthClient({ appName: 'topcut-admin', persistence: 'session' });
    const blankAppClient = createScopedAuthClient({ appName: '   ', persistence: 'invalid' });

    assert.equal(defaultClient.appName, 'topcut-store');
    assert.equal(defaultClient.persistence, 'local');
    assert.equal(adminClient.appName, 'topcut-admin');
    assert.equal(adminClient.persistence, 'session');
    assert.equal(blankAppClient.appName, 'topcut-store');
    assert.equal(blankAppClient.persistence, 'local');
    assert.equal(defaultClient.getCurrentUser(), null);
    assert.equal(await adminClient.getIdToken(), '');

    const loaderSrc = `
      export async function resolve(specifier, context, nextResolve) {
        if (specifier.startsWith('https://www.gstatic.com/firebasejs/')) {
          return { url: 'mock:' + specifier, shortCircuit: true };
        }
        return nextResolve(specifier, context);
      }
      export async function load(url, context, nextLoad) {
        if (url.endsWith('/firebase-app.js')) {
          return {
            format: 'module',
            shortCircuit: true,
            source: \`
              const apps = [];
              export const getApps = () => apps;
              export const initializeApp = (cfg, name) => {
                if (apps.some((a) => a.name === name)) throw new Error('app/duplicate-app');
                const app = { name, cfg };
                apps.push(app);
                globalThis.__calls.push(['initializeApp', name]);
                return app;
              };
            \`,
          };
        }
        if (url.endsWith('/firebase-auth.js')) {
          return {
            format: 'module',
            shortCircuit: true,
            source: \`
              export const browserLocalPersistence = { type: 'LOCAL' };
              export const browserSessionPersistence = { type: 'SESSION' };
              const listeners = new Map();
              const auths = new Map();
              export const getAuth = (app) => {
                if (!auths.has(app.name)) auths.set(app.name, { appName: app.name, user: null });
                return auths.get(app.name);
              };
              export const setPersistence = async (auth, p) => {
                globalThis.__calls.push(['setPersistence', auth.appName, p.type]);
                if (globalThis.__failPersistence) throw new Error('storage blocked');
              };
              export const onAuthStateChanged = (auth, cb) => {
                listeners.set(auth.appName, cb);
                queueMicrotask(() => cb(auth.user));
                return () => listeners.delete(auth.appName);
              };
              export class GoogleAuthProvider {
                setCustomParameters(p) { this.params = p; }
              }
              export const signInWithPopup = async (auth) => {
                auth.user = { uid: 'u-1', getIdToken: async () => 'tok-' + auth.appName };
                listeners.get(auth.appName)?.(auth.user);
                return { user: auth.user };
              };
              export const signOut = async (auth) => {
                auth.user = null;
                listeners.get(auth.appName)?.(null);
              };
            \`,
          };
        }
        return nextLoad(url, context);
      }
    `;
    const runSrc = `
      import assert from 'node:assert/strict';
      globalThis.__calls = [];
      globalThis.__failPersistence = false;
      const authMod = await import('./public/auth.js');
      const adminAuth = authMod.createScopedAuthClient({ appName: 'topcut-admin', persistence: 'session' });
      const cfg = { apiKey: 'k', projectId: 'p' };
      assert.deepEqual(await authMod.initFirebaseAuth(cfg), { enabled: true });
      assert.deepEqual(await adminAuth.initFirebaseAuth(cfg), { enabled: true });
      assert.deepEqual(globalThis.__calls, [
        ['initializeApp', 'topcut-store'],
        ['setPersistence', 'topcut-store', 'LOCAL'],
        ['initializeApp', 'topcut-admin'],
        ['setPersistence', 'topcut-admin', 'SESSION'],
      ]);
      await authMod.signInWithGoogle();
      await adminAuth.signInWithGoogle({ promptSelectAccount: true });
      await adminAuth.signOutUser();
      assert.equal(adminAuth.getCurrentUser(), null);
      assert.equal(await authMod.getIdToken(), 'tok-topcut-store');
      globalThis.__failPersistence = true;
      const adminReuse = authMod.createScopedAuthClient({ appName: 'topcut-admin', persistence: 'session' });
      assert.deepEqual(await adminReuse.initFirebaseAuth(cfg), { enabled: true });
    `;
    const child = spawnSync(
      process.execPath,
      [
        '--no-warnings',
        '--experimental-loader',
        'data:text/javascript,' + encodeURIComponent(loaderSrc),
        '--input-type=module',
        '-e',
        runSrc,
      ],
      { encoding: 'utf8' }
    );
    assert.equal(child.status, 0, child.stderr || child.stdout);

    const authSrc = fs.readFileSync('public/auth.js', 'utf8');
    assert.ok(authSrc.includes('export function createScopedAuthClient('));
    assert.ok(authSrc.includes('appMod.getApps().find((a) => a.name === resolvedAppName)'));
    assert.ok(authSrc.includes('appMod.initializeApp(firebaseConfig, resolvedAppName)'));
    assert.ok(authSrc.includes('authMod.setPersistence'));
    assert.ok(authSrc.includes('authMod.browserLocalPersistence'));
    assert.ok(authSrc.includes('authMod.browserSessionPersistence'));
    assert.ok(authSrc.includes("createScopedAuthClient({ appName: 'topcut-store', persistence: 'local' })"));
    for (const exportName of [
      'onAuthUserChanged',
      'getCurrentUser',
      'getIdToken',
      'initFirebaseAuth',
      'signInWithGoogle',
      'signInWithEmail',
      'registerWithEmail',
      'signOutUser',
      'formatAuthError',
    ]) {
      assert.ok(
        new RegExp(`export (?:async )?function ${exportName}\\(`).test(authSrc),
        `public/auth.js must preserve export ${exportName}`
      );
    }

    const adminSrc = fs.readFileSync('public/admin/admin.js', 'utf8');
    assert.ok(adminSrc.includes("import { createScopedAuthClient, formatAuthError } from '/auth.js';"));
    assert.ok(
      adminSrc.includes("createScopedAuthClient({ appName: 'topcut-admin', persistence: 'session' })")
    );
    assert.equal(/^\s*(?:await\s+)?(?:signOutUser|signInWithGoogle|initFirebaseAuth|getIdToken|getCurrentUser|onAuthUserChanged)\(/m.test(adminSrc), false);
  });

  it('aligns Firebase authDomain on *.web.app, deduplicates mobile Google double-taps, and maps missing-initial-state', () => {
    const loaderSrc = `
      export async function resolve(specifier, context, nextResolve) {
        if (specifier.startsWith('https://www.gstatic.com/firebasejs/')) {
          return { url: 'mock:' + specifier, shortCircuit: true };
        }
        return nextResolve(specifier, context);
      }
      export async function load(url, context, nextLoad) {
        if (url.endsWith('/firebase-app.js')) {
          return {
            format: 'module',
            shortCircuit: true,
            source: \`
              const apps = [];
              export const getApps = () => apps;
              export const initializeApp = (cfg, name) => {
                globalThis.__initCfg = cfg;
                const app = { name, cfg };
                apps.push(app);
                return app;
              };
            \`,
          };
        }
        if (url.endsWith('/firebase-auth.js')) {
          return {
            format: 'module',
            shortCircuit: true,
            source: \`
              export const browserLocalPersistence = { type: 'LOCAL' };
              export const browserSessionPersistence = { type: 'SESSION' };
              export const getAuth = (app) => ({ appName: app.name });
              export const setPersistence = async () => {};
              export const onAuthStateChanged = (_auth, cb) => { queueMicrotask(() => cb(null)); return () => {}; };
              export class GoogleAuthProvider { setCustomParameters() {} }
              export const signInWithPopup = () => {
                globalThis.__popupCalls += 1;
                return new Promise((resolve) => {
                  setTimeout(() => resolve({ user: { uid: 'u-mob' } }), 15);
                });
              };
              export const signOut = async () => {};
            \`,
          };
        }
        return nextLoad(url, context);
      }
    `;
    const runSrc = `
      import assert from 'node:assert/strict';
      globalThis.window = { location: { hostname: 'topcut-demo.web.app' } };
      globalThis.__popupCalls = 0;
      const { createScopedAuthClient, formatAuthError } = await import('./public/auth.js');
      const client = createScopedAuthClient({ appName: 'topcut-player', persistence: 'local' });
      await client.initFirebaseAuth({
        apiKey: 'k',
        projectId: 'topcut-demo',
        authDomain: 'topcut-demo.firebaseapp.com',
      });
      assert.equal(globalThis.__initCfg.authDomain, 'topcut-demo.web.app');

      // Rapid double-tap shares one popup promise
      const [u1, u2] = await Promise.all([
        client.signInWithGoogle({ promptSelectAccount: true }),
        client.signInWithGoogle({ promptSelectAccount: true }),
      ]);
      assert.equal(globalThis.__popupCalls, 1);
      assert.equal(u1.uid, 'u-mob');
      assert.equal(u2.uid, 'u-mob');

      const missingMsg = formatAuthError({ message: 'Unable to process request due to missing initial state.' });
      assert.ok(/Safari|Chrome/i.test(missingMsg));
      assert.ok(/ventana/i.test(formatAuthError({ code: 'auth/popup-blocked' })));
      assert.ok(/curso/i.test(formatAuthError({ code: 'auth/cancelled-popup-request' })));
    `;
    const child = spawnSync(
      process.execPath,
      [
        '--no-warnings',
        '--experimental-loader',
        'data:text/javascript,' + encodeURIComponent(loaderSrc),
        '--input-type=module',
        '-e',
        runSrc,
      ],
      { encoding: 'utf8' }
    );
    assert.equal(child.status, 0, child.stderr || child.stdout);
  });
});
