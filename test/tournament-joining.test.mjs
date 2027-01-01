import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createAppServer } from '../server.mjs';
import {
  JOIN_CODE_ALPHABET,
  buildJoinQrPayload,
  buildJoinQrSvg,
  formatJoinCode,
  generateRandomJoinCode,
  isValidJoinCode,
  normalizeJoinCode,
} from '../lib/join-codes.mjs';
import {
  FORBIDDEN_PUBLIC_FINANCIAL_KEYS,
  FORBIDDEN_PUBLIC_ORGANIZATION_KEYS,
  normalizeTournamentRules,
} from '../lib/tournament-privacy.mjs';
import { createOrgsAndMembersRepo } from '../db/firestore/orgs-and-members.mjs';
import { createTournamentsRepo } from '../db/firestore/tournaments.mjs';
import { createRegistrationsRepo } from '../db/firestore/registrations.mjs';

function createInMemoryFirestoreDb() {
  const docs = new Map();
  let seq = 1;

  const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
  const applyValue = (prev, next) => {
    const out = { ...(prev || {}) };
    for (const [k, v] of Object.entries(next || {})) {
      if (v && typeof v === 'object' && !Array.isArray(v) && '__inc' in v) {
        out[k] = (Number(out[k]) || 0) + Number(v.__inc);
      } else if (v && typeof v === 'object' && !Array.isArray(v) && prev?.[k] && typeof prev[k] === 'object' && !Array.isArray(prev[k]) && Object.values(v).some((x) => x && typeof x === 'object' && '__inc' in x)) {
        out[k] = applyValue(prev[k], v);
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
      const prefix = `${path}/${sub}/`;
      return {
        doc(id) {
          return makeRef(`${prefix}${id || `auto-${seq++}`}`);
        },
      };
    },
  });

  const makeQuery = (col, filters = [], orders = [], lim = null) => ({
    where(field, op, val) {
      return makeQuery(col, [...filters, [field, op, val]], orders, lim);
    },
    orderBy(field, dir = 'asc') {
      return makeQuery(col, filters, [...orders, [field, dir]], lim);
    },
    limit(n) {
      return makeQuery(col, filters, orders, n);
    },
    async get() {
      let matched = [];
      for (const [k, v] of docs.entries()) {
        if (!k.startsWith(`${col}/`)) continue;
        if (k.slice(col.length + 1).includes('/')) continue;
        const ok = filters.every(([f, op, val]) => {
          if (op === '==') return v[f] === val;
          if (op === 'in') return Array.isArray(val) && val.includes(v[f]);
          if (op === '>=') return String(v[f] ?? '') >= String(val);
          if (op === '<=') return String(v[f] ?? '') <= String(val);
          return false;
        });
        if (ok) {
          matched.push({ id: k.split('/').pop(), ref: makeRef(k), data: () => clone(v) });
        }
      }
      for (const [field, dir] of [...orders].reverse()) {
        matched.sort((a, b) => {
          const av = String(a.data()?.[field] ?? '');
          const bv = String(b.data()?.[field] ?? '');
          return dir === 'desc' ? bv.localeCompare(av) : av.localeCompare(bv);
        });
      }
      if (lim !== null) matched = matched.slice(0, lim);
      return { empty: matched.length === 0, size: matched.length, docs: matched };
    },
  });

  return {
    docs,
    collection(col) {
      return {
        doc(id) {
          return makeRef(`${col}/${id || `auto-${seq++}`}`);
        },
        where(field, op, val) {
          return makeQuery(col, [[field, op, val]]);
        },
      };
    },
    async getAll(...refs) {
      return Promise.all(refs.map((r) => r.get()));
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
        async commit() {
          for (const op of ops) await op();
        },
      };
    },
  };
}

