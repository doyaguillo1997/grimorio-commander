export const TOURNAMENT_STATUSES = Object.freeze([
  'draft',
  'published',
  'in_progress',
  'closed',
]);

export const ALLOWED_STATUS_TRANSITIONS = Object.freeze({
  draft: Object.freeze(['published', 'in_progress', 'closed']),
  published: Object.freeze(['draft', 'in_progress', 'closed']),
  in_progress: Object.freeze(['closed']),
  closed: Object.freeze([]),
});

export const FORBIDDEN_PUBLIC_FINANCIAL_KEYS = Object.freeze([
  'config',
  'metrics',
  'netProfit',
  'totalCost',
  'prizeCost',
  'prizeMarket',
  'actualRevenue',
  'totalRevenue',
  'profitMarginPct',
  'profitPerPlayer',
  'storeMarginPct',
  'deadStockCost',
  'deadStockLiquidatedCost',
  'deadStockLiquidatedMarket',
  'acquisitionSavings',
  'savings',
  'limitedUnitCost',
  'limitedUnitsPerPlayer',
  'limitedExtraPerPlayer',
  'limitedMaterialCost',
  'limitedMaterialPerPlayer',
  'extraCosts',
  'prizeBudget',
  'targetProfit',
  'targetProfitPct',
  'profitMode',
  'costMix',
  'notes',
]);

const FORBIDDEN_KEY_SET = new Set(FORBIDDEN_PUBLIC_FINANCIAL_KEYS);

const PUBLIC_EVENT_ALLOWLIST = Object.freeze([
  'id',
  'schemaVersion',
  'organizationId',
  'organizationName',
  'zoneCode',
  'game',
  'format',
  'eventType',
  'name',
  'playedAt',
  'status',
  'currency',
  'entryFee',
  'capacity',
  'actualPlayers',
  'registeredCount',
  'currentRound',
  'publicPrizes',
  'tags',
  'leagueId',
  'createdAt',
  'updatedAt',
  'publishedAt',
  'startedAt',
  'closedAt',
]);

