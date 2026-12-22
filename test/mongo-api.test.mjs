import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createAppServer } from '../server.mjs';

describe('MongoDB Tournament API', () => {
  const dbName = `tournament_calc_test_${process.pid}`;
  let app;
  let baseUrl;
  const insertedIds = [];

  before(async () => {
    app = await createAppServer({ dbName });
    assert.equal(
      app.store.isConnected(),
      true,
      `MongoDB must be reachable on 127.0.0.1:27017 for tests (db=${dbName})`
    );
    await app.store.dropCollection();

    await new Promise((resolve) => {
      app.server.listen(0, '127.0.0.1', () => resolve());
    });
    const { port } = app.server.address();
    baseUrl = `http://127.0.0.1:${port}`;
  });

  after(async () => {
    if (app) {
      await app.store.dropCollection().catch(() => {});
      await app.close();
    }
  });

  it('1) GET /api/health returns mongo connected status', async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.ok, true);
    assert.equal(body.mongo, true);
    assert.equal(body.mode, 'mongo');
    assert.equal(body.dbName, dbName);
  });

  it('2) POST /api/tournaments inserts 3 tournaments across months and formats', async () => {
    const fixtures = [
      {
        name: 'FNM Modern Octubre',
        playedAt: '2026-10-15',
        format: 'modern',
        eventType: 'fnm',
        currency: 'eur',
        players: 16,
        totalRevenue: 240,
        totalCost: 110,
        netProfit: 130,
        savings: 35,
        deadStockCost: 20,
        notes: 'Sorteo sobres viejos',
        tags: ['modern', 'raffle'],
      },
      {
        name: 'Commander Night Noviembre',
        playedAt: '2026-11-10',
        format: 'commander',
        eventType: 'casual',
        currency: 'eur',
        players: 20,
        totalRevenue: 200,
        totalCost: 90,
        netProfit: 110,
        savings: 40,
        deadStockCost: 25,
        notes: 'Vales tienda y promo',
        tags: ['commander', 'voucher'],
      },
      {
        name: 'Modern RCQ Diciembre',
        playedAt: '2026-12-05',
        format: 'modern',
        eventType: 'rcq',
        currency: 'eur',
        players: 32,
        totalRevenue: 640,
        totalCost: 300,
        netProfit: 340,
        savings: 80,
        deadStockCost: 45,
        notes: 'Gran asistencia fin de anio',
        tags: ['modern', 'rcq'],
      },
    ];

    for (const fixture of fixtures) {
      const res = await fetch(`${baseUrl}/api/tournaments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(fixture),
      });
      assert.equal(res.status, 201);
      const body = await res.json();
      assert.equal(body.ok, true);
      assert.ok(body.item?.id);
      insertedIds.push(body.item.id);
    }

    assert.equal(insertedIds.length, 3);
  });

  it('3) GET /api/tournaments?format=modern returns 2 matching docs', async () => {
    const res = await fetch(`${baseUrl}/api/tournaments?format=modern`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.ok, true);
    assert.equal(body.source, 'mongo');
    assert.equal(body.items.length, 2);
    assert.ok(body.items.every((item) => item.format === 'modern'));
  });

  it('4) GET /api/tournaments?q=Vales filters by search query', async () => {
    const res = await fetch(`${baseUrl}/api/tournaments?q=Vales`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.ok, true);
    assert.equal(body.items.length, 1);
    assert.equal(body.items[0].format, 'commander');
  });

  it('5) GET /api/insights?currency=eur returns mongoAggregation with 2 formats, 3 months, 3 totals', async () => {
    const res = await fetch(`${baseUrl}/api/insights?currency=eur`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.ok, true);
    assert.ok(body.mongoAggregation);
    assert.equal(body.mongoAggregation.byFormat.length, 2);
    assert.equal(body.mongoAggregation.byMonth.length, 3);
    assert.equal(body.mongoAggregation.totals.tournaments, 3);
    assert.deepEqual(
      body.mongoAggregation.byMonth.map((m) => m._id),
      ['2026-10', '2026-11', '2026-12']
    );
  });

  it('6) DELETE /api/tournaments/:id removes 1 item (200) and repeating returns 404', async () => {
    const targetId = insertedIds[0];
    const res1 = await fetch(`${baseUrl}/api/tournaments/${targetId}`, {
      method: 'DELETE',
    });
    assert.equal(res1.status, 200);
    const body1 = await res1.json();
    assert.equal(body1.ok, true);

    const res2 = await fetch(`${baseUrl}/api/tournaments/${targetId}`, {
      method: 'DELETE',
    });
    assert.equal(res2.status, 404);
    const body2 = await res2.json();
    assert.equal(body2.ok, false);
  });
});