function createFullMockStore() {
  const db = createInMemoryFirestoreDb();
  const tokens = {
    'tok-store': {
      uid: 'u-store',
      email: 'store@test.com',
      email_verified: true,
      name: 'La Forja del Dado',
      firebase: { sign_in_provider: 'google.com' },
    },
    'tok-other-store': {
      uid: 'u-other',
      email: 'other@test.com',
      email_verified: true,
      name: 'Otra Tienda',
      firebase: { sign_in_provider: 'google.com' },
    },
    'tok-p1': {
      uid: 'u-p1',
      email: 'p1@player.test',
      email_verified: true,
      name: 'Carlos',
      firebase: { sign_in_provider: 'google.com' },
    },
    'tok-p2': {
      uid: 'u-p2',
      email: 'p2@player.test',
      email_verified: true,
      name: 'Lucia',
      firebase: { sign_in_provider: 'google.com' },
    },
    'tok-walkin-claim': {
      uid: 'u-walkin',
      email: 'walkin@player.test',
      email_verified: true,
      name: 'Marco Walkin',
      firebase: { sign_in_provider: 'google.com' },
    },
  };

  const getDb = () => db;
  const assertConnected = () => {};
  const orgsRepo = createOrgsAndMembersRepo({ getDb, assertConnected });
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
    isConnected: () => true,
    getDbName: () => 'mock-joining-db',
    async connect() {
      return { connected: true, dbName: 'mock-joining-db' };
    },
    async close() {},
    async verifyIdToken(tok) {
      const user = tokens[tok];
      if (!user) throw new Error('Invalid token');
      return user;
    },
    async getUserAdminStatus() {
      return 'active';
    },
    async appendAdminAuditLog() {},
    ...orgsRepo,
    ...tournamentsRepo,
    ...registrationsRepo,
  };
}

describe('Join Codes & Tournament Rules', () => {
  it('generates unambiguous 6-char codes, normalizes raw/dash/TOPCUT/URL payloads, and renders SVG QR', async () => {
    const code = generateRandomJoinCode();
    assert.equal(code.length, 6);
    assert.equal(isValidJoinCode(code), true);
    for (const ch of code) {
      assert.ok(JOIN_CODE_ALPHABET.includes(ch));
    }
    assert.equal(formatJoinCode(code), `${code.slice(0, 3)}-${code.slice(3)}`);
    assert.equal(normalizeJoinCode(code.toLowerCase()), code);
    assert.equal(normalizeJoinCode(` ${code.slice(0, 3)}-${code.slice(3)} `), code);
    assert.equal(normalizeJoinCode(`TOPCUT:${code}`), code);
    assert.equal(normalizeJoinCode(`https://topcut.app/play?code=${code}`), code);
    assert.equal(normalizeJoinCode(`https://topcut.app/play?join=${code}`), code);
    assert.equal(normalizeJoinCode('0OI1L2'), '');
    assert.equal(normalizeJoinCode('SHORT'), '');

    const payload = buildJoinQrPayload(code, 'https://topcut.example');
    assert.equal(payload, `https://topcut.example/play?code=${code}`);
    const svg = await buildJoinQrSvg(payload);
    assert.ok(svg.includes('<svg'));
    assert.ok(svg.includes('</svg>'));
  });

  it('enforces RCQ/MTR defaults on 1v1 and custom editable scoring strictly on Commander', () => {
    const r1v1 = normalizeTournamentRules(undefined, 'modern', { strict: true });
    assert.equal(r1v1.scoringMode, 'rcq_mtr');
    assert.deepEqual(r1v1.points, { win: 3, draw: 1, loss: 0, bye: 3 });
    assert.equal(r1v1.roundDurationMinutes, 50);

    const r1v1Simple = normalizeTournamentRules({ scoringMode: 'simplified_1v1', topCut: 8 }, 'modern', { strict: true });
    assert.equal(r1v1Simple.scoringMode, 'simplified_1v1');
    assert.equal(r1v1Simple.topCut, 8);

    assert.throws(
      () => normalizeTournamentRules({ scoringMode: 'commander_custom' }, 'modern', { strict: true }),
      /inválido para formato 1v1/i
    );

    const rCmd = normalizeTournamentRules(
      { scoringMode: 'commander_custom', points: { win: 7, draw: 2, loss: 0, bye: 5 }, topCut: 4, roundDurationMinutes: 90 },
      'commander',
      { strict: true }
    );
    assert.equal(rCmd.scoringMode, 'commander_custom');
    assert.deepEqual(rCmd.points, { win: 7, draw: 2, loss: 0, bye: 5 });
    assert.equal(rCmd.topCut, 4);
    assert.equal(rCmd.roundDurationMinutes, 90);

    assert.throws(
      () => normalizeTournamentRules({ scoringMode: 'rcq_mtr' }, 'commander', { strict: true }),
      /inválido para Commander/i
    );
    assert.throws(
      () => normalizeTournamentRules({ roundDurationMinutes: 5 }, 'modern', { strict: true }),
      /roundDurationMinutes/i
    );
  });
});

