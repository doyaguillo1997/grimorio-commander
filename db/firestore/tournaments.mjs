import { FieldValue } from 'firebase-admin/firestore';
import {
  FORBIDDEN_PUBLIC_FINANCIAL_KEYS,
  TOURNAMENT_STATUSES,
  TOURNAMENT_VISIBILITY_KEYS,
  canTransitionTournamentStatus,
  mergeTournamentForStaff,
  normalizeTournamentPublicVisibility,
  normalizeTournamentRules,
  normalizeTournamentStatus,
  splitTournamentRecord,
  toPublicTournamentDetailView,
  toPublicTournamentView,
} from '../../lib/tournament-privacy.mjs';

const FORBIDDEN_EVENT_KEY_SET = new Set(FORBIDDEN_PUBLIC_FINANCIAL_KEYS);
const IMMUTABLE_EVENT_UPDATE_KEYS = new Set([
  'id',
  'schemaVersion',
  'organizationId',
  'createdByUid',
  'createdAt',
  'joinCode',
  'registeredCount',
  'checkedInCount',
]);
import { normalizeJoinCode } from '../../lib/join-codes.mjs';
import {
  ORGANIZATIONS_COLLECTION,
  PLATFORM_STATS_COLLECTION,
  PLAYERS_COLLECTION,
  REGISTRATIONS_COLLECTION,
  STATS_SUBCOLLECTION,
  TOURNAMENTS_COLLECTION,
  TOURNAMENT_FINANCIALS_SUBCOLLECTION,
  TOURNAMENT_JOIN_CODES_COLLECTION,
  defaultOrgIdForUser,
  normalizeDoc,
} from './collections.mjs';
import { reserveUniqueJoinCodeInTx } from './registrations.mjs';

function matchesSearch(item, q) {
  if (!q) return true;
  const hay = [
    item.name || '',
    item.notes || '',
    Array.isArray(item.tags) ? item.tags.join(' ') : '',
  ]
    .join(' ')
    .toLowerCase();
  return hay.includes(q);
}

function computeSummary(items) {
  const byFormatMap = new Map();
  const byMonthMap = new Map();

  const emptyMetrics = () => ({
    tournaments: 0,
    totalPlayers: 0,
    totalRevenue: 0,
    totalCost: 0,
    totalNetProfit: 0,
    totalSavings: 0,
    totalDeadStockCost: 0,
  });

  const addInto = (target, item) => {
    target.tournaments += 1;
    target.totalPlayers += Number(item.actualPlayers ?? item.players) || 0;
    target.totalRevenue += Number(item.totalRevenue ?? item.metrics?.actualRevenue) || 0;
    target.totalCost += Number(item.totalCost ?? item.metrics?.totalCost) || 0;
    target.totalNetProfit += Number(item.netProfit ?? item.metrics?.netProfit) || 0;
    target.totalSavings += Number(item.savings ?? item.metrics?.acquisitionSavings) || 0;
    target.totalDeadStockCost +=
      Number(item.deadStockCost ?? item.metrics?.deadStockLiquidatedCost) || 0;
  };

  const totals = emptyMetrics();

  for (const item of items) {
    addInto(totals, item);

    const fmt = String(item.format || 'commander');
    if (!byFormatMap.has(fmt)) byFormatMap.set(fmt, { _id: fmt, ...emptyMetrics() });
    addInto(byFormatMap.get(fmt), item);

    const month = String(item.playedAt || '').slice(0, 7);
    if (month) {
      if (!byMonthMap.has(month)) byMonthMap.set(month, { _id: month, ...emptyMetrics() });
      addInto(byMonthMap.get(month), item);
    }
  }

  return {
    byFormat: Array.from(byFormatMap.values()).sort((a, b) => b.totalNetProfit - a.totalNetProfit),
    byMonth: Array.from(byMonthMap.values()).sort((a, b) => a._id.localeCompare(b._id)),
    totals,
  };
}

