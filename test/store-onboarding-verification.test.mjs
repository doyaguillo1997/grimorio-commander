import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createAppServer } from '../server.mjs';
import {
  computePublicVerificationMeta,
  computeVerificationProgressPct,
  extractWebsiteDomain,
  normalizePhoneNumber,
  normalizeSocialHandle,
  normalizeStoreAddress,
  validateDomainEmailMatch,
} from '../lib/store-verification.mjs';
import {
  FORBIDDEN_PUBLIC_ORGANIZATION_KEYS,
  buildBaseOrganizationSlug,
  buildOrganizationSlugCandidates,
} from '../lib/tournament-privacy.mjs';
import { createUsersRepo } from '../db/firestore/users.mjs';
import { createOrgsAndMembersRepo } from '../db/firestore/orgs-and-members.mjs';
import { createStoresRepo } from '../db/firestore/stores.mjs';
import { createTournamentsRepo } from '../db/firestore/tournaments.mjs';
import { createRegistrationsRepo } from '../db/firestore/registrations.mjs';

function createInMemoryDb() {
  const docs = new Map();
  let seq = 1;
  const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
  const applyValue = (prev, next) => {
    const out = { ...(prev || {}) };
    for (const [k, v] of Object.entries(next || {})) {
      if (v && typeof v === 'object' && !Array.isArray(v) && '__inc' in v) {
        out[k] = (Number(out[k]) || 0) + Number(v.__inc);
      } else {
        out[k] = clone(v);
      }
    }
    return out;
  };
  const makeRef = (path) => ({
    id: path.split('/').pop(),
    path,
    async get() {
      const exists = docs.has(path);
      return {
        id: path.split('/').pop(),
        exists,
        ref: makeRef(path),
        data: () => (exists ? clone(docs.get(path)) : undefined),
      };
    },
    async set(data, opts) {
      const prev = opts?.merge && docs.has(path) ? docs.get(path) : {};
      docs.set(path, applyValue(prev, data));
    },
    async delete() {
      docs.delete(path);
    },
    collection(sub) {
      return { doc: (id) => makeRef(`${path}/${sub}/${id || `auto-${seq++}`}`) };
    },
  });
  const makeQuery = (col, filters = [], orders = [], lim = null) => ({
    where: (f, op, val) => makeQuery(col, [...filters, [f, op, val]], orders, lim),
    orderBy: (f, dir = 'asc') => makeQuery(col, filters, [...orders, [f, dir]], lim),
    limit: (n) => makeQuery(col, filters, orders, n),
    async get() {
      let matched = [];
      for (const [k, v] of docs.entries()) {
        if (!k.startsWith(`${col}/`) || k.slice(col.length + 1).includes('/')) continue;
        const ok = filters.every(([f, op, val]) => {
          if (op === '==') return v[f] === val;
          if (op === 'in') return Array.isArray(val) && val.includes(v[f]);
          if (op === '>=') return String(v[f] ?? '') >= String(val);
          if (op === '<=') return String(v[f] ?? '') <= String(val);
          return false;
        });
        if (ok) matched.push({ id: k.split('/').pop(), ref: makeRef(k), data: () => clone(v) });
      }
      for (const [f, dir] of [...orders].reverse()) {
        matched.sort((a, b) => {
          const av = String(a.data()?.[f] ?? '');
          const bv = String(b.data()?.[f] ?? '');
          return dir === 'desc' ? bv.localeCompare(av) : av.localeCompare(bv);
        });
      }
      if (lim !== null) matched = matched.slice(0, lim);
      return { empty: matched.length === 0, size: matched.length, docs: matched };
    },
  });
  return {
    docs,
    collection: (col) => ({
      doc: (id) => makeRef(`${col}/${id || `auto-${seq++}`}`),
      where: (f, op, val) => makeQuery(col, [[f, op, val]]),
      orderBy: (f, dir) => makeQuery(col, [], [[f, dir]]),
      async get() { return makeQuery(col).get(); },
      async add(data) {
        const ref = makeRef(`${col}/auto-${seq++}`);
        await ref.set(data);
        return ref;
      },
    }),
    getAll: (...refs) => Promise.all(refs.map((r) => r.get())),
    runTransaction: (fn) => fn({ get: (r) => r.get(), set: (r, d, o) => r.set(d, o), delete: (r) => r.delete() }),
    batch() {
      const ops = [];
      return {
        set: (r, d, o) => ops.push(() => r.set(d, o)),
        delete: (r) => ops.push(() => r.delete()),
        commit: async () => { for (const op of ops) await op(); },
      };
    },
  };
}