function toFiniteNumber(val, fallback = 0) {
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

export function normalizeTournamentStatus(status, fallback = 'draft') {
  const s = String(status || '').trim().toLowerCase();
  return TOURNAMENT_STATUSES.includes(s) ? s : fallback;
}

export function canTransitionTournamentStatus(fromStatus, toStatus) {
  const from = normalizeTournamentStatus(fromStatus, 'draft');
  const to = String(toStatus || '').trim().toLowerCase();
  if (!TOURNAMENT_STATUSES.includes(to)) return false;
  if (from === to) return true;
  const allowed = ALLOWED_STATUS_TRANSITIONS[from] || [];
  return allowed.includes(to);
}

/**
 * Projects a prize item strictly onto public-safe fields so internal margins,
 * unit costs, dead-stock flags, and simulator metadata never leak.
 */
export function sanitizePublicPrize(prize) {
  if (!prize || typeof prize !== 'object') return null;
  const clean = {
    place: typeof prize.place === 'string' ? prize.place.slice(0, 40) : '',
    kind: typeof prize.kind === 'string' ? prize.kind.slice(0, 32) : 'custom',
    name: typeof prize.name === 'string' ? prize.name.slice(0, 120) : '',
    qty: Math.max(0, Math.floor(toFiniteNumber(prize.qty, 1))),
    faceValue: toFiniteNumber(prize.faceValue, 0),
    imageSmall: typeof prize.imageSmall === 'string' ? prize.imageSmall : '',
    imageUrl: typeof prize.imageUrl === 'string' ? prize.imageUrl : '',
  };
  return clean;
}

/**
 * Splits a full store tournament record into:
 *   - eventDoc: stored in root `tournaments/{tid}` (zero private financial keys)
 *   - financialDoc: stored in `organizations/{orgId}/tournamentFinancials/{tid}`
 */
export function splitTournamentRecord(
  record = {},
  {
    tournamentId = '',
    organizationId = '',
    organizationName = '',
    zoneCode = '',
    createdByUid = '',
    status = 'draft',
    now = new Date().toISOString(),
  } = {}
) {
  const resolvedStatus = normalizeTournamentStatus(status, 'draft');
  const rawPrizes = Array.isArray(record.config?.prizes)
    ? record.config.prizes
    : Array.isArray(record.publicPrizes)
      ? record.publicPrizes
      : [];
  const publicPrizes = rawPrizes.map(sanitizePublicPrize).filter(Boolean);

  const plannedPlayers = Math.max(
    0,
    Math.floor(toFiniteNumber(record.plannedPlayers ?? record.capacity ?? record.config?.players, 0))
  );
  const actualPlayers = Math.max(
    0,
    Math.floor(toFiniteNumber(record.actualPlayers ?? record.players ?? record.config?.players, plannedPlayers))
  );
  const currency = String(record.currency ?? record.config?.currency ?? 'eur').trim().toLowerCase() === 'usd'
    ? 'usd'
    : 'eur';

  const eventDoc = {
    schemaVersion: 1,
    organizationId: String(organizationId || ''),
    organizationName: String(organizationName || '').trim().slice(0, 120),
    zoneCode: String(zoneCode || '').trim().slice(0, 24),
    createdByUid: String(createdByUid || ''),
    game: String(record.game || 'mtg').trim().toLowerCase().slice(0, 32) || 'mtg',
    format: String(record.format || 'commander').trim().toLowerCase().slice(0, 32),
    eventType: String(record.eventType || 'weekly').trim().toLowerCase().slice(0, 32),
    name: String(record.name || 'Torneo sin nombre').trim().slice(0, 120),
    playedAt: String(record.playedAt || now.slice(0, 10)).slice(0, 10),
    status: resolvedStatus,
    currency,
    entryFee: toFiniteNumber(record.metrics?.entryFee ?? record.config?.fixedEntryFee ?? record.entryFee, 0),
    capacity: plannedPlayers,
    actualPlayers,
    registeredCount: Math.max(0, Math.floor(toFiniteNumber(record.registeredCount, 0))),
    currentRound: Math.max(0, Math.floor(toFiniteNumber(record.currentRound, 0))),
    publicPrizes,
    tags: Array.isArray(record.tags)
      ? record.tags.map((t) => String(t).trim().slice(0, 32)).filter(Boolean).slice(0, 15)
      : [],
    leagueId: record.leagueId ? String(record.leagueId).slice(0, 128) : null,
    createdAt: now,
    updatedAt: now,
    publishedAt: resolvedStatus === 'published' ? now : null,
    startedAt: resolvedStatus === 'in_progress' ? now : null,
    closedAt: resolvedStatus === 'closed' ? now : null,
  };

  for (const key of Object.keys(eventDoc)) {
    if (FORBIDDEN_KEY_SET.has(key)) {
      delete eventDoc[key];
    }
  }

  const metrics = record.metrics && typeof record.metrics === 'object' ? { ...record.metrics } : null;
  const config = record.config && typeof record.config === 'object' ? { ...record.config } : null;

  const financialDoc = {
    schemaVersion: 1,
    tournamentId: String(tournamentId || ''),
    organizationId: String(organizationId || ''),
    createdByUid: String(createdByUid || ''),
    currency,
    plannedPlayers,
    actualPlayers,
    notes: String(record.notes || '').trim().slice(0, 500),
    config,
    metrics,
    totalRevenue: toFiniteNumber(metrics?.actualRevenue ?? record.totalRevenue, 0),
    totalCost: toFiniteNumber(metrics?.totalCost ?? record.totalCost, 0),
    netProfit: toFiniteNumber(metrics?.netProfit ?? record.netProfit, 0),
    savings: toFiniteNumber(metrics?.acquisitionSavings ?? record.savings, 0),
    deadStockCost: toFiniteNumber(metrics?.deadStockLiquidatedCost ?? record.deadStockCost, 0),
    createdAt: now,
    updatedAt: now,
  };

  return { eventDoc, financialDoc };
}

/**
 * Reconstructs the full tournament view for authenticated organization staff.
 */
export function mergeTournamentForStaff(eventDoc = {}, financialDoc = null) {
  const fin = financialDoc && typeof financialDoc === 'object' ? financialDoc : {};
  const id = String(eventDoc.id || fin.tournamentId || '');
  const actualPlayers = fin.actualPlayers ?? eventDoc.actualPlayers ?? eventDoc.capacity ?? 0;
  const plannedPlayers = fin.plannedPlayers ?? eventDoc.capacity ?? actualPlayers;
  const currency = eventDoc.currency || fin.currency || 'eur';

  return {
    id,
    schemaVersion: eventDoc.schemaVersion || 1,
    organizationId: eventDoc.organizationId || fin.organizationId || '',
    organizationName: eventDoc.organizationName || '',
    zoneCode: eventDoc.zoneCode || '',
    createdByUid: eventDoc.createdByUid || fin.createdByUid || '',
    game: eventDoc.game || 'mtg',
    name: eventDoc.name || 'Torneo sin nombre',
    playedAt: eventDoc.playedAt || '',
    format: eventDoc.format || 'commander',
    eventType: eventDoc.eventType || 'weekly',
    status: normalizeTournamentStatus(eventDoc.status, 'draft'),
    currency,
    entryFee: eventDoc.entryFee ?? fin.metrics?.entryFee ?? 0,
    plannedPlayers,
    actualPlayers,
    players: actualPlayers,
    capacity: eventDoc.capacity ?? plannedPlayers,
    registeredCount: eventDoc.registeredCount ?? 0,
    currentRound: eventDoc.currentRound ?? 0,
    leagueId: eventDoc.leagueId || null,
    tags: Array.isArray(eventDoc.tags) ? eventDoc.tags : [],
    publicPrizes: Array.isArray(eventDoc.publicPrizes) ? eventDoc.publicPrizes : [],
    notes: fin.notes || '',
    config: fin.config || null,
    metrics: fin.metrics || null,
    totalRevenue: fin.totalRevenue ?? fin.metrics?.actualRevenue ?? 0,
    totalCost: fin.totalCost ?? fin.metrics?.totalCost ?? 0,
    netProfit: fin.netProfit ?? fin.metrics?.netProfit ?? 0,
    savings: fin.savings ?? fin.metrics?.acquisitionSavings ?? 0,
    deadStockCost: fin.deadStockCost ?? fin.metrics?.deadStockLiquidatedCost ?? 0,
    createdAt: eventDoc.createdAt || fin.createdAt || null,
    updatedAt: eventDoc.updatedAt || fin.updatedAt || null,
    publishedAt: eventDoc.publishedAt || null,
    startedAt: eventDoc.startedAt || null,
    closedAt: eventDoc.closedAt || null,
  };
}

/**
 * Strict allowlist projection for public/player tournament reads.
 * Guarantees zero financial leakage even if an event doc carries unexpected fields.
 */
export function toPublicTournamentView(eventDoc = {}) {
  const out = {};
  for (const key of PUBLIC_EVENT_ALLOWLIST) {
    if (key in eventDoc && !FORBIDDEN_KEY_SET.has(key)) {
      if (key === 'publicPrizes') {
        out.publicPrizes = Array.isArray(eventDoc.publicPrizes)
          ? eventDoc.publicPrizes.map(sanitizePublicPrize).filter(Boolean)
          : [];
      } else {
        out[key] = eventDoc[key];
      }
    }
  }
  out.status = normalizeTournamentStatus(out.status, 'draft');
  return out;
}
