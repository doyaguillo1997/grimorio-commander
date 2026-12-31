import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createAppServer } from '../server.mjs';
import {
  buildCreditPrizeItems,
  calcTournament,
  calcVoucherDistribution,
} from '../public/calc.mjs';
import * as storage from '../public/storage.js';

import {
  DEFAULT_TOURNAMENT_PUBLIC_VISIBILITY,
  FORBIDDEN_PUBLIC_FINANCIAL_KEYS,
  FORBIDDEN_PUBLIC_ORGANIZATION_KEYS,
  TOURNAMENT_STATUSES,
  canTransitionTournamentStatus,
  mergeTournamentForStaff,
  normalizeTournamentPublicVisibility,
  sanitizePublicOrganizerName,
  splitTournamentRecord,
  toPublicOrganizationView,
  toPublicTournamentDetailView,
  toPublicTournamentView,
} from '../lib/tournament-privacy.mjs';
import { defaultOrgIdForUser } from '../db/firestore/collections.mjs';

function createMockMultiUserStore() {
  const events = new Map();
  const financials = new Map();
  const profiles = new Map();
  let seq = 1;

  const tokens = {
    'token-alice': {
      uid: 'alice',
      email: 'alice@example.com',
      email_verified: true,
      name: 'Alice',
      firebase: { sign_in_provider: 'google.com' },
    },
    'token-bob': {
      uid: 'bob',
      email: 'bob@example.com',
      email_verified: true,
      name: 'Bob',
      firebase: { sign_in_provider: 'google.com' },
    },
  };

  return {
    backend: 'firestore',
    events,
    financials,
    isConnected: () => true,
    getDbName: () => 'mock-firestore',
    async connect() {
      return { connected: true, dbName: 'mock-firestore' };
    },
    async verifyIdToken(token) {
      const user = tokens[token];
      if (!user) throw new Error('Invalid token');
      return user;
    },
    async getUserProfile(uid) {
      return profiles.get(uid) || { uid, preferences: { theme: 'codex-dark' } };
    },
    async upsertUserProfile(uid, patch = {}) {
      const next = {
        uid,
        displayName: patch.displayName || '',
        email: patch.email || '',
        preferences: { theme: 'codex-dark', ...(patch.preferences || {}) },
        updatedAt: new Date().toISOString(),
      };
      profiles.set(uid, next);
      return next;
    },
    async getOrganizationAccess() {
      return null;
    },
    async listTournaments({ format, status, currency, q } = {}, { organizationId } = {}) {
      if (!organizationId) throw new Error('organizationId requerido');
      const out = [];
      for (const ev of events.values()) {
        if (ev.organizationId !== organizationId) continue;
        const fin = financials.get(`${organizationId}/${ev.id}`) || null;
        const item = mergeTournamentForStaff(ev, fin);
        if (format && item.format !== format) continue;
        if (status && item.status !== status) continue;
        if (currency && item.currency !== currency) continue;
        if (q && !String(item.name || '').toLowerCase().includes(String(q).toLowerCase())) {
          continue;
        }
        out.push(item);
      }
      return out;
    },
    async insertTournament(doc, { organizationId, uid, status = 'draft' } = {}) {
      const orgId = organizationId || defaultOrgIdForUser(uid);
      const id = `doc-${seq++}`;
      const { eventDoc, financialDoc } = splitTournamentRecord(doc, {
        tournamentId: id,
        organizationId: orgId,
        createdByUid: uid,
        status,
      });
      const storedEvent = { id, ...eventDoc };
      events.set(id, storedEvent);
      financials.set(`${orgId}/${id}`, { id, ...financialDoc });
      return mergeTournamentForStaff(storedEvent, financialDoc);
    },
    async updateTournamentStatus(id, nextStatus, { organizationId, currentRound } = {}) {
      if (!TOURNAMENT_STATUSES.includes(nextStatus)) {
        const err = new Error('Estado inválido');
        err.statusCode = 400;
        throw err;
      }
      const ev = events.get(id);
      if (!ev || ev.organizationId !== organizationId) return null;
      if (!canTransitionTournamentStatus(ev.status, nextStatus)) {
        const err = new Error(`Transición no permitida: ${ev.status} -> ${nextStatus}`);
        err.statusCode = 400;
        throw err;
      }
      const now = new Date().toISOString();
      const updated = {
        ...ev,
        status: nextStatus,
        updatedAt: now,
        ...(nextStatus === 'published' && !ev.publishedAt ? { publishedAt: now } : {}),
        ...(nextStatus === 'in_progress' && !ev.startedAt ? { startedAt: now } : {}),
        ...(nextStatus === 'closed' && !ev.closedAt ? { closedAt: now } : {}),
        ...(currentRound !== undefined ? { currentRound: Math.trunc(Number(currentRound)) } : {}),
      };
      events.set(id, updated);
      const fin = financials.get(`${organizationId}/${id}`) || null;
      return mergeTournamentForStaff(updated, fin);
    },
    async updateTournamentPublicVisibility(id, visibilityPatch, { organizationId } = {}) {
      const ev = events.get(id);
      if (!ev || ev.organizationId !== organizationId) return null;
      const nextVisibility = normalizeTournamentPublicVisibility(visibilityPatch, ev.publicVisibility);
      const updated = { ...ev, publicVisibility: nextVisibility, updatedAt: new Date().toISOString() };
      events.set(id, updated);
      const fin = financials.get(`${organizationId}/${id}`) || null;
      return mergeTournamentForStaff(updated, fin);
    },
    async deleteTournament(id, { organizationId } = {}) {
      const ev = events.get(id);
      if (!ev || ev.organizationId !== organizationId) return false;
      events.delete(id);
      financials.delete(`${organizationId}/${id}`);
      return true;
    },
    async aggregateOrganizationSummary(filters = {}, { organizationId } = {}) {
      const items = await this.listTournaments(filters, { organizationId });
      return {
        byFormat: [],
        byMonth: [],
        totals: { tournaments: items.length },
      };
    },
    async close() {},
  };
}