function buildStatsDelta(eventDoc, financialDoc, sign = 1) {
  const inc = (v) => FieldValue.increment((Number(v) || 0) * sign);
  const fmt = String(eventDoc.format || 'commander').toLowerCase().replace(/[^a-z0-9_-]/g, '_');
  const cur = String(eventDoc.currency || financialDoc?.currency || 'eur').toLowerCase().replace(/[^a-z0-9_-]/g, '_');
  const players = Number(financialDoc?.actualPlayers ?? eventDoc.actualPlayers ?? 0) || 0;
  const revenue = Number(financialDoc?.totalRevenue ?? financialDoc?.metrics?.actualRevenue ?? 0) || 0;
  const cost = Number(financialDoc?.totalCost ?? financialDoc?.metrics?.totalCost ?? 0) || 0;
  const netProfit = Number(financialDoc?.netProfit ?? financialDoc?.metrics?.netProfit ?? 0) || 0;
  const savings = Number(financialDoc?.savings ?? financialDoc?.metrics?.acquisitionSavings ?? 0) || 0;
  const deadStockCost = Number(financialDoc?.deadStockCost ?? financialDoc?.metrics?.deadStockLiquidatedCost ?? 0) || 0;
  const prizeMarket = Number(financialDoc?.metrics?.prizeMarket ?? 0) || 0;
  const prizeCost = Number(financialDoc?.metrics?.prizeCost ?? 0) || 0;

  return {
    schemaVersion: 1,
    tournaments: inc(1),
    totalPlayers: inc(players),
    totalRevenue: inc(revenue),
    totalCost: inc(cost),
    totalNetProfit: inc(netProfit),
    totalSavings: inc(savings),
    totalDeadStockCost: inc(deadStockCost),
    totalPrizeMarketVolume: inc(prizeMarket),
    totalPrizeCostVolume: inc(prizeCost),
    byFormat: {
      [fmt]: inc(1),
    },
    byCurrency: {
      [cur]: {
        tournaments: inc(1),
        totalPlayers: inc(players),
        totalRevenue: inc(revenue),
        totalCost: inc(cost),
        totalNetProfit: inc(netProfit),
        totalPrizeMarketVolume: inc(prizeMarket),
      },
    },
    updatedAt: new Date().toISOString(),
  };
}

function buildStatsNetDelta(oldEvent, oldFin, newEvent, newFin) {
  const extract = (ev, fin) => ({
    fmt: String(ev.format || 'commander').toLowerCase().replace(/[^a-z0-9_-]/g, '_'),
    cur: String(ev.currency || fin?.currency || 'eur').toLowerCase().replace(/[^a-z0-9_-]/g, '_'),
    players: Number(fin?.actualPlayers ?? ev.actualPlayers ?? 0) || 0,
    revenue: Number(fin?.totalRevenue ?? fin?.metrics?.actualRevenue ?? 0) || 0,
    cost: Number(fin?.totalCost ?? fin?.metrics?.totalCost ?? 0) || 0,
    netProfit: Number(fin?.netProfit ?? fin?.metrics?.netProfit ?? 0) || 0,
    savings: Number(fin?.savings ?? fin?.metrics?.acquisitionSavings ?? 0) || 0,
    deadStockCost: Number(fin?.deadStockCost ?? fin?.metrics?.deadStockLiquidatedCost ?? 0) || 0,
    prizeMarket: Number(fin?.metrics?.prizeMarket ?? 0) || 0,
    prizeCost: Number(fin?.metrics?.prizeCost ?? 0) || 0,
  });
  const o = extract(oldEvent, oldFin);
  const n = extract(newEvent, newFin);
  const inc = (v) => FieldValue.increment(Number(v) || 0);

  const byFormat = {};
  if (o.fmt !== n.fmt) {
    byFormat[o.fmt] = inc(-1);
    byFormat[n.fmt] = inc(1);
  }

  const byCurrency = {};
  if (o.cur === n.cur) {
    byCurrency[n.cur] = {
      tournaments: inc(0),
      totalPlayers: inc(n.players - o.players),
      totalRevenue: inc(n.revenue - o.revenue),
      totalCost: inc(n.cost - o.cost),
      totalNetProfit: inc(n.netProfit - o.netProfit),
      totalPrizeMarketVolume: inc(n.prizeMarket - o.prizeMarket),
    };
  } else {
    byCurrency[o.cur] = {
      tournaments: inc(-1),
      totalPlayers: inc(-o.players),
      totalRevenue: inc(-o.revenue),
      totalCost: inc(-o.cost),
      totalNetProfit: inc(-o.netProfit),
      totalPrizeMarketVolume: inc(-o.prizeMarket),
    };
    byCurrency[n.cur] = {
      tournaments: inc(1),
      totalPlayers: inc(n.players),
      totalRevenue: inc(n.revenue),
      totalCost: inc(n.cost),
      totalNetProfit: inc(n.netProfit),
      totalPrizeMarketVolume: inc(n.prizeMarket),
    };
  }

  return {
    schemaVersion: 1,
    tournaments: inc(0),
    totalPlayers: inc(n.players - o.players),
    totalRevenue: inc(n.revenue - o.revenue),
    totalCost: inc(n.cost - o.cost),
    totalNetProfit: inc(n.netProfit - o.netProfit),
    totalSavings: inc(n.savings - o.savings),
    totalDeadStockCost: inc(n.deadStockCost - o.deadStockCost),
    totalPrizeMarketVolume: inc(n.prizeMarket - o.prizeMarket),
    totalPrizeCostVolume: inc(n.prizeCost - o.prizeCost),
    ...(Object.keys(byFormat).length > 0 ? { byFormat } : {}),
    byCurrency,
    updatedAt: new Date().toISOString(),
  };
}

