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

function createMockMultiUserStore() {
  const byUser = new Map();
  const profiles = new Map();
  let seq = 1;

  const tokens = {
    'token-alice': { uid: 'alice', email: 'alice@example.com', name: 'Alice' },
    'token-bob': { uid: 'bob', email: 'bob@example.com', name: 'Bob' },
  };

  const ensureBucket = (uid) => {
    if (!byUser.has(uid)) byUser.set(uid, []);
    return byUser.get(uid);
  };

  return {
    backend: 'firestore',
    isConnected: () => true,
    getDbName: () => 'mock-firestore',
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
    async listTournaments({ format, currency, q } = {}, { uid } = {}) {
      if (!uid) throw new Error('uid requerido');
      const items = ensureBucket(uid);
      return items.filter((item) => {
        if (format && item.format !== format) return false;
        if (currency && item.currency !== currency) return false;
        if (q && !String(item.name || '').toLowerCase().includes(String(q).toLowerCase())) {
          return false;
        }
        return true;
      });
    },
    async insertTournament(doc, { uid } = {}) {
      if (!uid) throw new Error('uid requerido');
      const record = { ...doc, id: `doc-${seq++}`, uid, createdAt: new Date().toISOString() };
      ensureBucket(uid).push(record);
      return record;
    },
    async deleteTournament(id, { uid } = {}) {
      if (!uid) throw new Error('uid requerido');
      const list = ensureBucket(uid);
      const idx = list.findIndex((item) => item.id === id);
      if (idx === -1) return false;
      list.splice(idx, 1);
      return true;
    },
    async aggregateMongoSummary(filters = {}, { uid } = {}) {
      const items = await this.listTournaments(filters, { uid });
      return {
        byFormat: [],
        byMonth: [],
        totals: { tournaments: items.length },
      };
    },
    async closeMongo() {},
  };
}

describe('Security, Auth & Strict Per-User Isolation', () => {
  let app;
  let baseUrl;
  let aliceFirstId;

  before(async () => {
    const store = createMockMultiUserStore();
    app = await createAppServer({
      store,
      authRequired: true,
      rateLimitMax: 25,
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

    // Alice tries to spoof uid: 'bob' in payload; backend must force uid: 'alice'
    const a1 = await fetch(`${baseUrl}/api/tournaments`, {
      method: 'POST',
      headers: aliceHeaders,
      body: JSON.stringify({
        uid: 'bob',
        name: 'Alice Commander 1',
        playedAt: '2026-12-20',
        format: 'commander',
        currency: 'eur',
        config: {
          players: 16,
          currency: 'eur',
          profitMode: 'entry',
          fixedEntryFee: 15,
          prizes: [
            {
              kind: 'card',
              name: 'Sol Ring',
              imageUrl: 'javascript:alert(1)',
              imageSmall: 'https://cards.scryfall.io/small/front/a/b/ab.jpg',
              qty: 1,
              place: '1º',
              manualPrice: 2,
            },
          ],
        },
      }),
    });
    assert.equal(a1.status, 201);
    const a1Body = await a1.json();
    aliceFirstId = a1Body.item.id;
    assert.equal(a1Body.item.uid, 'alice');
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
    assert.ok(aliceList.items.every((i) => i.uid === 'alice'));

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
    assert.equal(bobInsights.mongoAggregation.totals.tournaments, 1);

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

  it('5) Enforces per-IP rate limiting with 429', async () => {
    let saw429 = false;
    for (let i = 0; i < 30; i += 1) {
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