function createOnboardingMockStore() {
  const db = createInMemoryDb();
  const auditLogs = [];
  const tokens = {
    'tok-google-org': {
      uid: 'u-org',
      email: 'organizer@gmail.com',
      email_verified: true,
      name: 'Organizador Madrid',
      firebase: { sign_in_provider: 'google.com' },
    },
    'tok-google-store': {
      uid: 'u-store',
      email: 'owner@tiendamagic.es',
      email_verified: true,
      name: 'Tienda Magic Owner',
      firebase: { sign_in_provider: 'google.com' },
    },
    'tok-password': {
      uid: 'u-pw',
      email: 'pw@example.com',
      email_verified: true,
      name: 'Password User',
      firebase: { sign_in_provider: 'password' },
    },
    'tok-admin': {
      uid: 'u-admin',
      email: 'admin@topcut.test',
      email_verified: true,
      name: 'TopCut Admin',
      firebase: { sign_in_provider: 'google.com' },
    },
    'tok-player': {
      uid: 'u-player',
      email: 'player@test.com',
      email_verified: true,
      name: 'Player One',
      firebase: { sign_in_provider: 'google.com' },
    },
  };

  const getDb = () => db;
  const assertConnected = () => {};
  const usersRepo = createUsersRepo({ getDb, getAuth: () => null });
  const orgsRepo = createOrgsAndMembersRepo({ getDb, assertConnected });
  const storesRepo = createStoresRepo({
    getDb,
    assertConnected,
    ensureDefaultOrganization: orgsRepo.ensureDefaultOrganization,
    getOrganization: orgsRepo.getOrganization,
    syncOrgSnapshotToTournaments: orgsRepo.syncOrgSnapshotToTournaments,
    setUserStoreLink: usersRepo.setUserStoreLink,
  });
  const tournamentsRepo = createTournamentsRepo({
    getDb,
    assertConnected,
    ensureDefaultOrganization: orgsRepo.ensureDefaultOrganization,
    getOrganization: orgsRepo.getOrganization,
    resolveListedOrganizationBySlug: orgsRepo.resolveListedOrganizationBySlug,
  });
  const registrationsRepo = createRegistrationsRepo({
    getDb,
    assertConnected,
    getOrganization: orgsRepo.getOrganization,
  });

  return {
    backend: 'firestore',
    db,
    auditLogs,
    isConnected: () => true,
    getDbName: () => 'mock-onboarding-db',
    connect: async () => ({ connected: true, dbName: 'mock-onboarding-db' }),
    close: async () => {},
    verifyIdToken: async (t) => {
      if (!tokens[t]) throw new Error('Invalid token');
      return tokens[t];
    },
    appendAdminAuditLog: async (entry) => {
      auditLogs.push(entry);
    },
    listAdminAuditLogs: async () => auditLogs,
    ...usersRepo,
    ...orgsRepo,
    ...storesRepo,
    ...tournamentsRepo,
    ...registrationsRepo,
  };
}