function isMissingIndexError(err) {
  return err?.code === 9 || /FAILED_PRECONDITION|requires an index/i.test(String(err?.message || ''));
}

export function createTournamentsRepo({
  getDb,
  assertConnected,
  ensureDefaultOrganization,
  getOrganization,
  resolveListedOrganizationBySlug,
}) {
  function getTournamentRef(id) {
    return getDb().collection(TOURNAMENTS_COLLECTION).doc(String(id));
  }

  function getFinancialRef(organizationId, id) {
    return getDb()
      .collection(ORGANIZATIONS_COLLECTION)
      .doc(String(organizationId))
      .collection(TOURNAMENT_FINANCIALS_SUBCOLLECTION)
      .doc(String(id));
  }

  function getOrgStatsRef(organizationId, period) {
    return getDb()
      .collection(ORGANIZATIONS_COLLECTION)
      .doc(String(organizationId))
      .collection(STATS_SUBCOLLECTION)
      .doc(String(period));
  }

  function getPlatformStatsRef(period) {
    return getDb().collection(PLATFORM_STATS_COLLECTION).doc(String(period));
  }

  async function fetchFinancialDocsByIds(organizationId, ids = []) {
    const db = getDb();
    const out = new Map();
    if (!ids.length) return out;
    const refs = ids.map((id) => getFinancialRef(organizationId, id));
    let snaps;
    if (typeof db.getAll === 'function') {
      snaps = await db.getAll(...refs);
    } else {
      snaps = await Promise.all(refs.map((r) => r.get()));
    }
    for (const snap of snaps) {
      if (snap && snap.exists) {
        out.set(String(snap.id), normalizeDoc(snap.id, snap.data()));
      }
    }
    return out;
  }

  async function listTournaments(
    { format, eventType, status, currency, from, to, q, limit = 200 } = {},
    { organizationId } = {}
  ) {
    assertConnected();
    const orgId = String(organizationId || '').trim();
    if (!orgId) throw new Error('organizationId requerido');

    const safeLimit = Number.isFinite(Number(limit))
      ? Math.min(500, Math.max(1, Math.trunc(Number(limit))))
      : 200;

    let snap;
    try {
      snap = await getDb()
        .collection(TOURNAMENTS_COLLECTION)
        .where('organizationId', '==', orgId)
        .orderBy('playedAt', 'desc')
        .limit(safeLimit)
        .get();
    } catch (err) {
      if (!isMissingIndexError(err)) throw err;
      snap = await getDb()
        .collection(TOURNAMENTS_COLLECTION)
        .where('organizationId', '==', orgId)
        .get();
    }

    const eventDocs = snap.docs.map((doc) => normalizeDoc(doc.id, doc.data()));
    const finMap = await fetchFinancialDocsByIds(
      orgId,
      eventDocs.map((d) => d.id)
    );

    const fmt = format ? String(format).toLowerCase() : '';
    const evt = eventType ? String(eventType).toLowerCase() : '';
    const st = status ? String(status).toLowerCase() : '';
    const cur = currency ? String(currency).toLowerCase() : '';
    const fromStr = from ? String(from) : '';
    const toStr = to ? String(to) : '';
    const qStr = q ? String(q).trim().toLowerCase() : '';

    const items = [];
    for (const eventDoc of eventDocs) {
      const merged = mergeTournamentForStaff(eventDoc, finMap.get(eventDoc.id) || null);
      if (fmt && String(merged.format || '').toLowerCase() !== fmt) continue;
      if (evt && String(merged.eventType || '').toLowerCase() !== evt) continue;
      if (st && String(merged.status || '').toLowerCase() !== st) continue;
      if (cur && String(merged.currency || '').toLowerCase() !== cur) continue;
      if (fromStr && String(merged.playedAt || '') < fromStr) continue;
      if (toStr && String(merged.playedAt || '') > toStr) continue;
      if (!matchesSearch(merged, qStr)) continue;
      items.push(merged);
      if (items.length >= safeLimit) break;
    }

    items.sort((a, b) => {
      const dateCmp = String(b.playedAt || '').localeCompare(String(a.playedAt || ''));
      if (dateCmp !== 0) return dateCmp;
      return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
    });

    return items;
  }

  async function getTournamentById(id, { organizationId } = {}) {
    assertConnected();
    const orgId = String(organizationId || '').trim();
    if (!id || !orgId) return null;
    const eventSnap = await getTournamentRef(id).get();
    if (!eventSnap.exists) return null;
    const eventDoc = normalizeDoc(eventSnap.id, eventSnap.data());
    if (String(eventDoc.organizationId || '') !== orgId) return null;
    const finSnap = await getFinancialRef(orgId, eventDoc.id).get();
    const finDoc = finSnap.exists ? normalizeDoc(finSnap.id, finSnap.data()) : null;
    return mergeTournamentForStaff(eventDoc, finDoc);
  }

  async function getPublicTournamentById(id, { registrations, standings } = {}) {
    assertConnected();
    if (!id) return null;
    const snap = await getTournamentRef(id).get();
    if (!snap.exists) return null;
    const eventDoc = normalizeDoc(snap.id, snap.data());
    const status = normalizeTournamentStatus(eventDoc.status, 'draft');
    if (status === 'draft') return null;
    if (registrations !== undefined || standings !== undefined) {
      return toPublicTournamentDetailView(eventDoc, { registrations, standings });
    }
    return toPublicTournamentView(eventDoc);
  }

  async function listPublicTournaments({
    organizerSlug = '',
    zoneCode = '',
    game = '',
    format = '',
    includeInProgress = true,
    includeClosed = false,
    limit = 50,
  } = {}) {
    assertConnected();
    const db = getDb();
    const safeLimit = Number.isFinite(Number(limit))
      ? Math.min(50, Math.max(1, Math.trunc(Number(limit))))
      : 50;

    const statuses = ['published'];
    if (includeInProgress) statuses.push('in_progress');
    if (includeClosed) statuses.push('closed');

    let query = db.collection(TOURNAMENTS_COLLECTION);
    const slug = String(organizerSlug || '').trim().toLowerCase();
    if (slug) {
      if (typeof resolveListedOrganizationBySlug !== 'function') return [];
      const resolved = await resolveListedOrganizationBySlug(slug);
      if (!resolved) return [];
      query = query
        .where('organizationId', '==', resolved.organizationId)
        .where('status', 'in', statuses);
    } else {
      query = query
        .where('organizationListed', '==', true)
        .where('status', 'in', statuses);
      const zone = String(zoneCode || '').trim();
      if (zone) query = query.where('zoneCode', '==', zone);
    }

    const gameVal = String(game || '').trim().toLowerCase();
    const formatVal = String(format || '').trim().toLowerCase();
    if (gameVal) query = query.where('game', '==', gameVal);
    if (formatVal) query = query.where('format', '==', formatVal);

    let snap;
    try {
      snap = await query.orderBy('playedAt', 'desc').limit(safeLimit).get();
    } catch (err) {
      if (!isMissingIndexError(err)) throw err;
      snap = await db
        .collection(TOURNAMENTS_COLLECTION)
        .where('status', 'in', statuses)
        .get();
    }
    const zoneFilter = slug ? '' : String(zoneCode || '').trim();
    let resolvedOrgId = '';
    if (slug && typeof resolveListedOrganizationBySlug === 'function') {
      const r = await resolveListedOrganizationBySlug(slug);
      resolvedOrgId = r?.organizationId || '';
    }
    return snap.docs
      .map((doc) => normalizeDoc(doc.id, doc.data()))
      .filter((ev) => normalizeTournamentStatus(ev.status, 'draft') !== 'draft')
      .filter((ev) => {
        if (slug) return resolvedOrgId && String(ev.organizationId || '') === resolvedOrgId;
        if (ev.organizationListed !== true) return false;
        if (zoneFilter && String(ev.zoneCode || '') !== zoneFilter) return false;
        return true;
      })
      .filter((ev) => !gameVal || String(ev.game || '').toLowerCase() === gameVal)
      .filter((ev) => !formatVal || String(ev.format || '').toLowerCase() === formatVal)
      .sort((a, b) => String(b.playedAt || '').localeCompare(String(a.playedAt || '')))
      .slice(0, safeLimit)
      .map((ev) => toPublicTournamentView(ev));
  }

  async function insertTournament(
    doc,
    { organizationId, uid, status = 'draft', ownerMeta } = {}
  ) {
    assertConnected();
    const db = getDb();
    const creatorUid = String(uid || '').trim();
    const orgId = String(organizationId || '').trim() || defaultOrgIdForUser(creatorUid);
    if (!orgId) throw new Error('organizationId requerido');

    let org = null;
    if (creatorUid && orgId === defaultOrgIdForUser(creatorUid)) {
      org = await ensureDefaultOrganization(creatorUid, ownerMeta);
    } else {
      org = await getOrganization(orgId);
    }

    const now = new Date().toISOString();
    const eventRef = db.collection(TOURNAMENTS_COLLECTION).doc();
    const finRef = getFinancialRef(orgId, eventRef.id);

    const { eventDoc, financialDoc } = splitTournamentRecord(
      {
        ...doc,
        organizerUid: creatorUid,
        storeId: org?.storeId || null,
      },
      {
        tournamentId: eventRef.id,
        organizationId: orgId,
        organizationSlug: org?.slug || '',
        organizationName: org?.name || '',
        organizationListed: Boolean(org?.listed),
        zoneCode: org?.zoneCode || '',
        createdByUid: creatorUid,
        status,
        defaultPublicVisibility: org?.defaultPublicVisibility,
        now,
      }
    );

    const period = String(eventDoc.playedAt || '').slice(0, 7);
    const statsDelta = buildStatsDelta(eventDoc, financialDoc, 1);

    const commitWithCode = async (tx) => {
      const writeDoc = (ref, data, opts) => (tx ? tx.set(ref, data, opts) : ref.set(data, opts));
      const joinCode = await reserveUniqueJoinCodeInTx(tx, db, {
        tournamentId: eventRef.id,
        organizationId: orgId,
        now,
      });
      const eventWithCode = { ...eventDoc, joinCode };
      if (tx) {
        writeDoc(eventRef, eventWithCode);
        writeDoc(finRef, financialDoc);
        writeDoc(getOrgStatsRef(orgId, 'all'), statsDelta, { merge: true });
        writeDoc(getPlatformStatsRef('all'), statsDelta, { merge: true });
        if (period) {
          writeDoc(getOrgStatsRef(orgId, period), statsDelta, { merge: true });
          writeDoc(getPlatformStatsRef(period), statsDelta, { merge: true });
        }
      } else {
        const batch = db.batch();
        batch.set(eventRef, eventWithCode);
        batch.set(finRef, financialDoc);
        batch.set(getOrgStatsRef(orgId, 'all'), statsDelta, { merge: true });
        batch.set(getPlatformStatsRef('all'), statsDelta, { merge: true });
        if (period) {
          batch.set(getOrgStatsRef(orgId, period), statsDelta, { merge: true });
          batch.set(getPlatformStatsRef(period), statsDelta, { merge: true });
        }
        await batch.commit();
      }
      return eventWithCode;
    };

    const storedEventDoc =
      typeof db.runTransaction === 'function'
        ? await db.runTransaction((tx) => commitWithCode(tx))
        : await commitWithCode(null);

    return mergeTournamentForStaff({ id: eventRef.id, ...storedEventDoc }, financialDoc);
  }

  async function updateTournamentStatus(id, nextStatus, { organizationId, currentRound } = {}) {
    assertConnected();
    const orgId = String(organizationId || '').trim();
    if (!id || !orgId) return null;

    const targetStatus = String(nextStatus || '').trim().toLowerCase();
    if (!TOURNAMENT_STATUSES.includes(targetStatus)) {
      const err = new Error(
        `Estado de torneo inválido. Valores permitidos: ${TOURNAMENT_STATUSES.join(', ')}`
      );
      err.statusCode = 400;
      throw err;
    }

    const eventRef = getTournamentRef(id);
    const eventSnap = await eventRef.get();
    if (!eventSnap.exists) return null;

    const eventDoc = normalizeDoc(eventSnap.id, eventSnap.data());
    if (String(eventDoc.organizationId || '') !== orgId) return null;

    const currentStatus = normalizeTournamentStatus(eventDoc.status, 'draft');
    if (!canTransitionTournamentStatus(currentStatus, targetStatus)) {
      const err = new Error(`Transición de estado no permitida: ${currentStatus} -> ${targetStatus}`);
      err.statusCode = 400;
      throw err;
    }

    if (currentStatus === 'in_progress' && targetStatus === 'draft') {
      const curRound = Math.max(0, Math.trunc(Number(eventDoc.currentRound) || 0));
      if (curRound > 1) {
        const err = new Error('Solo se puede volver a borrador durante la primera ronda.');
        err.statusCode = 400;
        throw err;
      }
    }

    const now = new Date().toISOString();
    const patch = {
      status: targetStatus,
      updatedAt: now,
    };
    if (targetStatus === 'published' && !eventDoc.publishedAt) patch.publishedAt = now;
    if (targetStatus === 'in_progress' && !eventDoc.startedAt) patch.startedAt = now;
    if (currentStatus === 'in_progress' && targetStatus === 'draft') {
      patch.currentRound = 0;
      patch.startedAt = null;
    }
    if (targetStatus === 'closed') {
      if (!eventDoc.closedAt) patch.closedAt = now;
      patch.joinCode = null;
    }

    if (currentRound !== undefined && currentRound !== null) {
      const parsedRound = Math.trunc(Number(currentRound));
      if (!Number.isFinite(parsedRound) || parsedRound < 0) {
        const err = new Error('currentRound debe ser un entero mayor o igual a 0');
        err.statusCode = 400;
        throw err;
      }
      patch.currentRound = parsedRound;
    }

    await eventRef.set(patch, { merge: true });

    if (targetStatus === 'closed') {
      const codeToDelete = normalizeJoinCode(eventDoc.joinCode || '');
      if (codeToDelete) {
        const codeRef = getDb().collection(TOURNAMENT_JOIN_CODES_COLLECTION).doc(codeToDelete);
        const codeSnap = await codeRef.get();
        if (codeSnap.exists && String(codeSnap.data()?.tournamentId || '') === String(eventDoc.id)) {
          await codeRef.delete();
        }
      }
      await clearActiveTournamentForParticipants(id, now);
    } else if (currentStatus === 'in_progress' && targetStatus === 'draft') {
      await clearActiveTournamentForParticipants(id, now);
    }

    const finSnap = await getFinancialRef(orgId, eventDoc.id).get();
    const finDoc = finSnap.exists ? normalizeDoc(finSnap.id, finSnap.data()) : null;
    return mergeTournamentForStaff({ ...eventDoc, ...patch }, finDoc);
  }

  async function clearActiveTournamentForParticipants(tournamentId, now = new Date().toISOString()) {
    const db = getDb();
    const regCol = db.collection(REGISTRATIONS_COLLECTION);
    if (typeof regCol.where !== 'function') return [];
    const snap = await regCol.where('tournamentId', '==', String(tournamentId)).get();
    if (!snap || snap.empty) return [];
    const playersCol = db.collection(PLAYERS_COLLECTION);
    await Promise.all(
      snap.docs.map(async (d) => {
        const uid = d.data()?.playerUid ? String(d.data().playerUid) : '';
        if (!uid) return;
        const pRef = playersCol.doc(uid);
        const pSnap = await pRef.get();
        if (pSnap.exists && String(pSnap.data()?.activeTournamentId || '') === String(tournamentId)) {
          await pRef.set({ activeTournamentId: null, updatedAt: now }, { merge: true });
        }
      })
    );
    return snap.docs;
  }

  async function updateTournamentRules(id, rulesPatch = {}, { organizationId } = {}) {
    assertConnected();
    const orgId = String(organizationId || '').trim();
    if (!id || !orgId) return null;

    const eventRef = getTournamentRef(id);
    const eventSnap = await eventRef.get();
    if (!eventSnap.exists) return null;

    const eventDoc = normalizeDoc(eventSnap.id, eventSnap.data());
    if (String(eventDoc.organizationId || '') !== orgId) return null;
    if (normalizeTournamentStatus(eventDoc.status, 'draft') === 'closed') {
      const err = new Error('No se pueden modificar las reglas de un torneo cerrado');
      err.statusCode = 400;
      throw err;
    }

    const nextRules = normalizeTournamentRules(rulesPatch, eventDoc.format || 'commander', {
      fallback: eventDoc.tournamentRules,
      strict: true,
    });
    const now = new Date().toISOString();
    const patch = {
      tournamentRules: nextRules,
      roundDurationMinutes: nextRules.roundDurationMinutes,
      updatedAt: now,
    };
    await eventRef.set(patch, { merge: true });

    const finSnap = await getFinancialRef(orgId, eventDoc.id).get();
    const finDoc = finSnap.exists ? normalizeDoc(finSnap.id, finSnap.data()) : null;
    return mergeTournamentForStaff({ ...eventDoc, ...patch }, finDoc);
  }

  async function updateTournamentPublicVisibility(
    id,
    visibilityPatch = {},
    { organizationId } = {}
  ) {
    assertConnected();
    const orgId = String(organizationId || '').trim();
    if (!id || !orgId) return null;

    if (!visibilityPatch || typeof visibilityPatch !== 'object' || Array.isArray(visibilityPatch)) {
      const err = new Error('publicVisibility debe ser un objeto');
      err.statusCode = 400;
      throw err;
    }

    const validPatch = {};
    for (const key of TOURNAMENT_VISIBILITY_KEYS) {
      if (key in visibilityPatch) {
        if (typeof visibilityPatch[key] !== 'boolean') {
          const err = new Error(`El campo ${key} debe ser booleano`);
          err.statusCode = 400;
          throw err;
        }
        validPatch[key] = visibilityPatch[key];
      }
    }
    if (Object.keys(validPatch).length === 0) {
      const err = new Error(
        `Debes enviar al menos una opción de visibilidad: ${TOURNAMENT_VISIBILITY_KEYS.join(', ')}`
      );
      err.statusCode = 400;
      throw err;
    }

    const eventRef = getTournamentRef(id);
    const eventSnap = await eventRef.get();
    if (!eventSnap.exists) return null;

    const eventDoc = normalizeDoc(eventSnap.id, eventSnap.data());
    if (String(eventDoc.organizationId || '') !== orgId) return null;

    const nextVisibility = normalizeTournamentPublicVisibility(
      validPatch,
      eventDoc.publicVisibility
    );
    const now = new Date().toISOString();
    await eventRef.set({ publicVisibility: nextVisibility, updatedAt: now }, { merge: true });

    const finSnap = await getFinancialRef(orgId, eventDoc.id).get();
    const finDoc = finSnap.exists ? normalizeDoc(finSnap.id, finSnap.data()) : null;
    return mergeTournamentForStaff(
      { ...eventDoc, publicVisibility: nextVisibility, updatedAt: now },
      finDoc
    );
  }

  async function updateTournament(
    id,
    { eventPatch = {}, financialPatch = null } = {},
    { organizationId } = {}
  ) {
    assertConnected();
    const db = getDb();
    const orgId = String(organizationId || '').trim();
    if (!id || !orgId) return null;

    const eventRef = getTournamentRef(id);
    const eventSnap = await eventRef.get();
    if (!eventSnap.exists) return null;

    const eventDoc = normalizeDoc(eventSnap.id, eventSnap.data());
    if (String(eventDoc.organizationId || '') !== orgId) return null;

    const finRef = getFinancialRef(orgId, eventDoc.id);
    const finSnap = await finRef.get();
    const finDoc = finSnap.exists ? normalizeDoc(finSnap.id, finSnap.data()) : null;

    const now = new Date().toISOString();
    const safeEventPatch = { updatedAt: now };
    for (const [k, v] of Object.entries(eventPatch || {})) {
      if (v === undefined) continue;
      if (FORBIDDEN_EVENT_KEY_SET.has(k) || IMMUTABLE_EVENT_UPDATE_KEYS.has(k)) continue;
      safeEventPatch[k] = v;
    }

    const nextEventDoc = { ...eventDoc, ...safeEventPatch };
    const hasFinPatch = Boolean(financialPatch && typeof financialPatch === 'object');
    const safeFinPatch = hasFinPatch
      ? {
          ...financialPatch,
          tournamentId: eventDoc.id,
          organizationId: orgId,
          updatedAt: now,
        }
      : null;
    const nextFinDoc = hasFinPatch ? { ...(finDoc || {}), ...safeFinPatch } : finDoc;

    const oldPeriod = String(eventDoc.playedAt || '').slice(0, 7);
    const newPeriod = String(nextEventDoc.playedAt || '').slice(0, 7);
    const statsChanged =
      hasFinPatch ||
      oldPeriod !== newPeriod ||
      String(eventDoc.format || '') !== String(nextEventDoc.format || '') ||
      String(eventDoc.currency || '') !== String(nextEventDoc.currency || '');

    const batch = db.batch();
    batch.set(eventRef, safeEventPatch, { merge: true });
    if (hasFinPatch) {
      batch.set(finRef, safeFinPatch, { merge: true });
    }
    if (statsChanged) {
      const allDelta = buildStatsNetDelta(eventDoc, finDoc, nextEventDoc, nextFinDoc);
      batch.set(getOrgStatsRef(orgId, 'all'), allDelta, { merge: true });
      batch.set(getPlatformStatsRef('all'), allDelta, { merge: true });
      if (oldPeriod && newPeriod && oldPeriod === newPeriod) {
        batch.set(getOrgStatsRef(orgId, newPeriod), allDelta, { merge: true });
        batch.set(getPlatformStatsRef(newPeriod), allDelta, { merge: true });
      } else {
        if (oldPeriod) {
          const decDelta = buildStatsDelta(eventDoc, finDoc, -1);
          batch.set(getOrgStatsRef(orgId, oldPeriod), decDelta, { merge: true });
          batch.set(getPlatformStatsRef(oldPeriod), decDelta, { merge: true });
        }
        if (newPeriod) {
          const incDelta = buildStatsDelta(nextEventDoc, nextFinDoc, 1);
          batch.set(getOrgStatsRef(orgId, newPeriod), incDelta, { merge: true });
          batch.set(getPlatformStatsRef(newPeriod), incDelta, { merge: true });
        }
      }
    }
    await batch.commit();

    return mergeTournamentForStaff(nextEventDoc, nextFinDoc);
  }

  async function deleteTournament(id, { organizationId } = {}) {
    assertConnected();
    const db = getDb();
    const orgId = String(organizationId || '').trim();
    if (!id || !orgId) return false;

    const eventRef = getTournamentRef(id);
    const eventSnap = await eventRef.get();
    if (!eventSnap.exists) return false;

    const eventDoc = normalizeDoc(eventSnap.id, eventSnap.data());
    if (String(eventDoc.organizationId || '') !== orgId) return false;

    const finRef = getFinancialRef(orgId, eventDoc.id);
    const finSnap = await finRef.get();
    const finDoc = finSnap.exists ? finSnap.data() || {} : null;

    const period = String(eventDoc.playedAt || '').slice(0, 7);
    const statsDelta = buildStatsDelta(eventDoc, finDoc, -1);
    const codeToDelete = normalizeJoinCode(eventDoc.joinCode || '');
    const regDocs = await clearActiveTournamentForParticipants(eventDoc.id);

    const batch = db.batch();
    batch.delete(eventRef);
    if (finSnap.exists) batch.delete(finRef);
    if (codeToDelete) {
      const codeRef = db.collection(TOURNAMENT_JOIN_CODES_COLLECTION).doc(codeToDelete);
      const codeSnap = await codeRef.get();
      if (codeSnap.exists && String(codeSnap.data()?.tournamentId || '') === eventDoc.id) {
        batch.delete(codeRef);
      }
    }
    for (const rDoc of regDocs || []) {
      if (rDoc?.ref) batch.delete(rDoc.ref);
    }
    batch.set(getOrgStatsRef(orgId, 'all'), statsDelta, { merge: true });
    batch.set(getPlatformStatsRef('all'), statsDelta, { merge: true });
    if (period) {
      batch.set(getOrgStatsRef(orgId, period), statsDelta, { merge: true });
      batch.set(getPlatformStatsRef(period), statsDelta, { merge: true });
    }
    await batch.commit();
    return true;
  }

  async function aggregateOrganizationSummary(
    { currency = 'eur', format, from, to } = {},
    { organizationId } = {}
  ) {
    const items = await listTournaments(
      { currency, format, from, to, limit: 500 },
      { organizationId }
    );
    return computeSummary(items);
  }

  return {
    listTournaments,
    getTournamentById,
    getPublicTournamentById,
    listPublicTournaments,
    insertTournament,
    updateTournament,
    updateTournamentStatus,
    updateTournamentRules,
    updateTournamentPublicVisibility,
    deleteTournament,
    aggregateOrganizationSummary,
    fetchFinancialDocsByIds,
  };
}