describe('Fase 1 Tournament Joining E2E (QR, Unique Code, Store Auto-Join, Staff Add & 1 Active Rule)', () => {
  let app;
  let store;
  let baseUrl;
  const storeH = { Authorization: 'Bearer tok-store', 'Content-Type': 'application/json' };
  const otherH = { Authorization: 'Bearer tok-other-store', 'Content-Type': 'application/json' };
  const p1H = { Authorization: 'Bearer tok-p1', 'Content-Type': 'application/json' };
  const p2H = { Authorization: 'Bearer tok-p2', 'Content-Type': 'application/json' };
  const walkinH = { Authorization: 'Bearer tok-walkin-claim', 'Content-Type': 'application/json' };

  before(async () => {
    store = createFullMockStore();
    app = await createAppServer({
      store,
      authRequired: true,
      rateLimitMax: 200,
      env: {
        ...process.env,
        PLAYER_ALLOWED_EMAILS: 'p1@player.test,p2@player.test,walkin@player.test',
      },
      adminTokenProvider: async () => '',
    });
    await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${app.server.address().port}`;
  });

  after(async () => {
    if (app) await app.close();
  });

  it('runs all 3 join flows, QR regeneration, auto-linking, privacy checks, capacity and 1-active-tournament rule', async () => {
    // Configure public store profile
    const orgRes = await fetch(`${baseUrl}/api/account/organization`, {
      method: 'PATCH',
      headers: storeH,
      body: JSON.stringify({
        name: 'La Forja del Dado',
        slug: 'la-forja-dado',
        type: 'store',
        city: 'Madrid',
        zoneCode: 'ES-28',
        listed: true,
      }),
    });
    assert.equal(orgRes.status, 200);

    // Reject Commander rules on 1v1 tournament creation
    const badRules = await fetch(`${baseUrl}/api/tournaments`, {
      method: 'POST',
      headers: storeH,
      body: JSON.stringify({
        name: 'Invalid Rules Modern',
        format: 'modern',
        tournamentRules: { scoringMode: 'commander_custom' },
      }),
    });
    assert.equal(badRules.status, 400);

    // Create published 1v1 RCQ tournament (capacity 2) and published Commander tournament
    const t1Res = await fetch(`${baseUrl}/api/tournaments`, {
      method: 'POST',
      headers: storeH,
      body: JSON.stringify({
        name: 'RCQ Modern Viernes',
        playedAt: '2026-12-31',
        format: 'modern',
        status: 'published',
        plannedPlayers: 2,
        notes: 'Margen secreto 45%',
        config: { players: 2, fixedEntryFee: 15, extraCosts: 10 },
      }),
    });
    assert.equal(t1Res.status, 201);
    const t1 = (await t1Res.json()).item;
    assert.equal(t1.status, 'published');
    assert.equal(t1.tournamentRules.scoringMode, 'rcq_mtr');
    assert.ok(isValidJoinCode(t1.joinCode));

    const t2Res = await fetch(`${baseUrl}/api/tournaments`, {
      method: 'POST',
      headers: storeH,
      body: JSON.stringify({
        name: 'Commander cEDH Noche',
        playedAt: '2026-12-31',
        format: 'commander',
        status: 'published',
        plannedPlayers: 8,
        tournamentRules: {
          scoringMode: 'commander_custom',
          points: { win: 5, draw: 1, loss: 0, bye: 5 },
          topCut: 4,
          requireTableConfirmation: false,
        },
      }),
    });
    assert.equal(t2Res.status, 201);
    const t2 = (await t2Res.json()).item;
    assert.equal(t2.tournamentRules.points.win, 5);
    assert.equal(t2.tournamentRules.requireTableConfirmation, false);

    // Cross-org isolation: other store cannot read QR or registrations
    assert.equal((await fetch(`${baseUrl}/api/tournaments/${t1.id}/qr`, { headers: otherH })).status, 404);
    assert.equal((await fetch(`${baseUrl}/api/tournaments/${t1.id}/registrations`, { headers: otherH })).status, 404);

    // Get QR SVG + code and regenerate
    const qr1 = await (await fetch(`${baseUrl}/api/tournaments/${t1.id}/qr`, { headers: storeH })).json();
    assert.equal(qr1.ok, true);
    assert.ok(qr1.qrSvg.includes('<svg'));
    assert.ok(qr1.qrPayload.includes(qr1.joinCode));

    const qrRegen = await (
      await fetch(`${baseUrl}/api/tournaments/${t1.id}/qr/regenerate`, { method: 'POST', headers: storeH })
    ).json();
    assert.equal(qrRegen.ok, true);
    assert.notEqual(qrRegen.joinCode, qr1.joinCode);

    // Old code must return 404
    assert.equal(
      (await fetch(`${baseUrl}/api/player/join-code/${qr1.joinCode}`, { headers: p1H })).status,
      404
    );

    // Way 1: Player 1 joins t1 by QR payload (idempotent on second call)
    const joinQr = await fetch(`${baseUrl}/api/player/join-by-code`, {
      method: 'POST',
      headers: p1H,
      body: JSON.stringify({ code: qrRegen.qrPayload, source: 'qr' }),
    });
    assert.equal(joinQr.status, 201);
    const joinQrBody = await joinQr.json();
    assert.equal(joinQrBody.alreadyJoined, false);
    assert.equal(joinQrBody.registration.joinedVia, 'qr');
    for (const k of FORBIDDEN_PUBLIC_FINANCIAL_KEYS) {
      assert.equal(k in joinQrBody.tournament, false, `Financial leak: ${k}`);
    }
    assert.equal('organizationId' in joinQrBody.tournament, false);
    assert.equal('actualPlayers' in joinQrBody.tournament, false);

    const joinQrAgain = await fetch(`${baseUrl}/api/player/join-by-code`, {
      method: 'POST',
      headers: p1H,
      body: JSON.stringify({ code: qrRegen.joinCodeFormatted, source: 'code' }),
    });
    assert.equal(joinQrAgain.status, 200);
    assert.equal((await joinQrAgain.json()).alreadyJoined, true);

    // Way 2: Player 2 joins t1 by unique formatted code (now capacity 2/2 full)
    const joinCode = await fetch(`${baseUrl}/api/player/join-by-code`, {
      method: 'POST',
      headers: p2H,
      body: JSON.stringify({ code: qrRegen.joinCodeFormatted, source: 'code' }),
    });
    assert.equal(joinCode.status, 201);
    assert.equal((await joinCode.json()).registration.joinedVia, 'code');

    // Capacity check: 3rd player rejected with 409 tournament_full
    const fullRes = await fetch(`${baseUrl}/api/player/join-by-code`, {
      method: 'POST',
      headers: walkinH,
      body: JSON.stringify({ code: qrRegen.joinCode, source: 'code' }),
    });
    assert.equal(fullRes.status, 409);
    assert.equal((await fullRes.json()).code, 'tournament_full');

    // Way 3a: Player 1 discovers store in /api/player/organizers (zero private org keys) & auto-joins t2
    const orgsData = await (
      await fetch(`${baseUrl}/api/player/organizers?q=forja`, { headers: p1H })
    ).json();
    assert.equal(orgsData.ok, true);
    assert.equal(orgsData.organizers.length, 1);
    const pubOrg = orgsData.organizers[0];
    for (const k of FORBIDDEN_PUBLIC_ORGANIZATION_KEYS) {
      assert.equal(k in pubOrg, false, `Org private leak: ${k}`);
    }
    assert.equal(pubOrg.joinedStore, true); // auto-linked when joining t1
    const t2InDir = pubOrg.tournaments.find((ev) => ev.id === t2.id);
    assert.equal(t2InDir.autoJoinReady, true);

    const autoJoinRes = await fetch(`${baseUrl}/api/player/tournaments/${t2.id}/register`, {
      method: 'POST',
      headers: p1H,
      body: JSON.stringify({ source: 'store_directory' }),
    });
    assert.equal(autoJoinRes.status, 201);
    const autoJoinBody = await autoJoinRes.json();
    assert.equal(autoJoinBody.autoJoined, true);
    assert.equal(autoJoinBody.registration.joinedVia, 'store_auto');

    // Way 3b: Store adds walk-in guest with email; when that user hits /api/player/me, registration auto-claims!
    const staffAddRes = await fetch(`${baseUrl}/api/tournaments/${t2.id}/registrations`, {
      method: 'POST',
      headers: storeH,
      body: JSON.stringify({
        displayName: 'Marco Guest',
        email: 'walkin@player.test',
        paid: true,
        checkedIn: false,
      }),
    });
    assert.equal(staffAddRes.status, 201);
    assert.equal((await staffAddRes.json()).registration.isGuest, true);

    const walkinMe = await (await fetch(`${baseUrl}/api/player/me`, { headers: walkinH })).json();
    assert.equal(walkinMe.ok, true);
    const walkinRegs = await (await fetch(`${baseUrl}/api/player/registrations`, { headers: walkinH })).json();
    assert.equal(walkinRegs.items.length, 1);
    assert.equal(walkinRegs.items[0].tournament.id, t2.id);
    assert.equal(walkinRegs.items[0].registration.paid, true);

    // 1 active tournament rule: P1 checks into t1 -> t2 check-in returns 409 active_tournament_conflict
    const ci1 = await fetch(`${baseUrl}/api/player/tournaments/${t1.id}/check-in`, {
      method: 'POST',
      headers: p1H,
    });
    assert.equal(ci1.status, 200);
    assert.equal((await ci1.json()).activeTournamentId, t1.id);

    const ci2Conflict = await fetch(`${baseUrl}/api/player/tournaments/${t2.id}/check-in`, {
      method: 'POST',
      headers: p1H,
    });
    assert.equal(ci2Conflict.status, 409);
    assert.equal((await ci2Conflict.json()).code, 'active_tournament_conflict');

    // Closing t1 releases P1's activeTournamentId AND releases t1's joinCode!
    const closeT1 = await fetch(`${baseUrl}/api/tournaments/${t1.id}/status`, {
      method: 'PATCH',
      headers: storeH,
      body: JSON.stringify({ status: 'closed' }),
    });
    assert.equal(closeT1.status, 200);
    const closedT1Body = await closeT1.json();
    assert.equal(closedT1Body.item.joinCode, null);
    assert.equal(
      (await fetch(`${baseUrl}/api/tournaments/${t1.id}/qr`, { headers: storeH })).status,
      400
    );
    assert.equal(
      (await fetch(`${baseUrl}/api/player/join-code/${qrRegen.joinCode}`, { headers: p1H })).status,
      404
    );
    assert.equal(await store.resolveTournamentByJoinCode(qrRegen.joinCode), null);

    // Released code can be reused in tournamentJoinCodes (no lingering reservation)
    const rawDb = store.__rawDb || store.db;
    if (rawDb && typeof rawDb.collection === 'function') {
      const codeSnap = await rawDb.collection('tournamentJoinCodes').doc(qrRegen.joinCode).get();
      assert.equal(codeSnap.exists, false);
    }

    const ci2Ok = await fetch(`${baseUrl}/api/player/tournaments/${t2.id}/check-in`, {
      method: 'POST',
      headers: p1H,
    });
    assert.equal(ci2Ok.status, 200);
    assert.equal((await ci2Ok.json()).activeTournamentId, t2.id);

    // PATCH active tournament (t2): edit entryFee & prizes -> recalculates metrics, keeps public clean
    const patchActive = await fetch(`${baseUrl}/api/tournaments/${t2.id}`, {
      method: 'PATCH',
      headers: storeH,
      body: JSON.stringify({
        entryFee: 20,
        capacity: 12,
        prizes: [
          { place: '1º', kind: 'voucher', name: 'Vale 1º', qty: 1, faceValue: 60, storeMarginPct: 40 },
          { place: '2º', kind: 'voucher', name: 'Vale 2º', qty: 1, faceValue: 30, storeMarginPct: 40 },
        ],
      }),
    });
    assert.equal(patchActive.status, 200);
    const updatedT2 = (await patchActive.json()).item;
    assert.equal(updatedT2.entryFee, 20);
    assert.equal(updatedT2.capacity, 12);
    assert.equal(updatedT2.publicPrizes.length, 2);
    assert.equal(updatedT2.metrics.entryFee, 20);
    assert.equal(updatedT2.metrics.actualRevenue, 240);
    assert.equal(updatedT2.metrics.prizeMarket, 90);
    assert.equal(updatedT2.metrics.prizeCost, 54);
    assert.equal(updatedT2.metrics.netProfit, 186);

    // Verify public tournament view never leaks private financial fields or awardedPrizes
    const pubT2 = await store.getPublicTournamentById(t2.id);
    assert.ok(pubT2);
    assert.equal(pubT2.entryFee, 20);
    assert.equal(pubT2.publicPrizes.length, 2);
    assert.equal('awardedPrizes' in pubT2, false);
    for (const k of FORBIDDEN_PUBLIC_FINANCIAL_KEYS) {
      assert.equal(k in pubT2, false, `Financial leak after PATCH: ${k}`);
    }
    const playerT2 = await (
      await fetch(`${baseUrl}/api/player/tournaments/${t2.id}`, { headers: p1H })
    ).json();
    assert.equal(playerT2.ok, true);
    assert.equal(playerT2.tournament.entryFee, 20);
    assert.equal('awardedPrizes' in playerT2.tournament, false);

    // Cross-org PATCH must return 404
    const crossPatch = await fetch(`${baseUrl}/api/tournaments/${t2.id}`, {
      method: 'PATCH',
      headers: otherH,
      body: JSON.stringify({ entryFee: 99 }),
    });
    assert.equal(crossPatch.status, 404);

    // Closed tournament (t1): core edits (entryFee/prizes) must return 400
    const badClosedPatch = await fetch(`${baseUrl}/api/tournaments/${t1.id}`, {
      method: 'PATCH',
      headers: storeH,
      body: JSON.stringify({ entryFee: 25 }),
    });
    assert.equal(badClosedPatch.status, 400);

    // Closed tournament (t1): awardedPrizes IS allowed and persists without leaking to public view
    const awardsPatch = await fetch(`${baseUrl}/api/tournaments/${t1.id}`, {
      method: 'PATCH',
      headers: storeH,
      body: JSON.stringify({
        awardedPrizes: [
          {
            place: '1º',
            prizeName: 'Vale tienda 40€',
            kind: 'voucher',
            qty: 1,
            faceValue: 40,
            recipientName: 'Carlos',
            recipientUid: 'u-p1',
          },
          {
            place: '2º',
            prizeName: 'Sobre promo',
            kind: 'sealed',
            qty: 2,
            faceValue: 6,
            recipientName: 'Lucia',
            recipientUid: 'u-p2',
          },
        ],
      }),
    });
    assert.equal(awardsPatch.status, 200);
    const closedWithAwards = (await awardsPatch.json()).item;
    assert.equal(closedWithAwards.awardedPrizes.length, 2);
    assert.equal(closedWithAwards.awardedPrizes[0].recipientName, 'Carlos');
    assert.equal(closedWithAwards.awardedPrizes[0].recipientUid, 'u-p1');

    const reloadedT1 = await (await fetch(`${baseUrl}/api/tournaments/${t1.id}`, { headers: storeH })).json();
    assert.equal(reloadedT1.item.awardedPrizes.length, 2);
    assert.equal(reloadedT1.item.awardedPrizes[1].recipientName, 'Lucia');

    const pubT1 = await store.getPublicTournamentById(t1.id);
    assert.ok(pubT1);
    assert.equal('awardedPrizes' in pubT1, false);
    const playerT1 = await (
      await fetch(`${baseUrl}/api/player/tournaments/${t1.id}`, { headers: p1H })
    ).json();
    assert.equal(playerT1.ok, true);
    assert.equal('awardedPrizes' in playerT1.tournament, false);

    // Decimal Scryfall card prize PATCH persists prices / marketValue / publicPrizes.faceValue
    const cardPatch = await fetch(`${baseUrl}/api/tournaments/${t2.id}`, {
      method: 'PATCH',
      headers: storeH,
      body: JSON.stringify({
        prizes: [
          {
            place: '1º',
            kind: 'card',
            name: 'Force of Will',
            qty: 1,
            finish: 'nonfoil',
            manualPrice: 10.25,
            marketValue: 12.37,
            prices: { eur: 12.37, eur_foil: null, usd: 13.5, usd_foil: null },
          },
        ],
      }),
    });
    assert.equal(cardPatch.status, 200);
    const updatedCardT2 = (await cardPatch.json()).item;
    assert.equal(updatedCardT2.config.prizes[0].prices.eur, 12.37);
    assert.equal(updatedCardT2.config.prizes[0].marketValue, 12.37);
    assert.equal(updatedCardT2.publicPrizes[0].faceValue, 12.37);
    const pubCardT2 = await store.getPublicTournamentById(t2.id);
    assert.equal(pubCardT2.publicPrizes[0].faceValue, 12.37);

    // Standalone QR projection page is served CSP-safe without banned strings or cross-portal links
    const qrHtmlRes = await fetch(`${baseUrl}/qr-display.html`);
    assert.equal(qrHtmlRes.status, 200);
    const qrHtml = await qrHtmlRes.text();
    assert.doesNotMatch(qrHtml, /<script(?![^>]*\bsrc=)[^>]*>/i);
    assert.doesNotMatch(qrHtml, /% margen|eldar|type="date"|\/admin|\/play/i);

    const qrJsRes = await fetch(`${baseUrl}/qr-display.js`);
    assert.equal(qrJsRes.status, 200);
    const qrJs = await qrJsRes.text();
    assert.doesNotMatch(qrJs, /% margen|eldar|innerHTML|\/admin|\/play/i);

    // Round-1 revert: in_progress (round 1) -> draft succeeds; round 2 -> draft returns 400
    const startR1 = await fetch(`${baseUrl}/api/tournaments/${t2.id}/status`, {
      method: 'PATCH',
      headers: storeH,
      body: JSON.stringify({ status: 'in_progress', currentRound: 1 }),
    });
    assert.equal(startR1.status, 200);

    const revertR1 = await fetch(`${baseUrl}/api/tournaments/${t2.id}/status`, {
      method: 'PATCH',
      headers: storeH,
      body: JSON.stringify({ status: 'draft' }),
    });
    assert.equal(revertR1.status, 200);
    const revertedItem = (await revertR1.json()).item;
    assert.equal(revertedItem.status, 'draft');
    assert.equal(revertedItem.currentRound, 0);

    const startR2 = await fetch(`${baseUrl}/api/tournaments/${t2.id}/status`, {
      method: 'PATCH',
      headers: storeH,
      body: JSON.stringify({ status: 'in_progress', currentRound: 2 }),
    });
    assert.equal(startR2.status, 200);

    const revertR2Blocked = await fetch(`${baseUrl}/api/tournaments/${t2.id}/status`, {
      method: 'PATCH',
      headers: storeH,
      body: JSON.stringify({ status: 'draft' }),
    });
    assert.equal(revertR2Blocked.status, 400);
  });
});