describe('lib/store-verification helpers', () => {
  it('validates addresses, domain emails, phones, social handles, progress % and public badges', () => {
    const addr = normalizeStoreAddress(
      { street: 'Calle Mayor 14', postalCode: '28013', city: 'Madrid', province: 'Madrid', country: 'España' },
      { strict: true }
    );
    assert.equal(addr.formattedAddress, 'Calle Mayor 14, 28013, Madrid, Madrid, España');
    assert.throws(() => normalizeStoreAddress({ street: 'X' }, { strict: true }), /código postal/i);

    assert.equal(extractWebsiteDomain('https://www.mitienda.es/torneos').domain, 'mitienda.es');
    assert.throws(() => extractWebsiteDomain('http://localhost:3000'), /dominio web/i);

    const matched = validateDomainEmailMatch('https://www.mitienda.es', 'hola@mitienda.es');
    assert.equal(matched.domain, 'mitienda.es');
    assert.throws(
      () => validateDomainEmailMatch('https://mitienda.es', 'hola@gmail.com'),
      /dominio propio/i
    );
    assert.throws(
      () => validateDomainEmailMatch('https://mitienda.es', 'hola@otradomain.es'),
      /debe pertenecer al dominio/i
    );

    assert.equal(normalizePhoneNumber('+34 600-123-456'), '+34600123456');
    assert.throws(() => normalizePhoneNumber('123'), /teléfono válido/i);

    assert.equal(normalizeSocialHandle('la_forja.mtg'), '@la_forja.mtg');
    assert.equal(normalizeSocialHandle('@@la_forja'), '@la_forja');
    assert.throws(() => normalizeSocialHandle('bad handle!'), /usuario de red social/i);

    assert.equal(computeVerificationProgressPct(null), 0);
    assert.equal(computeVerificationProgressPct('unverified'), 25);
    assert.equal(computeVerificationProgressPct('owner_verified'), 50);
    assert.equal(computeVerificationProgressPct('business_verified'), 75);
    assert.equal(computeVerificationProgressPct('payouts_enabled'), 100);

    assert.equal(
      computePublicVerificationMeta({ type: 'organizer', verificationLevel: 'unverified' }).verificationBadgeLabel,
      'Organizador sin verificar'
    );
    assert.equal(
      computePublicVerificationMeta({ type: 'organizer', verificationLevel: 'owner_verified' }).verificationBadgeLabel,
      'Organizador verificado'
    );
    assert.equal(
      computePublicVerificationMeta({ type: 'store', verificationLevel: 'unverified' }).verificationBadgeLabel,
      'Tienda sin verificar · Tier 0'
    );
    assert.equal(
      computePublicVerificationMeta({ type: 'store', verificationLevel: 'owner_verified' }).verificationBadgeLabel,
      'Tienda verificada · Tier 1'
    );
    assert.equal(
      computePublicVerificationMeta({ type: 'store', verificationLevel: 'business_verified' }).verificationBadgeLabel,
      'Tienda verificada · Tier 2'
    );
    assert.equal(
      computePublicVerificationMeta({ type: 'store', verificationLevel: 'payouts_enabled' }).verificationBadgeLabel,
      'Tienda oficial · Tier 3'
    );
  });
});