describe('Security, Auth & Strict Per-User Isolation', () => {
  let app;
  let store;
  let baseUrl;
  let aliceFirstId;

  before(async () => {
    store = createMockMultiUserStore();
    app = await createAppServer({
      store,
      authRequired: true,
      rateLimitMax: 45,
      rateLimitWindowMs: 60_000,
    });
    await new Promise((resolve) => {
      app.server.listen(0, '127.0.0.1', () => resolve());
    });
    const { port } = app.server.address();
    baseUrl = `http://127.0.0.1:${port}`;
  });

  after(async () => {
    if (app) await app.close();
  });

  it('1) Rejects unauthenticated requests to protected API endpoints with 401', async () => {
    const checks = [
      ['GET', '/api/tournaments'],
      ['POST', '/api/tournaments'],
      ['DELETE', '/api/tournaments/doc-1'],
      ['GET', '/api/insights?currency=eur'],
      ['GET', '/api/profile'],
    ];
    for (const [method, urlPath] of checks) {
      const res = await fetch(`${baseUrl}${urlPath}`, { method });
      assert.equal(res.status, 401, `${method} ${urlPath} must return 401 without token`);
    }
    const badToken = await fetch(`${baseUrl}/api/tournaments`, {
      headers: { Authorization: 'Bearer invalid-token' },
    });
    assert.equal(badToken.status, 401);
  });

  it('2) Strictly isolates tournament CRUD and insights per user', async () => {
    const aliceHeaders = {
      Authorization: 'Bearer token-alice',
      'Content-Type': 'application/json',
    };
    const bobHeaders = {
      Authorization: 'Bearer token-bob',
      'Content-Type': 'application/json',
    };

    // Alice tries to spoof uid: 'bob' in payload; backend must force organizationId: 'org_alice'
    const a1 = await fetch(`${baseUrl}/api/tournaments`, {
      method: 'POST',
      headers: aliceHeaders,
      body: JSON.stringify({
        uid: 'bob',
        name: 'Alice Commander 1',
        playedAt: '2026-12-20',
        format: 'commander',
        currency: 'eur',
        notes: 'Privado: liquidar stock parado',
        config: {
          players: 16,
          currency: 'eur',
          profitMode: 'entry',
          fixedEntryFee: 15,
          extraCosts: 20,
          targetProfit: 80,
          prizes: [
            {
              kind: 'card',
              name: 'Sol Ring',
              imageUrl: 'javascript:alert(1)',
              imageSmall: 'https://cards.scryfall.io/small/front/a/b/ab.jpg',
              qty: 1,
              place: '1º',
              manualPrice: 2,
              storeMarginPct: 45,
              deadStock: true,
            },
          ],
        },
      }),
    });
    assert.equal(a1.status, 201);
    const a1Body = await a1.json();
    aliceFirstId = a1Body.item.id;
    assert.equal(a1Body.item.organizationId, 'org_alice');
    assert.equal(a1Body.item.createdByUid, 'alice');
    assert.equal(a1Body.item.status, 'draft');
    assert.equal(a1Body.item.config.prizes[0].imageUrl, '');
    assert.equal(
      a1Body.item.config.prizes[0].imageSmall,
      'https://cards.scryfall.io/small/front/a/b/ab.jpg'
    );

    const a2 = await fetch(`${baseUrl}/api/tournaments`, {
      method: 'POST',
      headers: aliceHeaders,
      body: JSON.stringify({ name: 'Alice Commander 2', playedAt: '2026-12-21', format: 'commander', currency: 'eur' }),
    });
    assert.equal(a2.status, 201);

    const b1 = await fetch(`${baseUrl}/api/tournaments`, {
      method: 'POST',
      headers: bobHeaders,
      body: JSON.stringify({ name: 'Bob Commander 1', playedAt: '2026-12-22', format: 'commander', currency: 'eur' }),
    });
    assert.equal(b1.status, 201);

    const aliceList = await (
      await fetch(`${baseUrl}/api/tournaments`, { headers: { Authorization: 'Bearer token-alice' } })
    ).json();
    assert.equal(aliceList.items.length, 2);
    assert.ok(aliceList.items.every((i) => i.organizationId === 'org_alice'));

    const bobList = await (
      await fetch(`${baseUrl}/api/tournaments`, { headers: { Authorization: 'Bearer token-bob' } })
    ).json();
    assert.equal(bobList.items.length, 1);
    assert.equal(bobList.items[0].name, 'Bob Commander 1');

    const bobInsights = await (
      await fetch(`${baseUrl}/api/insights?currency=eur`, {
        headers: { Authorization: 'Bearer token-bob' },
      })
    ).json();
    assert.equal(bobInsights.summary.totals.tournaments, 1);

    // Bob cannot delete Alice's tournament
    const bobDeleteAlice = await fetch(`${baseUrl}/api/tournaments/${aliceFirstId}`, {
      method: 'DELETE',
      headers: { Authorization: 'Bearer token-bob' },
    });
    assert.equal(bobDeleteAlice.status, 404);

    // Alice still has both items
    const aliceListAfter = await (
      await fetch(`${baseUrl}/api/tournaments`, { headers: { Authorization: 'Bearer token-alice' } })
    ).json();
    assert.equal(aliceListAfter.items.length, 2);
  });

  it('3) Sends hardened security headers and blocks cross-origin evil Origin', async () => {
    const res = await fetch(`${baseUrl}/api/health`, {
      headers: { Origin: 'https://evil.example' },
    });
    assert.equal(res.status, 200);
    const healthBody = await res.json();
    assert.equal('dbName' in healthBody, false);
    assert.ok(res.headers.get('content-security-policy')?.includes("object-src 'none'"));
    assert.equal(res.headers.get('x-frame-options'), 'DENY');
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.equal(res.headers.get('access-control-allow-origin'), null);

    // Dotfiles blocked
    const dotRes = await fetch(`${baseUrl}/.nojekyll`);
    assert.equal(dotRes.status, 403);
  });

  it('4) Rejects non-JSON Content-Type (415) and oversized payloads > 64 KB (413)', async () => {
    const badCt = await fetch(`${baseUrl}/api/tournaments`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer token-alice',
        'Content-Type': 'text/plain',
      },
      body: 'not json',
    });
    assert.equal(badCt.status, 415);

    const huge = JSON.stringify({ name: 'x'.repeat(70 * 1024) });
    const tooBig = await fetch(`${baseUrl}/api/tournaments`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer token-alice',
        'Content-Type': 'application/json',
      },
      body: huge,
    });
    assert.equal(tooBig.status, 413);
  });

  it('4b) Serves /api/meta-staples for valid 1v1 formats and rejects unsupported ones', async () => {
    const okRes = await fetch(`${baseUrl}/api/meta-staples?format=modern`);
    assert.equal(okRes.status, 200);
    const data = await okRes.json();
    assert.equal(data.ok, true);
    assert.equal(data.format, 'modern');
    assert.ok(Array.isArray(data.items) && data.items.length > 0);
    assert.equal(typeof data.items[0][0], 'string');
    assert.equal(typeof data.items[0][1], 'number');
    assert.equal(typeof data.items[0][2], 'number');

    const badRes = await fetch(`${baseUrl}/api/meta-staples?format=invalid_fmt`);
    assert.equal(badRes.status, 400);
  });

  it('2b) Physically separates public event docs from private store financials and enforces lifecycle', async () => {
    const aliceEvent = store.events.get(aliceFirstId);
    const aliceFin = store.financials.get(`org_alice/${aliceFirstId}`);
    assert.ok(aliceEvent);
    assert.ok(aliceFin);

    for (const key of FORBIDDEN_PUBLIC_FINANCIAL_KEYS) {
      assert.equal(key in aliceEvent, false, `Private key "${key}" leaked into tournaments/{tid}`);
    }
    assert.equal('storeMarginPct' in (aliceEvent.publicPrizes[0] || {}), false);
    assert.equal('deadStock' in (aliceEvent.publicPrizes[0] || {}), false);
    assert.equal('manualPrice' in (aliceEvent.publicPrizes[0] || {}), false);

    const publicView = toPublicTournamentView({
      ...aliceEvent,
      netProfit: 999,
      storeMarginPct: 50,
      notes: 'secret',
    });
    for (const key of FORBIDDEN_PUBLIC_FINANCIAL_KEYS) {
      assert.equal(key in publicView, false, `Private key "${key}" leaked into toPublicTournamentView`);
    }

    assert.ok(aliceFin.config);
    assert.ok(aliceFin.metrics);
    assert.equal(aliceFin.notes, 'Privado: liquidar stock parado');

    const aliceH = {
      Authorization: 'Bearer token-alice',
      'Content-Type': 'application/json',
    };
    const bobH = {
      Authorization: 'Bearer token-bob',
      'Content-Type': 'application/json',
    };

    // draft -> published -> in_progress (round 1) -> closed
    const pubRes = await fetch(`${baseUrl}/api/tournaments/${aliceFirstId}/status`, {
      method: 'PATCH',
      headers: aliceH,
      body: JSON.stringify({ status: 'published' }),
    });
    assert.equal(pubRes.status, 200);
    const pubBody = await pubRes.json();
    assert.equal(pubBody.item.status, 'published');
    assert.ok(pubBody.item.publishedAt);

    const startRes = await fetch(`${baseUrl}/api/tournaments/${aliceFirstId}/status`, {
      method: 'PATCH',
      headers: aliceH,
      body: JSON.stringify({ status: 'in_progress', currentRound: 1 }),
    });
    assert.equal(startRes.status, 200);
    const startBody = await startRes.json();
    assert.equal(startBody.item.status, 'in_progress');
    assert.equal(startBody.item.currentRound, 1);
    assert.ok(startBody.item.startedAt);

    // Bob cannot change Alice's tournament status
    const bobStatusRes = await fetch(`${baseUrl}/api/tournaments/${aliceFirstId}/status`, {
      method: 'PATCH',
      headers: bobH,
      body: JSON.stringify({ status: 'closed' }),
    });
    assert.equal(bobStatusRes.status, 404);

    const closeRes = await fetch(`${baseUrl}/api/tournaments/${aliceFirstId}/status`, {
      method: 'PATCH',
      headers: aliceH,
      body: JSON.stringify({ status: 'closed' }),
    });
    assert.equal(closeRes.status, 200);
    const closeBody = await closeRes.json();
    assert.equal(closeBody.item.status, 'closed');
    assert.ok(closeBody.item.closedAt);

    // Reopening a closed tournament must be rejected with 400
    const reopenRes = await fetch(`${baseUrl}/api/tournaments/${aliceFirstId}/status`, {
      method: 'PATCH',
      headers: aliceH,
      body: JSON.stringify({ status: 'draft' }),
    });
    assert.equal(reopenRes.status, 400);

    // Invalid status must be rejected with 400
    const bogusRes = await fetch(`${baseUrl}/api/tournaments/${aliceFirstId}/status`, {
      method: 'PATCH',
      headers: aliceH,
      body: JSON.stringify({ status: 'archived' }),
    });
    assert.equal(bogusRes.status, 400);
  });

  it('2c) Protects public org/event projections and enforces organizer-controlled attendee/ELO visibility', async () => {
    const publicOrg = toPublicOrganizationView({
      id: 'org_alice',
      organizationId: 'org_alice',
      ownerUid: 'alice',
      ownerEmail: 'alice@example.com',
      ownerName: 'Alice Owner',
      billing: { planTier: 'pro', stripeCustomerId: 'cus_123' },
      slug: 'comarca-games',
      name: 'Comarca Games',
      type: 'store',
      city: 'Madrid',
      country: 'ES',
      zoneCode: 'ES-28',
      description: 'Tienda MTG',
      logoUrl: 'https://example.com/logo.png',
    });
    for (const forbidden of FORBIDDEN_PUBLIC_ORGANIZATION_KEYS) {
      assert.equal(forbidden in publicOrg, false, `Forbidden org key "${forbidden}" leaked`);
    }
    assert.equal(publicOrg.slug, 'comarca-games');
    assert.equal(sanitizePublicOrganizerName('alice@example.com', 'Mi tienda'), 'Mi tienda');

    const aliceH = { Authorization: 'Bearer token-alice', 'Content-Type': 'application/json' };
    const bobH = { Authorization: 'Bearer token-bob', 'Content-Type': 'application/json' };

    const createdRes = await fetch(`${baseUrl}/api/tournaments`, {
      method: 'POST',
      headers: aliceH,
      body: JSON.stringify({
        name: 'Visibility Test FNM',
        playedAt: '2026-12-25',
        format: 'modern',
        currency: 'eur',
        status: 'published',
        publicVisibility: { showAverageElo: true },
      }),
    });
    assert.equal(createdRes.status, 201);
    const tid = (await createdRes.json()).item.id;
    const rawEv = store.events.get(tid);
    rawEv.registeredCount = 12;
    rawEv.eloStats = { averageElo: 1580, minElo: 1320, maxElo: 1840, ratedPlayersCount: 10 };

    const sampleRegs = [
      { playerUid: 'u1', playerEmail: 'secret1@test.com', playerDisplayName: 'Javi', playerElo: 1650, registeredAt: '2026-12-20T10:00:00Z' },
      { playerUid: 'u2', playerEmail: 'secret2@test.com', playerDisplayName: 'Marta', playerElo: 1510, registeredAt: '2026-12-20T11:00:00Z' },
    ];
    const sampleStandings = [
      { rank: 1, playerUid: 'u1', playerEmail: 'secret1@test.com', playerDisplayName: 'Javi', points: 9, playerElo: 1650 },
    ];

    // Never leaks organizationId or actualPlayers in public view
    const basePub = toPublicTournamentView(rawEv);
    assert.equal('organizationId' in basePub, false);
    assert.equal('actualPlayers' in basePub, false);
    assert.equal('createdByUid' in basePub, false);
    assert.equal(basePub.registeredCount, 12);
    assert.equal(basePub.eloStats.averageElo, 1580);

    // Default: attendees list hidden, standings hidden, ELO average visible when opted in
    const detailDefault = toPublicTournamentDetailView(rawEv, {
      registrations: sampleRegs,
      standings: sampleStandings,
    });
    assert.equal(detailDefault.attendees, null);
    assert.equal(detailDefault.standings, null);

    // Non-boolean flag rejected with 400; empty payload rejected with 400; Bob gets 404
    assert.equal(
      (await fetch(`${baseUrl}/api/tournaments/${tid}/visibility`, {
        method: 'PATCH',
        headers: aliceH,
        body: JSON.stringify({ showAttendeesList: 'yes' }),
      })).status,
      400
    );
    assert.equal(
      (await fetch(`${baseUrl}/api/tournaments/${tid}/visibility`, {
        method: 'PATCH',
        headers: aliceH,
        body: JSON.stringify({ unknownFlag: true }),
      })).status,
      400
    );
    assert.equal(
      (await fetch(`${baseUrl}/api/tournaments/${tid}/visibility`, {
        method: 'PATCH',
        headers: bobH,
        body: JSON.stringify({ showAttendeesList: true }),
      })).status,
      404
    );

    // Hide count & average ELO, show attendees WITHOUT individual ELO
    const v1 = await (await fetch(`${baseUrl}/api/tournaments/${tid}/visibility`, {
      method: 'PATCH',
      headers: aliceH,
      body: JSON.stringify({
        showRegisteredCount: false,
        showAverageElo: false,
        showAttendeesList: true,
        showPlayerElo: false,
      }),
    })).json();
    assert.equal(v1.ok, true);
    const detailNoElo = toPublicTournamentDetailView(store.events.get(tid), {
      registrations: sampleRegs,
      standings: sampleStandings,
    });
    assert.equal(detailNoElo.registeredCount, null);
    assert.equal(detailNoElo.eloStats, null);
    assert.equal(detailNoElo.attendees.length, 2);
    assert.deepEqual(Object.keys(detailNoElo.attendees[0]).sort(), ['displayName', 'registeredAt']);

    // Show attendees WITH individual ELO + standings WITH ELO (never uid/email)
    const v2 = await (await fetch(`${baseUrl}/api/tournaments/${tid}/visibility`, {
      method: 'PATCH',
      headers: aliceH,
      body: JSON.stringify({ showPlayerElo: true, showStandings: true }),
    })).json();
    assert.equal(v2.ok, true);
    const detailWithElo = toPublicTournamentDetailView(store.events.get(tid), {
      registrations: sampleRegs,
      standings: sampleStandings,
    });
    assert.deepEqual(Object.keys(detailWithElo.attendees[0]).sort(), ['displayName', 'elo', 'registeredAt']);
    assert.equal(detailWithElo.attendees[0].elo, 1650);
    assert.equal(detailWithElo.standings[0].elo, 1650);
    assert.equal('playerEmail' in detailWithElo.standings[0], false);
    assert.equal('playerUid' in detailWithElo.standings[0], false);
  });

  it('5) Enforces per-IP rate limiting with 429', async () => {
    let saw429 = false;
    for (let i = 0; i < 60; i += 1) {
      const r = await fetch(`${baseUrl}/api/health`);
      if (r.status === 429) {
        saw429 = true;
        assert.ok(r.headers.get('retry-after'));
        break;
      }
    }
    assert.equal(saw429, true, 'Expected rate limiter to return 429 after exceeding max');
  });

  it('6) Supports direct credit pool math for guests and removes demo seeding export', () => {
    assert.equal('seedSampleHistory' in storage, false);

    const sim = calcVoucherDistribution({
      directPoolFace: 120,
      players: 16,
      storeMarginPct: 40,
      preset: 'top4',
      roundingStep: 1,
    });
    assert.equal(sim.poolFaceValue, 120);
    assert.equal(sim.allocatedFace, 120);
    assert.equal(sim.storeRealCost, 72);

    const items = buildCreditPrizeItems(sim.rows, 40, 'eur');
    assert.equal(items.length, 3);

    const fixedRes = calcTournament({
      players: 16,
      profitMode: 'fixed',
      targetProfit: 48,
      extraCosts: 0,
      roundingStep: 1,
      prizes: items,
    });
    assert.equal(fixedRes.prizeTotal, 72);
    assert.equal(fixedRes.prizeMarketTotal, 120);
    assert.equal(fixedRes.entryFee, 8);
    assert.equal(fixedRes.actualProfit, 56);

    const pctRes = calcTournament({
      players: 16,
      profitMode: 'percent',
      targetProfitPct: 50,
      extraCosts: 0,
      roundingStep: 1,
      prizes: items,
    });
    assert.equal(pctRes.prizeTotal, 72);
    assert.ok(pctRes.actualRevenue >= 108);
  });

  it('7) Strips dev/connection UI strings and fantasy RPG copy from frontend files', () => {
    const files = ['public/index.html', 'public/app.js', 'public/auth.js', 'public/styles.css'];
    const banned = [
      'db-status-pill',
      'insights-source-pill',
      'Guardado en Firestore',
      'Guardado en MongoDB',
      'Guardado en localStorage',
      'MongoDB $facet',
      'Pool Scryfall:',
      'Catálogo offline de respaldo',
      'Bote ejemplo',
      'Authorized domains',
      'Grimorio',
      'Códice',
      'Tributo y Regla',
      'Arcas y Gastos',
      'Balance del Botín',
      'Forja de Premios',
      'Botín por Tramos',
      'Oráculo',
      'línea dorada',
      'Cinzel',
    ];
    for (const file of files) {
      const content = fs.readFileSync(file, 'utf8');
      for (const needle of banned) {
        assert.equal(
          content.includes(needle),
          false,
          `Found banned non-production/fantasy string "${needle}" in ${file}`
        );
      }
    }

    const html = fs.readFileSync('public/index.html', 'utf8');
    assert.equal(
      html.includes('type="date"'),
      false,
      'All date inputs must use the custom themed datepicker instead of native type="date"'
    );
    assert.equal(fs.existsSync('public/favicon.svg'), true);
    assert.equal(fs.existsSync('public/datepicker.js'), true);
    assert.equal(fs.existsSync('public/tutorial-player.js'), true);
  });
});