describe('Additive Store Onboarding, Level 0, Level 1 Verification & Google-only Gate', () => {
  let app;
  let store;
  let baseUrl;
  const orgH = { Authorization: 'Bearer tok-google-org', 'Content-Type': 'application/json' };
  const storeH = { Authorization: 'Bearer tok-google-store', 'Content-Type': 'application/json' };
  const pwH = { Authorization: 'Bearer tok-password', 'Content-Type': 'application/json' };
  const adminH = { Authorization: 'Bearer tok-admin', 'Content-Type': 'application/json' };
  const playerH = { Authorization: 'Bearer tok-player', 'Content-Type': 'application/json' };

  before(async () => {
    store = createOnboardingMockStore();
    app = await createAppServer({
      store,
      authRequired: true,
      rateLimitMax: 300,
      env: {
        ...process.env,
        ADMIN_OWNER_EMAILS: 'admin@topcut.test',
        PLAYER_ALLOWED_EMAILS: 'player@test.com',
        ALLOW_SIMULATED_VERIFICATION_CODES: 'true',
      },
      adminTokenProvider: async () => '',
    });
    await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${app.server.address().port}`;
  });

  after(async () => {
    if (app) await app.close();
  });

  it('blocks email/password auth on store API when ALLOW_EMAIL_PASSWORD_AUTH is disabled', async () => {
    const cfg = await (await fetch(`${baseUrl}/api/config`)).json();
    assert.equal(cfg.allowEmailPasswordAuth, false);

    const blocked = await fetch(`${baseUrl}/api/tournaments`, { headers: pwH });
    assert.equal(blocked.status, 403);
    assert.equal((await blocked.json()).code, 'google_signin_required');
  });

  it('activates decoupled store (Level 0), preserves prior organizer tournaments, blocks privilege escalation, runs all 3 Level 1 paths and shows badges in /play', async () => {
    // Base organizer creates tournament before activating store
    const tBefore = await (
      await fetch(`${baseUrl}/api/tournaments`, {
        method: 'POST',
        headers: orgH,
        body: JSON.stringify({ name: 'Commander Entre Amigos', format: 'commander', status: 'published' }),
      })
    ).json();
    assert.equal(tBefore.ok, true);
    assert.equal(tBefore.item.storeId, null);
    assert.equal(tBefore.item.organizerUid, 'u-org');

    // Configure organizer public listing so players see 'Organizador sin verificar'
    await fetch(`${baseUrl}/api/account/organization`, {
      method: 'PATCH',
      headers: orgH,
      body: JSON.stringify({ name: 'Org Madrid', slug: 'org-madrid', listed: true }),
    });

    // Activate store for u-org (Level 0 -> unverified, pro beta free)
    const actRes = await fetch(`${baseUrl}/api/store/activate`, {
      method: 'POST',
      headers: orgH,
      body: JSON.stringify({
        name: 'La Forja del Dado',
        address: {
          street: 'Calle Mayor 14',
          postalCode: '28013',
          city: 'Madrid',
          province: 'Madrid',
          country: 'España',
        },
      }),
    });
    assert.equal(actRes.status, 201);
    const actBody = await actRes.json();
    assert.equal(actBody.store.verificationLevel, 'unverified');
    assert.equal(actBody.store.subscriptionTier, 'pro');
    assert.equal(actBody.store.isBetaFreeAccess, true);
    assert.equal(actBody.progressPct, 25);
    assert.equal(actBody.organization.storeActivated, true);
    assert.equal(actBody.organization.verificationBadgeLabel, 'Tienda sin verificar · Tier 0');

    // User doc has decoupled storeId & storeRole link
    const userProf = await store.getUserProfile('u-org');
    assert.equal(userProf.storeId, actBody.store.id);
    assert.equal(userProf.storeRole, 'owner');

    // Prior tournament remains accessible and new tournament links storeId
    const tAfter = await (
      await fetch(`${baseUrl}/api/tournaments`, {
        method: 'POST',
        headers: orgH,
        body: JSON.stringify({ name: 'Modern Tienda', format: 'modern', status: 'published' }),
      })
    ).json();
    assert.equal(tAfter.item.storeId, actBody.store.id);
    const historyList = await (await fetch(`${baseUrl}/api/tournaments`, { headers: orgH })).json();
    assert.equal(historyList.items.length, 2);

    // Attempt privilege escalation via PATCH /api/store/profile and PATCH /api/account/organization
    await fetch(`${baseUrl}/api/store/profile`, {
      method: 'PATCH',
      headers: orgH,
      body: JSON.stringify({
        name: 'La Forja del Dado',
        verificationLevel: 'payouts_enabled',
        subscriptionTier: 'enterprise',
        isBetaFreeAccess: false,
      }),
    });
    await fetch(`${baseUrl}/api/account/organization`, {
      method: 'PATCH',
      headers: orgH,
      body: JSON.stringify({
        verificationLevel: 'payouts_enabled',
        subscriptionTier: 'enterprise',
        storeId: 'evil_id',
      }),
    });
    const afterEsc = await (await fetch(`${baseUrl}/api/store/verification`, { headers: orgH })).json();
    assert.equal(afterEsc.store.verificationLevel, 'unverified');
    assert.equal(afterEsc.store.subscriptionTier, 'pro');
    assert.equal(afterEsc.store.isBetaFreeAccess, true);

    // Public directory shows verification badge without leaking storeId
    const dirTier0 = await (await fetch(`${baseUrl}/api/player/organizers?q=forja`, { headers: playerH })).json();
    assert.equal(dirTier0.organizers.length, 1);
    assert.equal(dirTier0.organizers[0].verificationBadgeLabel, 'Tienda sin verificar · Tier 0');
    for (const k of FORBIDDEN_PUBLIC_ORGANIZATION_KEYS) {
      assert.equal(k in dirTier0.organizers[0], false, `Public leak: ${k}`);
    }

    // Level 1 Path 3: Social DM -> generate code -> submit -> admin reject (stays Level 0) -> resubmit -> admin approve (50%)
    const dmStart = await (
      await fetch(`${baseUrl}/api/store/verification/social-dm/start`, {
        method: 'POST',
        headers: orgH,
        body: JSON.stringify({ platform: 'instagram' }),
      })
    ).json();
    assert.match(dmStart.request.verificationCode, /^VER-\d{4}$/);

    const dmSubmit = await fetch(`${baseUrl}/api/store/verification/social-dm/submit`, {
      method: 'POST',
      headers: orgH,
      body: JSON.stringify({
        requestId: dmStart.request.id,
        platform: 'instagram',
        handle: 'laforjadeldado',
      }),
    });
    assert.equal(dmSubmit.status, 200);

    const adminQueue = await (
      await fetch(`${baseUrl}/api/admin/verifications?status=pending_review`, { headers: adminH })
    ).json();
    assert.equal(adminQueue.requests.length, 1);
    assert.equal(adminQueue.requests[0].payload.handle, '@laforjadeldado');

    const rejectRes = await fetch(`${baseUrl}/api/admin/verifications/${dmStart.request.id}/decision`, {
      method: 'POST',
      headers: adminH,
      body: JSON.stringify({ decision: 'reject', reason: 'No recibimos el DM todavía' }),
    });
    assert.equal(rejectRes.status, 200);
    assert.equal((await rejectRes.json()).store.verificationLevel, 'unverified');

    const dmStart2 = await (
      await fetch(`${baseUrl}/api/store/verification/social-dm/start`, {
        method: 'POST',
        headers: orgH,
        body: JSON.stringify({ platform: 'facebook' }),
      })
    ).json();
    await fetch(`${baseUrl}/api/store/verification/social-dm/submit`, {
      method: 'POST',
      headers: orgH,
      body: JSON.stringify({ requestId: dmStart2.request.id, platform: 'facebook', handle: 'laforjafb' }),
    });
    const approveRes = await fetch(`${baseUrl}/api/admin/verifications/${dmStart2.request.id}/decision`, {
      method: 'POST',
      headers: adminH,
      body: JSON.stringify({ decision: 'approve' }),
    });
    assert.equal(approveRes.status, 200);
    const approvedStore = (await approveRes.json()).store;
    assert.equal(approvedStore.verificationLevel, 'owner_verified');
    assert.ok(store.auditLogs.some((l) => l.action === 'store.verification_approved'));

    // Public directory now shows Tier 1 badge
    const dirTier1 = await (await fetch(`${baseUrl}/api/player/organizers?q=forja`, { headers: playerH })).json();
    assert.equal(dirTier1.organizers[0].verificationBadgeLabel, 'Tienda verificada · Tier 1');
    assert.equal(dirTier1.organizers[0].verificationTier, 1);

    // Second store: test Domain Email (reject Gmail, verify matching domain) & Google Phone
    await fetch(`${baseUrl}/api/store/activate`, {
      method: 'POST',
      headers: storeH,
      body: JSON.stringify({
        name: 'Tienda Magic Web',
        address: { street: 'Gran Via 1', postalCode: '28001', city: 'Madrid', province: 'Madrid', country: 'España' },
      }),
    });

    const gmailErr = await fetch(`${baseUrl}/api/store/verification/domain-email/request`, {
      method: 'POST',
      headers: storeH,
      body: JSON.stringify({ websiteUrl: 'https://tiendamagic.es', email: 'owner@gmail.com' }),
    });
    assert.equal(gmailErr.status, 400);

    const domReq = await (
      await fetch(`${baseUrl}/api/store/verification/domain-email/request`, {
        method: 'POST',
        headers: storeH,
        body: JSON.stringify({ websiteUrl: 'https://www.tiendamagic.es', email: 'owner@tiendamagic.es' }),
      })
    ).json();
    assert.equal(domReq.ok, true);
    assert.ok(domReq.simulatedCode);

    const domConfirm = await (
      await fetch(`${baseUrl}/api/store/verification/domain-email/confirm`, {
        method: 'POST',
        headers: storeH,
        body: JSON.stringify({ requestId: domReq.request.id, code: domReq.simulatedCode }),
      })
    ).json();
    assert.equal(domConfirm.ok, true);
    assert.equal(domConfirm.store.verificationLevel, 'owner_verified');
    assert.equal(domConfirm.progressPct, 50);

    const phoneReq = await (
      await fetch(`${baseUrl}/api/store/verification/google-phone/request`, {
        method: 'POST',
        headers: storeH,
        body: JSON.stringify({ phone: '+34 611 222 333', googleMapsUrl: 'https://maps.google.com/?q=Madrid' }),
      })
    ).json();
    assert.equal(phoneReq.ok, true);
    const phoneConfirm = await (
      await fetch(`${baseUrl}/api/store/verification/google-phone/confirm`, {
        method: 'POST',
        headers: storeH,
        body: JSON.stringify({ requestId: phoneReq.request.id, code: phoneReq.simulatedCode }),
      })
    ).json();
    assert.equal(phoneConfirm.ok, true);
    assert.equal(phoneConfirm.store.verificationLevel, 'owner_verified');
  });

  it('auto-generates unique public slugs and validates availability via slug-check', async () => {
    // Unit checks on slug candidate generation
    assert.equal(buildBaseOrganizationSlug('Jose Doyague', 'josedoy97@gmail.com'), 'jose-doyague');
    assert.equal(buildBaseOrganizationSlug('Mi tienda', 'josedoy97@gmail.com'), 'josedoy97');
    assert.equal(buildBaseOrganizationSlug('mi@correo.es', 'player.one@gmail.com'), 'player-one');
    const cands = buildOrganizationSlugCandidates({
      name: 'Jose Doyague',
      email: 'josedoy97@gmail.com',
      organizationId: 'org_u-org',
    });
    assert.ok(cands.length >= 5);
    assert.ok(cands.every((c) => !c.includes('@') && !c.includes('gmail')));
    assert.equal(cands[0], 'jose-doyague');
    assert.ok(cands.includes('jose-doyague-97'));

    const orgH = {
      Authorization: 'Bearer tok-google-org',
      'Content-Type': 'application/json',
    };
    const storeH = {
      Authorization: 'Bearer tok-google-store',
      'Content-Type': 'application/json',
    };

    // Clear previous test's slug so we verify suggestedSlug generation on unset slug
    const clearRes = await fetch(`${baseUrl}/api/account/organization`, {
      method: 'PATCH',
      headers: orgH,
      body: JSON.stringify({ slug: null, listed: false }),
    });
    assert.equal(clearRes.status, 200);

    // GET /api/account/organization suggests a unique slug when unset
    const getOrgRes = await fetch(`${baseUrl}/api/account/organization`, { headers: orgH });
    const getOrg = await getOrgRes.json();
    assert.equal(getOrgRes.status, 200);
    assert.equal(getOrg.ok, true);
    assert.equal(getOrg.organization.slug, null);
    assert.ok(getOrg.organization.suggestedSlug);
    assert.equal(getOrg.organization.suggestedSlug.includes('@'), false);

    // Unused valid slug -> available
    const availRes = await (
      await fetch(`${baseUrl}/api/account/organization/slug-check?slug=organizador-madrid-test`, {
        headers: orgH,
      })
    ).json();
    assert.equal(availRes.ok, true);
    assert.equal(availRes.valid, true);
    assert.equal(availRes.available, true);

    // Reserved slug -> invalid
    const reservedRes = await (
      await fetch(`${baseUrl}/api/account/organization/slug-check?slug=admin`, {
        headers: orgH,
      })
    ).json();
    assert.equal(reservedRes.ok, true);
    assert.equal(reservedRes.valid, false);
    assert.equal(reservedRes.available, false);

    // Another org claims slug 'la-forja-unica'
    const claimRes = await fetch(`${baseUrl}/api/account/organization`, {
      method: 'PATCH',
      headers: storeH,
      body: JSON.stringify({ name: 'La Forja Unica', slug: 'la-forja-unica', listed: true }),
    });
    assert.equal(claimRes.status, 200);

    // First org sees it as unavailable + gets a free suggestedSlug
    const takenRes = await (
      await fetch(
        `${baseUrl}/api/account/organization/slug-check?slug=la-forja-unica&name=La+Forja+Unica`,
        { headers: orgH }
      )
    ).json();
    assert.equal(takenRes.ok, true);
    assert.equal(takenRes.valid, true);
    assert.equal(takenRes.available, false);
    assert.ok(takenRes.suggestedSlug && takenRes.suggestedSlug !== 'la-forja-unica');

    // Owning org sees its own slug as available + ownedBySelf
    const selfRes = await (
      await fetch(`${baseUrl}/api/account/organization/slug-check?slug=la-forja-unica`, {
        headers: storeH,
      })
    ).json();
    assert.equal(selfRes.ok, true);
    assert.equal(selfRes.valid, true);
    assert.equal(selfRes.available, true);
    assert.equal(selfRes.ownedBySelf, true);
  });

  it('finds legacy orgs without nameLower (accent-insensitive & by type) and syncs listed <-> allowInPublicDirectory', async () => {
    // Seed a legacy club doc missing nameLower directly in mock Firestore
    await store.db.collection('organizations').doc('org_legacy_club').set({
      schemaVersion: 1,
      type: 'club',
      name: 'Círculo Chamberí Magic',
      slug: 'circulo-chamberi-magic',
      listed: true,
      allowInPublicDirectory: true,
      city: 'Madrid',
      zoneCode: 'ES-28',
      ownerUid: 'u-legacy',
    });
    await store.db.collection('organizationSlugs').doc('circulo-chamberi-magic').set({
      schemaVersion: 1,
      slug: 'circulo-chamberi-magic',
      organizationId: 'org_legacy_club',
    });

    // Mid-word + accent-insensitive + type=club search must find legacy doc without nameLower
    const byAccent = await (
      await fetch(`${baseUrl}/api/player/organizers?q=chamberi&type=club`, { headers: playerH })
    ).json();
    assert.equal(byAccent.ok, true);
    assert.equal(byAccent.organizers.length, 1);
    assert.equal(byAccent.organizers[0].slug, 'circulo-chamberi-magic');
    assert.equal(byAccent.organizers[0].type, 'club');

    // Sync check: turning allowInPublicDirectory off in /api/store/profile sets org.listed=false
    const hideRes = await fetch(`${baseUrl}/api/store/profile`, {
      method: 'PATCH',
      headers: orgH,
      body: JSON.stringify({ allowInPublicDirectory: false }),
    });
    assert.equal(hideRes.status, 200);
    const hiddenDir = await (
      await fetch(`${baseUrl}/api/player/organizers?q=forja`, { headers: playerH })
    ).json();
    assert.equal(hiddenDir.organizers.some((o) => o.name === 'La Forja del Dado'), false);
    const hiddenOrg = await store.getOrganization('org_u-org');
    assert.equal(hiddenOrg.listed, false);

    // Turning allowInPublicDirectory back on restores org.listed=true & searchability
    const showRes = await fetch(`${baseUrl}/api/store/profile`, {
      method: 'PATCH',
      headers: orgH,
      body: JSON.stringify({ allowInPublicDirectory: true }),
    });
    assert.equal(showRes.status, 200);
    const shownDir = await (
      await fetch(`${baseUrl}/api/player/organizers?q=forja&type=store`, { headers: playerH })
    ).json();
    assert.equal(shownDir.organizers.some((o) => o.name === 'La Forja del Dado'), true);

    // Turning listed off via /api/account/organization syncs store.allowInPublicDirectory=false
    const unlistedRes = await fetch(`${baseUrl}/api/account/organization`, {
      method: 'PATCH',
      headers: orgH,
      body: JSON.stringify({ listed: false }),
    });
    assert.equal(unlistedRes.status, 200);
    const orgStore = await store.getStoreByOrganizationId('org_u-org');
    assert.equal(orgStore.allowInPublicDirectory, false);
  });
});
